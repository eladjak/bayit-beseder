// Install @electric-sql/pglite in an isolated temporary directory and set PGLITE_MODULE.
const { PGlite } = await import(process.env.PGLITE_MODULE || '@electric-sql/pglite');
import { readFileSync } from 'node:fs';
const db = new PGlite();
const root = process.cwd();
await db.exec(`CREATE ROLE authenticated; CREATE ROLE anon; CREATE ROLE service_role;
CREATE SCHEMA auth;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('app.uid', true),'')::uuid $$;
CREATE TABLE public.profiles(id uuid PRIMARY KEY);
CREATE TABLE public.households(id uuid PRIMARY KEY, name text);
CREATE TABLE public.household_members(household_id uuid,user_id uuid);
CREATE TABLE public.privacy_consents(user_id uuid, policy_version text, age_confirmed boolean, privacy_accepted boolean, terms_accepted boolean);
CREATE TABLE public.tasks(id uuid PRIMARY KEY, household_id uuid, title text, assigned_to uuid, status text, due_date date, recurring text);
CREATE TABLE public.task_completions(id uuid PRIMARY KEY, task_id uuid,user_id uuid,completed_at timestamptz DEFAULT now(),photo_url text,notes text);
CREATE FUNCTION public.bayit_has_current_consent() RETURNS boolean LANGUAGE sql AS $$ SELECT current_setting('app.consent',true) = 'yes' $$;
CREATE FUNCTION public.is_household_member(target uuid) RETURNS boolean LANGUAGE sql AS $$ SELECT EXISTS (SELECT 1 FROM public.household_members WHERE household_id=target AND user_id=auth.uid()) $$;
GRANT USAGE ON SCHEMA public,auth TO authenticated;
GRANT SELECT,INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA public TO authenticated;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public,auth TO authenticated;`);
await db.exec(readFileSync(root+'/supabase/migrations/20261106082323_atomic_task_completion.sql','utf8'));
await db.exec(readFileSync(root+'/supabase/migrations/20261221153000_widget_api.sql','utf8'));
const user='00000000-0000-4000-8000-000000000001', house='00000000-0000-4000-8000-000000000002', task='00000000-0000-4000-8000-000000000003', action='00000000-0000-4000-8000-000000000004';
await db.exec(`INSERT INTO profiles VALUES ('${user}'); INSERT INTO privacy_consents VALUES ('${user}','2026-11-10',true,true,true); INSERT INTO households VALUES ('${house}','בית'); INSERT INTO household_members VALUES ('${house}','${user}'); INSERT INTO tasks VALUES ('${task}','${house}','משימה','${user}','pending',(now() AT TIME ZONE 'Asia/Jerusalem')::date,'false'); SET ROLE authenticated; SELECT set_config('app.uid','${user}',false); SELECT set_config('app.consent','yes',false);`);
const query = async sql => (await db.query(sql)).rows;
let snap = (await query(`SELECT widget_snapshot('${house}','mine') AS s`))[0].s;
if(snap.count!==0) throw Error('private task visible by default');
let directRejected = false;
try { await db.exec(`INSERT INTO widget_task_visibility VALUES ('${task}','${user}','משימה')`); } catch (e) { if (e.code === '42501') directRejected = true; else throw e; }
if (!directRejected) throw Error('direct visibility write bypass');
await db.exec(`SELECT widget_set_visibility('${house}','${task}',true, (SELECT version FROM widget_choices('${house}') WHERE id='${task}'))`);
snap = (await query(`SELECT widget_snapshot('${house}','mine') AS s`))[0].s;
if(snap.count!==1 || snap.tasks[0].title !== 'משימה') throw Error('opt-in failed');
const oldVersion = (await query(`SELECT version FROM widget_choices('${house}') WHERE id='${task}'`))[0].version;
await db.exec(`UPDATE tasks SET title='כותרת חדשה' WHERE id='${task}'`);
let staleRejected = false;
try { await db.exec(`SELECT widget_set_visibility('${house}','${task}',true,'${oldVersion}')`); } catch (e) { if (e.code === 'P0001') staleRejected = true; else throw e; }
if (!staleRejected) throw Error('stale title granted');
await db.exec(`SELECT widget_set_visibility('${house}','${task}',false,NULL)`);
snap = (await query(`SELECT widget_snapshot('${house}','mine') AS s`))[0].s;
if (snap.count !== 0) throw Error('changed title still visible');
await db.exec(`UPDATE tasks SET title='משימה' WHERE id='${task}'`);
snap = (await query(`SELECT widget_snapshot('${house}','mine') AS s`))[0].s;
if (snap.count !== 0) throw Error('old title restored stale opt-in');
await db.exec(`SELECT widget_set_visibility('${house}','${task}',true, (SELECT version FROM widget_choices('${house}') WHERE id='${task}'))`);
snap = (await query(`SELECT widget_snapshot('${house}','mine') AS s`))[0].s;
const another = '00000000-0000-4000-8000-000000000006';
await db.exec(`UPDATE tasks SET assigned_to='${another}' WHERE id='${task}'; UPDATE tasks SET assigned_to='${user}' WHERE id='${task}'`);
if ((await query(`SELECT widget_snapshot('${house}','mine') AS s`))[0].s.count !== 0) throw Error('assignment change retained opt-in');
await db.exec(`SELECT widget_set_visibility('${house}','${task}',true,(SELECT version FROM widget_choices('${house}') WHERE id='${task}')); UPDATE tasks SET household_id='${another}' WHERE id='${task}'; UPDATE tasks SET household_id='${house}' WHERE id='${task}'`);
if ((await query(`SELECT widget_snapshot('${house}','mine') AS s`))[0].s.count !== 0) throw Error('household change retained opt-in');
await db.exec(`SELECT widget_set_visibility('${house}','${task}',true,(SELECT version FROM widget_choices('${house}') WHERE id='${task}'))`);
snap = (await query(`SELECT widget_snapshot('${house}','mine') AS s`))[0].s;
const item=snap.tasks[0];
try {
  await db.exec(`INSERT INTO widget_actions VALUES ('${action}','${user}','${house}','${task}','${item.due}','${snap.day}','${item.version}')`);
  throw Error('direct receipt insert allowed');
} catch (e) { if (e.code !== '42501') throw e; }
const second = '00000000-0000-4000-8000-000000000005';
await db.exec(`INSERT INTO profiles VALUES ('${second}'); INSERT INTO household_members VALUES ('${house}','${second}')`);
if ((await query(`SELECT * FROM widget_households()`)).length !== 0) throw Error('unconsented household listed');
for (const sql of [
  `SELECT widget_snapshot('${house}','mine')`,
  `SELECT * FROM widget_choices('${house}')`,
  `SELECT widget_set_visibility('${house}','${task}',true,'123')`,
  `SELECT widget_complete('${house}','${action}','${task}','${item.due}','${item.version}','${snap.day}')`
]) {
  let blocked = false;
  try { await db.exec(sql); } catch (e) { if (e.code === '42501') blocked = true; else throw e; }
  if (!blocked) throw Error('missing household consent bypass');
}
await db.exec(`INSERT INTO privacy_consents VALUES ('${second}','2026-11-10',true,true,true)`);
if ((await query(`SELECT * FROM widget_households()`)).length !== 1) throw Error('consented household missing');
await db.exec(`SELECT widget_complete('${house}','${action}','${task}','${item.due}','${item.version}','${snap.day}')`);
await db.exec(`UPDATE tasks SET status='pending' WHERE id='${task}'; SELECT widget_complete('${house}','${action}','${task}','${item.due}','${item.version}','${snap.day}')`);
const n=await query(`SELECT count(*)::int AS n FROM task_completions`);
if(n[0].n!==1) throw Error('duplicate completion');
await db.exec(`DELETE FROM household_members WHERE user_id='${user}';
  INSERT INTO household_members VALUES ('${house}','${user}')`);
if ((await query('SELECT * FROM widget_actions')).length || (await query('SELECT * FROM widget_task_visibility')).length)
  throw Error('membership exit retained widget state');
// Simulate PostgREST transaction settings. Rejected requests must consume quota.
await db.exec(`RESET ROLE; DELETE FROM widget_quota; SET ROLE authenticated;
  BEGIN; SET LOCAL request.method = 'POST'; SELECT widget_snapshot('${another}','mine');`);
if ((await query("SELECT current_setting('response.status') AS s"))[0].s !== '403') throw Error('missing HTTP refusal');
await db.exec('COMMIT; RESET ROLE');
if ((await query('SELECT hits FROM widget_quota'))[0]?.hits !== 1) throw Error('rejection lost quota');
await db.exec(`RESET ROLE; UPDATE widget_quota SET hits=120, minute=date_trunc('minute', now());
  INSERT INTO widget_quota VALUES ('${user}',date_trunc('minute',now()),120) ON CONFLICT DO NOTHING; SET ROLE authenticated;`);
try { await db.exec(`SELECT widget_snapshot('${house}','mine')`); throw Error('quota bypass'); }
catch(e) { if (e.code !== 'PT429') throw e; }
await db.exec(`SELECT set_config('app.consent','no',false)`);
try { await db.exec(`SELECT widget_snapshot('${house}','mine')`); throw Error('consent bypass'); } catch(e) { if(e.message==='consent bypass') throw e; }
console.log('PGlite: migration applied; stale version rejected, title/assignment/household changes revoke opt-in, all-member consent gate, completion retry, revoked caller consent passed');
await db.close();
