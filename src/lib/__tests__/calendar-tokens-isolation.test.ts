import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";

const ROUTES = [
  "src/app/api/auth/callback/google-calendar/route.ts",
  "src/app/api/calendar/sync/route.ts",
  "src/app/api/calendar/events/route.ts",
  "src/app/api/calendar/disconnect/route.ts",
  "src/app/api/account/delete/route.ts",
  "src/app/api/cron/calendar-sync/route.ts",
];

describe("Google Calendar tokens are isolated server-side", () => {
  it("every calendar token reader/writer uses the server-only calendar-tokens helper", () => {
    for (const rel of ROUTES) {
      const src = readFileSync(join(process.cwd(), rel), "utf8");
      expect(src, `${rel} should use @/lib/calendar-tokens`).toContain("@/lib/calendar-tokens");
      expect(src, `${rel} should not select google_calendar_tokens directly`).not.toMatch(
        /\.select\([^)]*google_calendar_tokens/
      );
    }
  });

  it("PGlite: after migration 031, another household member cannot read calendar tokens from profiles or user_calendar_tokens", async () => {
    const db = new PGlite();
    const HH = "11111111-1111-4111-8111-111111111111";
    const USER_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    const USER_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

    await db.exec(`
      CREATE ROLE authenticated;
      CREATE ROLE anon;
      CREATE ROLE service_role BYPASSRLS;
      CREATE SCHEMA auth;
      CREATE TABLE auth.users (id uuid PRIMARY KEY);
      CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
        SELECT nullif(current_setting('app.uid', true), '')::uuid
      $$;
      CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE AS $$
        SELECT current_setting('app.role', true)
      $$;
      CREATE TABLE public.households (id uuid PRIMARY KEY, name text, invite_code text);
      CREATE TABLE public.household_members (household_id uuid, user_id uuid, role text);
      CREATE TABLE public.profiles (
        id uuid PRIMARY KEY,
        display_name text,
        household_id uuid,
        google_calendar_tokens jsonb,
        google_calendar_id text
      );
      CREATE TABLE public.categories (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text);
      ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
      ALTER TABLE public.categories ENABLE ROW LEVEL SECURITY;
      CREATE FUNCTION public.is_household_member(target uuid) RETURNS boolean LANGUAGE sql STABLE AS $$
        SELECT EXISTS (SELECT 1 FROM public.household_members WHERE household_id = target AND user_id = auth.uid())
      $$;
      CREATE POLICY "Users can view household member profiles"
        ON public.profiles FOR SELECT TO authenticated
        USING (household_id IS NOT NULL AND public.is_household_member(household_id));
      GRANT USAGE ON SCHEMA public, auth TO authenticated, anon, service_role;
      GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO authenticated, service_role;
      GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public, auth TO authenticated, anon, service_role;

      INSERT INTO auth.users VALUES ('${USER_A}'), ('${USER_B}');
      INSERT INTO public.households VALUES ('${HH}', 'הבית', 'AABBCCDD');
      INSERT INTO public.household_members VALUES ('${HH}', '${USER_A}', 'owner'), ('${HH}', '${USER_B}', 'member');
      INSERT INTO public.profiles VALUES (
        '${USER_A}', 'א', '${HH}', '{"access_token":"secret-a","refresh_token":"ref-a"}'::jsonb, 'primary'
      ), (
        '${USER_B}', 'ב', '${HH}', NULL, NULL
      );
    `);

    // Apply migration 031
    const migration = readFileSync(
      join(process.cwd(), "supabase/migrations/031_security_hardening.sql"),
      "utf8"
    );
    await db.exec(migration);

    // As household member B (authenticated), profiles.google_calendar_tokens is NULL
    await db.exec(`SET ROLE authenticated; SELECT set_config('app.uid', '${USER_B}', false);`);
    const profRes = await db.query<{ google_calendar_tokens: unknown }>(
      `SELECT google_calendar_tokens FROM public.profiles WHERE id = '${USER_A}'`
    );
    expect(profRes.rows[0]?.google_calendar_tokens).toBeNull();

    // And user_calendar_tokens is completely unreadable to authenticated
    let denied = false;
    try {
      await db.query(`SELECT * FROM public.user_calendar_tokens`);
    } catch (e: unknown) {
      if ((e as { code?: string }).code === "42501") denied = true;
      else throw e;
    }
    expect(denied).toBe(true);

    // Service role still has User A's migrated token
    await db.exec(`RESET ROLE; SET ROLE service_role;`);
    const svcRes = await db.query<{ google_calendar_tokens: { access_token: string } }>(
      `SELECT google_calendar_tokens FROM public.user_calendar_tokens WHERE user_id = '${USER_A}'`
    );
    expect(svcRes.rows[0]?.google_calendar_tokens?.access_token).toBe("secret-a");
    await db.close();
  }, 30_000);
});
