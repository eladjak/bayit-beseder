import { describe, it, expect, vi } from "vitest";
import { makeSupabaseMock } from "@/lib/meals/__tests__/supabaseMock";

const state = vi.hoisted(() => ({
  sbMock: null as ReturnType<typeof makeSupabaseMock> | null,
}));

vi.mock("next/server", () => ({
  NextResponse: {
    json: (body: unknown, init?: { status?: number; headers?: Record<string, string> }) => ({
      status: init?.status ?? 200,
      json: async () => body,
    }),
  },
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => state.sbMock,
}));

describe("Fault 02: PATCH /api/meals/plan/day persists edits even when meal_plan row does not exist yet", () => {
  it("upserts a new meal_plan row for setMeal and note when the day has no existing row", async () => {
    const mealUuid = "11111111-1111-4111-8111-111111111111";
    // Empty meal_plan table (brand-new family or unplanned week)
    state.sbMock = makeSupabaseMock({
      profiles: [{ household_id: "house-1" }],
      meals: [{ id: mealUuid, household_id: "house-1", title: "פסטה", active: true }],
      meal_plan: [],
    });

    const { PATCH } = await import("@/app/api/meals/plan/day/route");

    const resMeal = await PATCH(
      new Request("http://x/api/meals/plan/day", {
        method: "PATCH",
        body: JSON.stringify({ date: "2026-07-07", action: "setMeal", mealId: mealUuid }),
      }) as never
    );
    expect(resMeal.status).toBe(200);

    const resNote = await PATCH(
      new Request("http://x/api/meals/plan/day", {
        method: "PATCH",
        body: JSON.stringify({ date: "2026-07-08", action: "note", note: "אוכלים אצל סבתא" }),
      }) as never
    );
    expect(resNote.status).toBe(200);

    // Both must have used upsert (not update, which matches 0 rows silently when no row exists!)
    const upserts = state.sbMock.__calls.filter(
      (c) => c.table === "meal_plan" && c.op === "upsert"
    );
    expect(upserts).toHaveLength(2);
    expect(upserts[0].args[0]).toMatchObject({
      household_id: "house-1",
      plan_date: "2026-07-07",
      meal_id: mealUuid,
      status: "planned",
    });
    expect(upserts[1].args[0]).toMatchObject({
      household_id: "house-1",
      plan_date: "2026-07-08",
      note: "אוכלים אצל סבתא",
    });
  });

  it("rejects cross-household or non-existent mealId with identical 404 and does not upsert meal_plan", async () => {
    const otherHouseholdMealId = "22222222-2222-4222-8222-222222222222";
    const missingMealId = "33333333-3333-4333-8333-333333333333";

    // Filter-aware mock for meals table so cross-household rows are hidden from house-1
    const base = makeSupabaseMock({
      profiles: [{ household_id: "house-1" }],
      meals: [{ id: otherHouseholdMealId, household_id: "house-other", title: "סודי", active: true }],
      meal_plan: [],
    });
    const origFrom = base.from.bind(base);
    base.from = (table: string) => {
      if (table !== "meals") return origFrom(table);
      const filters: Array<[string, unknown]> = [];
      const chain = {
        select: (...args: unknown[]) => {
          base.__calls.push({ table, op: "select", args });
          return chain;
        },
        eq: (col: string, val: unknown) => {
          filters.push([col, val]);
          base.__calls.push({ table, op: "eq", args: [col, val] });
          return chain;
        },
        maybeSingle: async () => {
          const rows = (base.__responses.meals ?? []) as Array<Record<string, unknown>>;
          const match = rows.find((r) => filters.every(([c, v]) => r[c] === v)) ?? null;
          return { data: match, error: null };
        },
      };
      return chain as unknown as ReturnType<typeof origFrom>;
    };
    state.sbMock = base;

    const { PATCH } = await import("@/app/api/meals/plan/day/route");

    const resOther = await PATCH(
      new Request("http://x/api/meals/plan/day", {
        method: "PATCH",
        body: JSON.stringify({ date: "2026-07-07", action: "setMeal", mealId: otherHouseholdMealId }),
      }) as never
    );
    const resMissing = await PATCH(
      new Request("http://x/api/meals/plan/day", {
        method: "PATCH",
        body: JSON.stringify({ date: "2026-07-07", action: "setMeal", mealId: missingMealId }),
      }) as never
    );

    expect(resOther.status).toBe(404);
    expect(resMissing.status).toBe(404);
    expect(await resOther.json()).toEqual(await resMissing.json());
    expect(base.__calls.filter((c) => c.table === "meal_plan" && c.op === "upsert")).toHaveLength(0);
  });
});
