"use client";

import { useCallback, useRef, useState } from "react";

/** Drafts are keyed by stable IDs and survive the editor component being remounted. */
export function useAsyncDraft<T>() {
  const [drafts, setDrafts] = useState<Record<string, { value: T; pending: boolean; error: boolean }>>({});
  const draftsRef = useRef(drafts);
  const inFlight = useRef(new Set<string>());
  const replace = useCallback((next: typeof drafts) => {
    draftsRef.current = next;
    setDrafts(next);
  }, []);
  const start = useCallback((id: string, value: T) => {
    if (!draftsRef.current[id]) replace({ ...draftsRef.current, [id]: { value, pending: false, error: false } });
  }, [replace]);
  const change = useCallback((id: string, value: T) => {
    const draft = draftsRef.current[id];
    if (draft && !inFlight.current.has(id)) replace({ ...draftsRef.current, [id]: { ...draft, value, error: false } });
  }, [replace]);
  const cancel = useCallback((id: string) => {
    if (inFlight.current.has(id)) return;
    const next = { ...draftsRef.current };
    delete next[id];
    replace(next);
  }, [replace]);
  const save = useCallback(async (id: string, commit: (value: T) => Promise<unknown>) => {
    const draft = draftsRef.current[id];
    if (!draft || inFlight.current.has(id)) return false;
    inFlight.current.add(id);
    replace({ ...draftsRef.current, [id]: { ...draft, pending: true, error: false } });
    let confirmed = false;
    try { confirmed = (await commit(draft.value)) === true; } catch { /* keep the draft */ }
    inFlight.current.delete(id);
    const current = draftsRef.current[id];
    if (current) {
      const next = { ...draftsRef.current };
      if (confirmed) delete next[id];
      else next[id] = { ...current, pending: false, error: true };
      replace(next);
    }
    return confirmed;
  }, [replace]);
  return { drafts, start, change, cancel, save };
}
