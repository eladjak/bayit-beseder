import { describe, it, expect, vi, beforeEach } from "vitest";

const runtime = await vi.hoisted(async () => {
  const { createHookRuntime } = await import("./_hook-harness");
  return createHookRuntime();
});

const state = vi.hoisted(() => ({
  shouldThrow: false,
  rows: [] as Array<{ id: string; task_id: string; user_id: string; completed_at: string }>,
}));

const fakeSupabase = vi.hoisted(() => ({
  from: () => ({
    select: () => ({
      order: async () => {
        if (state.shouldThrow) throw new Error("Failed to fetch");
        return {
          data: state.rows,
          error: null,
        };
      },
    }),
  }),
}));

vi.mock("react", () => runtime.reactMock);
vi.mock("@/components/SupabaseProvider", () => ({ useSupabase: () => fakeSupabase }));
vi.mock("@/lib/analytics", () => ({ trackEvent: vi.fn() }));

describe("Fault 06: useCompletions preserves loaded completions and exposes error on network failure", () => {
  beforeEach(() => {
    state.shouldThrow = false;
    state.rows = [
      {
        id: "c1",
        task_id: "t1",
        user_id: "u1",
        completed_at: new Date().toISOString(),
      },
    ];
  });

  it("does not wipe completions or hide the error when refetch throws offline", async () => {
    const { useCompletions } = await import("@/hooks/useCompletions");
    const hook = runtime.mount(() => useCompletions());
    await Promise.resolve();
    await Promise.resolve();
    hook.rerender();

    expect(hook.current().completions).toHaveLength(1);

    // Now connection drops and refetch throws
    state.shouldThrow = true;
    await hook.current().refetch();
    hook.rerender();

    expect(hook.current().completions).toHaveLength(1);
    expect(hook.current().error).toBeTruthy();
    expect(hook.current().loadError).toBeTruthy();
    hook.unmount();
  });

  it("clears yesterday's recurring task from todayCompletionIds after Jerusalem midnight passes without completions changing", async () => {
    vi.useFakeTimers();
    try {
      // 2026-07-10 23:59:30 Asia/Jerusalem (UTC+3 in summer)
      vi.setSystemTime(new Date("2026-07-10T20:59:30.000Z"));
      state.rows = [
        {
          id: "c-yesterday",
          task_id: "t-recurring",
          user_id: "u1",
          completed_at: "2026-07-10T18:00:00.000Z", // 21:00 Jerusalem on 2026-07-10
        },
      ];

      const { useCompletions } = await import("@/hooks/useCompletions");
      const hook = runtime.mount(() => useCompletions());
      await Promise.resolve();
      await Promise.resolve();
      hook.rerender();

      expect(hook.current().isCompletedToday("t-recurring")).toBe(true);

      // Cross Jerusalem midnight into 2026-07-11 00:01:00 without touching completions
      vi.advanceTimersByTime(90_000);
      hook.rerender();

      expect(hook.current().isCompletedToday("t-recurring")).toBe(false);
      expect(hook.current().todayCompletionIds.size).toBe(0);
      hook.unmount();
    } finally {
      vi.useRealTimers();
    }
  });
});
