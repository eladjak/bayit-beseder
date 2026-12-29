import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { NextRequest } from "next/server";
import { createFakeDb, createFakeSupabase, type FakeDb } from "@/lib/agent/__tests__/fake-supabase";

vi.mock("@/lib/privacy/consent-server", async (orig) => ({
  ...(await orig<typeof import("@/lib/privacy/consent-server")>()),
  requireConsent: async () => null,
}));

const HH_A = "11111111-1111-4111-8111-111111111111";
const HH_B = "22222222-2222-4222-8222-222222222222";
const OWNER_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const MEMBER_A = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const OWNER_B = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

const session = { user: null as { id: string } | null };
let db: FakeDb;

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: session.user } }) },
  }),
}));

vi.mock("@supabase/supabase-js", () => ({
  createClient: () => createFakeSupabase(db),
}));

beforeEach(() => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = "http://fake.local";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "service-key";
  session.user = { id: OWNER_A };
  db = createFakeDb({
    households: [
      { id: HH_A, name: "הבית של א", invite_code: "AABBCCDD" },
      { id: HH_B, name: "הבית של ב", invite_code: "11223344" },
    ],
    household_members: [
      { household_id: HH_A, user_id: OWNER_A, role: "owner" },
      { household_id: HH_A, user_id: MEMBER_A, role: "member" },
      { household_id: HH_B, user_id: OWNER_B, role: "owner" },
    ],
    profiles: [
      { id: OWNER_A, household_id: HH_A, display_name: "אלעד" },
      { id: MEMBER_A, household_id: HH_A, display_name: "שותף" },
      { id: OWNER_B, household_id: HH_B, display_name: "אחר" },
    ],
    household_agent_tokens: [
      { id: "tok-1", household_id: HH_A, created_by: MEMBER_A, revoked_at: null, token_hash: "h1" },
      { id: "tok-2", household_id: HH_A, created_by: OWNER_A, revoked_at: null, token_hash: "h2" },
    ],
  });
}, 15_000);

describe("member removal", () => {
  it("members-section uses the server DELETE route instead of direct browser delete", () => {
    const src = readFileSync(
      join(process.cwd(), "src/components/settings/members-section.tsx"),
      "utf8"
    );
    expect(src).not.toMatch(/\.from\(["']household_members["']\)\s*\.delete\(/);
    expect(src).toMatch(/\/api\/household\/members\//);
  }, 15_000);

  it("server route removes member of same household, clears profile, revokes tokens, and blocks unauthorized removals", async () => {
    const mod = await import("../[userId]/route");
    const callDelete = (targetId: string) =>
      mod.DELETE(
        new NextRequest(`http://localhost/api/household/members/${targetId}`, { method: "DELETE" }),
        { params: Promise.resolve({ userId: targetId }) }
      );

    // 1. Unauthenticated -> 401
    session.user = null;
    expect((await callDelete(MEMBER_A)).status).toBe(401);

    // 2. Non-owner member -> 403
    session.user = { id: MEMBER_A };
    expect((await callDelete(OWNER_A)).status).toBe(403);

    // 3. Owner cannot remove member of another household -> 404, untouched
    session.user = { id: OWNER_A };
    expect((await callDelete(OWNER_B)).status).toBe(404);
    expect(db.tables.household_members.some((m) => m.user_id === OWNER_B)).toBe(true);

    // 4. Cannot remove self / last owner -> 400 or 409, untouched
    const selfRes = await callDelete(OWNER_A);
    expect([400, 409]).toContain(selfRes.status);
    expect(db.tables.household_members.some((m) => m.user_id === OWNER_A)).toBe(true);

    // 5. Owner removes member of THAT household -> 200, membership deleted, profile cleared, tokens revoked
    const okRes = await callDelete(MEMBER_A);
    expect(okRes.status).toBe(200);
    const body = await okRes.json();
    expect(body.removed).toBe(true);

    expect(db.tables.household_members.some((m) => m.user_id === MEMBER_A)).toBe(false);
    const removedProfile = db.tables.profiles.find((p) => p.id === MEMBER_A);
    expect(removedProfile?.household_id).toBeNull();
    const memberTok = db.tables.household_agent_tokens.find((t) => t.id === "tok-1");
    expect(memberTok?.revoked_at).not.toBeNull();
    const ownerTok = db.tables.household_agent_tokens.find((t) => t.id === "tok-2");
    expect(ownerTok?.revoked_at).toBeNull();
  }, 15_000);
});
