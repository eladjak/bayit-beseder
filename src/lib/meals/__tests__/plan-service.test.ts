import { describe, it, expect } from "vitest";
import { loadOrGenerateWeek } from "../plan-service";
import { computeTonightPrep } from "../defrost";
import { makeSupabaseMock } from "./supabaseMock";
import { makeMeal } from "./fixtures";

describe("loadOrGenerateWeek — unplanned household must not receive thaw commands", () => {
  it("returns an empty week and persists nothing when a new home has no meal_plan rows", async () => {
    const chicken = makeMeal({
      id: "m-chicken",
      household_id: "house-new",
      name: "עוף בתנור עם תפוחי אדמה",
      prep_lead_hours: 12,
      prep_note: "להוציא עוף מהמקפיא בערב הקודם",
    });
    const mock = makeSupabaseMock({
      meals: [chicken],
      meal_plan: [],
    });

    const weekStart = new Date("2026-12-27T00:00:00");
    const result = await loadOrGenerateWeek(mock as never, "house-new", weekStart, false);

    expect(result.weekStart).toBe("2026-12-27");
    expect(result.days).toEqual([]);
    expect(mock.__inserted.meal_plan ?? []).toHaveLength(0);

    const prep = computeTonightPrep({
      now: new Date("2026-12-27T08:00:00Z"),
      days: result.days.map((d) => ({
        plan_date: d.date,
        meal_id: d.mealId,
        status: d.status,
      })),
      meals: [chicken],
    });
    expect(prep.items).toHaveLength(0);
    expect(prep.whatsappText).not.toContain("להוציא");
  });

  it("generates and persists a 7-day plan once the home explicitly opts in (generateIfEmpty)", async () => {
    const chicken = makeMeal({
      id: "m-chicken",
      household_id: "house-new",
      name: "עוף בתנור עם תפוחי אדמה",
      prep_lead_hours: 12,
      prep_note: "להוציא עוף מהמקפיא בערב הקודם",
    });
    const mock = makeSupabaseMock({
      meals: [chicken],
      meal_plan: [],
    });

    const weekStart = new Date("2026-12-27T00:00:00");
    const result = await loadOrGenerateWeek(mock as never, "house-new", weekStart, false, {
      generateIfEmpty: true,
    });

    expect(result.days).toHaveLength(7);
    expect(mock.__inserted.meal_plan).toHaveLength(7);

    const prep = computeTonightPrep({
      now: new Date("2026-12-27T08:00:00Z"),
      days: result.days.map((d) => ({
        plan_date: d.date,
        meal_id: d.mealId,
        status: d.status,
      })),
      meals: [chicken],
    });
    expect(prep.items.length).toBeGreaterThan(0);
    expect(prep.whatsappText).toContain("להוציא עוף מהמקפיא");
  });

  it("keeps filling a new week for a home that planned in an earlier week", async () => {
    const mock = makeSupabaseMock({
      meals: [makeMeal({ id: "m1", household_id: "house-old" })],
      meal_plan: [{ household_id: "house-old", plan_date: "2026-12-20", meal_id: "m1", status: "planned" }],
    });

    const result = await loadOrGenerateWeek(mock as never, "house-old", new Date("2026-12-27T00:00:00"), false);

    expect(result.days).toHaveLength(7);
  });
});
