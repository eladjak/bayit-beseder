import { describe, it, expect, mock } from "vitest";
import { createHookRuntime } from "./_hook-harness";

const runtime = createHookRuntime();
mock.module("react", () => runtime.reactMock);

describe("Fault 11: useFocusTrap does not steal focus on parent re-render and traps Tab when focus is outside", () => {
  it("keeps focus on the active input across inline onClose re-renders and traps Tab back inside", async () => {
    const keyListeners = new Set<(e: Record<string, unknown>) => void>();
    let focusCountBtn = 0;
    const closeBtn = { id: "close", focus: () => { focusCountBtn++; doc.activeElement = closeBtn; } };
    const textInput = { id: "input", focus: () => { doc.activeElement = textInput; } };
    const outsideEl = { id: "outside", focus: () => { doc.activeElement = outsideEl; } };

    const container = {
      querySelectorAll: () => [closeBtn, textInput],
      contains: (el: unknown) => el === closeBtn || el === textInput || el === container,
    };
    const doc: Record<string, unknown> = {
      activeElement: outsideEl,
      addEventListener: (ev: string, fn: (e: Record<string, unknown>) => void) => {
        if (ev === "keydown") keyListeners.add(fn);
      },
      removeEventListener: (ev: string, fn: (e: Record<string, unknown>) => void) => {
        if (ev === "keydown") keyListeners.delete(fn);
      },
    };
    (globalThis as Record<string, unknown>).HTMLElement = class {};
    (globalThis as Record<string, unknown>).document = doc;
    const origSetTimeout = globalThis.setTimeout;
    (globalThis as Record<string, unknown>).setTimeout = ((fn: () => void) => { fn(); return 1; }) as unknown as typeof setTimeout;
    (globalThis as Record<string, unknown>).clearTimeout = () => {};

    try {
      const { useFocusTrap } = await import("@/hooks/useFocusTrap");
      const hook = runtime.mount(() => {
        // Inline arrow onClose — exactly what modals pass on every render
        const ref = useFocusTrap<HTMLDivElement>(true, () => {});
        (ref as { current: unknown }).current = container;
        return ref;
      });

      // After initial mount, user moves focus into textInput and types (causing parent re-render)
      textInput.focus();
      const focusesBeforeRerender = focusCountBtn;
      hook.rerender();

      // Re-render MUST NOT steal focus back to closeBtn!
      expect(doc.activeElement).toBe(textInput);
      expect(focusCountBtn).toBe(focusesBeforeRerender);

      // If focus somehow lands outside container (e.g. body) and user presses Tab, trap pulls it to first focusable
      outsideEl.focus();
      let prevented = false;
      for (const fn of keyListeners) {
        fn({ key: "Tab", shiftKey: false, preventDefault: () => { prevented = true; } });
      }
      expect(prevented).toBe(true);
      expect(doc.activeElement).toBe(closeBtn);
      hook.unmount();
    } finally {
      globalThis.setTimeout = origSetTimeout;
    }
  });
});
