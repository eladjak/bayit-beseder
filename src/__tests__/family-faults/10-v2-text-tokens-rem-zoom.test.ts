import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";

describe("Fault 10: v2 font-size tokens scale with 200% browser text zoom (rem, not px)", () => {
  it("defines every --bb-text-* size token in rem units so 200% root font-size scales text", () => {
    const css = readFileSync("src/styles/bb-tokens.css", "utf8");
    const sizes = ["xs", "sm", "base", "lg", "xl", "2xl"];
    for (const size of sizes) {
      const match = css.match(new RegExp(`--bb-text-${size}:\\s*([^;]+);`));
      expect(match, `--bb-text-${size} missing`).not.toBeNull();
      const val = match![1].trim();
      expect(val.endsWith("rem"), `--bb-text-${size} was ${val}, expected rem`).toBe(true);
    }
  });
});
