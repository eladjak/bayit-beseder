import { describe, expect, it } from "vitest";
import {
  FIRST_WEEK_DRAFT_KEY,
  FIRST_WEEK_RESUME_MARKER_KEY,
  FIRST_WEEK_RESUME_TTL_MS,
  canResumeFirstWeekAfterConfirm,
  clearFirstWeekConfirmReturn,
  hasValidFirstWeekDraft,
  markFirstWeekConfirmReturn,
} from "../resume";

function createMemoryStorage(initial: Record<string, string> = {}) {
  const store = new Map(Object.entries(initial));
  return {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => {
      store.set(key, value);
    },
    removeItem: (key: string) => {
      store.delete(key);
    },
  };
}

const VALID_DRAFT = JSON.stringify({
  week: [0, 1, 2, 3, 4, 5, 6],
  servings: 3,
  pantry: ["פסטה"],
  owner: "אני",
  weekStart: "2027-01-03",
});

describe("first-week confirmation return fallback", () => {
  it("allows resuming when a valid draft exists and confirmation return was marked", () => {
    const now = 1_798_000_000_000;
    const storage = createMemoryStorage({ [FIRST_WEEK_DRAFT_KEY]: VALID_DRAFT });

    expect(hasValidFirstWeekDraft(storage)).toBe(true);
    expect(markFirstWeekConfirmReturn(now, storage)).toBe(true);
    expect(canResumeFirstWeekAfterConfirm(now + 60_000, storage)).toBe(true);
  });

  it("never triggers from a generic existing draft alone", () => {
    const now = 1_798_000_000_000;
    const storage = createMemoryStorage({ [FIRST_WEEK_DRAFT_KEY]: VALID_DRAFT });

    expect(canResumeFirstWeekAfterConfirm(now, storage)).toBe(false);
  });

  it("does not write a marker when no valid first-week draft exists", () => {
    const now = 1_798_000_000_000;
    const storage = createMemoryStorage();

    expect(markFirstWeekConfirmReturn(now, storage)).toBe(false);
    expect(storage.getItem(FIRST_WEEK_RESUME_MARKER_KEY)).toBeNull();
    expect(canResumeFirstWeekAfterConfirm(now, storage)).toBe(false);
  });

  it("clears the marker on ordinary clearing or dismissal", () => {
    const now = 1_798_000_000_000;
    const storage = createMemoryStorage({ [FIRST_WEEK_DRAFT_KEY]: VALID_DRAFT });

    expect(markFirstWeekConfirmReturn(now, storage)).toBe(true);
    clearFirstWeekConfirmReturn(storage);
    expect(storage.getItem(FIRST_WEEK_RESUME_MARKER_KEY)).toBeNull();
    expect(canResumeFirstWeekAfterConfirm(now + 1_000, storage)).toBe(false);
  });

  it("expires and clears stale markers after the TTL window", () => {
    const now = 1_798_000_000_000;
    const storage = createMemoryStorage({ [FIRST_WEEK_DRAFT_KEY]: VALID_DRAFT });

    expect(markFirstWeekConfirmReturn(now, storage)).toBe(true);
    expect(canResumeFirstWeekAfterConfirm(now + FIRST_WEEK_RESUME_TTL_MS + 1, storage)).toBe(false);
    expect(storage.getItem(FIRST_WEEK_RESUME_MARKER_KEY)).toBeNull();
  });

  it("clears corrupt or future-skewed markers", () => {
    const now = 1_798_000_000_000;
    const corrupt = createMemoryStorage({
      [FIRST_WEEK_DRAFT_KEY]: VALID_DRAFT,
      [FIRST_WEEK_RESUME_MARKER_KEY]: "{not-json",
    });
    expect(canResumeFirstWeekAfterConfirm(now, corrupt)).toBe(false);
    expect(corrupt.getItem(FIRST_WEEK_RESUME_MARKER_KEY)).toBeNull();

    const future = createMemoryStorage({
      [FIRST_WEEK_DRAFT_KEY]: VALID_DRAFT,
      [FIRST_WEEK_RESUME_MARKER_KEY]: JSON.stringify({ v: 1, createdAt: now + 5 * 60_000 }),
    });
    expect(canResumeFirstWeekAfterConfirm(now, future)).toBe(false);
    expect(future.getItem(FIRST_WEEK_RESUME_MARKER_KEY)).toBeNull();
  });

  it("clears the marker if the draft was removed or corrupted before return", () => {
    const now = 1_798_000_000_000;
    const storage = createMemoryStorage({ [FIRST_WEEK_DRAFT_KEY]: VALID_DRAFT });

    expect(markFirstWeekConfirmReturn(now, storage)).toBe(true);
    storage.removeItem(FIRST_WEEK_DRAFT_KEY);
    expect(canResumeFirstWeekAfterConfirm(now + 1_000, storage)).toBe(false);
    expect(storage.getItem(FIRST_WEEK_RESUME_MARKER_KEY)).toBeNull();
  });

  it("yields to pending household invitations without altering them", () => {
    const now = 1_798_000_000_000;
    const storage = createMemoryStorage({
      [FIRST_WEEK_DRAFT_KEY]: VALID_DRAFT,
      "bayit-pending-invite": "synthetic-invite-token",
    });

    expect(markFirstWeekConfirmReturn(now, storage)).toBe(true);
    expect(canResumeFirstWeekAfterConfirm(now + 1_000, storage)).toBe(false);
    expect(storage.getItem("bayit-pending-invite")).toBe("synthetic-invite-token");
  });
});
