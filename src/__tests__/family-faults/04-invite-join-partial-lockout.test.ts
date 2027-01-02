import { describe, it, expect, mock, beforeEach } from "vitest";

mock.module("next/server", () => ({
  NextResponse: {
    json: (body: unknown, init?: { status?: number; headers?: Record<string, string> }) => ({
      status: init?.status ?? 200,
      headers: new Map(Object.entries(init?.headers ?? {})),
      json: async () => body,
    }),
  },
}));
mock.module("@/lib/rate-limit", () => ({
  rateLimit: () => ({ check: async () => ({ success: true, reset: 0 }) }),
  getClientIp: () => "127.0.0.1",
}));
mock.module("@/lib/privacy/consent-server", () => ({
  requireConsent: async () => null, getConsentStatus: async () => ({ status: "accepted" }),
}));

const HH_ID = "11111111-1111-4111-8111-111111111111";
const OWNER_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const JOINER_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const CODE = "ABCDEFGHJKMNPQRSTVWXYZ2345";

let failProfileUpdate = true;
let members: Array<{ household_id: string; user_id: string; role: string }> = [];
let profiles: Array<{ id: string; display_name: string; household_id: string | null }> = [];

function makeClient() {
  return {
    auth: { getUser: async () => ({ data: { user: { id: JOINER_ID } } }) },
    from: (table: string) => {
      if (table === "households") {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({
                data: { id: HH_ID, name: "משפחת כהן", invite_code: CODE, invite_code_expires_at: null },
                error: null,
              }),
            }),
          }),
        };
      }
      if (table === "household_members") {
        return {
          select: () => ({
            eq: async () => ({ data: members.slice(), error: null }),
          }),
          insert: async (row: { household_id: string; user_id: string; role: string }) => {
            members.push(row);
            return { error: null };
          },
          delete: () => ({
            eq: (_c1: string, hh: string) => ({
              eq: async (_c2: string, uid: string) => {
                members = members.filter((m) => !(m.household_id === hh && m.user_id === uid));
                return { error: null };
              },
            }),
          }),
        };
      }
      if (table === "profiles") {
        return {
          select: () => ({
            eq: (_col: string, id: string) => ({
              single: async () => ({ data: profiles.find((p) => p.id === id) ?? null, error: null }),
              maybeSingle: async () => ({ data: profiles.find((p) => p.id === id) ?? null, error: null }),
            }),
          }),
          update: (vals: { household_id: string }) => ({
            eq: async (_col: string, id: string) => {
              if (failProfileUpdate) return { error: { message: "transient db error" } };
              const p = profiles.find((x) => x.id === id);
              if (p) p.household_id = vals.household_id;
              return { error: null };
            },
          }),
        };
      }
      throw new Error("unexpected table " + table);
    },
  };
}

mock.module("@/lib/supabase/server", () => ({ createClient: async () => makeClient() }));
mock.module("@supabase/supabase-js", () => ({ createClient: () => makeClient() }));

describe("Fault 04: POST /api/invite/join recovers instead of permanently locking out second parent", () => {
  beforeEach(() => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = "http://fake.local";
    process.env.SUPABASE_SERVICE_ROLE_KEY = "service-key";
    members = [{ household_id: HH_ID, user_id: OWNER_ID, role: "owner" }];
    profiles = [
      { id: OWNER_ID, display_name: "דנה", household_id: HH_ID },
      { id: JOINER_ID, display_name: "אורי", household_id: null },
    ];
  });

  it("rolls back member insert on profile update failure so retry succeeds instead of 409 cannot_join_own_household", async () => {
    const { POST } = await import("@/app/api/invite/join/route");

    // Attempt 1: profile update fails transiently
    failProfileUpdate = true;
    const r1 = await POST(
      new Request("http://x/api/invite/join", {
        method: "POST",
        body: JSON.stringify({ code: CODE }),
      }) as never
    );
    expect(r1.status).toBe(500);

    // Attempt 2: DB is healthy again, second parent taps "Join" again
    failProfileUpdate = false;
    const r2 = await POST(
      new Request("http://x/api/invite/join", {
        method: "POST",
        body: JSON.stringify({ code: CODE }),
      }) as never
    );
    expect(r2.status).toBe(200);
    expect(profiles.find((p) => p.id === JOINER_ID)?.household_id).toBe(HH_ID);
  });
});
