-- Runtime assertions for 20261228040000_security_privacy_and_comment_safety.sql.
--
-- Verifies behaviorally:
--   1. Treasury and match-fee activity_feed rows are hidden from anon and
--      guests, while remaining visible to league members and admins.
--   2. Direct SELECT on private profile-detail columns of public.players is
--      refused for anon and authenticated, and public.player_profile_details
--      withholds hidden details from non-owners while players_public stays
--      security_invoker=true and serves owners & admins unredacted.
--   3. Comments enforce per-user rate limiting (5/min for non-admins), admin
--      mute/unmute via public.comment_mutes (with audit_events logging), and
--      2-year retention in public.prune_old_records().
--
-- Fixed UUIDs + ON CONFLICT so replay runs cleanly twice.

DO $$
DECLARE
  u_guest   uuid := '00000000-0000-4000-8000-0000000026a1';
  u_member  uuid := '00000000-0000-4000-8000-0000000026a2';
  u_hider   uuid := '00000000-0000-4000-8000-0000000026a3';
  u_admin   uuid := '00000000-0000-4000-8000-0000000026a4';
  u_sadmin  uuid := '00000000-0000-4000-8000-0000000026a5';
  p_member  uuid := '00000000-0000-4000-8000-0000000026b1';
  p_hider   uuid := '00000000-0000-4000-8000-0000000026b2';
  a_public  uuid := '00000000-0000-4000-8000-0000000026e1';
  a_treas   uuid := '00000000-0000-4000-8000-0000000026e2';
  a_fee     uuid := '00000000-0000-4000-8000-0000000026e3';
BEGIN
  DELETE FROM public.comment_mutes WHERE profile_id IN (u_guest, u_member, u_admin, u_sadmin);
  DELETE FROM public.comments WHERE author_profile_id IN (u_guest, u_member) OR target_id = a_public;

  INSERT INTO auth.users (id, email, raw_user_meta_data)
  VALUES (u_guest, 'guest26@example.test', '{"account_type":"guest","guest_username":"Guest26"}'::jsonb)
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO auth.users (id, email) VALUES
    (u_member, 'member26@example.test'),
    (u_hider,  'hider26@example.test'),
    (u_admin,  'admin26@example.test'),
    (u_sadmin, 'sadmin26@example.test')
  ON CONFLICT (id) DO NOTHING;

  UPDATE public.profiles
     SET role = 'guest', username = 'Guest26', display_name = 'Guest26'
   WHERE id = u_guest;

  INSERT INTO public.profiles (id, email, display_name, role) VALUES
    (u_member, 'member26@example.test', 'Member 26', 'player'),
    (u_hider,  'hider26@example.test',  'Hider 26',  'player'),
    (u_admin,  'admin26@example.test',  'Admin 26',  'admin'),
    (u_sadmin, 'sadmin26@example.test', 'SAdmin 26', 'super_admin')
  ON CONFLICT (id) DO UPDATE SET role = EXCLUDED.role;

  INSERT INTO public.players (id, full_name, profile_id, bio, nickname, home_venue)
  VALUES
    (p_member, 'Member TwentySix', u_member, 'Open bio 26', 'Open26', 'Eagles 4040'),
    (p_hider,  'Hider TwentySix',  u_hider,  'Secret bio 26', 'Secret26', 'Valley Hub')
  ON CONFLICT (id) DO UPDATE
    SET profile_id = EXCLUDED.profile_id,
        bio        = EXCLUDED.bio,
        nickname   = EXCLUDED.nickname,
        home_venue = EXCLUDED.home_venue;

  INSERT INTO public.player_preferences (player_id, show_profile_details)
  VALUES (p_member, TRUE), (p_hider, FALSE)
  ON CONFLICT (player_id) DO UPDATE SET show_profile_details = EXCLUDED.show_profile_details;

  INSERT INTO public.activity_feed (id, event_type, headline, actor_player_id) VALUES
    (a_public, 'match_confirmed',       'Public match headline 26', p_member),
    (a_treas,  'treasury_entry_credit', 'Admin added $50.00 credit to league treasury · Secret', NULL),
    (a_fee,    'match_fee_recorded',    'Member TwentySix paid the $5 match fee · Venmo', p_member)
  ON CONFLICT (id) DO NOTHING;
END $$;

-- ---------------------------------------------------------------------------
-- 1. Check security_invoker on players_public & comments_with_author
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  failures text[] := '{}';
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'public' AND c.relname = 'players_public'
       AND 'security_invoker=true' = ANY (COALESCE(c.reloptions, '{}'))
  ) THEN
    failures := array_append(failures, 'players_public is not security_invoker=true');
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'public' AND c.relname = 'comments_with_author'
       AND 'security_invoker=true' = ANY (COALESCE(c.reloptions, '{}'))
  ) THEN
    failures := array_append(failures, 'comments_with_author is not security_invoker=true');
  END IF;

  IF array_length(failures, 1) IS NOT NULL THEN
    RAISE EXCEPTION E'VIEW SECURITY CHECK FAILED\n  - %', array_to_string(failures, E'\n  - ');
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- 2. Anon checks: treasury feed hidden, players.bio refused, details hidden
-- ---------------------------------------------------------------------------
RESET ROLE;
SELECT set_config('request.jwt.claims', NULL, false);
SET ROLE anon;

DO $$
DECLARE
  v_count  integer;
  v_bio    text;
  failures text[] := '{}';
BEGIN
  SELECT count(*) INTO v_count
    FROM public.activity_feed
   WHERE id IN ('00000000-0000-4000-8000-0000000026e2', '00000000-0000-4000-8000-0000000026e3');
  IF v_count <> 0 THEN
    failures := array_append(failures, 'anon saw ' || v_count || ' treasury/fee activity_feed rows');
  END IF;

  SELECT count(*) INTO v_count
    FROM public.activity_feed
   WHERE id = '00000000-0000-4000-8000-0000000026e1';
  IF v_count <> 1 THEN
    failures := array_append(failures, 'anon could not see public match_confirmed activity row');
  END IF;

  BEGIN
    EXECUTE 'SELECT bio FROM public.players WHERE id = ''00000000-0000-4000-8000-0000000026b2''' INTO v_bio;
    failures := array_append(failures, 'anon was allowed to SELECT bio directly from public.players');
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;

  SELECT count(*) INTO v_count
    FROM public.player_profile_details
   WHERE player_id = '00000000-0000-4000-8000-0000000026b2';
  IF v_count <> 0 THEN
    failures := array_append(failures, 'anon read hidden row from player_profile_details');
  END IF;

  SELECT bio INTO v_bio
    FROM public.players_public
   WHERE id = '00000000-0000-4000-8000-0000000026b2';
  IF v_bio IS NOT NULL THEN
    failures := array_append(failures, 'anon read hidden bio from players_public');
  END IF;

  IF array_length(failures, 1) IS NOT NULL THEN
    RAISE EXCEPTION E'ANON HARDENING CHECKS FAILED\n  - %', array_to_string(failures, E'\n  - ');
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- 3. Guest checks: treasury feed hidden, rate limit enforced at 5/min
-- ---------------------------------------------------------------------------
RESET ROLE;
SELECT set_config('request.jwt.claims',
  '{"role":"authenticated","sub":"00000000-0000-4000-8000-0000000026a1"}', false);
SET ROLE authenticated;

DO $$
DECLARE
  v_count  integer;
  v_bio    text;
  i        integer;
  failures text[] := '{}';
BEGIN
  SELECT count(*) INTO v_count
    FROM public.activity_feed
   WHERE id IN ('00000000-0000-4000-8000-0000000026e2', '00000000-0000-4000-8000-0000000026e3');
  IF v_count <> 0 THEN
    failures := array_append(failures, 'guest saw ' || v_count || ' treasury/fee activity_feed rows');
  END IF;

  BEGIN
    EXECUTE 'SELECT bio FROM public.players WHERE id = ''00000000-0000-4000-8000-0000000026b2''' INTO v_bio;
    failures := array_append(failures, 'guest was allowed to SELECT bio directly from public.players');
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;

  -- Guest cannot mute anyone.
  BEGIN
    INSERT INTO public.comment_mutes (profile_id, muted_by)
    VALUES ('00000000-0000-4000-8000-0000000026a2', '00000000-0000-4000-8000-0000000026a1');
    failures := array_append(failures, 'guest was able to insert into comment_mutes');
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;

  -- First 5 comments within 60 seconds succeed.
  FOR i IN 1..5 LOOP
    INSERT INTO public.comments (target_type, target_id, author_profile_id, author_name, author_role, body)
    VALUES ('activity', '00000000-0000-4000-8000-0000000026e1',
            '00000000-0000-4000-8000-0000000026a1', 'Guest26', 'guest', 'Comment #' || i);
  END LOOP;

  -- 6th comment within 60 seconds is rejected.
  BEGIN
    INSERT INTO public.comments (target_type, target_id, author_profile_id, author_name, author_role, body)
    VALUES ('activity', '00000000-0000-4000-8000-0000000026e1',
            '00000000-0000-4000-8000-0000000026a1', 'Guest26', 'guest', 'Comment #6 spam');
    failures := array_append(failures, 'guest exceeded 5 comments per minute rate limit');
  EXCEPTION WHEN check_violation THEN NULL;
  END;

  IF array_length(failures, 1) IS NOT NULL THEN
    RAISE EXCEPTION E'GUEST HARDENING CHECKS FAILED\n  - %', array_to_string(failures, E'\n  - ');
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- 4. Member sees treasury activity rows; owner & admin see hidden details
-- ---------------------------------------------------------------------------
SELECT set_config('request.jwt.claims',
  '{"role":"authenticated","sub":"00000000-0000-4000-8000-0000000026a2"}', false);

DO $$
DECLARE
  v_count  integer;
  v_bio    text;
  failures text[] := '{}';
BEGIN
  SELECT count(*) INTO v_count
    FROM public.activity_feed
   WHERE id IN ('00000000-0000-4000-8000-0000000026e2', '00000000-0000-4000-8000-0000000026e3');
  IF v_count <> 2 THEN
    failures := array_append(failures, 'member saw ' || v_count || ' treasury/fee activity rows, expected 2');
  END IF;

  SELECT bio INTO v_bio FROM public.players_public WHERE id = '00000000-0000-4000-8000-0000000026b2';
  IF v_bio IS NOT NULL THEN
    failures := array_append(failures, 'other member saw hidden bio through players_public');
  END IF;

  IF array_length(failures, 1) IS NOT NULL THEN
    RAISE EXCEPTION E'MEMBER HARDENING CHECKS FAILED\n  - %', array_to_string(failures, E'\n  - ');
  END IF;
END $$;

-- Admin can view hidden details via players_public, mute guest, cannot mute super_admin.
SELECT set_config('request.jwt.claims',
  '{"role":"authenticated","sub":"00000000-0000-4000-8000-0000000026a4"}', false);

DO $$
DECLARE
  v_bio    text;
  v_muted  boolean;
  failures text[] := '{}';
BEGIN
  SELECT bio INTO v_bio FROM public.players_public WHERE id = '00000000-0000-4000-8000-0000000026b2';
  IF v_bio IS DISTINCT FROM 'Secret bio 26' THEN
    failures := array_append(failures, 'admin could not read player bio via players_public');
  END IF;

  -- Admin cannot mute super_admin.
  BEGIN
    INSERT INTO public.comment_mutes (profile_id, muted_by)
    VALUES ('00000000-0000-4000-8000-0000000026a5', '00000000-0000-4000-8000-0000000026a4');
    failures := array_append(failures, 'admin was allowed to mute a super_admin');
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;

  -- Admin mutes guest.
  INSERT INTO public.comment_mutes (profile_id, muted_by, reason)
  VALUES ('00000000-0000-4000-8000-0000000026a1', '00000000-0000-4000-8000-0000000026a4', 'Spam');

  SELECT EXISTS (
    SELECT 1
      FROM public.comment_mutes
     WHERE profile_id = '00000000-0000-4000-8000-0000000026a1'
  ) INTO v_muted;
  IF v_muted IS DISTINCT FROM TRUE THEN
    failures := array_append(failures, 'admin did not see muted guest in comment_mutes');
  END IF;

  IF array_length(failures, 1) IS NOT NULL THEN
    RAISE EXCEPTION E'ADMIN MODERATION HARDENING CHECKS FAILED\n  - %', array_to_string(failures, E'\n  - ');
  END IF;
END $$;

-- Muted guest is blocked from commenting (even after clearing older rate-limit rows).
RESET ROLE;
DELETE FROM public.comments WHERE author_profile_id = '00000000-0000-4000-8000-0000000026a1';

SELECT set_config('request.jwt.claims',
  '{"role":"authenticated","sub":"00000000-0000-4000-8000-0000000026a1"}', false);
SET ROLE authenticated;

DO $$
DECLARE
  failures text[] := '{}';
BEGIN
  BEGIN
    INSERT INTO public.comments (target_type, target_id, author_profile_id, author_name, author_role, body)
    VALUES ('activity', '00000000-0000-4000-8000-0000000026e1',
            '00000000-0000-4000-8000-0000000026a1', 'Guest26', 'guest', 'Should be blocked by mute');
    failures := array_append(failures, 'muted guest was allowed to post a comment');
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;

  IF array_length(failures, 1) IS NOT NULL THEN
    RAISE EXCEPTION E'MUTE ENFORCEMENT FAILED\n  - %', array_to_string(failures, E'\n  - ');
  END IF;
END $$;

-- Admin unmutes guest, and retention prunes old comments.
SELECT set_config('request.jwt.claims',
  '{"role":"authenticated","sub":"00000000-0000-4000-8000-0000000026a4"}', false);
DELETE FROM public.comment_mutes WHERE profile_id = '00000000-0000-4000-8000-0000000026a1';

RESET ROLE;
SELECT set_config('request.jwt.claims', NULL, false);

DO $$
DECLARE
  v_old_c  uuid := '00000000-0000-4000-8000-0000000026c1';
  v_new_c  uuid := '00000000-0000-4000-8000-0000000026c2';
  v_res    jsonb;
  v_audits integer;
  failures text[] := '{}';
BEGIN
  SELECT count(*) INTO v_audits
    FROM public.audit_events
   WHERE target_id = '00000000-0000-4000-8000-0000000026a1'
     AND action IN ('comment_author_muted', 'comment_author_unmuted');
  IF v_audits < 2 THEN
    failures := array_append(failures, 'mute/unmute actions were not recorded in audit_events');
  END IF;

  DELETE FROM public.comments WHERE id IN (v_old_c, v_new_c);
  INSERT INTO public.comments (id, target_type, target_id, author_profile_id, author_name, author_role, body, created_at)
  VALUES
    (v_old_c, 'activity', '00000000-0000-4000-8000-0000000026e1',
     '00000000-0000-4000-8000-0000000026a1', 'Guest26', 'guest', 'Old comment', now() - INTERVAL '3 years'),
    (v_new_c, 'activity', '00000000-0000-4000-8000-0000000026e1',
     '00000000-0000-4000-8000-0000000026a1', 'Guest26', 'guest', 'Recent comment', now() - INTERVAL '10 days');

  v_res := public.prune_old_records();
  IF EXISTS (SELECT 1 FROM public.comments WHERE id = v_old_c) THEN
    failures := array_append(failures, 'comment older than 2 years survived prune_old_records()');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.comments WHERE id = v_new_c) THEN
    failures := array_append(failures, 'recent comment was deleted by prune_old_records()');
  END IF;
  IF COALESCE((v_res ->> 'comments_deleted')::integer, -1) < 1 THEN
    failures := array_append(failures, 'prune_old_records() did not report comments_deleted >= 1');
  END IF;

  IF array_length(failures, 1) IS NOT NULL THEN
    RAISE EXCEPTION E'RETENTION & AUDIT CHECKS FAILED\n  - %', array_to_string(failures, E'\n  - ');
  END IF;
END $$;

DO $$ BEGIN RAISE NOTICE 'SECURITY & PRIVACY HARDENING: ALL CHECKS PASSED'; END $$;
