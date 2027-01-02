import { describe, it, expect, mock, beforeEach } from "vitest";
import { createHookRuntime } from "./_hook-harness";

const runtime = createHookRuntime();
mock.module("react", () => runtime.reactMock);

const store = new Map<string, string>();
const listeners = new Map<string, Set<() => void>>();

function setupWindow() {
  store.clear();
  listeners.clear();
  (globalThis as Record<string, unknown>).localStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => { store.set(k, v); },
    removeItem: (k: string) => { store.delete(k); },
  };
  (globalThis as Record<string, unknown>).navigator = { onLine: false };
  (globalThis as Record<string, unknown>).window = {
    addEventListener: (ev: string, fn: () => void) => {
      if (!listeners.has(ev)) listeners.set(ev, new Set());
      listeners.get(ev)!.add(fn);
    },
    removeEventListener: (ev: string, fn: () => void) => {
      listeners.get(ev)?.delete(fn);
    },
    setTimeout: (fn: () => void) => { fn(); return 1; },
    clearTimeout: () => {},
  };
}

describe("Fault 01: useOfflineQueue preserves newly queued actions during sync and prevents double-processing", () => {
  beforeEach(() => setupWindow());

  it("does not lose an action queued while processQueue is mid-flight, and does not run the same action twice", async () => {
    const { useOfflineQueue } = await import("@/hooks/useOfflineQueue");
    const processed: string[] = [];
    let releaseFirst!: () => void;
    const firstBlocked = new Promise<void>((r) => { releaseFirst = r; });

    const hook = runtime.mount(() =>
      useOfflineQueue(async (action) => {
        processed.push(action.id);
        if (processed.length === 1) await firstBlocked;
        return true;
      })
    );

    const a1 = hook.current().queueAction("add_shopping_item", { title: "חלב" });
    hook.rerender();

    // Start processing a1 AND trigger a concurrent second processQueue call
    const run1 = hook.current().processQueue();
    const run2 = hook.current().processQueue();

    // While a1 is still in flight, parent quickly queues a2 ("לחם")
    const a2 = hook.current().queueAction("add_shopping_item", { title: "לחם" });
    hook.rerender();

    releaseFirst();
    await Promise.all([run1, run2]);
    hook.rerender();

    // a1 must have been executed only ONCE (not duplicated by run2)
    expect(processed.filter((id) => id === a1.id)).toHaveLength(1);
    // a2 must NOT have been wiped out — either still queued or already processed
    const stillQueued = JSON.parse(store.get("bayit-offline-queue") ?? "[]") as Array<{ id: string }>;
    const a2AccountedFor =
      processed.includes(a2.id) || stillQueued.some((item) => item.id === a2.id);
    expect(a2AccountedFor).toBe(true);
    hook.unmount();
  });
});
