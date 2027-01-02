import { describe, it, expect } from "vitest";
import { getRelativeDate } from "@/lib/relative-date";

describe("Fault 09: getRelativeDate uses Israeli calendar days, not raw 24h elapsed ms", () => {
  it("returns 'לפני 2 ימים' (not 'לפני 1 ימים') for Monday 23:00 viewed Wednesday 00:30 IL", () => {
    // Monday 2026-07-06 23:00 IDT = 20:00Z; Wednesday 2026-07-08 00:30 IDT = 2026-07-07T21:30Z
    const completedAt = "2026-07-06T20:00:00.000Z";
    const now = new Date("2026-07-07T21:30:00.000Z");
    expect(getRelativeDate(completedAt, now)).toBe("לפני 2 ימים");
  });

  it("returns 'לפני 2 ימים' (not 'לפני 0 ימים') across the 23-hour spring-forward DST day", () => {
    // Thursday 2026-03-26 23:30 IST = 21:30Z; Saturday 2026-03-28 00:15 IDT = 2026-03-27T21:15Z
    // Only 23.75 hours elapsed, yet 2 Israeli calendar days apart!
    const completedAt = "2026-03-26T21:30:00.000Z";
    const now = new Date("2026-03-27T21:15:00.000Z");
    expect(getRelativeDate(completedAt, now)).toBe("לפני 2 ימים");
  });
});
