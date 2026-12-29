import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createClient as createServiceClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/types/database";
import { requireConsent } from "@/lib/privacy/consent-server";
import { rateLimit, getClientIp } from "@/lib/rate-limit";
import { rotateHouseholdInviteCode } from "@/lib/invite-code";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const limiter = rateLimit({ windowMs: 60_000, max: 20 });

/**
 * DELETE /api/household/members/[userId]
 *
 * Owner-only server route for removing a member from the caller's household.
 * Uses the service-role client after verifying:
 *  1. Caller is signed in and has current privacy consent.
 *  2. Caller is an `owner` of their household.
 *  3. Target user is a member of THAT SAME household (never another home).
 *  4. Caller is not removing themselves or the last owner of the household.
 *
 * Immediately deletes the `household_members` row, clears `profiles.household_id`,
 * and revokes any active agent tokens created by the removed member in that household.
 */
export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ userId: string }> }
) {
  const rl = await limiter.check(getClientIp(request));
  if (!rl.success) {
    return NextResponse.json(
      { error: "too_many_requests" },
      {
        status: 429,
        headers: { "Retry-After": String(Math.ceil(rl.reset / 1000)) },
      }
    );
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  {
    const consentGuard = await requireConsent(supabase, user);
    if (consentGuard) return consentGuard;
  }

  const { userId: targetUserId } = await context.params;
  if (!targetUserId || !UUID_RE.test(targetUserId)) {
    return NextResponse.json({ error: "invalid_user_id" }, { status: 400 });
  }

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!supabaseUrl || !supabaseServiceKey) {
    return NextResponse.json({ error: "server_not_configured" }, { status: 500 });
  }

  const serviceClient = createServiceClient<Database>(supabaseUrl, supabaseServiceKey);

  // 1. Verify caller is an owner of a household
  const { data: callerMembership, error: callerError } = await serviceClient
    .from("household_members")
    .select("household_id, role")
    .eq("user_id", user.id)
    .maybeSingle();

  if (callerError) {
    console.error("[household/members] Failed to check caller membership:", callerError);
    return NextResponse.json({ error: "membership_check_failed" }, { status: 500 });
  }
  if (!callerMembership || callerMembership.role !== "owner") {
    return NextResponse.json({ error: "only_owner_can_remove" }, { status: 403 });
  }

  const householdId = callerMembership.household_id;

  // 2. Verify target is a member of THAT SAME household
  const { data: targetMembership, error: targetError } = await serviceClient
    .from("household_members")
    .select("user_id, role")
    .eq("household_id", householdId)
    .eq("user_id", targetUserId)
    .maybeSingle();

  if (targetError) {
    console.error("[household/members] Failed to check target membership:", targetError);
    return NextResponse.json({ error: "target_check_failed" }, { status: 500 });
  }
  if (!targetMembership) {
    return NextResponse.json({ error: "member_not_found" }, { status: 404 });
  }

  // 3. Protect the last owner
  if (targetMembership.role === "owner") {
    const { data: owners, error: ownersError } = await serviceClient
      .from("household_members")
      .select("user_id")
      .eq("household_id", householdId)
      .eq("role", "owner");

    if (ownersError) {
      return NextResponse.json({ error: "owner_check_failed" }, { status: 500 });
    }
    if ((owners ?? []).length <= 1) {
      return NextResponse.json({ error: "cannot_remove_last_owner" }, { status: 409 });
    }
  }

  // 4. Disallow self-removal via this route
  if (targetUserId === user.id) {
    return NextResponse.json({ error: "cannot_remove_self" }, { status: 400 });
  }

  // 5. Delete membership and verify a row was actually removed
  const { data: deletedRows, error: deleteError } = await serviceClient
    .from("household_members")
    .delete()
    .eq("household_id", householdId)
    .eq("user_id", targetUserId)
    .select("user_id");

  if (deleteError) {
    console.error("[household/members] Failed to delete membership:", deleteError);
    return NextResponse.json({ error: "remove_failed" }, { status: 500 });
  }
  if (!deletedRows || deletedRows.length === 0) {
    return NextResponse.json({ error: "member_not_found" }, { status: 404 });
  }

  // 6. Clear target's profile household_id (scoped to this household so we never clobber another home)
  const { error: profileError } = await serviceClient
    .from("profiles")
    .update({ household_id: null })
    .eq("id", targetUserId)
    .eq("household_id", householdId);

  if (profileError) {
    console.error("[household/members] Failed to clear profile household_id:", profileError);
    return NextResponse.json({ error: "profile_clear_failed" }, { status: 500 });
  }

  // 7. Revoke any active agent tokens created by the removed member in this household
  const { error: tokenRevokeError } = await serviceClient
    .from("household_agent_tokens")
    .update({ revoked_at: new Date().toISOString() })
    .eq("household_id", householdId)
    .eq("created_by", targetUserId)
    .is("revoked_at", null);

  if (tokenRevokeError) {
    // Non-fatal if table/column is absent on an unmigrated DB; log otherwise.
    console.warn("[household/members] Agent token revoke warning:", tokenRevokeError.message);
  }

  // 8. Rotate household invite code so the removed member cannot rejoin via an old link
  const { error: rotateError } = await rotateHouseholdInviteCode(serviceClient, householdId);
  if (rotateError) {
    console.warn("[household/members] Invite code rotation warning:", rotateError.message);
  }

  return NextResponse.json({
    removed: true,
    userId: targetUserId,
    inviteRotated: !rotateError,
  });
}
