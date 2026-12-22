-- Three production problems found on 2026-12-22, before the four-phone test.
--
-- 1. SWEEPS. match-reminder-check and challenge-expiry-check were both running
--    `0 12 */5 * *` in production -- once every five days -- against the
--    `*/15 * * * *` this repo schedules. Reminders look for matches starting 24
--    hours or 1 hour from now, give or take 15 minutes, so a job that wakes
--    every five days finds one only by coincidence. Nothing errored: every run
--    succeeded and reported zero reminders.
--
-- 2. RANK #1. enforce_rank1_obligations() moves #1 to #10 after 30 days without
--    two top-5 matches. It can only see matches recorded in the app, and the
--    league was still recording them on Facebook, so it demoted a new #1 every
--    month whoever they had actually played. A super admin can now pause it.
--
-- 3. match_reminders_log had row level security off. No app role holds a grant
--    on it, so nothing was exposed; this closes the gap a future GRANT would
--    have opened. No policy on purpose: only check_match_reminders() (SECURITY
--    DEFINER) and the service role touch this table, and both bypass RLS.

-- --------------------------------------------------------------- rank #1 ---

ALTER TABLE public.league_settings
  ADD COLUMN IF NOT EXISTS rank1_enforcement_paused boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN public.league_settings.rank1_enforcement_paused IS
  'When true the automatic #1 top-5 obligation penalty is paused. enforce_rank1_obligations restarts the #1 player''s 30-day window on every run while this is set, so nobody is penalised the moment it is switched back on.';

CREATE OR REPLACE FUNCTION public.enforce_rank1_obligations()
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_rank1 record;
  v_rank1_name text;
  v_top5_player_ids uuid[];
  v_top5_match_count integer := 0;
  v_days_elapsed integer;
  v_target_rank integer;
  v_paused boolean;
BEGIN
  SELECT
    r.player_id,
    r.position,
    r.rank1_since,
    p.full_name
  INTO v_rank1
  FROM public.rankings r
  JOIN public.players p ON p.id = r.player_id
  WHERE r.position = 1
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN;
  END IF;

  -- Paused means the clock does not run, not merely that this function looks
  -- away. submit-result applies the same penalty once rank1_since is 30 days
  -- old, and so does Enforce Now, so skipping only this job would leave the
  -- first recorded result to demote #1 instead. Restarting the window here
  -- keeps every path short of 30 days, and gives #1 a full month on resume.
  SELECT rank1_enforcement_paused
  INTO v_paused
  FROM public.league_settings
  ORDER BY updated_at DESC, id
  LIMIT 1;

  IF COALESCE(v_paused, false) THEN
    UPDATE public.rankings
    SET rank1_since = now()
    WHERE player_id = v_rank1.player_id;
    RETURN;
  END IF;

  v_rank1_name := coalesce(v_rank1.full_name, 'Rank #1 player');

  IF v_rank1.rank1_since IS NULL THEN
    UPDATE public.rankings
    SET rank1_since = now(),
        updated_at = now()
    WHERE player_id = v_rank1.player_id;

    INSERT INTO public.audit_events(action, target_type, target_id, detail)
    VALUES (
      'rank1_since_initialized',
      'player',
      v_rank1.player_id,
      jsonb_build_object('reason', 'rank1_since was null during automated enforcement')
    );

    RETURN;
  END IF;

  v_days_elapsed := floor(extract(epoch FROM (now() - v_rank1.rank1_since)) / 86400)::integer;

  SELECT coalesce(array_agg(player_id), ARRAY[]::uuid[])
  INTO v_top5_player_ids
  FROM public.rankings
  WHERE position BETWEEN 2 AND 5;

  IF cardinality(v_top5_player_ids) > 0 THEN
    SELECT count(*)::integer
    INTO v_top5_match_count
    FROM public.matches m
    WHERE m.status = 'confirmed'
      AND m.completed_at >= v_rank1.rank1_since
      AND (
        (m.player1_id = v_rank1.player_id AND m.player2_id = ANY(v_top5_player_ids))
        OR (m.player2_id = v_rank1.player_id AND m.player1_id = ANY(v_top5_player_ids))
      );
  END IF;

  IF v_top5_match_count >= 2 THEN
    UPDATE public.rankings
    SET rank1_since = now(),
        updated_at = now()
    WHERE player_id = v_rank1.player_id;
    RETURN;
  END IF;

  IF v_days_elapsed < 30 THEN
    RETURN;
  END IF;

  SELECT public.apply_rank1_penalty(v_rank1.player_id)
  INTO v_target_rank;

  IF v_target_rank IS NULL THEN
    RETURN;
  END IF;

  INSERT INTO public.audit_events(action, target_type, target_id, detail)
  VALUES (
    'rank1_auto_demoted',
    'player',
    v_rank1.player_id,
    jsonb_build_object(
      'from_position', 1,
      'to_position', v_target_rank,
      'top5_matches', v_top5_match_count,
      'days_elapsed', v_days_elapsed,
      'reason', 'Rank #1 did not complete 2 top-5 matches within 30 days',
      'ran_at', now()
    )
  );

  INSERT INTO public.notifications(player_id, type, title, body, reference_type)
  VALUES (
    v_rank1.player_id,
    'rank1_penalty',
    'Rank 1 obligation not met',
    'You did not play a top-5 opponent twice in your 30-day window. You have been moved to #' || v_target_rank || '.',
    'ranking'
  );

  INSERT INTO public.activity_feed(event_type, headline, detail, actor_player_id)
  VALUES (
    'rank1_penalty',
    v_rank1_name || ' was moved to #' || v_target_rank || ' for failing the #1 top-5 obligation.',
    'Rank #1 obligation enforced automatically by cron.',
    v_rank1.player_id
  );
END;
$function$;

-- ------------------------------------------------------------ reminder log ---

ALTER TABLE public.match_reminders_log ENABLE ROW LEVEL SECURITY;

-- ----------------------------------------------------------------- sweeps ---
-- Idempotent: unschedule-then-schedule. Guarded on pg_cron because CI replays
-- every migration against a plain Postgres 17 that has no such extension.

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN

    IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'match-reminder-check') THEN
      PERFORM cron.unschedule('match-reminder-check');
    END IF;
    PERFORM cron.schedule(
      'match-reminder-check',
      '*/15 * * * *',
      $cron$ SELECT public.check_match_reminders(); $cron$
    );

    IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'challenge-expiry-check') THEN
      PERFORM cron.unschedule('challenge-expiry-check');
    END IF;
    PERFORM cron.schedule(
      'challenge-expiry-check',
      '*/15 * * * *',
      $cron$ SELECT public.expire_stale_challenges(); $cron$
    );

  END IF;
END $$;
