import { createClient as createServiceClient, type SupabaseClient } from "@supabase/supabase-js";
import type { GoogleTokens } from "@/lib/google-calendar";

/**
 * Server-only store for Google Calendar OAuth tokens.
 *
 * All reads and writes go through the service-role client against the isolated
 * `public.user_calendar_tokens` table (RLS enabled, no policies for
 * `authenticated`/`anon`, REVOKE ALL from `authenticated`/`anon`).
 *
 * Pre-migration compatibility: before migration 031 is applied, missing-table
 * errors (42P01 / PGRST205) transparently fall back to `profiles.google_calendar_tokens`
 * via the service-role client so code can be deployed safely BEFORE the migration.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyServiceClient = SupabaseClient<any, any, any>;

function getServiceClient(existing?: AnyServiceClient): AnyServiceClient {
  if (existing) return existing;
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    throw new Error("Calendar token store requires SUPABASE_SERVICE_ROLE_KEY");
  }
  return createServiceClient(url, key, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

function isMissingTableError(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false;
  if (error.code === "42P01" || error.code === "PGRST205") return true;
  return /relation .*user_calendar_tokens.* does not exist|could not find the table .*user_calendar_tokens/i.test(
    error.message ?? ""
  );
}

export interface CalendarTokenRecord {
  tokens: GoogleTokens | null;
  calendarId: string | null;
}

export async function getCalendarTokens(
  userId: string,
  client?: AnyServiceClient
): Promise<CalendarTokenRecord> {
  const service = getServiceClient(client);

  const { data, error } = await service
    .from("user_calendar_tokens")
    .select("google_calendar_tokens, google_calendar_id")
    .eq("user_id", userId)
    .maybeSingle();

  if (!error) {
    if (data?.google_calendar_tokens) {
      return {
        tokens: data.google_calendar_tokens as GoogleTokens,
        calendarId: (data.google_calendar_id as string | null) ?? null,
      };
    }
    return { tokens: null, calendarId: (data?.google_calendar_id as string | null) ?? null };
  }

  if (!isMissingTableError(error)) {
    throw new Error(error.message);
  }

  // Pre-migration fallback (still server-side via service_role)
  const { data: legacy } = await service
    .from("profiles")
    .select("google_calendar_tokens, google_calendar_id")
    .eq("id", userId)
    .maybeSingle();

  return {
    tokens: (legacy?.google_calendar_tokens as GoogleTokens | null) ?? null,
    calendarId: (legacy?.google_calendar_id as string | null) ?? null,
  };
}

export async function saveCalendarTokens(
  userId: string,
  tokens: GoogleTokens,
  calendarId?: string | null,
  client?: AnyServiceClient
): Promise<{ error: { message: string } | null }> {
  const service = getServiceClient(client);

  const upsertRow: Record<string, unknown> = {
    user_id: userId,
    google_calendar_tokens: tokens,
    updated_at: new Date().toISOString(),
  };
  if (calendarId !== undefined) {
    upsertRow.google_calendar_id = calendarId;
  }

  const { error } = await service
    .from("user_calendar_tokens")
    .upsert(upsertRow, { onConflict: "user_id" });

  if (!error) {
    // Ensure nothing remains in the legacy shared profiles column
    await service
      .from("profiles")
      .update({ google_calendar_tokens: null })
      .eq("id", userId);
    return { error: null };
  }

  if (!isMissingTableError(error)) {
    return { error };
  }

  // Pre-migration fallback
  const legacyPatch: Record<string, unknown> = { google_calendar_tokens: tokens };
  if (calendarId !== undefined) legacyPatch.google_calendar_id = calendarId;
  const { error: legacyErr } = await service
    .from("profiles")
    .update(legacyPatch)
    .eq("id", userId);
  return { error: legacyErr };
}

export async function updateCalendarId(
  userId: string,
  calendarId: string,
  client?: AnyServiceClient
): Promise<{ error: { message: string } | null }> {
  const service = getServiceClient(client);
  const { error } = await service
    .from("user_calendar_tokens")
    .update({ google_calendar_id: calendarId, updated_at: new Date().toISOString() })
    .eq("user_id", userId);

  if (!error) return { error: null };
  if (!isMissingTableError(error)) return { error };

  const { error: legacyErr } = await service
    .from("profiles")
    .update({ google_calendar_id: calendarId })
    .eq("id", userId);
  return { error: legacyErr };
}

export async function clearCalendarTokens(
  userId: string,
  client?: AnyServiceClient
): Promise<{ error: { message: string } | null }> {
  const service = getServiceClient(client);

  const { error: delErr } = await service
    .from("user_calendar_tokens")
    .delete()
    .eq("user_id", userId);

  if (delErr && !isMissingTableError(delErr)) {
    return { error: delErr };
  }

  // Also clear legacy columns on profiles (idempotent)
  const { error: legacyErr } = await service
    .from("profiles")
    .update({ google_calendar_tokens: null, google_calendar_id: null })
    .eq("id", userId);

  return { error: legacyErr };
}

export interface ConnectedCalendarUser {
  id: string;
  household_id: string | null;
  google_calendar_tokens: GoogleTokens;
  google_calendar_id: string | null;
}

export async function listConnectedCalendarUsers(
  client?: AnyServiceClient
): Promise<{ data: ConnectedCalendarUser[]; error: { message: string } | null }> {
  const service = getServiceClient(client);

  const { data: tokenRows, error: tokenErr } = await service
    .from("user_calendar_tokens")
    .select("user_id, google_calendar_tokens, google_calendar_id")
    .not("google_calendar_tokens", "is", null);

  if (!tokenErr) {
    const rows = (tokenRows ?? []) as Array<{
      user_id: string;
      google_calendar_tokens: GoogleTokens;
      google_calendar_id: string | null;
    }>;
    if (rows.length === 0) return { data: [], error: null };

    const userIds = rows.map((r) => r.user_id);
    const { data: profiles, error: profErr } = await service
      .from("profiles")
      .select("id, household_id")
      .in("id", userIds);

    if (profErr) return { data: [], error: profErr };
    const hhByUser = new Map<string, string | null>(
      ((profiles ?? []) as Array<{ id: string; household_id: string | null }>).map((p) => [
        p.id,
        p.household_id,
      ])
    );

    return {
      data: rows.map((r) => ({
        id: r.user_id,
        household_id: hhByUser.get(r.user_id) ?? null,
        google_calendar_tokens: r.google_calendar_tokens,
        google_calendar_id: r.google_calendar_id,
      })),
      error: null,
    };
  }

  if (!isMissingTableError(tokenErr)) {
    return { data: [], error: tokenErr };
  }

  // Pre-migration fallback
  const { data: legacyProfiles, error: legacyErr } = await service
    .from("profiles")
    .select("id, household_id, google_calendar_tokens, google_calendar_id")
    .not("google_calendar_tokens", "is", null);

  if (legacyErr) return { data: [], error: legacyErr };
  return {
    data: ((legacyProfiles ?? []) as ConnectedCalendarUser[]),
    error: null,
  };
}
