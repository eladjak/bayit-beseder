import { describe, it, expect } from "vitest";
import { shouldShowFirstVisit } from "../useFirstVisit";

function makeStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => {
      data.set(key, value);
    },
  };
}

describe("shouldShowFirstVisit", () => {
  it.each(["tasks", "shopping", "weekly"])(
    "hides %s first-visit hint while the welcome card has not been closed or finished",
    (pageKey: string) => {
      const storage = makeStorage();
      expect(shouldShowFirstVisit(pageKey, storage)).toBe(false);
    },
  );

  it.each(["tasks", "shopping", "weekly"])(
    "shows %s first-visit hint after the welcome card is finished and before dismissal",
    (pageKey: string) => {
      const storage = makeStorage({ "bayit-onboarding-done-v1": "1" });
      expect(shouldShowFirstVisit(pageKey, storage)).toBe(true);
    },
  );

  it("hides the hint while a blocking onboarding/modal dialog is open even after welcome is done", () => {
    const storage = makeStorage({ "bayit-onboarding-done-v1": "1" });
    expect(shouldShowFirstVisit("tasks", storage, true)).toBe(false);
  });

  it("hides the hint once that page hint has been dismissed", () => {
    const storage = makeStorage({
      "bayit-onboarding-done-v1": "1",
      "bayit-first-visit-shopping": "1",
    });
    expect(shouldShowFirstVisit("shopping", storage)).toBe(false);
    expect(shouldShowFirstVisit("tasks", storage)).toBe(true);
  });
});
