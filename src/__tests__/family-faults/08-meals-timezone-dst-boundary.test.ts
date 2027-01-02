import { describe, it, expect } from "vitest";
import { jerusalemWallTimeToUtc } from "@/lib/meals/timezone";

describe("Fault 08: jerusalemWallTimeToUtc is exact across Israel DST transitions", () => {
  it("converts 00:30 on fall-back day (2026-10-25, still IDT UTC+3) to 2026-10-24T21:30:00Z", () => {
    // Israel falls back on 2026-10-25 at 02:00 IDT -> 01:00 IST.
    // 00:30 on 2026-10-25 is BEFORE fall-back, so it is UTC+3 = 21:30 UTC on Oct 24.
    const utc = jerusalemWallTimeToUtc(2026, 10, 25, 0, 30);
    expect(utc.toISOString()).toBe("2026-10-24T21:30:00.000Z");
  });

  it("converts 01:00 on spring-forward day (2026-03-27, still IST UTC+2) to 2026-03-26T23:00:00Z", () => {
    // Israel springs forward on 2026-03-27 at 02:00 IST -> 03:00 IDT.
    // 01:00 on 2026-03-27 is BEFORE spring-forward, so it is UTC+2 = 23:00 UTC on Mar 26.
    const utc = jerusalemWallTimeToUtc(2026, 3, 27, 1, 0);
    expect(utc.toISOString()).toBe("2026-03-26T23:00:00.000Z");
  });
});
