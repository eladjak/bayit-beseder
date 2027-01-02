import { describe, it, expect, mock, beforeEach } from "vitest";
import { createHookRuntime } from "./_hook-harness";

const runtime = createHookRuntime();
mock.module("react", () => runtime.reactMock);

let realtimeCallback: ((payload: Record<string, unknown>) => void) | null = null;
let updatePayloads: Array<{ checked: boolean }> = [];
let failDelete = false;
let releaseDelete!: () => void;
let deleteBlocked: Promise<void>;

const fakeSupabase = {
  from: (table: string) => {
    if (table !== "shopping_items") throw new Error("unexpected table " + table);
    return {
      select: () => ({
        order: async () => ({
          data: [
            { id: "milk", title: "חלב", quantity: 1, unit: null, category: "מזון", checked: false, added_by: "u1", created_at: "2026-07-01T10:00:00Z" },
          ],
          error: null,
        }),
      }),
      update: (payload: { checked: boolean }) => ({
        eq: async () => {
          updatePayloads.push(payload);
          return { error: null };
        },
      }),
      delete: () => ({
        eq: async () => {
          await deleteBlocked;
          return { error: failDelete ? { message: "offline" } : null };
        },
      }),
    };
  },
  channel: () => ({
    on: (_ev: string, _cfg: unknown, cb: (p: Record<string, unknown>) => void) => {
      realtimeCallback = cb;
      return { subscribe: () => ({}) };
    },
  }),
  removeChannel: () => {},
};

mock.module("@/lib/supabase", () => ({
  isSupabaseConfigured: () => true,
  createClient: () => fakeSupabase,
}));
mock.module("@/lib/analytics", () => ({ trackEvent: () => {} }));

describe("Fault 03: useShoppingList concurrent toggle and rollback safety", () => {
  beforeEach(() => {
    updatePayloads = [];
    failDelete = false;
    deleteBlocked = new Promise<void>((r) => { releaseDelete = r; });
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
    expect(updatePayloads.map((p) => p.checked)).toEqual([true, false]);

    // Concurrent edit: Parent A deletes "milk" (will fail), while Parent B adds "eggs" via Realtime
    failDelete = true;
    const removePromise = hook.current().removeItem("milk");
    realtimeCallback?.({
      eventType: "INSERT",
      new: { id: "eggs", title: "ביצים", quantity: 12, unit: null, category: "מזון", checked: false, added_by: "u2", created_at: "2026-07-01T10:05:00Z" },
    });
    hook.rerender();

    releaseDelete();
    await removePromise;
    hook.rerender();

    const ids = hook.current().items.map((i) => i.id);
    expect(ids).toContain("milk"); // restored on failure
    expect(ids).toContain("eggs"); // partner's realtime item MUST NOT be wiped out!
    hook.unmount();
  });
});
