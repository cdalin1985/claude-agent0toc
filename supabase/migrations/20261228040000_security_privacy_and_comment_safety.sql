-- Security, privacy, and comment safety hardening (Slice 1).
--
-- Closes four gaps left open across public browsing, profile visibility, and
-- comments:
--   1. public.activity_feed: treasury events (credits, debits, corrections,
--      reversals, match fees) stay visible only to signed-in league members
--      and admins — never to anon visitors or guests.
--   2. public.players / public.player_profile_details: enforce the "Profile
--      Details" visibility toggle at the database layer even if a caller
--      queries public.players directly via PostgREST, while keeping
--      public.players_public security_invoker = true.
--   3. public.comments: add per-user rate limiting (max 5 comments per 60s for
--      non-admins), admin mute/unmute via public.comment_mutes (with audit
--      logging), and 2-year retention inside public.prune_old_records().

-- ---------------------------------------------------------------------------
-- 1. Hide treasury activity_feed events from anon and guests
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS "Anyone can view activity feed" ON public.activity_feed;
DROP POLICY IF EXISTS "Activity feed hides treasury from non-members" ON public.activity_feed;
DROP POLICY IF EXISTS "Public can view non-treasury activity feed" ON public.activity_feed;
DROP POLICY IF EXISTS "Authenticated activity feed hides treasury from guests" ON public.activity_feed;

CREATE POLICY "Public can view non-treasury activity feed"
  ON public.activity_feed
  FOR SELECT
  TO anon
  USING (
    event_type NOT IN (
      'treasury_entry_credit',
      'treasury_entry_debit',
      'treasury_entry_corrected',
      'treasury_entry_reversed',
      'match_fee_recorded'
    )
  );

CREATE POLICY "Authenticated activity feed hides treasury from guests"
  ON public.activity_feed
  FOR SELECT
  TO authenticated
  USING (
    event_type NOT IN (
      'treasury_entry_credit',
      'treasury_entry_debit',
      'treasury_entry_corrected',
      'treasury_entry_reversed',
      'match_fee_recorded'
    )
    OR EXISTS (
      SELECT 1
        FROM public.profiles p
       WHERE p.id = (SELECT auth.uid())
         AND p.role IN ('player', 'admin', 'super_admin')
    )
  );

-- ---------------------------------------------------------------------------
-- 2. Enforce "Profile Details" visibility even on direct PostgREST queries
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.player_profile_details (
  player_id     UUID PRIMARY KEY REFERENCES public.players(id) ON DELETE CASCADE,
  bio           TEXT,
  banner_url    TEXT,
  accent_color  TEXT,
  nickname      TEXT,
  tagline       TEXT,
  home_venue    TEXT,
  years_playing INTEGER,
  cue_brand     TEXT,
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.player_profile_details ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.player_profile_details FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.player_profile_details TO anon, authenticated;
GRANT ALL    ON public.player_profile_details TO service_role;

DROP POLICY IF EXISTS "Profile details follow the player's visibility choice" ON public.player_profile_details;
DROP POLICY IF EXISTS "Public profile details follow visibility choice" ON public.player_profile_details;
DROP POLICY IF EXISTS "Authenticated profile details follow visibility choice" ON public.player_profile_details;

CREATE POLICY "Public profile details follow visibility choice"
  ON public.player_profile_details
  FOR SELECT
  TO anon
  USING (
    COALESCE(
      (SELECT pp.show_profile_details
         FROM public.player_preferences pp
        WHERE pp.player_id = player_profile_details.player_id),
      TRUE
    )
  );

CREATE POLICY "Authenticated profile details follow visibility choice"
  ON public.player_profile_details
  FOR SELECT
  TO authenticated
  USING (
    COALESCE(
      (SELECT pp.show_profile_details
         FROM public.player_preferences pp
        WHERE pp.player_id = player_profile_details.player_id),
      TRUE
    )
    OR EXISTS (
      SELECT 1
        FROM public.players p
       WHERE p.id = player_profile_details.player_id
         AND p.profile_id = (SELECT auth.uid())
    )
    OR EXISTS (
      SELECT 1
        FROM public.profiles pr
       WHERE pr.id = (SELECT auth.uid())
         AND pr.role IN ('admin', 'super_admin')
    )
  );

COMMENT ON TABLE public.player_profile_details IS
  'Optional profile-detail columns synced from public.players. RLS withholds rows from non-owners/non-admins when show_profile_details is false, closing direct PostgREST reads.';

CREATE OR REPLACE FUNCTION public.sync_player_profile_details()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.player_profile_details (
    player_id, bio, banner_url, accent_color, nickname,
    tagline, home_venue, years_playing, cue_brand, updated_at
  ) VALUES (
    NEW.id, NEW.bio, NEW.banner_url, NEW.accent_color, NEW.nickname,
    NEW.tagline, NEW.home_venue, NEW.years_playing, NEW.cue_brand, NOW()
  )
  ON CONFLICT (player_id) DO UPDATE
    SET bio           = EXCLUDED.bio,
        banner_url    = EXCLUDED.banner_url,
        accent_color  = EXCLUDED.accent_color,
        nickname      = EXCLUDED.nickname,
        tagline       = EXCLUDED.tagline,
        home_venue    = EXCLUDED.home_venue,
        years_playing = EXCLUDED.years_playing,
        cue_brand     = EXCLUDED.cue_brand,
        updated_at    = NOW();
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.sync_player_profile_details() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS sync_player_profile_details_trigger ON public.players;
CREATE TRIGGER sync_player_profile_details_trigger
  AFTER INSERT OR UPDATE OF bio, banner_url, accent_color, nickname, tagline, home_venue, years_playing, cue_brand
  ON public.players
  FOR EACH ROW EXECUTE FUNCTION public.sync_player_profile_details();

-- Idempotent backfill so every existing player has a synced details row.
INSERT INTO public.player_profile_details (
  player_id, bio, banner_url, accent_color, nickname,
  tagline, home_venue, years_playing, cue_brand, updated_at
)
SELECT
  id, bio, banner_url, accent_color, nickname,
  tagline, home_venue, years_playing, cue_brand, NOW()
FROM public.players
ON CONFLICT (player_id) DO UPDATE
  SET bio           = EXCLUDED.bio,
      banner_url    = EXCLUDED.banner_url,
      accent_color  = EXCLUDED.accent_color,
      nickname      = EXCLUDED.nickname,
      tagline       = EXCLUDED.tagline,
      home_venue    = EXCLUDED.home_venue,
      years_playing = EXCLUDED.years_playing,
      cue_brand     = EXCLUDED.cue_brand,
      updated_at    = NOW();

-- Rebuild players_public (still security_invoker = true) so detail columns
-- flow through player_profile_details RLS, and include the operational columns
-- (activated_at, inactivated_at, inactive_drops_applied, lock_in_right) so
-- client reads can safely use players_public everywhere instead of players.
DROP VIEW IF EXISTS public.players_public;
CREATE VIEW public.players_public
WITH (security_invoker = true) AS
SELECT
  p.id,
  p.profile_id,
  p.full_name,
  p.is_active,
  p.created_at,
  p.updated_at,
  pd.bio,
  p.preferred_discipline,
  p.avatar_url,
  pd.banner_url,
  pd.accent_color,
  pd.nickname,
  pd.tagline,
  pd.home_venue,
  pd.years_playing,
  pd.cue_brand,
  p.activated_at,
  p.inactivated_at,
  p.inactive_drops_applied,
  p.lock_in_right
FROM public.players p
LEFT JOIN public.player_profile_details pd
  ON pd.player_id = p.id;

REVOKE ALL ON public.players_public FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.players_public TO anon, authenticated;
GRANT ALL    ON public.players_public TO service_role;

COMMENT ON VIEW public.players_public IS
  'Public ladder view over players joined to RLS-protected player_profile_details (security_invoker = true). Detail columns evaluate to NULL whenever show_profile_details is false for non-owners/non-admins.';

-- Close direct SELECT on the 8 optional detail columns on public.players so
-- callers cannot bypass player_profile_details via /rest/v1/players.
-- UPDATE grants from 20260812050000 remain untouched; non-detail columns stay
-- readable for lookups and FKs.
REVOKE SELECT ON public.players FROM PUBLIC, anon, authenticated;
GRANT SELECT (
  id,
  profile_id,
  full_name,
  is_active,
  created_at,
  updated_at,
  preferred_discipline,
  avatar_url,
  activated_at,
  inactivated_at,
  inactive_drops_applied,
  lock_in_right
) ON public.players TO anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3. Comment safety: admin mute table, rate limiting, and retention
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.comment_mutes (
  profile_id UUID PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
  muted_by   UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  reason     TEXT CHECK (reason IS NULL OR char_length(reason) <= 200),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_comment_mutes_muted_by
  ON public.comment_mutes (muted_by);

ALTER TABLE public.comment_mutes ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.comment_mutes FROM PUBLIC, anon, authenticated;
-- SELECT is granted to anon so the security_invoker comments_with_author view
-- can LEFT JOIN it cleanly; RLS has no anon policy so anon always sees 0 rows.
GRANT SELECT                 ON public.comment_mutes TO anon;
GRANT SELECT, INSERT, DELETE ON public.comment_mutes TO authenticated;
GRANT ALL                    ON public.comment_mutes TO service_role;

DROP POLICY IF EXISTS "Admins and muted user can view comment mutes" ON public.comment_mutes;
CREATE POLICY "Admins and muted user can view comment mutes"
  ON public.comment_mutes
  FOR SELECT
  TO authenticated
  USING (
    profile_id = (SELECT auth.uid())
    OR EXISTS (
      SELECT 1
        FROM public.profiles p
       WHERE p.id = (SELECT auth.uid())
         AND p.role IN ('admin', 'super_admin')
    )
  );

DROP POLICY IF EXISTS "Admins can mute non-privileged commenters" ON public.comment_mutes;
CREATE POLICY "Admins can mute non-privileged commenters"
  ON public.comment_mutes
  FOR INSERT
  TO authenticated
  WITH CHECK (
    profile_id <> (SELECT auth.uid())
    AND (muted_by IS NULL OR muted_by = (SELECT auth.uid()))
    AND EXISTS (
      SELECT 1
        FROM public.profiles actor
       WHERE actor.id = (SELECT auth.uid())
         AND actor.role IN ('admin', 'super_admin')
    )
  );

-- Enforce target-role protection in a SECURITY DEFINER trigger because
-- public.profiles is own-row-only under RLS (so an RLS policy checking another
-- user's role in profiles would see 0 rows).
CREATE OR REPLACE FUNCTION public.guard_comment_mute_target()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_actor_id   uuid;
  v_actor_role text;
  v_target_role text;
BEGIN
  v_actor_id := COALESCE(NEW.muted_by, (SELECT auth.uid()));
  SELECT role INTO v_target_role FROM public.profiles WHERE id = NEW.profile_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Target profile not found.' USING ERRCODE = 'foreign_key_violation';
  END IF;

  IF v_actor_id IS NOT NULL THEN
    SELECT role INTO v_actor_role FROM public.profiles WHERE id = v_actor_id;
    IF v_target_role = 'super_admin' THEN
      RAISE EXCEPTION 'Super admins cannot be muted.' USING ERRCODE = 'insufficient_privilege';
    END IF;
    IF v_target_role = 'admin' AND v_actor_role IS DISTINCT FROM 'super_admin' THEN
      RAISE EXCEPTION 'Only a super admin can mute an admin.' USING ERRCODE = 'insufficient_privilege';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.guard_comment_mute_target() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS guard_comment_mute_target_trigger ON public.comment_mutes;
CREATE TRIGGER guard_comment_mute_target_trigger
  BEFORE INSERT ON public.comment_mutes
  FOR EACH ROW EXECUTE FUNCTION public.guard_comment_mute_target();

DROP POLICY IF EXISTS "Admins can unmute commenters" ON public.comment_mutes;
CREATE POLICY "Admins can unmute commenters"
  ON public.comment_mutes
  FOR DELETE
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
        FROM public.profiles p
       WHERE p.id = (SELECT auth.uid())
         AND p.role IN ('admin', 'super_admin')
    )
  );

COMMENT ON TABLE public.comment_mutes IS
  'Profiles muted by admins from posting new comments. Enforced inside populate_comment_author().';

-- Record mute/unmute actions in audit_events automatically.
CREATE OR REPLACE FUNCTION public.audit_comment_mute_change()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    INSERT INTO public.audit_events (actor_profile_id, action, target_type, target_id, detail)
    VALUES (
      COALESCE(NEW.muted_by, (SELECT auth.uid())),
      'comment_author_muted',
      'profile',
      NEW.profile_id,
      jsonb_build_object('reason', NEW.reason)
    );
    RETURN NEW;
  ELSIF TG_OP = 'DELETE' THEN
    INSERT INTO public.audit_events (actor_profile_id, action, target_type, target_id, detail)
    VALUES (
      (SELECT auth.uid()),
      'comment_author_unmuted',
      'profile',
      OLD.profile_id,
      '{}'::jsonb
    );
    RETURN OLD;
  END IF;
  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.audit_comment_mute_change() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS audit_comment_mute_change_trigger ON public.comment_mutes;
CREATE TRIGGER audit_comment_mute_change_trigger
  AFTER INSERT OR DELETE ON public.comment_mutes
  FOR EACH ROW EXECUTE FUNCTION public.audit_comment_mute_change();

-- Index to keep the per-user 60-second comment rate-limit check O(log n).
CREATE INDEX IF NOT EXISTS idx_comments_author_created
  ON public.comments (author_profile_id, created_at DESC);

-- Extend populate_comment_author() with mute enforcement and rate limiting.
CREATE OR REPLACE FUNCTION public.populate_comment_author()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_profile       record;
  v_player        record;
  v_recent_count  integer;
BEGIN
  NEW.body := btrim(COALESCE(NEW.body, ''));
  IF char_length(NEW.body) < 1 OR char_length(NEW.body) > 500 THEN
    RAISE EXCEPTION 'Comment must be between 1 and 500 characters.'
      USING ERRCODE = 'check_violation';
  END IF;

  IF NEW.target_type = 'match' THEN
    IF NOT EXISTS (SELECT 1 FROM public.matches m WHERE m.id = NEW.target_id) THEN
      RAISE EXCEPTION 'Match not found.' USING ERRCODE = 'foreign_key_violation';
    END IF;
  ELSIF NEW.target_type = 'activity' THEN
    IF NOT EXISTS (SELECT 1 FROM public.activity_feed a WHERE a.id = NEW.target_id) THEN
      RAISE EXCEPTION 'Activity item not found.' USING ERRCODE = 'foreign_key_violation';
    END IF;
  END IF;

  SELECT id, role, username, display_name
    INTO v_profile
    FROM public.profiles
   WHERE id = NEW.author_profile_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Author profile not found.' USING ERRCODE = 'insufficient_privilege';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.comment_mutes cm WHERE cm.profile_id = NEW.author_profile_id
  ) THEN
    RAISE EXCEPTION 'Your account has been muted from posting comments.'
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  IF v_profile.role NOT IN ('admin', 'super_admin') THEN
    SELECT count(*)
      INTO v_recent_count
      FROM public.comments c
     WHERE c.author_profile_id = NEW.author_profile_id
       AND c.created_at >= NOW() - INTERVAL '1 minute';

    IF v_recent_count >= 5 THEN
      RAISE EXCEPTION 'Too many comments in a short time. Please wait a minute and try again.'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  NEW.author_role := v_profile.role;

  IF v_profile.role = 'guest' THEN
    IF v_profile.username IS NULL OR char_length(btrim(v_profile.username)) < 2 THEN
      RAISE EXCEPTION 'Choose a guest username before commenting.'
        USING ERRCODE = 'check_violation';
    END IF;
    NEW.author_name := v_profile.username;
    NEW.author_player_id := NULL;
  ELSE
    SELECT id, full_name
      INTO v_player
      FROM public.players
     WHERE profile_id = NEW.author_profile_id;

    IF v_player.id IS NULL AND v_profile.role = 'player' THEN
      RAISE EXCEPTION 'Claim your league profile before commenting.'
        USING ERRCODE = 'insufficient_privilege';
    END IF;

    NEW.author_player_id := v_player.id;
    NEW.author_name := COALESCE(
      v_player.full_name,
      NULLIF(btrim(COALESCE(v_profile.display_name, '')), ''),
      'League Admin'
    );
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.populate_comment_author() FROM PUBLIC, anon, authenticated;

-- Extend monthly retention cleanup to prune comments older than 2 years.
CREATE OR REPLACE FUNCTION public.prune_old_records()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_notifications integer;
  v_activity      integer;
  v_comments      integer;
BEGIN
  WITH deleted AS (
    DELETE FROM public.notifications
    WHERE is_read = true
      AND created_at < now() - INTERVAL '180 days'
    RETURNING 1
  )
  SELECT count(*) INTO v_notifications FROM deleted;

  WITH deleted AS (
    DELETE FROM public.activity_feed
    WHERE created_at < now() - INTERVAL '2 years'
    RETURNING 1
  )
  SELECT count(*) INTO v_activity FROM deleted;

  WITH deleted AS (
    DELETE FROM public.comments
    WHERE created_at < now() - INTERVAL '2 years'
    RETURNING 1
  )
  SELECT count(*) INTO v_comments FROM deleted;

  RETURN jsonb_build_object(
    'notifications_deleted', v_notifications,
    'activity_feed_deleted', v_activity,
    'comments_deleted', v_comments,
    'ran_at', now()
  );
END;
$$;

REVOKE ALL ON FUNCTION public.prune_old_records() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.prune_old_records() TO service_role;
