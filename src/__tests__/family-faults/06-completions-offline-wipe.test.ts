import { describe, it, expect, mock } from "vitest";
import { createHookRuntime } from "./_hook-harness";

const runtime = createHookRuntime();
mock.module("react", () => runtime.reactMock);

let shouldThrow = false;
const fakeSupabase = {
  from: () => ({
    select: () => ({
      order: async () => {
        if (shouldThrow) throw new Error("Failed to fetch");
        return {
          data: [{ id: "c1", task_id: "t1", user_id: "u1", completed_at: new Date().toISOString() }],
          error: null,
        };
      },
    }),
  }),
};

mock.module("@/components/SupabaseProvider", () => ({ useSupabase: () => fakeSupabase }));
mock.module("@/lib/analytics", () => ({ trackEvent: () => {} }));

describe("Fault 06: useCompletions preserves loaded completions and exposes error on network failure", () => {
  it("does not wipe completions or hide the error when refetch throws offline", async () => {
    const { useCompletions } = await import("@/hooks/useCompletions");
    shouldThrow = false;
    const hook = runtime.mount(() => useCompletions());
    await Promise.resolve();
    await Promise.resolve();
    hook.rerender();

    expect(hook.current().completions).toHaveLength(1);

    // Now connection drops and refetch throws
    shouldThrow = true;
    await hook.current().refetch();
    hook.rerender();

    expect(hook.current().completions).toHaveLength(1);
    expect(hook.current().error).toBeTruthy();
    expect(hook.current().loadError).toBeTruthy();
    hook.unmount();
  });
});
