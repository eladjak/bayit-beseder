import { describe, it, expect, mock } from "vitest";
import { makeSupabaseMock } from "@/lib/meals/__tests__/supabaseMock";

mock.module("next/server", () => ({
  NextResponse: {
    json: (body: unknown, init?: { status?: number; headers?: Record<string, string> }) => ({
      status: init?.status ?? 200,
      json: async () => body,
    }),
  },
}));

mock.module("zod", () => {
  const mkStr = (pattern?: RegExp) => {
    const s = {
      regex: (re: RegExp) => mkStr(re),
      uuid: () => mkStr(),
      trim: () => s,
      max: () => s,
      nullable: () => s,
      optional: () => s,
      safeParse: (v: unknown) =>
        typeof v === "string" && (!pattern || pattern.test(v))
          ? { success: true, data: v }
          : { success: false, error: { flatten: () => ({}) } },
    };
    return s;
  };
  return {
    z: {
      string: () => mkStr(),
      enum: (vals: string[]) => ({
        safeParse: (v: unknown) =>
          vals.includes(v as string) ? { success: true, data: v } : { success: false },
      }),
      object: () => ({
        safeParse: (v: unknown) => ({ success: true, data: v }),
      }),
    },
  };
});

let sbMock: ReturnType<typeof makeSupabaseMock>;
mock.module("@/lib/supabase/server", () => ({
  createClient: async () => sbMock,
}));

describe("Fault 02: PATCH /api/meals/plan/day persists edits even when meal_plan row does not exist yet", () => {
  it("upserts a new meal_plan row for setMeal and note when the day has no existing row", async () => {
    // Empty meal_plan table (brand-new family or unplanned week)
    sbMock = makeSupabaseMock({
      profiles: [{ household_id: "house-1" }],
      meals: [],
      meal_plan: [],
    });

    const { PATCH } = await import("@/app/api/meals/plan/day/route");
    const mealUuid = "11111111-1111-4111-8111-111111111111";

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
    const upserts = sbMock.__calls.filter((c) => c.table === "meal_plan" && c.op === "upsert");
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
});
