import { describe, it, expect, vi } from "vitest";

const runtime = await vi.hoisted(async () => {
  const { createHookRuntime } = await import("./_hook-harness");
  return createHookRuntime();
});

vi.mock("react", () => runtime.reactMock);

describe("Fault 11: useFocusTrap does not steal focus on parent re-render and traps Tab when focus is outside", () => {
  it("keeps focus on the active input across inline onClose re-renders and traps Tab back inside", async () => {
    vi.useFakeTimers();
    const container = document.createElement("div");
    const closeBtn = document.createElement("button");
    closeBtn.id = "close";
    const textInput = document.createElement("input");
    textInput.id = "input";
    const outsideEl = document.createElement("button");
    outsideEl.id = "outside";

    container.appendChild(closeBtn);
    container.appendChild(textInput);
    document.body.appendChild(container);
    document.body.appendChild(outsideEl);

    const focusSpy = vi.spyOn(closeBtn, "focus");
    outsideEl.focus();

    try {
      const { useFocusTrap } = await import("@/hooks/useFocusTrap");
      const hook = runtime.mount(() => {
        // Inline arrow onClose — exactly what modals pass on every render
        const ref = useFocusTrap<HTMLDivElement>(true, () => {});
        (ref as { current: HTMLDivElement | null }).current = container;
        return ref;
      });
      vi.runAllTimers();

      // After initial mount, user moves focus into textInput and types (causing parent re-render)
      textInput.focus();
      const focusesBeforeRerender = focusSpy.mock.calls.length;
      hook.rerender();
      vi.runAllTimers();

      // Re-render MUST NOT steal focus back to closeBtn!
      expect(document.activeElement).toBe(textInput);
      expect(focusSpy.mock.calls.length).toBe(focusesBeforeRerender);

      // If focus somehow lands outside container (e.g. body) and user presses Tab, trap pulls it to first focusable
      outsideEl.focus();
      const tabEvent = new KeyboardEvent("keydown", {
        key: "Tab",
        shiftKey: false,
        cancelable: true,
      });
      document.dispatchEvent(tabEvent);
      expect(tabEvent.defaultPrevented).toBe(true);
      expect(document.activeElement).toBe(closeBtn);
      hook.unmount();
    } finally {
      container.remove();
      outsideEl.remove();
      vi.useRealTimers();
    }
  });
});
