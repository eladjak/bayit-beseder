import { describe, expect, it } from "vitest";
import { remainingTasksLabel } from "@/lib/remaining-tasks-label";

describe("remainingTasksLabel", () => {
  it("speaks correct Hebrew for one, none and many", () => {
    expect(remainingTasksLabel(1, "he")).toBe("נותרה משימה אחת");
    expect(remainingTasksLabel(0, "he")).toBe("0 משימות נותרו");
    expect(remainingTasksLabel(3, "he")).toBe("3 משימות נותרו");
    expect(remainingTasksLabel(1, "en")).toBe("1 task remaining");
  });
});
