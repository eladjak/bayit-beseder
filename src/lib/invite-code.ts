import { randomBytes } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/types/database";

/** Crockford-style Base32 alphabet (32 symbols = 5 bits/char, no 0/O/1/I/L). */
const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

/** New and rotated invite codes expire after 14 days; legacy 8-hex links get a 14-day grace window. */
export const INVITE_TTL_DAYS = 14;
export const INVITE_TTL_MS = INVITE_TTL_DAYS * 24 * 60 * 60 * 1000;

/** Maximum members allowed in a single household. */
export const MAX_HOUSEHOLD_MEMBERS = 8;

/**
 * Generates an unguessable invite code with 128 bits of cryptographic entropy
 * (16 random bytes encoded as 26 uppercase Base32 characters: 2^128 space).
 */
export function generateInviteCode(): string {
  const bytes = randomBytes(16);
  let bits = 0;
  let value = 0;
  let out = "";

  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      out += BASE32_ALPHABET[(value >>> bits) & 31];
    }
  }
  if (bits > 0) {
    out += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  return out;
}

/** True for legacy 8-character hexadecimal invite codes issued before 128-bit hardening. */
export function isLegacyInviteCode(code: string): boolean {
  return /^[0-9A-F]{8}$/i.test(code.trim());
}

/** Computes an ISO expiry timestamp `INVITE_TTL_DAYS` from `now`. */
export function nextInviteExpiryIso(now: Date = new Date()): string {
  return new Date(now.getTime() + INVITE_TTL_MS).toISOString();
}

/** True when `expiresAt` is a valid date in the past or present. */
export function isInviteExpired(
  expiresAt: string | null | undefined,
  nowMs: number = Date.now()
): boolean {
  if (!expiresAt) return false;
  const ts = Date.parse(expiresAt);
  if (Number.isNaN(ts)) return false;
  return ts <= nowMs;
}

/** Returns only the first name token so unauthenticated invite lookup never leaks full names. */
export function extractFirstName(displayName: string | null | undefined): string | null {
  const trimmed = displayName?.trim();
  if (!trimmed) return null;
  return trimmed.split(/\s+/)[0] ?? null;
}

/** Detects PostgREST/Postgres missing-column errors so code works before migration 031 is applied. */
export function isMissingColumnError(message: string | null | undefined): boolean {
  if (!message) return false;
  return /column .* does not exist|schema cache/i.test(message);
}

/**
 * Replaces a household's invite code with a fresh 128-bit code and 14-day expiry.
 * Gracefully falls back to updating only `invite_code` if migration 031 has not been applied yet.
 */
export async function rotateHouseholdInviteCode(
  serviceClient: SupabaseClient<Database>,
  householdId: string
): Promise<{ inviteCode: string; expiresAt: string; error: { message: string } | null }> {
  const inviteCode = generateInviteCode();
  const now = new Date();
  const expiresAt = nextInviteExpiryIso(now);

  // Cast update payload so code compiles whether or not generated DB types include the new columns yet.
  const fullPayload = {
    invite_code: inviteCode,
    invite_code_rotated_at: now.toISOString(),
    invite_code_expires_at: expiresAt,
  } as Record<string, unknown>;

  let { error } = await serviceClient
    .from("households")
    .update(fullPayload as never)
    .eq("id", householdId);

  if (error && isMissingColumnError(error.message)) {
    ({ error } = await serviceClient
      .from("households")
      .update({ invite_code: inviteCode })
      .eq("id", householdId));
  }

  return { inviteCode, expiresAt, error };
}
