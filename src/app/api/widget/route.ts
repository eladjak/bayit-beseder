import { getConsentStatus } from '@/lib/privacy/consent-server';
import { createClient } from '@supabase/supabase-js';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getClientIp, rateLimit } from '@/lib/rate-limit';

// A widget uses a user's Supabase access token, never a service-role credential.
const uuid = z.string().uuid();
const requestSchema = z.union([
  z.object({ list: z.literal(true) }).strict(),
  z.object({ householdId: uuid, visibility: z.literal(true) }).strict(),
  z.object({ householdId: uuid, taskId: uuid, visible: z.boolean(), version: z.string().regex(/^\d+$/).optional() }).strict().refine(value => !value.visible || value.version !== undefined),
  z.object({ householdId: uuid, mode: z.enum(['mine', 'count']), action: z.object({
    id: uuid, taskId: uuid, due: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    version: z.string().regex(/^\d+$/), day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  }).strict().optional() }).strict(),
]);
const headers = { 'Cache-Control': 'no-store, private', 'Vary': 'Authorization' };
const reply = (value: unknown, status = 200, extraHeaders: Record<string, string> = {}) => NextResponse.json(value, { status, headers: { ...headers, ...extraHeaders } });
const ipLimiter = rateLimit({ windowMs: 60_000, max: 60 });
const userLimiter = rateLimit({ windowMs: 60_000, max: 60 });
async function limit(limiter: typeof ipLimiter, key: string) {
  try {
    const result = await limiter.check(key);
    return result.success ? null : reply({ error: 'rate limited' }, 429, { 'Retry-After': String(Math.max(1, Math.ceil(result.reset / 1000))) });
  } catch {
    return reply({ error: 'unavailable' }, 503);
  }
}


// Only public client configuration may leave the server. Never expose secret keys.
function publicConfig() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? '';
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? '';
  const project = /^https:\/\/([a-z0-9]{20})\.supabase\.co$/.exec(url);
  let validKey = /^sb_publishable_[A-Za-z0-9_-]+$/.test(key);
  if (!validKey && project && /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(key)) {
    try {
      const payload = JSON.parse(Buffer.from(key.split('.')[1], 'base64url').toString('utf8'));
      validKey = payload.role === 'anon' && payload.ref === project[1];
    } catch { validKey = false; }
  }
  return project && validKey ? { url, key } : null;
}

function rpcFailure(code: string, status: number) {
  if (status === 403) return reply({ error: 'forbidden' }, 403);
  if (status === 409) return reply({ error: 'conflict' }, 409);
  if (status === 429 || code === 'PT429') return reply({ error: 'rate limited' }, 429, { 'Retry-After': '60' });
  if (code === '42501') return reply({ error: 'forbidden' }, 403);
  if (code === 'P0001') return reply({ error: 'conflict' }, 409);
  return reply({ error: 'unavailable' }, 503);
}

export async function GET(request: Request) {
  const blocked = await limit(ipLimiter, `widget:ip:${getClientIp(request)}`);
  if (blocked) return blocked;
  const config = publicConfig();
  return config ? reply(config) : reply({ error: 'unavailable' }, 503);
}

export async function POST(request: Request) {
  try {
    const blocked = await limit(ipLimiter, `widget:ip:${getClientIp(request)}`);
    if (blocked) return blocked;
    const match = /^Bearer ([^\s]+)$/i.exec(request.headers.get('authorization') ?? '');
    if (!match) return reply({ error: 'unauthorized' }, 401);
    const config = publicConfig();
    if (!config) return reply({ error: 'unavailable' }, 503);
    const { url, key } = config;
    const db = createClient(url, key, { global: { headers: { Authorization: `Bearer ${match[1]}` } }, auth: { persistSession: false, autoRefreshToken: false } });
    const { data: auth, error: authError } = await db.auth.getUser(match[1]);
    if (authError || !auth.user?.id) return reply({ error: 'unauthorized' }, 401);
    const userBlocked = await limit(userLimiter, `widget:user:${auth.user.id}`);
    if (userBlocked) return userBlocked;
    const body = requestSchema.safeParse(await request.json().catch(() => null));
    if (!body.success) return reply({ error: 'invalid request' }, 400);
    const consent = await getConsentStatus(db, auth.user.id);
    if (consent === 'unavailable') return reply({ error: 'consent_unavailable' }, 503);
    if (consent !== 'accepted') return reply({ error: 'consent_required' }, 403);
    if ('list' in body.data) {
      const { data, error, status } = await db.rpc('widget_households');
      return error || status >= 400 ? rpcFailure(error?.code ?? '', status) : reply({ households: data });
    }
    if ('visibility' in body.data || 'visible' in body.data) {
      const args = 'visibility' in body.data
        ? { p_household: body.data.householdId }
        : { p_household: body.data.householdId, p_task: body.data.taskId, p_visible: body.data.visible, p_version: body.data.version ?? null };
      const { data, error, status } = await db.rpc('visibility' in body.data ? 'widget_choices' : 'widget_set_visibility', args);
      if (error || status >= 400) return rpcFailure(error?.code ?? '', status);
      return reply('visibility' in body.data ? { choices: data } : { ok: true });
    }
    const { householdId, mode, action } = body.data;
    if (action && mode !== 'mine') return reply({ error: 'forbidden' }, 403);
    if (action) {
      const { error, status } = await db.rpc('widget_complete', { p_household: householdId, p_action: action.id, p_task: action.taskId, p_due: action.due, p_version: action.version, p_day: action.day });
      if (error || status >= 400) return rpcFailure(error?.code ?? '', status);
    }
    const { data, error, status } = await db.rpc('widget_snapshot', { p_household: householdId, p_mode: mode });
    if (error || status >= 400) return rpcFailure(error?.code ?? '', status);
    return reply(data);
  } catch {
    return reply({ error: 'unavailable' }, 503);
  }
}
