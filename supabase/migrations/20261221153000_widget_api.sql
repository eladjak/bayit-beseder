-- No automatic opt-ins. Requires 028 and atomic task completion.
BEGIN;
-- Return only a boolean, and only to a member of the requested household.
-- Keep criteria in sync with migration 028 and the current policy version.
CREATE FUNCTION public.widget_household_has_consent(p_household uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT auth.uid() IS NOT NULL
    AND EXISTS (SELECT 1 FROM public.household_members m WHERE m.household_id = p_household AND m.user_id = auth.uid())
    AND NOT EXISTS (
      SELECT 1 FROM public.household_members m WHERE m.household_id = p_household
      AND NOT EXISTS (SELECT 1 FROM public.privacy_consents c
        WHERE c.user_id = m.user_id AND c.policy_version = '2026-11-10'
        AND c.age_confirmed IS TRUE AND c.privacy_accepted IS TRUE AND c.terms_accepted IS TRUE));
$$;
REVOKE ALL ON FUNCTION public.widget_household_has_consent(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.widget_household_has_consent(uuid) TO authenticated;

CREATE TABLE public.widget_task_visibility (
  task_id uuid NOT NULL REFERENCES public.tasks(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  title text NOT NULL,
  PRIMARY KEY (task_id, user_id)
);
ALTER TABLE public.widget_task_visibility ENABLE ROW LEVEL SECURITY;
CREATE POLICY widget_own_visibility ON public.widget_task_visibility FOR ALL TO authenticated
USING (user_id = auth.uid() AND public.bayit_has_current_consent() AND EXISTS
  (SELECT 1 FROM public.tasks t WHERE t.id = task_id AND public.widget_household_has_consent(t.household_id)))
WITH CHECK (user_id = auth.uid() AND public.bayit_has_current_consent() AND EXISTS
  (SELECT 1 FROM public.tasks t WHERE t.id = task_id AND t.assigned_to = auth.uid() AND t.title = widget_task_visibility.title AND public.widget_household_has_consent(t.household_id)));
REVOKE ALL ON public.widget_task_visibility FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.widget_task_visibility TO authenticated;


-- A changed title requires fresh explicit approval even if later changed back.
CREATE FUNCTION public.widget_forget_changed_title() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF OLD.title IS DISTINCT FROM NEW.title OR OLD.assigned_to IS DISTINCT FROM NEW.assigned_to OR OLD.household_id IS DISTINCT FROM NEW.household_id THEN
    DELETE FROM public.widget_task_visibility WHERE task_id = NEW.id;
  END IF;
  RETURN NEW;
END; $$;
REVOKE ALL ON FUNCTION public.widget_forget_changed_title() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER widget_title_changed AFTER UPDATE OF title, assigned_to, household_id ON public.tasks
FOR EACH ROW EXECUTE FUNCTION public.widget_forget_changed_title();

CREATE TABLE public.widget_actions (
  id uuid PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  household_id uuid NOT NULL,
  task_id uuid NOT NULL,
  due date NOT NULL,
  day date NOT NULL,
  version text NOT NULL
);
ALTER TABLE public.widget_actions ENABLE ROW LEVEL SECURITY;
CREATE POLICY widget_own_actions ON public.widget_actions FOR SELECT TO authenticated
USING (user_id = auth.uid() AND public.bayit_has_current_consent() AND public.widget_household_has_consent(household_id));
REVOKE ALL ON public.widget_actions FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.widget_actions TO authenticated;

-- One counter per caller, including PostgREST clients outside Next.js.
-- A completion plus refresh costs two RPCs. The HTTP limit is 60 requests/min.
CREATE TABLE public.widget_quota (
  user_id uuid PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
  minute timestamptz NOT NULL,
  hits integer NOT NULL
);
ALTER TABLE public.widget_quota ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.widget_quota FROM PUBLIC, anon, authenticated;
CREATE FUNCTION public.widget_charge() RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE bucket timestamptz := date_trunc('minute', clock_timestamp());
BEGIN
  IF auth.uid() IS NULL OR NOT public.bayit_has_current_consent() THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  INSERT INTO public.widget_quota AS q VALUES (auth.uid(), bucket, 1)
  ON CONFLICT (user_id) DO UPDATE SET minute = excluded.minute,
    hits = CASE WHEN q.minute = excluded.minute THEN q.hits + 1 ELSE 1 END
    WHERE q.minute <> excluded.minute OR q.hits < 120;
  IF NOT FOUND THEN RAISE EXCEPTION 'rate limited' USING ERRCODE = 'PT429'; END IF;
END; $$;
REVOKE ALL ON FUNCTION public.widget_charge() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.widget_charge() TO authenticated;

-- The app's account deletion removes memberships but preserves shared identities.
-- Clear widget state on exit, including when a member later rejoins.
CREATE FUNCTION public.widget_forget_member() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  DELETE FROM public.widget_task_visibility w USING public.tasks t
    WHERE w.task_id = t.id AND t.household_id = OLD.household_id AND w.user_id = OLD.user_id;
  DELETE FROM public.widget_actions WHERE household_id = OLD.household_id AND user_id = OLD.user_id;
  DELETE FROM public.widget_quota WHERE user_id = OLD.user_id;
  RETURN OLD;
END; $$;
REVOKE ALL ON FUNCTION public.widget_forget_member() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER widget_member_left AFTER DELETE ON public.household_members
FOR EACH ROW EXECUTE FUNCTION public.widget_forget_member();

CREATE FUNCTION public.widget_households() RETURNS TABLE(id uuid, name text)
LANGUAGE sql SECURITY INVOKER SET search_path = '' AS $$
  SELECT public.widget_charge();
  SELECT h.id, h.name FROM public.households h JOIN public.household_members m ON m.household_id = h.id
  WHERE m.user_id = auth.uid() AND public.bayit_has_current_consent() AND public.widget_household_has_consent(h.id) ORDER BY h.name, h.id;
$$;

CREATE FUNCTION public.widget_choices(p_household uuid) RETURNS TABLE(id uuid, title text, visible boolean, version text)
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
  PERFORM public.widget_charge();
  BEGIN
    IF auth.uid() IS NULL OR NOT public.bayit_has_current_consent() OR NOT public.widget_household_has_consent(p_household) THEN
      RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
    END IF;
    RETURN QUERY SELECT t.id, left(t.title, 80), EXISTS (
      SELECT 1 FROM public.widget_task_visibility w WHERE w.task_id = t.id AND w.user_id = auth.uid() AND w.title = t.title), t.xmin::text
      FROM public.tasks t WHERE t.household_id = p_household AND t.assigned_to = auth.uid()
      AND t.status IN ('pending', 'in_progress') ORDER BY t.title, t.id;
  EXCEPTION WHEN insufficient_privilege OR raise_exception OR integrity_constraint_violation THEN
    -- PostgREST must commit the quota even on refusal. Only the inner work rolls back.
    IF coalesce(current_setting('request.method', true), '') = '' THEN RAISE; END IF;
    PERFORM set_config('response.status', CASE WHEN SQLSTATE = '42501' THEN '403' ELSE '409' END, true);
    RETURN;
  END;
END; $$;

CREATE FUNCTION public.widget_set_visibility(p_household uuid, p_task uuid, p_visible boolean, p_version text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_title text; v_version text;
BEGIN
  PERFORM public.widget_charge();
  BEGIN
    IF auth.uid() IS NULL OR NOT public.bayit_has_current_consent() OR NOT public.widget_household_has_consent(p_household) THEN
      RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
    END IF;
    SELECT t.title, t.xmin::text INTO v_title, v_version FROM public.tasks t WHERE t.id = p_task AND t.household_id = p_household AND t.assigned_to = auth.uid() FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501'; END IF;
    IF p_visible THEN
      IF p_version IS NULL OR p_version <> v_version THEN RAISE EXCEPTION 'task changed' USING ERRCODE = 'P0001'; END IF;
      INSERT INTO public.widget_task_visibility(task_id, user_id, title) VALUES (p_task, auth.uid(), v_title)
      ON CONFLICT (task_id, user_id) DO NOTHING;
    ELSE
      DELETE FROM public.widget_task_visibility WHERE task_id = p_task AND user_id = auth.uid();
    END IF;
  EXCEPTION WHEN insufficient_privilege OR raise_exception OR integrity_constraint_violation THEN
    -- PostgREST must commit the quota even on refusal. Only the inner work rolls back.
    IF coalesce(current_setting('request.method', true), '') = '' THEN RAISE; END IF;
    PERFORM set_config('response.status', CASE WHEN SQLSTATE = '42501' THEN '403' ELSE '409' END, true);
    RETURN;
  END;
END; $$;

CREATE FUNCTION public.widget_snapshot(p_household uuid, p_mode text) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE v_day date := (now() AT TIME ZONE 'Asia/Jerusalem')::date;
  v_start timestamptz := v_day::timestamp AT TIME ZONE 'Asia/Jerusalem';
  v_end timestamptz := (v_day + 1)::timestamp AT TIME ZONE 'Asia/Jerusalem';
  v_tasks jsonb; v_count integer; v_generated timestamptz := now();
BEGIN
  PERFORM public.widget_charge();
  BEGIN
    IF auth.uid() IS NULL OR NOT public.bayit_has_current_consent() OR NOT public.widget_household_has_consent(p_household) THEN
      RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
    END IF;
    IF p_mode NOT IN ('mine', 'count') THEN RAISE EXCEPTION 'invalid mode' USING ERRCODE = '42501'; END IF;
    SELECT count(*)::integer, coalesce(jsonb_agg(jsonb_build_object(
      'taskId', q.id, 'title', left(q.title, 80), 'due', q.due_date::text,
      'version', q.version, 'owner', 'אני', 'canComplete', true)
      ORDER BY q.due_date, q.id), '[]'::jsonb) INTO v_count, v_tasks
    FROM (
      SELECT t.id, t.title, t.due_date, t.xmin::text AS version FROM public.tasks t
      JOIN public.widget_task_visibility w ON w.task_id = t.id AND w.user_id = auth.uid() AND w.title = t.title
      WHERE t.household_id = p_household AND t.assigned_to = auth.uid() AND t.due_date = v_day
        AND t.status IN ('pending', 'in_progress')
        AND NOT (coalesce(lower(btrim(t.recurring::text)) IN ('true','t','1','yes'), false)
          AND EXISTS (SELECT 1 FROM public.task_completions c WHERE c.task_id = t.id AND c.completed_at >= v_start AND c.completed_at < v_end))
    ) q;
    RETURN jsonb_build_object('day', v_day::text, 'generatedAt', v_generated, 'expiresAt', least(v_generated + interval '6 hours', v_end),
      'count', v_count, 'tasks', CASE WHEN p_mode = 'mine' THEN v_tasks ELSE '[]'::jsonb END,
      'shopping', '[]'::jsonb, 'meal', NULL);
  EXCEPTION WHEN insufficient_privilege OR raise_exception OR integrity_constraint_violation THEN
    -- PostgREST must commit the quota even on refusal. Only the inner work rolls back.
    IF coalesce(current_setting('request.method', true), '') = '' THEN RAISE; END IF;
    PERFORM set_config('response.status', CASE WHEN SQLSTATE = '42501' THEN '403' ELSE '409' END, true);
    RETURN NULL;
  END;
END; $$;

CREATE FUNCTION public.widget_complete(p_household uuid, p_action uuid, p_task uuid, p_due date, p_version text, p_day date) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE t public.tasks%ROWTYPE; v_version text; v_day date := (now() AT TIME ZONE 'Asia/Jerusalem')::date;
  v_existing public.widget_actions%ROWTYPE;
BEGIN
  PERFORM public.widget_charge();
  BEGIN
    IF auth.uid() IS NULL OR NOT public.bayit_has_current_consent() OR NOT public.widget_household_has_consent(p_household) THEN
      RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
    END IF;
    IF p_day IS DISTINCT FROM v_day THEN RAISE EXCEPTION 'day changed' USING ERRCODE = 'P0001'; END IF;
    -- Definer is required for the private receipt. Lock only the caller's own task.
    SELECT * INTO t FROM public.tasks WHERE id = p_task AND household_id = p_household
      AND assigned_to = auth.uid() FOR UPDATE;
    IF NOT FOUND OR t.household_id IS DISTINCT FROM p_household OR t.assigned_to IS DISTINCT FROM auth.uid()
      OR NOT EXISTS (SELECT 1 FROM public.widget_task_visibility w WHERE w.task_id = p_task AND w.user_id = auth.uid() AND w.title = t.title) THEN
      RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
    END IF;
    IF t.due_date IS DISTINCT FROM p_due OR p_due IS DISTINCT FROM v_day THEN RAISE EXCEPTION 'task changed' USING ERRCODE = 'P0001'; END IF;
    SELECT * INTO v_existing FROM public.widget_actions WHERE id = p_action;
    IF FOUND THEN
      IF v_existing.task_id <> p_task OR v_existing.user_id <> auth.uid() OR v_existing.household_id <> p_household
        OR v_existing.due <> p_due OR v_existing.day <> p_day OR v_existing.version <> p_version THEN
        RAISE EXCEPTION 'action reused' USING ERRCODE = 'P0001';
      END IF;
      RETURN;
    END IF;
    SELECT xmin::text INTO v_version FROM public.tasks WHERE id = p_task;
    -- The existing completion transaction serializes concurrent widget and web actions.
    -- A completed nonrecurring task may have a changed xmin because another device won.
    IF t.status = 'completed' AND EXISTS (SELECT 1 FROM public.task_completions WHERE task_id = p_task AND user_id = auth.uid()) THEN
      INSERT INTO public.widget_actions VALUES (p_action, auth.uid(), p_household, p_task, p_due, p_day, p_version);
      RETURN;
    END IF;
    IF t.status NOT IN ('pending', 'in_progress') OR v_version IS DISTINCT FROM p_version THEN RAISE EXCEPTION 'task changed' USING ERRCODE = 'P0001'; END IF;
    PERFORM public.transition_task_completion(p_task, 'complete', p_action);
    INSERT INTO public.widget_actions VALUES (p_action, auth.uid(), p_household, p_task, p_due, p_day, p_version);
  EXCEPTION WHEN insufficient_privilege OR raise_exception OR integrity_constraint_violation THEN
    -- PostgREST must commit the quota even on refusal. Only the inner work rolls back.
    IF coalesce(current_setting('request.method', true), '') = '' THEN RAISE; END IF;
    PERFORM set_config('response.status', CASE WHEN SQLSTATE = '42501' THEN '403' ELSE '409' END, true);
    RETURN;
  END;
END; $$;
REVOKE ALL ON FUNCTION public.widget_households(), public.widget_choices(uuid), public.widget_set_visibility(uuid,uuid,boolean,text), public.widget_snapshot(uuid,text), public.widget_complete(uuid,uuid,uuid,date,text,date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.widget_households(), public.widget_choices(uuid), public.widget_set_visibility(uuid,uuid,boolean,text), public.widget_snapshot(uuid,text), public.widget_complete(uuid,uuid,uuid,date,text,date) TO authenticated;
COMMIT;
