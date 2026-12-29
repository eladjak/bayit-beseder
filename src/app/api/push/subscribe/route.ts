import { NextRequest, NextResponse } from "next/server";
import { createClient as createServiceClient } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";
import { rateLimit, getClientIp } from "@/lib/rate-limit";
import { requireConsent } from "@/lib/privacy/consent-server";
import {
  MAX_PUSH_BODY_BYTES,
  validateAndSanitizePushSubscription,
} from "@/lib/push-endpoint";

// 10 requests per minute — prevents repeated subscription spam.
const limiter = rateLimit({ windowMs: 60_000, max: 10 });

/**
 * POST /api/push/subscribe
 * Saves a push subscription to the user's profile in Supabase.
 *
 * Body: { userId: string, subscription: PushSubscriptionJSON }
 */
export async function POST(request: NextRequest) {
  // A6: Rate limiting.
  const rateLimitResult = await limiter.check(`push-subscribe:ip:${getClientIp(request)}`);
  if (!rateLimitResult.success) {
    return NextResponse.json(
      { error: "Too many requests" },
      {
        status: 429,
        headers: { "Retry-After": String(Math.ceil(rateLimitResult.reset / 1000)) },
      }
    );
  }

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!supabaseUrl || !supabaseServiceKey) {
    return NextResponse.json(
      { error: "Server not configured" },
      { status: 500 }
    );
  }

  // A2: Authenticate the caller via session cookie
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

  // Cap raw request body size BEFORE JSON.parse
  let rawBody: string;
  try {
    rawBody = await request.text();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  if (Buffer.byteLength(rawBody, "utf8") > MAX_PUSH_BODY_BYTES) {
    return NextResponse.json({ error: "Subscription payload too large" }, { status: 413 });
  }

  let body: { userId?: string; subscription?: unknown };
  try {
    body = JSON.parse(rawBody) as { userId?: string; subscription?: unknown };
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const { userId, subscription } = body;

  if (!userId || !subscription) {
    return NextResponse.json(
      { error: "Missing userId or subscription" },
      { status: 400 }
    );
  }

  // A2: Verify the userId in the request body matches the authenticated user
  if (userId !== user.id) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  // Validate subscription shape, HTTPS allowlisted push-service host, and strip unknown keys
  const validated = validateAndSanitizePushSubscription(subscription);
  if (!validated.ok) {
    return NextResponse.json({ error: validated.error }, { status: 400 });
  }

  const serviceClient = createServiceClient(supabaseUrl, supabaseServiceKey);

  const { error } = await serviceClient
    .from("profiles")
    .update({ push_subscription: validated.subscription })
    .eq("id", userId);

  if (error) {
    console.error("[push/subscribe] DB error:", error);
    return NextResponse.json(
      { error: "Failed to save subscription" },
      { status: 500 }
    );
  }

  return NextResponse.json({ success: true });
}

/**
 * DELETE /api/push/subscribe
 * Removes push subscription from user's profile.
 *
 * Body: { userId: string }
 */
export async function DELETE(request: NextRequest) {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!supabaseUrl || !supabaseServiceKey) {
    return NextResponse.json(
      { error: "Server not configured" },
      { status: 500 }
    );
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  let body: { userId?: string };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const { userId } = body;
  if (!userId) {
    return NextResponse.json({ error: "Missing userId" }, { status: 400 });
  }

  if (userId !== user.id) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const serviceClient = createServiceClient(supabaseUrl, supabaseServiceKey);

  const { error } = await serviceClient
    .from("profiles")
    .update({ push_subscription: null })
    .eq("id", userId);

  if (error) {
    console.error("[push/subscribe] DB error:", error);
    return NextResponse.json(
      { error: "Failed to remove subscription" },
      { status: 500 }
    );
  }

  return NextResponse.json({ success: true });
}
