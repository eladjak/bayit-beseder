import { describe, it, expect, vi, beforeEach } from "vitest";

const runtime = await vi.hoisted(async () => {
  const { createHookRuntime } = await import("./_hook-harness");
  return createHookRuntime();
});

const state = vi.hoisted(() => ({
  realtimeCallback: null as ((payload: Record<string, unknown>) => void) | null,
  updatePayloads: [] as Array<{ checked: boolean }>,
  onUpdate: null as ((payload: { checked: boolean }) => Promise<{ error: { message: string } | null }>) | null,
  failDelete: false,
  releaseDelete: () => {},
  deleteBlocked: Promise.resolve(),
}));

const fakeSupabase = vi.hoisted(() => ({
  from: (table: string) => {
    if (table !== "shopping_items") throw new Error("unexpected table " + table);
    return {
      select: () => ({
        order: async () => ({
          data: [
            {
              id: "milk",
              title: "חלב",
              quantity: 1,
              unit: null,
              category: "מזון",
              checked: false,
              added_by: "u1",
              created_at: "2026-07-01T10:00:00Z",
            },
          ],
          error: null,
        }),
      }),
      update: (payload: { checked: boolean }) => ({
        eq: async () => {
          if (state.onUpdate) {
            return state.onUpdate(payload);
          }
          state.updatePayloads.push(payload);
          return { error: null };
        },
      }),
      delete: () => ({
        eq: async () => {
          await state.deleteBlocked;
          return { error: state.failDelete ? { message: "offline" } : null };
        },
      }),
    };
  },
  channel: () => ({
    on: (_ev: string, _cfg: unknown, cb: (p: Record<string, unknown>) => void) => {
      state.realtimeCallback = cb;
      return { subscribe: () => ({}) };
    },
  }),
  removeChannel: vi.fn(),
}));

vi.mock("react", () => runtime.reactMock);
vi.mock("@/lib/supabase", () => ({
  isSupabaseConfigured: () => true,
  createClient: () => fakeSupabase,
}));
vi.mock("@/lib/analytics", () => ({ trackEvent: vi.fn() }));

describe("Fault 03: useShoppingList concurrent toggle and rollback safety", () => {
  beforeEach(() => {
    state.updatePayloads = [];
    state.onUpdate = null;
    state.failDelete = false;
    state.deleteBlocked = new Promise<void>((r) => {
      state.releaseDelete = r;
    });
  });

  it("sends opposite checked values on rapid double-tap before re-render, and removeItem rollback preserves partner's realtime item", async () => {
    const { useShoppingList } = await import("@/hooks/useShoppingList");
    const hook = runtime.mount(() => useShoppingList());
    // Wait for initial fetchItems
    await Promise.resolve();
    await Promise.resolve();
    hook.rerender();

    // Rapid double-tap on milk before React re-renders:
    // Tap 1 should send checked: true; Tap 2 should send checked: false (NOT checked: true again!)
    const t1 = hook.current().toggleItem("milk");
    const t2 = hook.current().toggleItem("milk");
    await Promise.all([t1, t2]);
    hook.rerender();
    expect(state.updatePayloads.map((p) => p.checked)).toEqual([true, false]);

    // Concurrent edit: Parent A deletes "milk" (will fail), while Parent B adds "eggs" via Realtime
    state.failDelete = true;
    const removePromise = hook.current().removeItem("milk");
    state.realtimeCallback?.({
      eventType: "INSERT",
      new: {
        id: "eggs",
        title: "ביצים",
        quantity: 12,
        unit: null,
        category: "מזון",
        checked: false,
        added_by: "u2",
        created_at: "2026-07-01T10:05:00Z",
      },
    });
    hook.rerender();

    state.releaseDelete();
    await removePromise;
    hook.rerender();

    const ids = hook.current().items.map((i) => i.id);
    expect(ids).toContain("milk"); // restored on failure
    expect(ids).toContain("eggs"); // partner's realtime item MUST NOT be wiped out!
    hook.unmount();
  });

  it("serializes rapid toggles so older write cannot overwrite newer DB value and older failure cannot roll back newer choice", async () => {
    const { useShoppingList } = await import("@/hooks/useShoppingList");
    const hook = runtime.mount(() => useShoppingList());
    await Promise.resolve();
    await Promise.resolve();
    hook.rerender();

    let dbChecked = false;
    let inFlight = 0;
    let maxConcurrent = 0;
    let releaseFirst!: () => void;
    const firstBlocked = new Promise<void>((r) => {
      releaseFirst = r;
    });
    let callNum = 0;

    state.onUpdate = async (payload) => {
      callNum++;
      const myCall = callNum;
      inFlight++;
      maxConcurrent = Math.max(maxConcurrent, inFlight);
      try {
        if (myCall === 1) {
          // Older request is slow and fails
          await firstBlocked;
          return { error: { message: "slow timeout" } };
        }
        // Newer requests succeed quickly
        dbChecked = payload.checked;
        return { error: null };
      } finally {
        inFlight--;
      }
    };

    // 3 rapid taps: false -> true (fails), true -> false (succeeds), false -> true (succeeds)
    const t1 = hook.current().toggleItem("milk");
    const t2 = hook.current().toggleItem("milk");
    const t3 = hook.current().toggleItem("milk");

    // Let microtasks run so concurrent callers would overlap if not serialized
    await Promise.resolve();
    await Promise.resolve();

    releaseFirst();
    await Promise.all([t1, t2, t3]);
    hook.rerender();

    // Must never send concurrent writes for the same item
    expect(maxConcurrent).toBe(1);
    // Final DB and UI state must both reflect the newest toggle (true)
    expect(dbChecked).toBe(true);
    expect(hook.current().items.find((i) => i.id === "milk")?.checked).toBe(true);
    hook.unmount();
  });

  it("returns to the value the database holds when both rapid taps fail", async () => {
    const { useShoppingList } = await import("@/hooks/useShoppingList");
    const hook = runtime.mount(() => useShoppingList());
    await Promise.resolve();
    await Promise.resolve();
    hook.rerender();
    state.onUpdate = async () => ({ error: { message: "offline" } });

    const t1 = hook.current().toggleItem("milk");
    hook.rerender();
    const t2 = hook.current().toggleItem("milk");
    await Promise.all([t1, t2]);
    hook.rerender();

    expect(hook.current().items.find((i) => i.id === "milk")?.checked).toBe(false);
    hook.unmount();
  });
});
