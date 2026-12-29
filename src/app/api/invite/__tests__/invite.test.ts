import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import { createFakeDb, createFakeSupabase, type FakeDb } from "@/lib/agent/__tests__/fake-supabase";

vi.mock("@/lib/privacy/consent-server", async (orig) => ({
  ...(await orig<typeof import("@/lib/privacy/consent-server")>()),
  requireConsent: async () => null,
}));

const HH_A = "11111111-1111-4111-8111-111111111111";
const OWNER = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const MEMBER = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const NEW_USER = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const VALID_CODE = "ABCDEFGHJKMNPQRSTVWXYZ2345";

const session = { user: null as { id: string } | null };
let db: FakeDb;

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => {
    const fake = createFakeSupabase(db);
    return {
      ...fake,
      auth: { getUser: async () => ({ data: { user: session.user } }) },
    };
  },
}));

vi.mock("@supabase/supabase-js", () => ({
  createClient: () => createFakeSupabase(db),
}));

beforeEach(() => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = "http://fake.local";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "service-key";
  delete process.env.UPSTASH_REDIS_REST_URL;
  delete process.env.UPSTASH_REDIS_REST_TOKEN;
  session.user = { id: OWNER };
  db = createFakeDb({
    households: [
      {
        id: HH_A,
        name: "הבית של דנה",
        invite_code: VALID_CODE,
        invite_code_expires_at: new Date(Date.now() + 7 * 86400_000).toISOString(),
      },
    ],
    household_members: [
      { household_id: HH_A, user_id: OWNER, role: "owner" },
      { household_id: HH_A, user_id: MEMBER, role: "member" },
    ],
    profiles: [
      { id: OWNER, household_id: HH_A, display_name: "דנה כהן" },
      { id: MEMBER, household_id: HH_A, display_name: "אורי לוי" },
      { id: NEW_USER, household_id: null, display_name: "נועה" },
    ],
  });
}, 15_000);

describe("Faults 2 & 3: invite lookup, entropy, rotation, and expiry", () => {
  it("GET /api/invite is rate-limited and returns only minimal home info (no householdId, first name only)", async () => {
    const { GET } = await import("../route");
    const ip = "198.51.100.42";
    const first = await GET(
      new NextRequest(`http://localhost/api/invite?code=${VALID_CODE}`, {
        headers: { "x-forwarded-for": ip },
      })
    );
    expect(first.status).toBe(200);
    const body = await first.json();
    expect(body.valid).toBe(true);
    expect(body.householdName).toBe("הבית של דנה");
    expect(body.inviterFirstName).toBe("דנה");
    expect(body.householdId).toBeUndefined();
    expect(body.ownerName).toBeUndefined();

    // Burst from same IP eventually triggers 429
    let hit429 = false;
    for (let i = 0; i < 20; i++) {
      const r = await GET(
        new NextRequest(`http://localhost/api/invite?code=${VALID_CODE}`, {
          headers: { "x-forwarded-for": ip },
        })
      );
      if (r.status === 429) {
        hit429 = true;
        expect(r.headers.get("retry-after")).toBeTruthy();
        break;
      }
    }
    expect(hit429).toBe(true);
  }, 15_000);

  it("POST /api/invite creates codes with at least 128 bits of entropy (>= 26 base32 chars)", async () => {
    const { POST } = await import("../route");
    session.user = { id: NEW_USER };
    const res = await POST(
      new NextRequest("http://localhost/api/invite", {
        method: "POST",
        headers: { "x-forwarded-for": "198.51.100.43" },
      })
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.inviteCode.length).toBeGreaterThanOrEqual(26);
    expect(body.inviteCode).toMatch(/^[A-Z2-9]{26,}$/);
  }, 15_000);

  it("GET /api/invite returns 410 for expired codes and replaced legacy 8-hex codes", async () => {
    const { GET } = await import("../route");
    db.tables.households[0].invite_code_expires_at = new Date(Date.now() - 60_000).toISOString();
    const expired = await GET(
      new NextRequest(`http://localhost/api/invite?code=${VALID_CODE}`, {
        headers: { "x-forwarded-for": "198.51.100.44" },
      })
    );
    expect(expired.status).toBe(410);
    const expBody = await expired.json();
    expect(expBody.reason).toBe("expired");

    const legacy = await GET(
      new NextRequest("http://localhost/api/invite?code=DEADBEEF", {
        headers: { "x-forwarded-for": "198.51.100.45" },
      })
    );
    expect(legacy.status).toBe(410);
    const legBody = await legacy.json();
    expect(legBody.reason).toBe("replaced_or_expired");
  }, 15_000);

  it("POST /api/invite/rotate replaces code for owners and rejects non-owners", async () => {
    const { POST: rotatePOST } = await import("../rotate/route");
    session.user = { id: MEMBER };
    const forbidden = await rotatePOST(
      new NextRequest("http://localhost/api/invite/rotate", {
        method: "POST",
        headers: { "x-forwarded-for": "198.51.100.46" },
      })
    );
    expect(forbidden.status).toBe(403);

    session.user = { id: OWNER };
    const ok = await rotatePOST(
      new NextRequest("http://localhost/api/invite/rotate", {
        method: "POST",
        headers: { "x-forwarded-for": "198.51.100.47" },
      })
    );
    expect(ok.status).toBe(200);
    const body = await ok.json();
    expect(body.inviteCode).not.toBe(VALID_CODE);
    expect(body.inviteCode.length).toBeGreaterThanOrEqual(26);
    expect(db.tables.households[0].invite_code).toBe(body.inviteCode);
  }, 15_000);

  it("removing a member rotates the household invite code automatically", async () => {
    const { DELETE } = await import("../../household/members/[userId]/route");
    session.user = { id: OWNER };
    const res = await DELETE(
      new NextRequest(`http://localhost/api/household/members/${MEMBER}`, {
        method: "DELETE",
        headers: { "x-forwarded-for": "198.51.100.48" },
      }),
      { params: Promise.resolve({ userId: MEMBER }) }
    );
    expect(res.status).toBe(200);
    expect(db.tables.households[0].invite_code).not.toBe(VALID_CODE);
    expect(String(db.tables.households[0].invite_code).length).toBeGreaterThanOrEqual(26);
  }, 15_000);

  it("POST /api/invite/join rejects expired codes with 410", async () => {
    const { POST: joinPOST } = await import("../join/route");
    db.tables.households[0].invite_code_expires_at = new Date(Date.now() - 60_000).toISOString();
    session.user = { id: NEW_USER };
    const res = await joinPOST(
      new NextRequest("http://localhost/api/invite/join", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-forwarded-for": "198.51.100.49",
        },
        body: JSON.stringify({ code: VALID_CODE }),
      })
    );
    expect(res.status).toBe(410);
  }, 15_000);
});
