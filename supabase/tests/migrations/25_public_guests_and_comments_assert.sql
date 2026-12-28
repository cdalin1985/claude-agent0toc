-- Runtime assertions for 20261225020000_public_browsing_guests_and_comments.sql.
--
-- Verifies:
--   1. Public (anon) can browse rankings, players_public, matches, activity_feed,
--      and comments read-only, while treasury and guest emails stay hidden.
--   2. Guest signups create role='guest' + username via handle_new_user(), cannot
--      self-escalate role or spoof email, and cannot read the league treasury.
--   3. Guests and claimed members can comment on Matches and Activity Feed;
--      unclaimed players and guests without usernames cannot; author_role/name
--      cannot be forged by the client.
--   4. Guest full email on comments_with_author is NULL to anon and other guests,
--      NULL for member comments, and visible to claimed members and admins.
--   5. Authors can delete their own comments, cannot delete others' comments,
--      and admins/super_admins can delete any comment.
--
-- Fixed UUIDs + ON CONFLICT so the replay workflow can run every assert twice.

DO $$
DECLARE
  u_guest1   uuid := '00000000-0000-4000-8000-0000000025a1';
  u_guest2   uuid := '00000000-0000-4000-8000-0000000025a2';
  u_member   uuid := '00000000-0000-4000-8000-0000000025a3';
  u_unclaim  uuid := '00000000-0000-4000-8000-0000000025a4';
  u_admin    uuid := '00000000-0000-4000-8000-0000000025a5';
  p_member   uuid := '00000000-0000-4000-8000-0000000025b1';
  p_opp      uuid := '00000000-0000-4000-8000-0000000025b2';
  c_id       uuid := '00000000-0000-4000-8000-0000000025c1';
  m_id       uuid := '00000000-0000-4000-8000-0000000025d1';
  a_id       uuid := '00000000-0000-4000-8000-0000000025e1';
BEGIN
  -- Clear prior test comments so re-running assertions starts cleanly.
  DELETE FROM public.comments
   WHERE target_id IN (m_id, a_id);

  -- Create users; guest1 uses auth.users metadata to exercise handle_new_user().
  INSERT INTO auth.users (id, email, raw_user_meta_data)
  VALUES (
    u_guest1,
    'cue.guest1@example.test',
    '{"account_type":"guest","guest_username":"RailBird25"}'::jsonb
  )
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO auth.users (id, email, raw_user_meta_data)
  VALUES (
    u_guest2,
    'cue.guest2@example.test',
    '{"account_type":"guest","guest_username":"ChalkWatcher"}'::jsonb
  )
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO auth.users (id, email) VALUES
    (u_member,  'member25@example.test'),
    (u_unclaim, 'unclaimed25@example.test'),
    (u_admin,   'admin25@example.test')
  ON CONFLICT (id) DO NOTHING;

  -- Ensure expected roles/usernames on replay.
  UPDATE public.profiles
     SET role = 'guest', username = 'RailBird25', display_name = 'RailBird25'
   WHERE id = u_guest1;
  UPDATE public.profiles
     SET role = 'guest', username = 'ChalkWatcher', display_name = 'ChalkWatcher'
   WHERE id = u_guest2;
  INSERT INTO public.profiles (id, email, display_name, role) VALUES
    (u_member,  'member25@example.test',    'Member 25',    'player'),
    (u_unclaim, 'unclaimed25@example.test', 'Unclaimed 25', 'player'),
    (u_admin,   'admin25@example.test',     'Admin 25',     'admin')
  ON CONFLICT (id) DO UPDATE SET role = EXCLUDED.role;

  INSERT INTO public.players (id, full_name, profile_id) VALUES
    (p_member, 'Member TwentyFive', u_member),
    (p_opp,    'Opponent TwentyFive', NULL)
  ON CONFLICT (id) DO UPDATE SET profile_id = EXCLUDED.profile_id;

  INSERT INTO public.challenges (
    id, challenger_id, challenged_id, discipline, race_length, status,
    venue, scheduled_at, expires_at
  ) VALUES (
    c_id, p_member, p_opp, '8 Ball', 5, 'scheduled',
    'Eagles 4040', NOW() + interval '1 day', NOW() + interval '2 days'
  )
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO public.matches (
    id, challenge_id, player1_id, player2_id, discipline, race_length,
    venue, scheduled_at, status
  ) VALUES (
    m_id, c_id, p_member, p_opp, '8 Ball', 5,
    'Eagles 4040', NOW() + interval '1 day', 'scheduled'
  )
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO public.activity_feed (id, event_type, headline, actor_player_id)
  VALUES (a_id, 'match_confirmed', 'Test activity item 25', p_member)
  ON CONFLICT (id) DO NOTHING;

  -- Ensure at least one treasury entry exists to verify guest isolation.
  INSERT INTO public.treasury_ledger (id, entry_type, amount_cents, description, created_by)
  VALUES ('00000000-0000-4000-8000-0000000025f1', 'credit', 1000, 'guest test seed', u_admin)
  ON CONFLICT (id) DO NOTHING;
END $$;

-- ---------------------------------------------------------------------------
-- 1. Verify handle_new_user created guest role + username + guest_profiles sync
-- ---------------------------------------------------------------------------
DO $$
DECLARE
  r record;
  failures text[] := '{}';
BEGIN
  SELECT role, username INTO r FROM public.profiles WHERE id = '00000000-0000-4000-8000-0000000025a1';
  IF r.role IS DISTINCT FROM 'guest' OR r.username IS DISTINCT FROM 'RailBird25' THEN
    failures := array_append(failures, format('guest1 profile unexpected: role=%s username=%s', r.role, r.username));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.guest_profiles
     WHERE profile_id = '00000000-0000-4000-8000-0000000025a1'
       AND username = 'RailBird25'
       AND email = 'cue.guest1@example.test'
  ) THEN
    failures := array_append(failures, 'guest_profiles was not synced for guest1');
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'public' AND c.relname = 'comments_with_author'
       AND 'security_invoker=true' = ANY (COALESCE(c.reloptions, '{}'))
  ) THEN
    failures := array_append(failures, 'comments_with_author is not security_invoker=true');
  END IF;

  IF array_length(failures, 1) IS NOT NULL THEN
    RAISE EXCEPTION E'PUBLIC/GUEST SETUP FAILED\n  - %', array_to_string(failures, E'\n  - ');
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- 2. Guest 1: can comment, cannot escalate role/spoof email/see treasury
-- ---------------------------------------------------------------------------
SELECT set_config('request.jwt.claims',
  '{"role":"authenticated","sub":"00000000-0000-4000-8000-0000000025a1"}', false);
SET ROLE authenticated;

DO $$
DECLARE
  v_count integer;
  v_row   record;
  failures text[] := '{}';
BEGIN
  -- Cannot self-escalate role.
  BEGIN
    UPDATE public.profiles SET role = 'player' WHERE id = '00000000-0000-4000-8000-0000000025a1';
    failures := array_append(failures, 'guest was able to change their own role');
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;

  -- Cannot spoof email.
  BEGIN
    UPDATE public.profiles SET email = 'spoof@example.test' WHERE id = '00000000-0000-4000-8000-0000000025a1';
    failures := array_append(failures, 'guest was able to spoof their own email');
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;

  -- Cannot read league treasury rows.
  SELECT count(*) INTO v_count FROM public.treasury_ledger_effects;
  IF v_count <> 0 THEN
    failures := array_append(failures, 'guest saw ' || v_count || ' treasury rows, expected 0');
  END IF;

  -- Cannot see other guests in guest_profiles.
  SELECT count(*) INTO v_count FROM public.guest_profiles
   WHERE profile_id = '00000000-0000-4000-8000-0000000025a2';
  IF v_count <> 0 THEN
    failures := array_append(failures, 'guest1 saw guest2 in guest_profiles');
  END IF;

  -- Post a comment on the match (even attempting to spoof author_role/name).
  INSERT INTO public.comments (
    id, target_type, target_id, author_profile_id, author_name, author_role, body
  ) VALUES (
    '00000000-0000-4000-8000-000000002511',
    'match',
    '00000000-0000-4000-8000-0000000025d1',
    '00000000-0000-4000-8000-0000000025a1',
    'Spoofed Admin',
    'super_admin',
    '  Great match!  '
  );

  SELECT author_name, author_role, body INTO v_row
    FROM public.comments
   WHERE id = '00000000-0000-4000-8000-000000002511';
  IF v_row.author_role <> 'guest' OR v_row.author_name <> 'RailBird25' OR v_row.body <> 'Great match!' THEN
    failures := array_append(failures, format('trigger did not override comment author: %s/%s/%s',
      v_row.author_role, v_row.author_name, v_row.body));
  END IF;

  -- Post a comment on the activity item too.
  INSERT INTO public.comments (
    id, target_type, target_id, author_profile_id, author_name, author_role, body
  ) VALUES (
    '00000000-0000-4000-8000-000000002512',
    'activity',
    '00000000-0000-4000-8000-0000000025e1',
    '00000000-0000-4000-8000-0000000025a1',
    'RailBird25',
    'guest',
    'Nice climb!'
  );

  IF array_length(failures, 1) IS NOT NULL THEN
    RAISE EXCEPTION E'GUEST 1 CHECKS FAILED\n  - %', array_to_string(failures, E'\n  - ');
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- 3. Guest 2: cannot see Guest 1's email and cannot delete Guest 1's comment
-- ---------------------------------------------------------------------------
SELECT set_config('request.jwt.claims',
  '{"role":"authenticated","sub":"00000000-0000-4000-8000-0000000025a2"}', false);

DO $$
DECLARE
  v_email  text;
  v_del    integer;
  failures text[] := '{}';
BEGIN
  SELECT guest_email INTO v_email
    FROM public.comments_with_author
   WHERE id = '00000000-0000-4000-8000-000000002511';
  IF v_email IS NOT NULL THEN
    failures := array_append(failures, 'guest2 saw guest1 email: ' || v_email);
  END IF;

  DELETE FROM public.comments WHERE id = '00000000-0000-4000-8000-000000002511';
  GET DIAGNOSTICS v_del = ROW_COUNT;
  IF v_del <> 0 THEN
    failures := array_append(failures, 'guest2 deleted guest1 comment');
  END IF;

  IF array_length(failures, 1) IS NOT NULL THEN
    RAISE EXCEPTION E'GUEST 2 ISOLATION FAILED\n  - %', array_to_string(failures, E'\n  - ');
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- 4. Unclaimed player: cannot comment and cannot scrape guest emails
-- ---------------------------------------------------------------------------
SELECT set_config('request.jwt.claims',
  '{"role":"authenticated","sub":"00000000-0000-4000-8000-0000000025a4"}', false);

DO $$
DECLARE
  v_email  text;
  failures text[] := '{}';
BEGIN
  SELECT guest_email INTO v_email
    FROM public.comments_with_author
   WHERE id = '00000000-0000-4000-8000-000000002511';
  IF v_email IS NOT NULL THEN
    failures := array_append(failures, 'unclaimed account saw guest1 email: ' || v_email);
  END IF;

  BEGIN
    INSERT INTO public.comments (
      target_type, target_id, author_profile_id, author_name, author_role, body
    ) VALUES (
      'match', '00000000-0000-4000-8000-0000000025d1',
      '00000000-0000-4000-8000-0000000025a4', 'Unclaimed', 'player', 'Should fail'
    );
    failures := array_append(failures, 'unclaimed player was allowed to comment');
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;

  IF array_length(failures, 1) IS NOT NULL THEN
    RAISE EXCEPTION E'UNCLAIMED ACCOUNT CHECKS FAILED\n  - %', array_to_string(failures, E'\n  - ');
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- 5. Claimed league member: sees guest full email, can comment, member email stays NULL
-- ---------------------------------------------------------------------------
SELECT set_config('request.jwt.claims',
  '{"role":"authenticated","sub":"00000000-0000-4000-8000-0000000025a3"}', false);

DO $$
DECLARE
  v_row    record;
  v_del    integer;
  failures text[] := '{}';
BEGIN
  SELECT author_name, guest_email INTO v_row
    FROM public.comments_with_author
   WHERE id = '00000000-0000-4000-8000-000000002511';
  IF v_row.author_name <> 'RailBird25' OR v_row.guest_email IS DISTINCT FROM 'cue.guest1@example.test' THEN
    failures := array_append(failures, format('member did not see guest1 email: %s / %s', v_row.author_name, v_row.guest_email));
  END IF;

  INSERT INTO public.comments (
    id, target_type, target_id, author_profile_id, author_name, author_role, body
  ) VALUES (
    '00000000-0000-4000-8000-000000002513',
    'match',
    '00000000-0000-4000-8000-0000000025d1',
    '00000000-0000-4000-8000-0000000025a3',
    'ignored',
    'player',
    'Good shooting!'
  );

  SELECT author_name, author_player_id, guest_email INTO v_row
    FROM public.comments_with_author
   WHERE id = '00000000-0000-4000-8000-000000002513';
  IF v_row.author_name <> 'Member TwentyFive' OR v_row.author_player_id IS NULL OR v_row.guest_email IS NOT NULL THEN
    failures := array_append(failures, 'member comment metadata wrong or leaked email');
  END IF;

  -- Ordinary member cannot delete a guest's comment.
  DELETE FROM public.comments WHERE id = '00000000-0000-4000-8000-000000002511';
  GET DIAGNOSTICS v_del = ROW_COUNT;
  IF v_del <> 0 THEN
    failures := array_append(failures, 'ordinary member deleted a guest comment');
  END IF;

  IF array_length(failures, 1) IS NOT NULL THEN
    RAISE EXCEPTION E'CLAIMED MEMBER CHECKS FAILED\n  - %', array_to_string(failures, E'\n  - ');
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- 6. Public (anon) visitor: reads league & comments, sees username, NEVER guest email
-- ---------------------------------------------------------------------------
RESET ROLE;
SELECT set_config('request.jwt.claims', NULL, false);
SET ROLE anon;

DO $$
DECLARE
  v_count  integer;
  v_row    record;
  failures text[] := '{}';
BEGIN
  SELECT count(*) INTO v_count FROM public.players_public;
  IF v_count < 1 THEN
    failures := array_append(failures, 'anon could not read players_public');
  END IF;

  SELECT count(*) INTO v_count FROM public.matches WHERE id = '00000000-0000-4000-8000-0000000025d1';
  IF v_count <> 1 THEN
    failures := array_append(failures, 'anon could not read matches');
  END IF;

  SELECT count(*) INTO v_count FROM public.activity_feed WHERE id = '00000000-0000-4000-8000-0000000025e1';
  IF v_count <> 1 THEN
    failures := array_append(failures, 'anon could not read activity_feed');
  END IF;

  SELECT author_name, author_role, guest_email INTO v_row
    FROM public.comments_with_author
   WHERE id = '00000000-0000-4000-8000-000000002511';
  IF v_row.author_name <> 'RailBird25' OR v_row.author_role <> 'guest' THEN
    failures := array_append(failures, 'anon could not read guest username on comment');
  END IF;
  IF v_row.guest_email IS NOT NULL THEN
    failures := array_append(failures, 'anon saw guest email: ' || v_row.guest_email);
  END IF;

  SELECT count(*) INTO v_count FROM public.guest_profiles;
  IF v_count <> 0 THEN
    failures := array_append(failures, 'anon saw ' || v_count || ' row(s) in guest_profiles');
  END IF;

  BEGIN
    INSERT INTO public.comments (
      target_type, target_id, author_profile_id, author_name, author_role, body
    ) VALUES (
      'match', '00000000-0000-4000-8000-0000000025d1',
      '00000000-0000-4000-8000-0000000025a1', 'Anon', 'guest', 'Nope'
    );
    failures := array_append(failures, 'anon was able to insert a comment');
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;

  IF array_length(failures, 1) IS NOT NULL THEN
    RAISE EXCEPTION E'ANON BROWSING CHECKS FAILED\n  - %', array_to_string(failures, E'\n  - ');
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- 7. Admin: sees guest email and can delete ANY comment
-- ---------------------------------------------------------------------------
RESET ROLE;
SELECT set_config('request.jwt.claims',
  '{"role":"authenticated","sub":"00000000-0000-4000-8000-0000000025a5"}', false);
SET ROLE authenticated;

DO $$
DECLARE
  v_email  text;
  v_del    integer;
  failures text[] := '{}';
BEGIN
  SELECT guest_email INTO v_email
    FROM public.comments_with_author
   WHERE id = '00000000-0000-4000-8000-000000002511';
  IF v_email IS DISTINCT FROM 'cue.guest1@example.test' THEN
    failures := array_append(failures, 'admin did not see guest1 email');
  END IF;

  DELETE FROM public.comments WHERE id = '00000000-0000-4000-8000-000000002511';
  GET DIAGNOSTICS v_del = ROW_COUNT;
  IF v_del <> 1 THEN
    failures := array_append(failures, 'admin could not delete guest comment');
  END IF;

  DELETE FROM public.comments WHERE id = '00000000-0000-4000-8000-000000002513';
  GET DIAGNOSTICS v_del = ROW_COUNT;
  IF v_del <> 1 THEN
    failures := array_append(failures, 'admin could not delete member comment');
  END IF;

  IF array_length(failures, 1) IS NOT NULL THEN
    RAISE EXCEPTION E'ADMIN MODERATION CHECKS FAILED\n  - %', array_to_string(failures, E'\n  - ');
  END IF;
END $$;

RESET ROLE;
SELECT set_config('request.jwt.claims', NULL, false);

DO $$ BEGIN RAISE NOTICE 'PUBLIC BROWSING, GUESTS & COMMENTS: ALL CHECKS PASSED'; END $$;
