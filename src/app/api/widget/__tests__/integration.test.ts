// @vitest-environment node
import { beforeAll, afterAll, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';

vi.mock('@/lib/privacy/consent-server', () => ({ getConsentStatus: async () => {
  const result = await db.query<{ok: boolean}>('SELECT bayit_has_current_consent() AS ok');
  return result.rows[0].ok ? 'accepted' : 'needed';
} }));
vi.mock('@/lib/rate-limit', () => ({ getClientIp: () => 'test-ip', rateLimit: () => ({ check: async () => ({ success: true }) }) }));
const state = vi.hoisted(() => ({ rpc: null as null | ((name: string, args?: Record<string, unknown>) => Promise<unknown>) }));
vi.mock('@supabase/supabase-js', () => ({ createClient: () => ({
  auth: { getUser: async (token: string) => ({ data: { user: token === 'synthetic-user' ? { id: 'user' } : null }, error: null }) },
  rpc: (name: string, args?: Record<string, unknown>) => state.rpc!(name, args),
}) }));
import { POST } from '../route';
const db = new PGlite();
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const user = id(1), other = id(2), house = id(3), foreign = id(4), action = id(20);
const call = (body: unknown) => POST(new Request('http://localhost/api/widget', { method: 'POST', headers: { authorization: 'Bearer synthetic-user', 'content-type': 'application/json' }, body: JSON.stringify(body) }));

beforeAll(async () => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://abcdefghijklmnopqrst.supabase.co';
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'sb_publishable_synthetic';
  await db.exec(`CREATE ROLE authenticated; CREATE ROLE anon; CREATE ROLE service_role; CREATE SCHEMA auth;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('app.uid', true),'')::uuid $$;
    CREATE TABLE profiles(id uuid PRIMARY KEY); CREATE TABLE households(id uuid PRIMARY KEY,name text);
    CREATE TABLE household_members(household_id uuid,user_id uuid);
    CREATE TABLE privacy_consents(user_id uuid,policy_version text,age_confirmed boolean,privacy_accepted boolean,terms_accepted boolean);
    CREATE TABLE tasks(id uuid PRIMARY KEY,household_id uuid,title text,assigned_to uuid,status text,due_date date,recurring text);
    CREATE TABLE task_completions(id uuid PRIMARY KEY,task_id uuid,user_id uuid,completed_at timestamptz DEFAULT now(),photo_url text,notes text);
    CREATE FUNCTION bayit_has_current_consent() RETURNS boolean LANGUAGE sql AS $$ SELECT current_setting('app.consent',true) = 'yes' $$;
    CREATE FUNCTION is_household_member(target uuid) RETURNS boolean LANGUAGE sql AS $$ SELECT EXISTS (SELECT 1 FROM household_members WHERE household_id=target AND user_id=auth.uid()) $$;
    GRANT USAGE ON SCHEMA public,auth TO authenticated; GRANT SELECT,INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA public TO authenticated;
    GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public,auth TO authenticated;`);
  for (const migration of ['20261106082323_atomic_task_completion.sql', '20261221153000_widget_api.sql'])
    await db.exec(readFileSync(`supabase/migrations/${migration}`, 'utf8'));
  await db.exec(`INSERT INTO profiles VALUES ('${user}'),('${other}'); INSERT INTO households VALUES ('${house}','בית א'),('${foreign}','בית ב');
    INSERT INTO household_members VALUES ('${house}','${user}'),('${foreign}','${other}');
    INSERT INTO privacy_consents VALUES ('${user}','2026-11-10',true,true,true),('${other}','2026-11-10',true,true,true);
    INSERT INTO tasks SELECT ('00000000-0000-4000-8000-' || lpad(n::text,12,'0'))::uuid,'${house}','משימה ' || n,'${user}','pending',(now() AT TIME ZONE 'Asia/Jerusalem')::date,'false' FROM generate_series(10,14) n;
    SET ROLE authenticated; SELECT set_config('app.uid','${user}',false); SELECT set_config('app.consent','yes',false);`);
  const signatures: Record<string, string[]> = {
    bayit_has_current_consent: [], widget_households: [], widget_choices: ['p_household'],
    widget_set_visibility: ['p_household','p_task','p_visible','p_version'], widget_snapshot: ['p_household','p_mode'],
    widget_complete: ['p_household','p_action','p_task','p_due','p_version','p_day'],
  };
  state.rpc = async (name, args = {}) => {
    try {
      const params = signatures[name]; if (!params) throw Error(`unexpected RPC ${name}`);
      const sql = `SELECT * FROM public.${name}(${params.map((_, i) => `$${i+1}`).join(',')})`;
      const rows = (await db.query<Record<string, unknown>>(sql, params.map(p => args[p] ?? null))).rows;
      const data = ['widget_households','widget_choices'].includes(name) ? rows : rows[0]?.[name] ?? null;
      return { data, error: null };
    } catch (error) { return { data: null, error: { code: (error as {code?: string}).code } }; }
  };
});
afterAll(async () => { await db.close(); });

describe('widget route with SQL RPCs', () => {
  it('enforces selection, count privacy, idempotency, household isolation and consent', async () => {
    const listed = await call({ list: true }); expect(listed.status).toBe(200);
    expect((await listed.json()).households.map((h: {id: string}) => h.id)).toEqual([house]);
    const choicesResponse = await call({ householdId: house, visibility: true });
    expect(choicesResponse.status).toBe(200);
    const choices = (await choicesResponse.json()).choices;
    expect(choices).toHaveLength(5);
    for (const task of choices) expect((await call({ householdId: house, taskId: task.id, visible: true, version: task.version })).status).toBe(200);
    // Opt-in alone must never expose an overdue or future task, even via mark-done.
    for (const delta of [-1, 1]) {
      const row = (await db.query<{due: string, version: string, day: string}>(`
        UPDATE tasks SET due_date=(now() AT TIME ZONE 'Asia/Jerusalem')::date + ${delta}
        WHERE id='${id(10)}' RETURNING due_date::text AS due, xmin::text AS version,
        (now() AT TIME ZONE 'Asia/Jerusalem')::date::text AS day`)).rows[0];
      expect((await (await call({ householdId: house, mode: 'mine' })).json()).count).toBe(4);
      expect((await call({ householdId: house, mode: 'mine',
        action: { ...row, id: action, taskId: id(10) } })).status).toBe(409);
    }
    await db.exec(`UPDATE tasks SET due_date=(now() AT TIME ZONE 'Asia/Jerusalem')::date WHERE id='${id(10)}'`);
    const mineResponse = await call({ householdId: house, mode: 'mine' }); expect(mineResponse.status).toBe(200);
    const mine = await mineResponse.json(); expect(mine.count).toBe(5); expect(mine.tasks).toHaveLength(5);
    const countResponse = await call({ householdId: house, mode: 'count' }); expect(countResponse.status).toBe(200);
    const count = await countResponse.json(); expect(count.count).toBe(5); expect(count.tasks).toEqual([]);
    expect((await call({ householdId: foreign, mode: 'mine' })).status).toBe(403);
    const task = mine.tasks[0]; const event = { id: action, taskId: task.taskId, due: task.due, version: task.version, day: mine.day };
    expect((await call({ householdId: house, mode: 'mine', action: event })).status).toBe(200);
    expect((await call({ householdId: house, mode: 'mine', action: event })).status).toBe(200);
    expect((await db.query<{n: number}>('SELECT count(*)::int AS n FROM task_completions')).rows[0].n).toBe(1);
    expect((await (await call({ householdId: house, mode: 'mine' })).json()).count).toBe(4);
    await db.exec(`INSERT INTO household_members VALUES ('${house}','${other}'); SELECT set_config('app.uid','${other}',false)`);
    expect((await (await call({ householdId: house, visibility: true })).json()).choices).toEqual([]);
    expect((await (await call({ householdId: house, mode: 'mine' })).json()).tasks).toEqual([]);
    expect((await call({ householdId: house, mode: 'mine', action: event })).status).toBe(403);
    await db.exec("SELECT set_config('app.consent','no',false)");
    expect((await call({ householdId: house, mode: 'mine' })).status).toBe(403);
  });
});
