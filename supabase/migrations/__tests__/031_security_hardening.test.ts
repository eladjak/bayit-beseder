import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";

const MIGRATION_PATH = join(process.cwd(), "supabase/migrations/031_security_hardening.sql");
const ROLLBACK_PATH = join(process.cwd(), "supabase/rollbacks/031_security_hardening_rollback.sql");

function walkTs(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) {
      return name === "__tests__" || name === "node_modules" ? [] : walkTs(p);
    }
    return /\.(ts|tsx)$/.test(name) ? [p] : [];
  });
}

describe("shared categories read-only, idempotent, reversible", () => {
  it("no screen, hook, or route in src/ writes to public.categories", () => {
    const offenders: string[] = [];
    for (const file of walkTs(join(process.cwd(), "src"))) {
      const src = readFileSync(file, "utf8");
      if (/\.from\(["']categories["']\)[\s\S]{0,120}\.(insert|update|delete|upsert)\(/.test(src)) {
        offenders.push(file);
      }
    }
    expect(offenders).toEqual([]);
  });

  it("PGlite: authenticated cannot INSERT/UPDATE/DELETE categories after 031; SELECT still works; migration is idempotent and rollback restores cleanly", async () => {
    const db = new PGlite();
    const USER_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    const HH_A = "11111111-1111-4111-8111-111111111111";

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
      CREATE TABLE public.profiles (
        id uuid PRIMARY KEY,
        household_id uuid,
        google_calendar_tokens jsonb,
        google_calendar_id text
      );
      CREATE TABLE public.categories (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        name text NOT NULL
      );
      ALTER TABLE public.categories ENABLE ROW LEVEL SECURITY;
      CREATE POLICY "Anyone can view categories" ON public.categories FOR SELECT USING (true);
      CREATE POLICY "Authenticated users can insert categories" ON public.categories FOR INSERT WITH CHECK (auth.role() = 'authenticated');
      CREATE POLICY "Authenticated users can update categories" ON public.categories FOR UPDATE USING (auth.role() = 'authenticated');
      CREATE POLICY "Authenticated users can delete categories" ON public.categories FOR DELETE USING (auth.role() = 'authenticated');

      GRANT USAGE ON SCHEMA public, auth TO authenticated, anon, service_role;
      GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO authenticated, service_role;
      GRANT SELECT ON public.categories TO anon;
      GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public, auth TO authenticated, anon, service_role;

      INSERT INTO auth.users VALUES ('${USER_A}');
      INSERT INTO public.households VALUES ('${HH_A}', 'הבית', 'AABBCCDD');
      INSERT INTO public.profiles VALUES ('${USER_A}', '${HH_A}', '{"access_token":"tok-1"}'::jsonb, 'primary');
      INSERT INTO public.categories (name) VALUES ('מטבח');
    `);

    const migration = readFileSync(MIGRATION_PATH, "utf8");
    const rollback = readFileSync(ROLLBACK_PATH, "utf8");

    // Apply migration TWICE to verify idempotency
    await db.exec(migration);
    await db.exec(migration);

    // Authenticated user can SELECT categories
    await db.exec(`SET ROLE authenticated; SELECT set_config('app.role', 'authenticated', false); SELECT set_config('app.uid', '${USER_A}', false);`);
    const sel = await db.query<{ name: string }>(`SELECT name FROM public.categories`);
    expect(sel.rows.map((r) => r.name)).toEqual(["מטבח"]);

    // Authenticated user CANNOT insert, update, or delete categories
    for (const stmt of [
      `INSERT INTO public.categories (name) VALUES ('פרוץ')`,
      `UPDATE public.categories SET name = 'שונה' WHERE name = 'מטבח'`,
      `DELETE FROM public.categories WHERE name = 'מטבח'`,
    ]) {
      let rejected = false;
      try {
        await db.exec(stmt);
      } catch (e: unknown) {
        if ((e as { code?: string }).code === "42501") rejected = true;
        else throw e;
      }
      expect(rejected, `expected 42501 for: ${stmt}`).toBe(true);
    }

    // Service role CAN still manage categories
    await db.exec(`RESET ROLE; SET ROLE service_role;`);
    await db.exec(`INSERT INTO public.categories (name) VALUES ('סלון')`);
    const afterSvc = await db.query<{ name: string }>(`SELECT name FROM public.categories ORDER BY name`);
    expect(afterSvc.rows.map((r) => r.name)).toEqual(["מטבח", "סלון"]);

    // Rollback runs cleanly twice and restores calendar tokens to profiles
    await db.exec(`RESET ROLE;`);
    await db.exec(rollback);
    await db.exec(rollback);
    const restored = await db.query<{ google_calendar_tokens: { access_token: string } }>(
      `SELECT google_calendar_tokens FROM public.profiles WHERE id = '${USER_A}'`
    );
    expect(restored.rows[0]?.google_calendar_tokens?.access_token).toBe("tok-1");
    await db.close();
  }, 30_000);
});
