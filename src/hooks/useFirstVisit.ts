"use client";

import { useState, useEffect, useCallback } from "react";

const STORAGE_PREFIX = "bayit-first-visit-";
const ONBOARDING_DONE_KEY = "bayit-onboarding-done-v1";
export const ONBOARDING_DONE_EVENT = "bayit-onboarding-done";
const AUTO_DISMISS_MS = 8000;

interface UseFirstVisitReturn {
  isFirstVisit: boolean;
  dismiss: () => void;
}

export function shouldShowFirstVisit(
  pageKey: string,
  storage: Pick<Storage, "getItem"> | null | undefined,
  hasBlockingDialog = false,
): boolean {
  if (!storage || hasBlockingDialog) return false;
  if (storage.getItem(ONBOARDING_DONE_KEY) !== "1") return false;
  return !storage.getItem(`${STORAGE_PREFIX}${pageKey}`);
}

export function useFirstVisit(pageKey: string): UseFirstVisitReturn {
  const storageKey = `${STORAGE_PREFIX}${pageKey}`;

  const [isFirstVisit, setIsFirstVisit] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined") return;

    const check = () => {
      const hasBlockingDialog = !!document.querySelector(
        '[data-setup-wizard], [aria-modal="true"]',
      );
      if (shouldShowFirstVisit(pageKey, window.localStorage, hasBlockingDialog)) {
        setIsFirstVisit(true);
      }
    };

    const timer = window.setTimeout(check, 0);
    window.addEventListener(ONBOARDING_DONE_EVENT, check);
    window.addEventListener("storage", check);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener(ONBOARDING_DONE_EVENT, check);
      window.removeEventListener("storage", check);
    };
  }, [pageKey]);

  const dismiss = useCallback(() => {
    if (typeof window !== "undefined") {
      localStorage.setItem(storageKey, "1");
    }
    setIsFirstVisit(false);
  }, [storageKey]);

  // Auto-dismiss after 8 seconds
  useEffect(() => {
    if (!isFirstVisit) return;
    const timer = setTimeout(dismiss, AUTO_DISMISS_MS);
    return () => clearTimeout(timer);
  }, [isFirstVisit, dismiss]);

  return { isFirstVisit, dismiss };
}
