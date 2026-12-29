import { describe, it, expect } from "vitest";
import { createHash } from "node:crypto";
import { resolveHouseholdForToken } from "@/lib/agent/tokens";
import { createFakeDb, createFakeSupabase } from "./fake-supabase";

const HH_A = "11111111-1111-4111-8111-111111111111";
const HH_B = "22222222-2222-4222-8222-222222222222";
const MEMBER_A = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const RAW = "bbs_agent_" + "f".repeat(64);
const HASH = createHash("sha256").update(RAW).digest("hex");

describe("agent token stops when its creator is no longer a member", () => {
  it("resolves while creator is a member and stops immediately once creator leaves that household", async () => {
    const db = createFakeDb({
      household_agent_tokens: [
        {
          id: "tok-a",
          household_id: HH_A,
          token_hash: HASH,
          label: "ex-member-token",
          scopes: ["read", "write"],
          created_by: MEMBER_A,
          is_agent: false,
          agent_name: null,
          revoked_at: null,
        },
      ],
      household_members: [{ household_id: HH_A, user_id: MEMBER_A, role: "member" }],
    });
    const client = createFakeSupabase(db) as unknown as Parameters<typeof resolveHouseholdForToken>[0];

    const whileMember = await resolveHouseholdForToken(client, RAW);
    expect(whileMember.status).toBe("ok");

    // Creator is removed from HH_A (token row itself was not even revoked yet)
    db.tables.household_members = [{ household_id: HH_B, user_id: MEMBER_A, role: "owner" }];

    const afterRemoval = await resolveHouseholdForToken(client, RAW);
    expect(afterRemoval).toEqual({ status: "not_found" });
  });
});
