-- Rollback for supabase/migrations/031_security_hardening.sql
-- Safe to run twice; restores prior schema without losing user data.

BEGIN;

-- 3. Restore prior category write grants & policies (001_initial.sql)
GRANT INSERT, UPDATE, DELETE ON public.categories TO authenticated;
DROP POLICY IF EXISTS "Authenticated users can insert categories" ON public.categories;
CREATE POLICY "Authenticated users can insert categories"
  ON public.categories FOR INSERT
  WITH CHECK (auth.role() = 'authenticated');
DROP POLICY IF EXISTS "Authenticated users can update categories" ON public.categories;
CREATE POLICY "Authenticated users can update categories"
  ON public.categories FOR UPDATE
  USING (auth.role() = 'authenticated');
DROP POLICY IF EXISTS "Authenticated users can delete categories" ON public.categories;
CREATE POLICY "Authenticated users can delete categories"
  ON public.categories FOR DELETE
  USING (auth.role() = 'authenticated');

-- 2. Restore Google Calendar tokens back to profiles before dropping isolated table
DO $$
BEGIN
  IF to_regclass('public.user_calendar_tokens') IS NOT NULL
     AND EXISTS (
       SELECT 1
       FROM information_schema.columns
       WHERE table_schema = 'public'
         AND table_name = 'profiles'
         AND column_name = 'google_calendar_tokens'
     ) THEN
    UPDATE public.profiles p
    SET
      google_calendar_tokens = COALESCE(p.google_calendar_tokens, t.google_calendar_tokens),
      google_calendar_id = COALESCE(p.google_calendar_id, t.google_calendar_id)
    FROM public.user_calendar_tokens t
    WHERE p.id = t.user_id;
  END IF;
END $$;

DROP TABLE IF EXISTS public.user_calendar_tokens;

-- 1. Invite code rotation & expiry columns
ALTER TABLE public.households DROP COLUMN IF EXISTS invite_code_expires_at;
ALTER TABLE public.households DROP COLUMN IF EXISTS invite_code_rotated_at;

COMMIT;
