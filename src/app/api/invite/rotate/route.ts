import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createClient as createServiceClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/types/database";
import { rateLimit, getClientIp } from "@/lib/rate-limit";
import { requireConsent } from "@/lib/privacy/consent-server";
import { rotateHouseholdInviteCode } from "@/lib/invite-code";

const rotateLimiter = rateLimit({ windowMs: 60_000, max: 10 });

/**
 * POST /api/invite/rotate
 * Owner-only endpoint to immediately replace the household's invite code
 * with a fresh 128-bit code and invalidate the previous link.
 */
export async function POST(request: NextRequest) {
  const rl = await rotateLimiter.check(getClientIp(request));
  if (!rl.success) {
    return NextResponse.json(
      { error: "Too many requests" },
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
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  {
    const consentGuard = await requireConsent(supabase, user);
    if (consentGuard) return consentGuard;
  }

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!supabaseUrl || !supabaseServiceKey) {
    return NextResponse.json({ error: "Server not configured" }, { status: 500 });
  }

  const serviceClient = createServiceClient<Database>(supabaseUrl, supabaseServiceKey);

  const { data: membership, error: memberError } = await serviceClient
    .from("household_members")
    .select("household_id, role")
    .eq("user_id", user.id)
    .maybeSingle();

  if (memberError) {
    return NextResponse.json({ error: "Membership check failed" }, { status: 500 });
  }
  if (!membership || membership.role !== "owner") {
    return NextResponse.json({ error: "Only household owners can replace the invite code" }, { status: 403 });
  }

  const { inviteCode, expiresAt, error: rotateError } = await rotateHouseholdInviteCode(
    serviceClient,
    membership.household_id
  );

  if (rotateError) {
    console.error("[invite/rotate] Failed to rotate invite code:", rotateError);
    return NextResponse.json({ error: "Failed to replace invite code" }, { status: 500 });
  }

  const baseUrl = process.env.NEXT_PUBLIC_APP_URL ?? "https://www.bayitbeseder.com";
  return NextResponse.json({
    inviteCode,
    link: `${baseUrl}/invite/${inviteCode}`,
    expiresAt,
  });
}
