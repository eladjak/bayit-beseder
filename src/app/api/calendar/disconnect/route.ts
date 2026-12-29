import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { clearCalendarTokens, getCalendarTokens } from "@/lib/calendar-tokens";

/**
 * POST /api/calendar/disconnect
 *
 * Removes stored Google Calendar tokens from the user's profile.
 * Also attempts to revoke the token with Google so it's no longer valid.
 */
export async function POST() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  // Fetch current tokens server-side to revoke them with Google
  const { tokens } = await getCalendarTokens(user.id);

  // Attempt to revoke the access token so it becomes invalid on Google's side
  if (tokens) {
    const tokenToRevoke = tokens.access_token ?? tokens.refresh_token;
    if (tokenToRevoke) {
      try {
        await fetch(
          `https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(tokenToRevoke)}`,
          { method: "POST" }
        );
      } catch (revokeErr) {
        // Non-fatal — even if revocation fails we clear our stored tokens
        console.warn("[calendar/disconnect] Token revocation failed:", revokeErr);
      }
    }
  }

  // Clear tokens and cached calendar ID from the server-only store
  const { error } = await clearCalendarTokens(user.id);

  if (error) {
    console.error("[calendar/disconnect] Failed to clear tokens:", error);
    return NextResponse.json(
      { error: "Failed to disconnect calendar" },
      { status: 500 }
    );
  }

  return NextResponse.json({ success: true });
}
