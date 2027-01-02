import { addDaysStr, ilDay } from "@/lib/il-date";

/** Hebrew day names, index 0 = Sunday (Israeli week start). Single source of truth. */
export const HEBREW_DAY_NAMES = [
  "יום ראשון",
  "יום שני",
  "יום שלישי",
  "יום רביעי",
  "יום חמישי",
  "יום שישי",
  "שבת",
];

/** Sunday of the week containing `from` in Asia/Jerusalem (Israeli week starts Sunday). */
export function comingSunday(from: Date): Date {
  const dayStr = ilDay(from);
  const [y, m, d] = dayStr.split("-").map(Number);
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  const sundayStr = addDaysStr(dayStr, -dow);
  return new Date(`${sundayStr}T00:00:00.000Z`);
}

/** The 7 YYYY-MM-DD dates of the week starting at `weekStart` (a Sunday). */
export function weekDates(weekStart: Date): string[] {
  const startStr = ilDay(weekStart);
  const out: string[] = [];
  for (let i = 0; i < 7; i++) {
    out.push(addDaysStr(startStr, i));
  }
  return out;
}

/** ISO date string 30 days before `weekStart` — the lookback window for the repeat rule. */
export function historyStartDate(weekStart: Date): string {
  return addDaysStr(ilDay(weekStart), -30);
}
