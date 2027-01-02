import { readFileSync } from "node:fs";
import { describe, it, expect, vi, beforeEach } from "vitest";

const runtime = await vi.hoisted(async () => {
  const { createHookRuntime } = await import("./_hook-harness");
  return createHookRuntime();
});

vi.mock("react", () => runtime.reactMock);

describe("Fault 01: useOfflineQueue preserves newly queued actions during sync and prevents double-processing", () => {
  beforeEach(() => {
    localStorage.clear();
    Object.defineProperty(navigator, "onLine", {
      value: false,
      configurable: true,
    });
  });

  it("does not lose an action queued while processQueue is mid-flight, and does not run the same action twice", async () => {
    const { useOfflineQueue } = await import("@/hooks/useOfflineQueue");
    const processed: string[] = [];
    let releaseFirst!: () => void;
    const firstBlocked = new Promise<void>((r) => {
      releaseFirst = r;
    });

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
    const stillQueued = JSON.parse(
      localStorage.getItem("bayit-offline-queue") ?? "[]"
    ) as Array<{ id: string }>;
    const a2AccountedFor =
      processed.includes(a2.id) || stillQueued.some((item) => item.id === a2.id);
    expect(a2AccountedFor).toBe(true);
    hook.unmount();
  });

  it("keeps offline banner copy truthful and does not promise automatic sync while queue is unwired", () => {
    const he = JSON.parse(
      readFileSync("src/lib/i18n/dictionaries/he.json", "utf8")
    ) as { offline: Record<string, string> };
    const en = JSON.parse(
      readFileSync("src/lib/i18n/dictionaries/en.json", "utf8")
    ) as { offline: Record<string, string> };

    expect(he.offline.title).not.toContain("יישמרו");
    expect(he.offline.subtitle).not.toContain("יישמרו");
    expect(he.offline.pendingActions).not.toContain("לסנכרון");

    expect(en.offline.title.toLowerCase()).not.toContain("will be saved");
    expect(en.offline.subtitle.toLowerCase()).not.toContain("will sync");
    expect(en.offline.pendingActions.toLowerCase()).not.toContain("waiting to sync");

    const indicatorSrc = readFileSync("src/components/offline-indicator.tsx", "utf8");
    expect(indicatorSrc).not.toContain("bayit-offline-queue");
  });
});
