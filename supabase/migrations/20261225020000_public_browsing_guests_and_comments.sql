-- Public read-only browsing, Guest accounts (email OTP + username), and
-- Match / Activity Feed comments.
--
-- Privacy & access model:
--   1. Public (anon) visitors can browse the ladder, player profiles, matches,
--      activity feed, rules, and comments read-only. Treasury, notifications,
--      profiles, push_subscriptions, audit_events, and roster emails stay closed.
--   2. Guests (profiles.role = 'guest') sign in with email OTP + a unique
--      username. They are read-only on the ladder (no challenges, no claiming a
--      player spot, no treasury access) and can post/delete their own comments
--      on Matches and Activity Feed items.
--   3. Guest usernames are shown publicly on comments. A guest's full email is
--      visible ONLY to signed-in claimed league members and admins (plus the
--      guest themselves), never to anon visitors or other guests. This is
--      enforced by RLS on public.guest_profiles behind the security_invoker
--      public.comments_with_author view, leaving public.profiles own-row-only.
--   4. Admins and super_admins can delete any comment.

-- ---------------------------------------------------------------------------
-- 1. profiles: allow role = 'guest' and add unique guest username
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT conname
      FROM pg_constraint
     WHERE conrelid = 'public.profiles'::regclass
       AND contype = 'c'
       AND pg_get_constraintdef(oid) LIKE '%role%'
  LOOP
    EXECUTE format('ALTER TABLE public.profiles DROP CONSTRAINT IF EXISTS %I', r.conname);
  END LOOP;
END $$;

ALTER TABLE public.profiles
  ADD CONSTRAINT profiles_role_check
  CHECK (role IN ('guest', 'player', 'admin', 'super_admin'));

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS username TEXT;

ALTER TABLE public.profiles
  DROP CONSTRAINT IF EXISTS profiles_username_valid;

ALTER TABLE public.profiles
  ADD CONSTRAINT profiles_username_valid CHECK (
    username IS NULL OR (
      btrim(username) = username
      AND char_length(username) BETWEEN 2 AND 24
      AND username ~ '^[A-Za-z0-9][A-Za-z0-9 _.-]{1,23}$'
    )
  );

CREATE UNIQUE INDEX IF NOT EXISTS idx_profiles_username_lower_unique
  ON public.profiles (lower(username))
  WHERE username IS NOT NULL;

COMMENT ON COLUMN public.profiles.username IS
  'Public handle for guest accounts (2-24 chars, case-insensitively unique). Shown on comments.';

-- ---------------------------------------------------------------------------
-- 2. handle_new_user(): support initial guest signup via user metadata
-- ---------------------------------------------------------------------------
-- Never escalates privilege: metadata can only select the lower-privilege
-- 'guest' role on initial signup. Existing profiles are untouched on conflict.
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_role text;
  v_raw_username text;
  v_username text := NULL;
BEGIN
  IF NEW.email = 'chase.dalin@gmail.com' THEN
    v_role := 'super_admin';
  ELSIF COALESCE(NEW.raw_user_meta_data ->> 'account_type', '') = 'guest' THEN
    v_role := 'guest';
  ELSE
    v_role := 'player';
  END IF;

  IF v_role = 'guest' THEN
    v_raw_username := btrim(COALESCE(NEW.raw_user_meta_data ->> 'guest_username', ''));
    IF char_length(v_raw_username) BETWEEN 2 AND 24
       AND v_raw_username ~ '^[A-Za-z0-9][A-Za-z0-9 _.-]{1,23}$'
       AND NOT EXISTS (
         SELECT 1 FROM public.profiles p WHERE lower(p.username) = lower(v_raw_username)
       ) THEN
      v_username := v_raw_username;
    END IF;
  END IF;

  BEGIN
    INSERT INTO public.profiles (id, email, role, username, display_name)
    VALUES (
      NEW.id,
      NEW.email,
      v_role,
      v_username,
      CASE WHEN v_role = 'guest' THEN v_username ELSE NULL END
    )
    ON CONFLICT (id) DO NOTHING;
  EXCEPTION WHEN unique_violation THEN
    -- Concurrent guest signup grabbed the same username; let auth signup
    -- succeed and let the guest pick another username inside the app.
    INSERT INTO public.profiles (id, email, role)
    VALUES (NEW.id, NEW.email, v_role)
    ON CONFLICT (id) DO NOTHING;
  END;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.handle_new_user() FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3. guard_privilege_columns(): also prevent authenticated email spoofing
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.guard_privilege_columns()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth
AS $$
DECLARE
  jwt_role text := current_setting('request.jwt.claims', true)::json ->> 'role';
BEGIN
  IF jwt_role = 'service_role' OR jwt_role IS NULL THEN
    RETURN NEW;
  END IF;

  IF TG_TABLE_NAME = 'profiles' THEN
    IF NEW.role IS DISTINCT FROM OLD.role THEN
      RAISE EXCEPTION 'Changing role is not permitted' USING ERRCODE = 'insufficient_privilege';
    END IF;
    IF NEW.email IS DISTINCT FROM OLD.email THEN
      RAISE EXCEPTION 'Changing email is not permitted' USING ERRCODE = 'insufficient_privilege';
    END IF;
  ELSIF TG_TABLE_NAME = 'players' THEN
    IF NEW.is_active IS DISTINCT FROM OLD.is_active THEN
      RAISE EXCEPTION 'Changing is_active is not permitted' USING ERRCODE = 'insufficient_privilege';
    END IF;
    IF NEW.full_name IS DISTINCT FROM OLD.full_name THEN
      RAISE EXCEPTION 'Changing full_name is not permitted' USING ERRCODE = 'insufficient_privilege';
    END IF;
    IF NEW.profile_id IS DISTINCT FROM OLD.profile_id THEN
      RAISE EXCEPTION 'Changing profile_id is not permitted' USING ERRCODE = 'insufficient_privilege';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.guard_privilege_columns() FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 4. Keep league treasury closed to guests as well as anon
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION private.treasury_ledger_for_members()
RETURNS SETOF public.treasury_ledger
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT tl.*
    FROM public.treasury_ledger tl
   WHERE COALESCE(current_setting('request.jwt.claims', true)::json ->> 'role', '') IN ('', 'service_role')
      OR EXISTS (
        SELECT 1
          FROM public.profiles p
         WHERE p.id = (SELECT auth.uid())
           AND p.role IN ('player', 'admin', 'super_admin')
      );
$$;

REVOKE ALL ON FUNCTION private.treasury_ledger_for_members() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.treasury_ledger_for_members() TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 5. Ensure public read-only SELECT grants for anon browsing
-- ---------------------------------------------------------------------------
-- Sensitive tables (treasury_*, notifications, push_subscriptions, profiles,
-- audit_events, player_roster_emails) are deliberately NOT granted to anon.
GRANT SELECT ON public.players                  TO anon, authenticated;
GRANT SELECT ON public.players_public           TO anon, authenticated;
GRANT SELECT ON public.rankings                 TO anon, authenticated;
GRANT SELECT ON public.player_reference_metrics TO anon, authenticated;
GRANT SELECT ON public.player_season_stats      TO anon, authenticated;
GRANT SELECT ON public.player_discipline_stats  TO anon, authenticated;
GRANT SELECT ON public.player_venue_stats       TO anon, authenticated;
GRANT SELECT ON public.player_preferences       TO anon, authenticated;
GRANT SELECT ON public.matches                  TO anon, authenticated;
GRANT SELECT ON public.challenges               TO anon, authenticated;
GRANT SELECT ON public.activity_feed            TO anon, authenticated;
GRANT SELECT ON public.league_settings          TO anon, authenticated;
GRANT SELECT ON public.cooldowns                TO anon, authenticated;

-- ---------------------------------------------------------------------------
-- 6. public.guest_profiles: guest email directory for members & admins only
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.guest_profiles (
  profile_id UUID PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
  username   TEXT NOT NULL,
  email      TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.guest_profiles ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.guest_profiles FROM PUBLIC, anon, authenticated;
-- SELECT is granted to anon so the security_invoker comments_with_author view
-- can LEFT JOIN it cleanly; RLS has no anon policy so anon always sees 0 rows.
GRANT SELECT ON public.guest_profiles TO anon, authenticated;
GRANT ALL    ON public.guest_profiles TO service_role;

DROP POLICY IF EXISTS "Members and admins can view guest profiles" ON public.guest_profiles;
CREATE POLICY "Members and admins can view guest profiles"
  ON public.guest_profiles
  FOR SELECT
  TO authenticated
  USING (
    profile_id = (SELECT auth.uid())
    OR EXISTS (
      SELECT 1
        FROM public.profiles p
       WHERE p.id = (SELECT auth.uid())
         AND (
           p.role IN ('admin', 'super_admin')
           OR (
             p.role = 'player'
             AND EXISTS (
               SELECT 1 FROM public.players pl WHERE pl.profile_id = p.id
             )
           )
         )
    )
  );

COMMENT ON TABLE public.guest_profiles IS
  'Directory of guest handles and emails synced from profiles. RLS restricts reads to claimed league members, admins, and the guest themselves; anon and other guests see 0 rows.';

-- ---------------------------------------------------------------------------
-- 7. public.comments + authoritative author trigger + security_invoker view
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.comments (
  id                UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  target_type       TEXT NOT NULL CHECK (target_type IN ('match', 'activity')),
  target_id         UUID NOT NULL,
  author_profile_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  author_player_id  UUID REFERENCES public.players(id) ON DELETE SET NULL,
  author_name       TEXT NOT NULL CHECK (char_length(btrim(author_name)) BETWEEN 1 AND 80),
  author_role       TEXT NOT NULL CHECK (author_role IN ('guest', 'player', 'admin', 'super_admin')),
  body              TEXT NOT NULL CHECK (char_length(btrim(body)) BETWEEN 1 AND 500),
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_comments_target_created
  ON public.comments (target_type, target_id, created_at);
CREATE INDEX IF NOT EXISTS idx_comments_author_profile_id
  ON public.comments (author_profile_id);
CREATE INDEX IF NOT EXISTS idx_comments_author_player_id
  ON public.comments (author_player_id);

ALTER TABLE public.comments ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.comments FROM PUBLIC, anon, authenticated;
GRANT SELECT         ON public.comments TO anon, authenticated;
GRANT INSERT, DELETE ON public.comments TO authenticated;
GRANT ALL            ON public.comments TO service_role;

DROP POLICY IF EXISTS "Anyone can view comments" ON public.comments;
CREATE POLICY "Anyone can view comments"
  ON public.comments
  FOR SELECT
  USING (true);

DROP POLICY IF EXISTS "Authenticated users can insert own comments" ON public.comments;
CREATE POLICY "Authenticated users can insert own comments"
  ON public.comments
  FOR INSERT
  TO authenticated
  WITH CHECK (author_profile_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS "Authors and admins can delete comments" ON public.comments;
CREATE POLICY "Authors and admins can delete comments"
  ON public.comments
  FOR DELETE
  TO authenticated
  USING (
    author_profile_id = (SELECT auth.uid())
    OR EXISTS (
      SELECT 1
        FROM public.profiles p
       WHERE p.id = (SELECT auth.uid())
         AND p.role IN ('admin', 'super_admin')
    )
  );

-- Keep guest_profiles (and guest comment author names) synced with profiles.
CREATE OR REPLACE FUNCTION public.sync_guest_profile()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.role = 'guest' AND NEW.username IS NOT NULL THEN
    INSERT INTO public.guest_profiles (profile_id, username, email, updated_at)
    VALUES (NEW.id, NEW.username, NEW.email, NOW())
    ON CONFLICT (profile_id) DO UPDATE
      SET username   = EXCLUDED.username,
          email      = EXCLUDED.email,
          updated_at = NOW();

    IF TG_OP = 'UPDATE' AND NEW.username IS DISTINCT FROM OLD.username THEN
      UPDATE public.comments
         SET author_name = NEW.username
       WHERE author_profile_id = NEW.id
         AND author_role = 'guest';
    END IF;
  ELSE
    DELETE FROM public.guest_profiles WHERE profile_id = NEW.id;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.sync_guest_profile() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS sync_guest_profile_trigger ON public.profiles;
CREATE TRIGGER sync_guest_profile_trigger
  AFTER INSERT OR UPDATE OF role, username, email ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_guest_profile();

-- Backfill any pre-existing guest profiles (idempotent).
INSERT INTO public.guest_profiles (profile_id, username, email, updated_at)
SELECT id, username, email, NOW()
  FROM public.profiles
 WHERE role = 'guest' AND username IS NOT NULL
ON CONFLICT (profile_id) DO UPDATE
  SET username = EXCLUDED.username,
      email    = EXCLUDED.email,
      updated_at = NOW();

-- Populate author_role, author_name, and author_player_id server-side so
-- clients can never forge another role or name, and ensure the target exists.
CREATE OR REPLACE FUNCTION public.populate_comment_author()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_profile record;
  v_player  record;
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

DROP TRIGGER IF EXISTS populate_comment_author_trigger ON public.comments;
CREATE TRIGGER populate_comment_author_trigger
  BEFORE INSERT ON public.comments
  FOR EACH ROW EXECUTE FUNCTION public.populate_comment_author();

-- Public view joining guest emails through guest_profiles RLS.
CREATE OR REPLACE VIEW public.comments_with_author
WITH (security_invoker = true) AS
SELECT
  c.id,
  c.target_type,
  c.target_id,
  c.author_profile_id,
  c.author_player_id,
  c.author_name,
  c.author_role,
  CASE
    WHEN c.author_role = 'guest' THEN gp.email
    ELSE NULL
  END AS guest_email,
  c.body,
  c.created_at
FROM public.comments c
LEFT JOIN public.guest_profiles gp
  ON gp.profile_id = c.author_profile_id
 AND c.author_role = 'guest';

REVOKE ALL ON public.comments_with_author FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.comments_with_author TO anon, authenticated, service_role;

COMMENT ON VIEW public.comments_with_author IS
  'Match and Activity Feed comments with author metadata. guest_email is populated via RLS on guest_profiles only for claimed league members, admins, and the guest author; anon and other guests see NULL.';

-- Enable Realtime on comments (idempotent; skipped on test DBs without the publication).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime')
     AND NOT EXISTS (
       SELECT 1 FROM pg_publication_tables
        WHERE pubname = 'supabase_realtime'
          AND schemaname = 'public'
          AND tablename = 'comments'
     ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.comments;
  END IF;
END $$;
