import { describe, it, expect, vi } from "vitest";

const runtime = await vi.hoisted(async () => {
  const { createHookRuntime } = await import("./_hook-harness");
  return createHookRuntime();
});

const createdRow = vi.hoisted(() => ({
  id: "task-123",
  household_id: "hh-1",
  title: "לשטוף כלים",
  status: "pending",
  due_date: "2026-07-05",
  created_at: "2026-07-05T08:00:00Z",
}));

const state = vi.hoisted(() => ({
  realtimeCb: null as ((payload: Record<string, unknown>) => void) | null,
}));

const fakeSupabase = vi.hoisted(() => ({
  from: () => ({
    select: () => ({
      eq: () => ({
        order: async () => ({ data: [], error: null }),
      }),
    }),
    insert: () => ({
      select: () => ({
        single: async () => ({ data: createdRow, error: null }),
      }),
    }),
  }),
  channel: () => ({
    on: (_ev: string, _cfg: unknown, cb: (p: Record<string, unknown>) => void) => {
      state.realtimeCb = cb;
      return { subscribe: () => ({}) };
    },
  }),
  removeChannel: vi.fn(),
}));

vi.mock("react", () => runtime.reactMock);
vi.mock("@/components/SupabaseProvider", () => ({ useSupabase: () => fakeSupabase }));
vi.mock("@/hooks/useProfile", () => ({
  useProfile: () => ({ profile: { id: "u1", household_id: "hh-1" }, loading: false }),
}));

describe("Fault 05: useTasks does not duplicate a newly created task when Realtime INSERT arrives", () => {
  it("keeps exactly one copy of the task after createTask + Realtime INSERT", async () => {
    const { useTasks } = await import("@/hooks/useTasks");
    const hook = runtime.mount(() => useTasks({ realtime: true }));
    await Promise.resolve();
    hook.rerender();

    await hook.current().createTask({ title: "לשטוף כלים" } as never);
    hook.rerender();

    // Supabase Realtime delivers the INSERT event for the row we just created
    state.realtimeCb?.({ eventType: "INSERT", new: createdRow });
    hook.rerender();

    expect(hook.current().tasks.filter((t) => t.id === "task-123")).toHaveLength(1);
    hook.unmount();
  });
});
