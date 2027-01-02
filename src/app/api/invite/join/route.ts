import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createClient as createServiceClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/types/database";
import { rateLimit, getClientIp } from "@/lib/rate-limit";
import { requireConsent } from "@/lib/privacy/consent-server";
import {
  isInviteExpired,
  isLegacyInviteCode,
  isMissingColumnError,
  MAX_HOUSEHOLD_MEMBERS,
} from "@/lib/invite-code";

// 5 requests per minute — brute-force protection on invite code submission.
const limiter = rateLimit({ windowMs: 60_000, max: 5 });

/**
 * POST /api/invite/join
 * Joins the current user to a household using an active, unexpired invite code.
 *
 * Body: { code: string }
 */
export async function POST(request: NextRequest) {
  const rateLimitResult = await limiter.check(getClientIp(request));
  if (!rateLimitResult.success) {
    return NextResponse.json(
      { error: "Too many requests" },
      {
        status: 429,
        headers: { "Retry-After": String(Math.ceil(rateLimitResult.reset / 1000)) },
      }
    );
  }

  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  {
    const consentGuard = await requireConsent(supabase, user);
    if (consentGuard) return consentGuard;
  }

  let body: { code?: string };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const rawCode = body.code?.trim();
  if (!rawCode) {
    return NextResponse.json({ error: "Missing invite code" }, { status: 400 });
  }
  const normalizedCode = rawCode.toUpperCase();

  const { data: joinerProfile, error: joinerError } = await supabase
    .from("profiles")
    .select("id, display_name, household_id")
    .eq("id", user.id)
    .single();

  if (joinerError || !joinerProfile) {
    return NextResponse.json({ error: "Profile not found" }, { status: 404 });
  }

  if (joinerProfile.household_id) {
    return NextResponse.json({ error: "already_in_household" }, { status: 409 });
  }

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!supabaseUrl || !supabaseServiceKey) {
    return NextResponse.json({ error: "Server not configured" }, { status: 500 });
  }

  const serviceClient = createServiceClient<Database>(supabaseUrl, supabaseServiceKey);

  // Find the household by invite code
  let { data: household, error: householdError } = await serviceClient
    .from("households")
    .select("id, name, invite_code, invite_code_expires_at" as "id, name, invite_code")
    .eq("invite_code", normalizedCode)
    .maybeSingle();

  if (householdError && isMissingColumnError(householdError.message)) {
    ({ data: household, error: householdError } = await serviceClient
      .from("households")
      .select("id, name, invite_code")
      .eq("invite_code", normalizedCode)
      .maybeSingle());
  }

  if (householdError || !household) {
    if (isLegacyInviteCode(normalizedCode)) {
      return NextResponse.json({ error: "invite_expired" }, { status: 410 });
    }
    return NextResponse.json({ error: "Invalid invite code" }, { status: 404 });
  }

  const expiresAt =
    (household as unknown as { invite_code_expires_at?: string | null }).invite_code_expires_at ??
    null;
  if (isInviteExpired(expiresAt)) {
    return NextResponse.json({ error: "invite_expired" }, { status: 410 });
  }

  // Check current members (owner lookup + household size cap)
  const { data: members, error: membersError } = await serviceClient
    .from("household_members")
    .select("user_id, role")
    .eq("household_id", household.id);

  if (membersError) {
    return NextResponse.json({ error: "Failed to verify household" }, { status: 500 });
  }

  const memberList = members ?? [];
  const ownerMember = memberList.find((m) => m.role === "owner");
  if (!ownerMember) {
    return NextResponse.json({ error: "Household owner not found" }, { status: 404 });
  }

  const existingMember = memberList.find((m) => m.user_id === user.id);
  if (existingMember?.role === "owner") {
    return NextResponse.json({ error: "cannot_join_own_household" }, { status: 409 });
  }

  if (!existingMember && memberList.length >= MAX_HOUSEHOLD_MEMBERS) {
    return NextResponse.json({ error: "household_full" }, { status: 409 });
  }

  if (!existingMember) {
    const { error: memberError } = await serviceClient
      .from("household_members")
      .insert({
        household_id: household.id,
        user_id: user.id,
        role: "member",
      });

    if (memberError) {
      console.error("[invite/join] Failed to add member:", memberError);
      return NextResponse.json({ error: "Failed to join household" }, { status: 500 });
    }
  }

  const { error: joinerUpdateError } = await serviceClient
    .from("profiles")
    .update({ household_id: household.id })
    .eq("id", user.id);

  if (joinerUpdateError) {
    if (!existingMember) {
      // Re-check profile before rolling back: a concurrent retry may have seen
      // the inserted membership and already completed the profile update.
      const { data: latestProfile, error: latestProfileError } = await serviceClient
        .from("profiles")
        .select("household_id")
        .eq("id", user.id)
        .maybeSingle();

      if (!latestProfileError && latestProfile && latestProfile.household_id === null) {
        await serviceClient
          .from("household_members")
          .delete()
          .eq("household_id", household.id)
          .eq("user_id", user.id);
      }
    }
    console.error("[invite/join] Failed to update joiner profile:", joinerUpdateError);
    return NextResponse.json({ error: "Failed to update profile" }, { status: 500 });
  }

  const { data: ownerProfile } = await serviceClient
    .from("profiles")
    .select("display_name")
    .eq("id", ownerMember.user_id)
    .maybeSingle();

  return NextResponse.json({
    success: true,
    householdId: household.id,
    householdName: household.name,
    partnerId: ownerMember.user_id,
    partnerName: ownerProfile?.display_name ?? null,
  });
}
