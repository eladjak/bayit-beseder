// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

const checks = vi.hoisted(() => ({ ip: vi.fn(), user: vi.fn(), next: 0 }));
vi.mock('@/lib/rate-limit', () => ({ getClientIp: () => 'test-ip', rateLimit: () => ({ check: checks.next++ === 0 ? checks.ip : checks.user }) }));
const consent = vi.hoisted(() => vi.fn());
vi.mock('@/lib/privacy/consent-server', () => ({ getConsentStatus: consent }));
const rpc = vi.fn();
const getUser = vi.fn();
vi.mock('@supabase/supabase-js', () => ({ createClient: () => ({ auth: { getUser }, rpc }) }));
import { GET, POST } from '../route';
const house = '00000000-0000-4000-8000-000000000001';
function req(body: unknown, token = 'token') {
  return new Request('http://localhost/api/widget', { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify(body) });
}
beforeEach(() => {
  vi.resetAllMocks();
  consent.mockResolvedValue('accepted');
  checks.ip.mockResolvedValue({ success: true });
  checks.user.mockResolvedValue({ success: true });
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://abcdefghijklmnopqrst.supabase.co';
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'sb_publishable_public';
  getUser.mockResolvedValue({ data: { user: { id: house } }, error: null });
  rpc.mockImplementation(async (name: string) => name === 'widget_households' ? { data: [{ id: house, name: 'בית' }] } : { data: { count: 0, tasks: [] } });
});
describe('widget API', () => {
  it('limits requests before authentication and applies no-store to 429', async () => {
    checks.ip.mockResolvedValue({ success: false, reset: 1500 });
    for (const response of [await GET(new Request('http://localhost/api/widget')), await POST(req({ list: true }))]) {
      expect(response.status).toBe(429);
      expect(response.headers.get('retry-after')).toBe('2');
      expect(response.headers.get('cache-control')).toContain('no-store');
    }
    expect(getUser).not.toHaveBeenCalled();
  });
  it('limits authenticated users before RPC and fails closed on limiter errors', async () => {
    checks.user.mockResolvedValue({ success: false, reset: 1000 });
    expect((await POST(req({ list: true }))).status).toBe(429);
    expect(checks.user).toHaveBeenCalledWith(`widget:user:${house}`);
    expect(rpc).not.toHaveBeenCalled();
    checks.ip.mockRejectedValue(new Error('limiter failed'));
    expect((await POST(req({ list: true }))).status).toBe(503);
  });
  it('rejects unsafe configuration on POST before creating a client', async () => {
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'sb_secret_do_not_disclose';
    const response = await POST(req({ list: true }));
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: 'unavailable' });
    expect(getUser).not.toHaveBeenCalled();
  });
  it('rejects invalid access tokens', async () => {
    getUser.mockResolvedValue({ data: { user: null }, error: {} });
    const response = await POST(req({ list: true }));
    expect(response.status).toBe(401); expect(rpc).not.toHaveBeenCalled();
  });
  it('fails closed without current consent', async () => {
    consent.mockResolvedValueOnce('unavailable').mockResolvedValueOnce('needed');
    expect((await POST(req({ list: true }))).status).toBe(503);
    expect((await POST(req({ list: true }))).status).toBe(403);
  });
  it('lists only RPC-returned households with no-store', async () => {
    const response = await POST(req({ list: true }));
    expect(await response.json()).toEqual({ households: [{ id: house, name: 'בית' }] });
    expect(response.headers.get('cache-control')).toContain('no-store');
  });
  it('routes visibility controls through the authorization-enforcing RPCs', async () => {
    await POST(req({ householdId: house, visibility: true }));
    expect(rpc).toHaveBeenCalledWith('widget_choices', { p_household: house });
    expect((await POST(req({ householdId: house, taskId: house, visible: true }))).status).toBe(400);
    await POST(req({ householdId: house, taskId: house, visible: true, version: '123' }));
    expect(rpc).toHaveBeenCalledWith('widget_set_visibility', { p_household: house, p_task: house, p_visible: true, p_version: '123' });
    await POST(req({ householdId: house, taskId: house, visible: false }));
    expect(rpc).toHaveBeenCalledWith('widget_set_visibility', { p_household: house, p_task: house, p_visible: false, p_version: null });
  });
  it('honors PostgREST HTTP status even when a scalar error body is null', async () => {
    for (const status of [403, 409, 429]) {
      rpc.mockResolvedValue({ data: null, error: null, status });
      expect((await POST(req({ householdId: house, mode: 'mine' }))).status).toBe(status);
      expect((await POST(req({ householdId: house, taskId: house, visible: false }))).status).toBe(status);
    }
  });
  it('maps database authorization and conflict failures', async () => {
    rpc.mockResolvedValue({ error: { code: '42501' } });
    expect((await POST(req({ householdId: house, mode: 'mine' }))).status).toBe(403);
    rpc.mockResolvedValue({ error: { code: 'P0001' } });
    const action = { id: house, taskId: house, due: '2026-12-21', day: '2026-12-21', version: '123' };
    expect((await POST(req({ householdId: house, mode: 'mine', action }))).status).toBe(409);
    expect((await POST(req({ householdId: house, mode: 'count', action }))).status).toBe(403);
  });
});

describe('public sign-in configuration', () => {
  const ref = 'abcdefghijklmnopqrst';
  const jwt = (role: string, project = ref) => `eyJhbGciOiJIUzI1NiJ9.${Buffer.from(JSON.stringify({ role, ref: project })).toString('base64url')}.signature`;
  it('returns a matching anon key and disables caching', async () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = `https://${ref}.supabase.co`;
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = jwt('anon');
    const response = await GET(new Request('http://localhost/api/widget'));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ url: `https://${ref}.supabase.co`, key: jwt('anon') });
    expect(response.headers.get('cache-control')).toContain('no-store');
  });
  it('accepts a publishable key', async () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = `https://${ref}.supabase.co`;
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'sb_publishable_public_test-123';
    expect((await GET(new Request('http://localhost/api/widget'))).status).toBe(200);
  });
  it('fails closed without leaking misconfigured credentials', async () => {
    const bad = [
      [`https://${ref}.supabase.co`, jwt('service_role')],
      [`https://${ref}.supabase.co`, jwt('anon', 'zyxwvutsrqponmlkjihg')],
      [`https://${ref}.supabase.co`, 'sb_secret_do_not_disclose'],
      [`https://${ref}.supabase.co`, 'a.not-json.c'],
      [`https://${ref}.supabase.co.evil.example`, jwt('anon')],
      [`https://${ref}.supabase.co/path`, jwt('anon')],
      [`http://${ref}.supabase.co`, jwt('anon')],
    ];
    for (const [url, key] of bad) {
      process.env.NEXT_PUBLIC_SUPABASE_URL = url;
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = key;
      const response = await GET(new Request('http://localhost/api/widget'));
      expect(response.status).toBe(503);
      expect(await response.json()).toEqual({ error: 'unavailable' });
    }
  });
});
