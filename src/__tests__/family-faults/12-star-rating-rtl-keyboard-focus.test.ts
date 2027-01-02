import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";
import { getNextStarRating } from "@/lib/star-rating-keys";

describe("Fault 12: star rating keyboard navigation respects ArrowUp/Down, RTL/LTR direction, and moves DOM focus", () => {
  it("increases rating on ArrowUp (and ArrowLeft in RTL / ArrowRight in LTR) and moves focus to the selected star", () => {
    expect(getNextStarRating("ArrowUp", 2, true)).toBe(3);
    expect(getNextStarRating("ArrowDown", 3, true)).toBe(2);
    expect(getNextStarRating("ArrowLeft", 2, true)).toBe(3);   // RTL: left advances 2 -> 3
    expect(getNextStarRating("ArrowRight", 3, true)).toBe(2);  // RTL: right goes back 3 -> 2
    expect(getNextStarRating("ArrowRight", 2, false)).toBe(3); // LTR: right advances 2 -> 3
    expect(getNextStarRating("ArrowLeft", 3, false)).toBe(2);  // LTR: left goes back 3 -> 2
    expect(getNextStarRating("ArrowUp", 5, true)).toBe(5);     // clamps at 5
    expect(getNextStarRating("ArrowDown", 1, true)).toBe(1);   // clamps at 1

    const src = readFileSync("src/components/task-completion-modal.tsx", "utf8");
    expect(src).toContain("getNextStarRating(");
    expect(src).toContain("starRefs.current[next]?.focus()");
  });
});
