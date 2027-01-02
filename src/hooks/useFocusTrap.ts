"use client";

import { useEffect, useRef, useCallback } from "react";

const FOCUSABLE_SELECTOR =
  'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Traps focus within a container element when active.
 * Returns a ref to attach to the modal/dialog container.
 *
 * Features:
 * - Focuses first focusable element on mount
 * - Wraps Tab/Shift+Tab within container
 * - Restores focus to previously focused element on unmount
 * - Handles Escape key to call onClose
 */
export function useFocusTrap<T extends HTMLElement = HTMLDivElement>(
  isActive: boolean,
  onClose?: () => void
) {
  const containerRef = useRef<T>(null);
  const previousFocusRef = useRef<Element | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const handleKeyDown = useCallback((e: KeyboardEvent) => {
    if (!containerRef.current) return;

    if (e.key === "Escape" && onCloseRef.current) {
      e.preventDefault();
      onCloseRef.current();
      return;
    }

    if (e.key !== "Tab") return;

    const focusable = containerRef.current.querySelectorAll(FOCUSABLE_SELECTOR);
    if (focusable.length === 0) return;

    const first = focusable[0] as HTMLElement;
    const last = focusable[focusable.length - 1] as HTMLElement;
    const inside = containerRef.current.contains(document.activeElement);

    if (e.shiftKey) {
      if (!inside || document.activeElement === first) {
        e.preventDefault();
        last.focus();
      }
    } else {
      if (!inside || document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    }
  }, []);

  useEffect(() => {
    if (!isActive) return;

    // Save current focus
    previousFocusRef.current = document.activeElement;

    // Focus first focusable element after a tick (allow render)
    const timer = setTimeout(() => {
      if (!containerRef.current) return;
      const focusable = containerRef.current.querySelectorAll(FOCUSABLE_SELECTOR);
      if (focusable.length > 0) {
        (focusable[0] as HTMLElement).focus();
      }
    }, 50);

    document.addEventListener("keydown", handleKeyDown);

    return () => {
      clearTimeout(timer);
      document.removeEventListener("keydown", handleKeyDown);
      // Restore focus
      if (previousFocusRef.current instanceof HTMLElement) {
        previousFocusRef.current.focus();
      }
    };
  }, [isActive, handleKeyDown]);

  return containerRef;
}
