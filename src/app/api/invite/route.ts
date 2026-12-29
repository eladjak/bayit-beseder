import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createClient as createServiceClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/types/database";
import { rateLimit, getClientIp } from "@/lib/rate-limit";
import { requireConsent } from "@/lib/privacy/consent-server";
import {
  extractFirstName,
  generateInviteCode,
  isInviteExpired,
  isLegacyInviteCode,
  isMissingColumnError,
  nextInviteExpiryIso,
  rotateHouseholdInviteCode,
} from "@/lib/invite-code";

// 10 requests per minute for household creation / retrieval.
const postLimiter = rateLimit({ windowMs: 60_000, max: 10 });

// Strict unauthenticated lookup limits: 10/min per IP + 120/min globally.
const getIpLimiter = rateLimit({ windowMs: 60_000, max: 10 });
const getGlobalLimiter = rateLimit({ windowMs: 60_000, max: 120 });

/**
 * POST /api/invite
 * Creates or retrieves the household for the current user.
 * Returns a 128-bit unguessable invite code and a shareable link.
 */
export async function POST(request: NextRequest) {
  const rateLimitResult = await postLimiter.check(getClientIp(request));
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

  const { data: profile, error: profileError } = await supabase
    .from("profiles")
    .select("id, display_name, household_id")
    .eq("id", user.id)
    .single();

  if (profileError || !profile) {
    return NextResponse.json({ error: "Profile not found" }, { status: 404 });
  }

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!supabaseUrl || !supabaseServiceKey) {
    return NextResponse.json({ error: "Server not configured" }, { status: 500 });
  }
  const serviceClient = createServiceClient<Database>(supabaseUrl, supabaseServiceKey);

  // If the user already has a household, return its invite code (rotating if expired)
  if (profile.household_id) {
    let { data: household, error: householdError } = await serviceClient
      .from("households")
      .select("id, name, invite_code, invite_code_expires_at" as "id, name, invite_code")
      .eq("id", profile.household_id)
      .single();

    if (householdError && isMissingColumnError(householdError.message)) {
      ({ data: household, error: householdError } = await serviceClient
        .from("households")
        .select("id, name, invite_code")
        .eq("id", profile.household_id)
        .single());
    }

    if (householdError || !household) {
      return NextResponse.json({ error: "Household not found" }, { status: 404 });
    }

    let activeCode = household.invite_code;
    let expiresAt =
      (household as unknown as { invite_code_expires_at?: string | null }).invite_code_expires_at ??
      null;

    if (isInviteExpired(expiresAt)) {
      const rotated = await rotateHouseholdInviteCode(serviceClient, household.id);
      if (!rotated.error) {
        activeCode = rotated.inviteCode;
        expiresAt = rotated.expiresAt;
      }
    }

    const baseUrl = process.env.NEXT_PUBLIC_APP_URL ?? "https://www.bayitbeseder.com";
    return NextResponse.json({
      inviteCode: activeCode,
      link: `${baseUrl}/invite/${activeCode}`,
      householdId: household.id,
      householdName: household.name,
      expiresAt,
    });
  }

  // Create a new household for the user with a 128-bit invite code
  const inviteCode = generateInviteCode();
  const now = new Date();
  const expiresAt = nextInviteExpiryIso(now);
  const householdName = `הבית של ${profile.display_name ?? "משתמש"}`;

  let { data: newHousehold, error: createError } = await serviceClient
    .from("households")
    .insert({
      name: householdName,
      invite_code: inviteCode,
      invite_code_rotated_at: now.toISOString(),
      invite_code_expires_at: expiresAt,
    } as never)
    .select("id, name, invite_code")
    .single();

  if (createError && isMissingColumnError(createError.message)) {
    ({ data: newHousehold, error: createError } = await serviceClient
      .from("households")
      .insert({
        name: householdName,
        invite_code: inviteCode,
      })
      .select("id, name, invite_code")
      .single());
  }

  if (createError || !newHousehold) {
    console.error("[invite] Failed to create household:", createError);
    return NextResponse.json({ error: "Failed to create household" }, { status: 500 });
  }

  const { error: memberError } = await serviceClient
    .from("household_members")
    .insert({
      household_id: newHousehold.id,
      user_id: user.id,
      role: "owner",
    });

  if (memberError) {
    console.error("[invite] Failed to add household member:", memberError);
  }

  const { error: updateError } = await serviceClient
    .from("profiles")
    .update({ household_id: newHousehold.id })
    .eq("id", user.id);

  if (updateError) {
    console.error("[invite] Failed to update profile household:", updateError);
    return NextResponse.json({ error: "Failed to link household to profile" }, { status: 500 });
  }

  const baseUrl = process.env.NEXT_PUBLIC_APP_URL ?? "https://www.bayitbeseder.com";
  return NextResponse.json({
    inviteCode: newHousehold.invite_code,
    link: `${baseUrl}/invite/${newHousehold.invite_code}`,
    householdId: newHousehold.id,
    householdName: newHousehold.name,
    expiresAt,
  });
}

/**
 * GET /api/invite?code=XXXXXXXX
 * Unauthenticated invite validation: strictly rate-limited per IP and globally,
 * and returns ONLY what the invited person needs to recognise the home
 * (household name + inviter's first name; never householdId or full name).
 */
export async function GET(request: NextRequest) {
  const ip = getClientIp(request);
  const ipRl = await getIpLimiter.check(`invite-get:${ip}`);
  if (!ipRl.success) {
    return NextResponse.json(
      { error: "Too many requests" },
      {
        status: 429,
        headers: { "Retry-After": String(Math.ceil(ipRl.reset / 1000)) },
      }
    );
  }
  const globalRl = await getGlobalLimiter.check("global:invite-lookup");
  if (!globalRl.success) {
    return NextResponse.json(
      { error: "Too many requests" },
      {
        status: 429,
        headers: { "Retry-After": String(Math.ceil(globalRl.reset / 1000)) },
      }
    );
  }

  const { searchParams } = new URL(request.url);
  const rawCode = searchParams.get("code")?.trim();

  if (!rawCode) {
    return NextResponse.json({ error: "Missing code parameter" }, { status: 400 });
  }
  const normalizedCode = rawCode.toUpperCase();

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!supabaseUrl || !supabaseServiceKey) {
    return NextResponse.json({ error: "Server not configured" }, { status: 500 });
  }

  const supabase = createServiceClient<Database>(supabaseUrl, supabaseServiceKey);

  let { data: household, error } = await supabase
    .from("households")
    .select("id, name, invite_code_expires_at" as "id, name")
    .eq("invite_code", normalizedCode)
    .maybeSingle();

  if (error && isMissingColumnError(error.message)) {
    ({ data: household, error } = await supabase
      .from("households")
      .select("id, name")
      .eq("invite_code", normalizedCode)
      .maybeSingle());
  }

  if (error || !household) {
    if (isLegacyInviteCode(normalizedCode)) {
      return NextResponse.json(
        { valid: false, reason: "replaced_or_expired", error: "Invite link expired or replaced" },
        { status: 410 }
      );
    }
    return NextResponse.json(
      { valid: false, reason: "invalid", error: "Invalid invite code" },
      { status: 404 }
    );
  }

  const expiresAt =
    (household as unknown as { invite_code_expires_at?: string | null }).invite_code_expires_at ??
    null;

  if (isInviteExpired(expiresAt)) {
    return NextResponse.json(
      { valid: false, reason: "expired", error: "Invite link expired" },
      { status: 410 }
    );
  }

  // Return only the owner's first name so the invited person recognises who invited them.
  const { data: ownerMember } = await supabase
    .from("household_members")
    .select("user_id")
    .eq("household_id", household.id)
    .eq("role", "owner")
    .limit(1)
    .maybeSingle();

  let inviterFirstName: string | null = null;
  if (ownerMember) {
    const { data: ownerProfile } = await supabase
      .from("profiles")
      .select("display_name")
      .eq("id", ownerMember.user_id)
      .maybeSingle();
    inviterFirstName = extractFirstName(ownerProfile?.display_name);
  }

  return NextResponse.json({
    valid: true,
    householdName: household.name,
    inviterFirstName,
  });
}
