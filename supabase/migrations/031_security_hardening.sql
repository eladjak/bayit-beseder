-- Migration 031: Security hardening (additive, idempotent, safe to run twice).
-- Deploy order: DEPLOY APPLICATION CODE FIRST, then apply this migration.
-- Rollback: supabase/rollbacks/031_security_hardening_rollback.sql

BEGIN;

-- ============================================================================
-- 1. Invite code rotation & expiry (Faults 2 & 3)
--    Existing 8-hex invite links keep working for a 14-day grace window so
--    links already sent on WhatsApp do not break silently; after 14 days (or
--    on rotation / member removal) they return HTTP 410 with a clear Hebrew page.
-- ============================================================================
ALTER TABLE public.households
  ADD COLUMN IF NOT EXISTS invite_code_rotated_at timestamptz NOT NULL DEFAULT now();

ALTER TABLE public.households
  ADD COLUMN IF NOT EXISTS invite_code_expires_at timestamptz;

-- Grant a 14-day grace window to legacy (<20 char) codes that have no expiry yet.
UPDATE public.households
SET invite_code_expires_at = now() + interval '14 days'
WHERE invite_code IS NOT NULL
  AND length(invite_code) < 20
  AND invite_code_expires_at IS NULL;

-- ============================================================================
-- 2. Isolate Google Calendar OAuth tokens from household members
--    Creates a dedicated server-only table `public.user_calendar_tokens`
--    unreadable by `authenticated` and `anon` (RLS enabled with zero client
--    policies + REVOKE ALL), migrates any existing tokens out of `profiles`,
--    and clears `profiles.google_calendar_tokens` so other household members
--    (and shared-table readers) never see OAuth secrets.
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.user_calendar_tokens (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  google_calendar_tokens jsonb,
  google_calendar_id text,
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.user_calendar_tokens ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.user_calendar_tokens FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.user_calendar_tokens TO service_role;

-- Backfill existing tokens from profiles and clear the shared profiles column.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'profiles'
      AND column_name = 'google_calendar_tokens'
  ) THEN
    INSERT INTO public.user_calendar_tokens (user_id, google_calendar_tokens, google_calendar_id, updated_at)
    SELECT p.id, p.google_calendar_tokens, p.google_calendar_id, now()
    FROM public.profiles p
    WHERE p.google_calendar_tokens IS NOT NULL
    ON CONFLICT (user_id) DO NOTHING;

    UPDATE public.profiles
    SET google_calendar_tokens = NULL
    WHERE google_calendar_tokens IS NOT NULL;
  END IF;
END $$;

-- ============================================================================
-- 3. Lock shared task categories to read-only for signed-in users
--    No screen or API route in the app writes to `public.categories`.
--    Dropping the three open write policies and revoking INSERT/UPDATE/DELETE
--    from `authenticated` and `anon` prevents any signed-in user from renaming
--    or deleting global categories shared across all households.
-- ============================================================================
DROP POLICY IF EXISTS "Authenticated users can insert categories" ON public.categories;
DROP POLICY IF EXISTS "Authenticated users can update categories" ON public.categories;
DROP POLICY IF EXISTS "Authenticated users can delete categories" ON public.categories;

REVOKE INSERT, UPDATE, DELETE ON public.categories FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.categories TO anon, authenticated;
GRANT ALL ON public.categories TO service_role;

COMMIT;
