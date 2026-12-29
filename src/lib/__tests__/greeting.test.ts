import { describe, it, expect } from "vitest";
import { getFirstName, formatGreetingWithName } from "../greeting";

describe("getFirstName", () => {
  it("returns only the first word for a long multi-word display name", () => {
    expect(getFirstName("אלעד יעקובוביץ המשפחה הארוכה מאוד")).toBe("אלעד");
    expect(getFirstName("  דנה   כהן לוי  ")).toBe("דנה");
  });

  it("returns the name as-is for a one-word name", () => {
    expect(getFirstName("נועה")).toBe("נועה");
    expect(getFirstName("  אורי  ")).toBe("אורי");
  });

  it("returns an empty string for empty, whitespace, null, or undefined names", () => {
    expect(getFirstName("")).toBe("");
    expect(getFirstName("   ")).toBe("");
    expect(getFirstName(null)).toBe("");
    expect(getFirstName(undefined)).toBe("");
  });
});

describe("formatGreetingWithName", () => {
  it("greets with the first name only for a long display name", () => {
    expect(
      formatGreetingWithName("בוקר טוב", "אלעד יעקובוביץ המשפחה הארוכה", "!"),
    ).toBe("בוקר טוב, אלעד!");
    expect(formatGreetingWithName("ערב טוב", "דנה כהן לוי")).toBe("ערב טוב, דנה");
  });

  it("handles a one-word name", () => {
    expect(formatGreetingWithName("צהריים טובים", "נועה")).toBe("צהריים טובים, נועה");
  });

  it("omits the comma and name cleanly when the display name is empty or missing", () => {
    expect(formatGreetingWithName("בוקר טוב", "", "!")).toBe("בוקר טוב!");
    expect(formatGreetingWithName("ערב טוב", "   ")).toBe("ערב טוב");
    expect(formatGreetingWithName("לילה טוב", null)).toBe("לילה טוב");
    expect(formatGreetingWithName("לילה טוב", undefined)).toBe("לילה טוב");
  });
});
