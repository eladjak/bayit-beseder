import { describe, it, expect, vi, beforeEach } from "vitest";

const HH_ID = "11111111-1111-4111-8111-111111111111";
const OWNER_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const JOINER_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const CODE = "ABCDEFGHJKMNPQRSTVWXYZ2345";

const state = vi.hoisted(() => ({
  failProfileUpdate: true,
  onProfileUpdate: null as ((vals: { household_id: string }, id: string) => Promise<{ error: { message: string } | null }>) | null,
  members: [] as Array<{ household_id: string; user_id: string; role: string }>,
  profiles: [] as Array<{ id: string; display_name: string; household_id: string | null }>,
}));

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
            eq: async () => ({ data: state.members.slice(), error: null }),
          }),
          insert: async (row: { household_id: string; user_id: string; role: string }) => {
            state.members.push(row);
            return { error: null };
          },
          delete: () => ({
            eq: (_c1: string, hh: string) => ({
              eq: async (_c2: string, uid: string) => {
                state.members = state.members.filter(
                  (m) => !(m.household_id === hh && m.user_id === uid)
                );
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
              single: async () => ({
                data: state.profiles.find((p) => p.id === id) ?? null,
                error: null,
              }),
              maybeSingle: async () => ({
                data: state.profiles.find((p) => p.id === id) ?? null,
                error: null,
              }),
            }),
          }),
          update: (vals: { household_id: string }) => ({
            eq: async (_col: string, id: string) => {
              if (state.onProfileUpdate) {
                return state.onProfileUpdate(vals, id);
              }
              if (state.failProfileUpdate) return { error: { message: "transient db error" } };
              const p = state.profiles.find((x) => x.id === id);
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

vi.mock("next/server", () => ({
  NextResponse: {
    json: (body: unknown, init?: { status?: number; headers?: Record<string, string> }) => ({
      status: init?.status ?? 200,
      headers: new Map(Object.entries(init?.headers ?? {})),
      json: async () => body,
    }),
  },
}));
vi.mock("@/lib/rate-limit", () => ({
  rateLimit: () => ({ check: vi.fn(async () => ({ success: true, reset: 0 })) }),
  getClientIp: () => "127.0.0.1",
}));
vi.mock("@/lib/privacy/consent-server", () => ({
  requireConsent: vi.fn(async () => null),
  getConsentStatus: vi.fn(async () => ({ status: "accepted" })),
}));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => makeClient() }));
vi.mock("@supabase/supabase-js", () => ({ createClient: () => makeClient() }));

describe("Fault 04: POST /api/invite/join recovers instead of permanently locking out second parent", () => {
  beforeEach(() => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = "http://fake.local";
    process.env.SUPABASE_SERVICE_ROLE_KEY = "service-key";
    state.onProfileUpdate = null;
    state.members = [{ household_id: HH_ID, user_id: OWNER_ID, role: "owner" }];
    state.profiles = [
      { id: OWNER_ID, display_name: "דנה", household_id: HH_ID },
      { id: JOINER_ID, display_name: "אורי", household_id: null },
    ];
  });

  it("keeps the membership when the profile update fails, so a retry completes it instead of 409 cannot_join_own_household", async () => {
    const { POST } = await import("@/app/api/invite/join/route");

    // Attempt 1: profile update fails transiently
    state.failProfileUpdate = true;
    const r1 = await POST(
      new Request("http://x/api/invite/join", {
        method: "POST",
        body: JSON.stringify({ code: CODE }),
      }) as never
    );
    expect(r1.status).toBe(500);

    // Attempt 2: DB is healthy again, second parent taps "Join" again
    state.failProfileUpdate = false;
    const r2 = await POST(
      new Request("http://x/api/invite/join", {
        method: "POST",
        body: JSON.stringify({ code: CODE }),
      }) as never
    );
    expect(r2.status).toBe(200);
    expect(state.profiles.find((p) => p.id === JOINER_ID)?.household_id).toBe(HH_ID);
  });

  it("does not delete membership on first request rollback if a concurrent retry already completed joining", async () => {
    const { POST } = await import("@/app/api/invite/join/route");

    let firstUpdateStarted!: () => void;
    const waitFirstUpdate = new Promise<void>((r) => {
      firstUpdateStarted = r;
    });
    let releaseFirstUpdate!: () => void;
    const blockFirstUpdate = new Promise<void>((r) => {
      releaseFirstUpdate = r;
    });

    let callCount = 0;
    state.onProfileUpdate = async (vals, id) => {
      callCount++;
      if (callCount === 1) {
        // First request hangs on profile update, then fails
        firstUpdateStarted();
        await blockFirstUpdate;
        return { error: { message: "timeout on first request" } };
      }
      // Concurrent retry succeeds
      const p = state.profiles.find((x) => x.id === id);
      if (p) p.household_id = vals.household_id;
      return { error: null };
    };

    const req1Promise = POST(
      new Request("http://x/api/invite/join", {
        method: "POST",
        body: JSON.stringify({ code: CODE }),
      }) as never
    );

    await waitFirstUpdate;

    // Retry arrives while req1 is paused on profile update, sees inserted membership, and completes join
    const r2 = await POST(
      new Request("http://x/api/invite/join", {
        method: "POST",
        body: JSON.stringify({ code: CODE }),
      }) as never
    );
    expect(r2.status).toBe(200);

    // Now the first attempt of req1 fails, and its own second try completes
    releaseFirstUpdate();
    const r1 = await req1Promise;
    expect(r1.status).toBe(200);

    // Membership that r2 relied on MUST still exist!
    expect(
      state.members.some((m) => m.household_id === HH_ID && m.user_id === JOINER_ID)
    ).toBe(true);
    expect(state.profiles.find((p) => p.id === JOINER_ID)?.household_id).toBe(HH_ID);
  });
});
