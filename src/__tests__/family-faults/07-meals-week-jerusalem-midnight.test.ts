import { describe, it, expect } from "vitest";
import { comingSunday, weekDates, historyStartDate } from "@/lib/meals/week";

describe("Fault 07: meals/week uses Asia/Jerusalem calendar day around midnight", () => {
  it("treats Sunday 00:30 IDT (Saturday 21:30 UTC in summer) as the NEW Sunday week", () => {
    // 2026-07-05 is a Sunday. At 00:30 Asia/Jerusalem (UTC+3), UTC is Saturday 2026-07-04T21:30:00Z.
    const sundayMidnightSummer = new Date("2026-07-04T21:30:00.000Z");
    const sunday = comingSunday(sundayMidnightSummer);
    const dates = weekDates(sunday);
    expect(dates[0]).toBe("2026-07-05");
    expect(dates[6]).toBe("2026-07-11");
  });

  it("treats Sunday 00:30 IST (Saturday 22:30 UTC in winter) as the NEW Sunday week", () => {
    // 2026-12-06 is a Sunday. At 00:30 Asia/Jerusalem (UTC+2), UTC is Saturday 2026-12-05T22:30:00Z.
    const sundayMidnightWinter = new Date("2026-12-05T22:30:00.000Z");
    const sunday = comingSunday(sundayMidnightWinter);
    const dates = weekDates(sunday);
    expect(dates[0]).toBe("2026-12-06");
    expect(dates[6]).toBe("2026-12-12");
    expect(historyStartDate(sunday)).toBe("2026-11-06");
  });
});
