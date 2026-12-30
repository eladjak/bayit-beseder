import { RECIPES } from "./plan";
import { PENDING_INVITE_KEY } from "../pending-invite";

export const FIRST_WEEK_DRAFT_KEY = "bayit-first-week-v1";
export const FIRST_WEEK_RESUME_MARKER_KEY = "bayit-first-week-confirm-return-v1";
export const FIRST_WEEK_RESUME_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_FUTURE_SKEW_MS = 60 * 1000;

type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export type FirstWeekDraft = {
  week: number[];
  servings: number;
  pantry: string[];
  owner: string;
  weekStart: string;
};

function getBrowserStorage(): StorageLike | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function isValidFirstWeekDraft(value: unknown): value is FirstWeekDraft {
  if (!value || typeof value !== "object") return false;
  const d = value as Record<string, unknown>;
  const weekStart = d.weekStart;
  const date = typeof weekStart === "string" ? new Date(`${weekStart}T12:00:00Z`) : new Date(NaN);
  const validDate =
    !Number.isNaN(date.getTime()) &&
    date.toISOString().slice(0, 10) === weekStart &&
    date.getUTCDay() === 0;
  return (
    validDate &&
    Array.isArray(d.week) &&
    d.week.length === 7 &&
    d.week.every((id) => Number.isInteger(id) && (id as number) >= 0 && (id as number) < RECIPES.length) &&
    Number.isInteger(d.servings) &&
    (d.servings as number) >= 1 &&
    (d.servings as number) <= 4 &&
    Array.isArray(d.pantry) &&
    d.pantry.every((x) => typeof x === "string") &&
    (d.owner === "אני" || d.owner === "שותפות")
  );
}

export function hasValidFirstWeekDraft(storage: Pick<Storage, "getItem"> | null = getBrowserStorage()): boolean {
  if (!storage) return false;
  try {
    const raw = storage.getItem(FIRST_WEEK_DRAFT_KEY);
    if (!raw) return false;
    return isValidFirstWeekDraft(JSON.parse(raw));
  } catch {
    return false;
  }
}

export function clearFirstWeekConfirmReturn(
  storage: Pick<Storage, "removeItem"> | null = getBrowserStorage(),
): void {
  if (!storage) return;
  try {
    storage.removeItem(FIRST_WEEK_RESUME_MARKER_KEY);
  } catch {
    // Ignore storage errors in restricted browser contexts.
  }
}

export function markFirstWeekConfirmReturn(
  now = Date.now(),
  storage: StorageLike | null = getBrowserStorage(),
): boolean {
  if (!storage) return false;
  if (!hasValidFirstWeekDraft(storage)) {
    clearFirstWeekConfirmReturn(storage);
    return false;
  }
  try {
    storage.setItem(FIRST_WEEK_RESUME_MARKER_KEY, JSON.stringify({ v: 1, createdAt: now }));
    return true;
  } catch {
    return false;
  }
}

export function canResumeFirstWeekAfterConfirm(
  now = Date.now(),
  storage: Pick<Storage, "getItem" | "removeItem"> | null = getBrowserStorage(),
): boolean {
  if (!storage) return false;
  let raw: string | null = null;
  try {
    raw = storage.getItem(FIRST_WEEK_RESUME_MARKER_KEY);
  } catch {
    return false;
  }
  if (!raw) return false;

  let createdAt: number | null = null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (
      parsed &&
      typeof parsed === "object" &&
      (parsed as Record<string, unknown>).v === 1 &&
      typeof (parsed as Record<string, unknown>).createdAt === "number" &&
      Number.isFinite((parsed as Record<string, unknown>).createdAt)
    ) {
      createdAt = (parsed as { createdAt: number }).createdAt;
    }
  } catch {
    createdAt = null;
  }

  if (createdAt === null || createdAt > now + MAX_FUTURE_SKEW_MS || now - createdAt > FIRST_WEEK_RESUME_TTL_MS) {
    clearFirstWeekConfirmReturn(storage);
    return false;
  }

  try {
    if (storage.getItem(PENDING_INVITE_KEY)) return false;
  } catch {
    return false;
  }

  if (!hasValidFirstWeekDraft(storage)) {
    clearFirstWeekConfirmReturn(storage);
    return false;
  }

  return true;
}
