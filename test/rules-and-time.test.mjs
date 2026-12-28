import { readAdminSources } from './_adminSource.mjs';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';

const root = process.cwd();
const read = (...parts) => readFileSync(join(root, ...parts), 'utf8');

const migration = read('supabase', 'migrations', '20260807120000_enforce_match_window_and_reminders.sql');
const cooldownMigration = read('supabase', 'migrations', '20260807130000_unify_post_match_cooldowns.sql');
const resolveDispute = read('supabase', 'functions', 'resolve-dispute', 'index.ts');
const confirmMigration = read('supabase', 'migrations', '20261224112000_atomic_match_confirmation.sql');
const submitResult = read('supabase', 'functions', 'submit-result', 'index.ts');
const createChallenge = read('supabase', 'functions', 'create-challenge', 'index.ts');
const respondToChallenge = read('supabase', 'functions', 'respond-to-challenge', 'index.ts');
const databaseTypes = read('src', 'types', 'database.ts');
const rulesPage = read('src', 'pages', 'RulesPage.tsx');
const adminPage = readAdminSources();

// --- README rule: a winner who climbs also cools down -----------------------

test('a win that moves the winner up the list creates a cooldown for them too', () => {
  // README: "If you win (lower seed beats higher seed): ... You must wait 24
  // hours before challenging up again." The outcome itself is checked against a
  // real database in 24_atomic_confirmation_assert.sql.
  assert.match(confirmMigration, /PERFORM public\.apply_post_match_cooldowns\(\s*v_loser_id,\s*CASE WHEN v_climbed THEN v_winner_id END\s*\);/);
  // The old loser-only helper must be gone, not merely unused.
  assert.doesNotMatch(submitResult, /createPostLossCooldown/);
});

test('the climber cooldown is keyed off an actual ranking change, not merely winning', () => {
  // README: "If you defend your spot (higher seed wins): You can challenge up
  // immediately". A CASE with no ELSE is NULL, so a successful defence passes
  // null and gets no cooldown.
  assert.match(confirmMigration, /CASE WHEN v_climbed THEN v_winner_id END/);
  assert.doesNotMatch(confirmMigration, /apply_post_match_cooldowns\(\s*v_loser_id,\s*v_winner_id/);
});

test('the climb branch is entered on a lower seed winning, and rankChange is set only there', () => {
  // This is the line the whole rule turns on. Flip it to `<` and the cooldown
  // inverts -- defenders punished, climbers free. Positions are 1-based, so the
  // winner having the HIGHER number means they were the lower seed and climbed.
  assert.match(confirmMigration, /v_climbed := v_winner_old > v_loser_old;/);
  assert.equal((confirmMigration.match(/v_climbed :=/g) ?? []).length, 1, 'v_climbed should be decided exactly once');
  assert.match(confirmMigration, /IF v_climbed THEN\s*PERFORM public\.cascade_ranking_after_win\(v_winner_id, v_loser_id\);\s*END IF;/);
  assert.match(confirmMigration, /'rankChange', CASE WHEN v_climbed THEN/);
});

test('a cooldown blocks challenging up but not challenging down', () => {
  // README grants top-10 players a challenge DOWN 5 spots, and puts every
  // cooldown specifically on challenging up. `theirPos < myPos` is the whole
  // rule: drop it and a cooldown silently becomes a ban on playing at all.
  assert.match(createChallenge, /if \(myCooldown && theirPos < myPos\) \{/);
  assert.match(createChallenge, /You can still challenge down/);
});

test('every cooldown that should block an upward challenge is checked', () => {
  // The read was `.eq('type', 'post_match')`, so the two cooldowns added in
  // 20260822140000 would have been written and then never consulted -- the
  // rules would have looked enforced in the database and done nothing to a
  // player. post_decline stays out deliberately: it is in the CHECK, has never
  // been written, and reviving it should be a decision rather than a side
  // effect of a broader query.
  assert.match(createChallenge, /const BLOCKING_COOLDOWNS = \['post_match', 'post_wash', 'post_return'\] as const;/);
  assert.match(createChallenge, /\.in\('type', BLOCKING_COOLDOWNS\)/);
  assert.doesNotMatch(createChallenge, /\.eq\('type', 'post_match'\)/);
});

test('the 409 names which rule the player is sitting out', () => {
  // Three cooldowns now reach the same branch. "You are in a post-match
  // cooldown" after a wash would be a lie about which rule they broke.
  assert.match(createChallenge, /post_wash: 'Your last challenge ended in a wash/);
  assert.match(createChallenge, /post_return: 'You have just returned from inactive/);
});

test('the ranking reads that gate the cascade, stats and cooldowns are not swallowed', () => {
  // A missing position would make every comparison NULL and quietly read as a
  // defence, so it has to stop the confirmation instead.
  assert.match(confirmMigration, /IF v_winner_old IS NULL OR v_loser_old IS NULL THEN\s*RAISE EXCEPTION/);
});

test('cooldown length still comes from league_settings rather than a literal', () => {
  assert.match(cooldownMigration, /SELECT cooldown_hours INTO v_hours/i);
  assert.match(cooldownMigration, /v_hours := COALESCE\(v_hours, 24\);/i);
  assert.match(cooldownMigration, /IF v_hours <= 0 THEN\s*\n\s*RETURN ARRAY\[NULL, NULL\]::uuid\[\];/i);
  assert.doesNotMatch(cooldownMigration, /make_interval\(hours => 24\)/i);
});

test('the cooldown rule has exactly one implementation, called by all three paths', () => {
  // It was previously written three times with three different answers.
  assert.match(cooldownMigration, /CREATE OR REPLACE FUNCTION public\.apply_post_match_cooldowns\(/i);
  assert.match(confirmMigration, /PERFORM public\.apply_post_match_cooldowns\(/);
  assert.doesNotMatch(confirmMigration, /INSERT INTO public\.cooldowns/i);
  assert.match(resolveDispute, /\.rpc\('apply_post_match_cooldowns', \{/);
  assert.match(cooldownMigration, /v_cooldown_ids := public\.apply_post_match_cooldowns\(/i);
  // No path may keep its own inline cooldown INSERT.
  assert.doesNotMatch(submitResult, /from\('cooldowns'\)\.insert/);
  assert.doesNotMatch(resolveDispute, /from\('cooldowns'\)\.insert/);
});

test('a challenger who climbs by decline-forfeit gets the cooldown too', () => {
  // The loophole this series exists to close, reached by a different door:
  // challenge up, opponent declines, you climb, challenge up again immediately.
  assert.match(cooldownMigration, /v_challenger_climbed := v_challenger_previous_position IS NOT NULL/i);
  assert.match(cooldownMigration, /CASE WHEN v_challenger_climbed THEN v_challenge\.challenger_id END/i);
  // The same flag gates the cascade, so the cooldown cannot drift from the
  // condition that decides whether anyone actually moved.
  assert.match(cooldownMigration, /IF v_challenger_climbed THEN\s*\n\s*PERFORM public\.cascade_ranking_after_win/i);
});

test('a resolved dispute applies the same cooldown as a cleanly confirmed match', () => {
  // Includes the admin Force Forfeit button, which comes through this path.
  assert.match(resolveDispute, /const winnerClimbed = Boolean\(winnerRank\.data && loserRank\.data && winnerRank\.data\.position > loserRank\.data\.position\);/);
  assert.match(resolveDispute, /p_climber_id: winnerClimbed \? winner_id : null,/);
  assert.match(resolveDispute, /if \(cooldownError\) throw cooldownError;/);
});

test('reversing a decline unwinds both cooldowns, not just the decliner s', () => {
  // challenge_forfeiture_events.cooldown_id is a single uuid; without a second
  // column the challenger is left blocked by a cooldown for a forfeit that no
  // longer exists.
  assert.match(cooldownMigration, /ADD COLUMN IF NOT EXISTS challenger_cooldown_id uuid REFERENCES public\.cooldowns\(id\) ON DELETE SET NULL/i);
  assert.match(cooldownMigration, /IF v_event\.challenger_cooldown_id IS NOT NULL THEN\s*\n\s*DELETE FROM public\.cooldowns WHERE id = v_event\.challenger_cooldown_id;/i);
  assert.match(cooldownMigration, /v_cooldown_id, v_challenger_cooldown_id, v_activity_event_id, v_notification_ids,/);
});

test('the shared cooldown helper is locked to service_role like every other definer', () => {
  assert.match(cooldownMigration, /REVOKE ALL ON FUNCTION public\.apply_post_match_cooldowns\(uuid, uuid\) FROM anon, authenticated/i);
  assert.match(cooldownMigration, /GRANT EXECUTE ON FUNCTION public\.apply_post_match_cooldowns\(uuid, uuid\) TO service_role/i);
  assert.doesNotMatch(cooldownMigration, /GRANT EXECUTE ON FUNCTION public\.[a-z_]+\(uuid, uuid\) TO (anon|authenticated)/i);
  // Redefining the two forfeit functions must not silently re-open their grants.
  for (const fn of ['apply_challenge_decline_forfeit', 'reverse_challenge_decline_forfeit']) {
    assert.match(cooldownMigration, new RegExp(`REVOKE ALL ON FUNCTION public\\.${fn}\\(uuid, uuid\\) FROM anon, authenticated`, 'i'));
    assert.match(cooldownMigration, new RegExp(`GRANT EXECUTE ON FUNCTION public\\.${fn}\\(uuid, uuid\\) TO service_role`, 'i'));
  }
});

test('the helper never writes two cooldowns for the same player', () => {
  // create-challenge reads one active cooldown; two rows for one person would
  // be a self-inflicted data problem.
  assert.match(cooldownMigration, /IF p_climber_id IS NOT NULL AND p_climber_id IS DISTINCT FROM p_loser_id THEN/i);
});

test('the cooldown read tolerates a player holding two overlapping cooldowns', () => {
  // Reachable: lose a match, then decline a challenge inside the window.
  // maybeSingle() errors on more than one row, which the new error check would
  // turn into a 500 that blocks a legitimate challenge.
  assert.match(createChallenge, /\.order\('expires_at', \{ ascending: false \}\)\s*\n\s*\.limit\(1\);/);
  assert.match(createChallenge, /const myCooldown = activeCooldowns\?\.\[0\];/);
  assert.doesNotMatch(createChallenge, /\.gt\('expires_at', now\)\.maybeSingle\(\)/);
});

// --- README rule: a wash costs nothing --------------------------------------

test('washed and overdue challenges do not consume a weekly challenge', () => {
  // README: "If you can't agree on a time: The challenge is a wash. No
  // penalties for either player."
  assert.match(createChallenge, /function countsAgainstWeeklyLimit\(/);
  assert.match(createChallenge, /if \(row\.status === 'expired'\) return false;/);
  assert.match(
    createChallenge,
    /if \(row\.status === 'cancelled' && \(row\.cancel_reason === 'wash' \|\| row\.cancel_reason === 'overdue'\)\) return false;/,
  );
});

test('a challenge the challenger withdrew still consumes a weekly challenge', () => {
  // Otherwise the limit is unenforceable: create, withdraw, repeat.
  assert.doesNotMatch(createChallenge, /cancel_reason === 'withdrawn'/);
  // Anything not explicitly excused counts: the predicate's final statement.
  assert.match(createChallenge, /return true;\r?\n\}/);
});

test('the weekly limit counts filtered rows and surfaces a failed count', () => {
  assert.match(createChallenge, /\.select\('status, cancel_reason'\)/);
  assert.match(createChallenge, /const weeklyCount = \(recentChallenges \?\? \[\]\)\.filter\(countsAgainstWeeklyLimit\)\.length;/);
  assert.match(createChallenge, /if \(weeklyError\) \{/);
  assert.match(createChallenge, /status: 500/);
  // The old unfiltered count must not survive alongside the new one.
  assert.doesNotMatch(createChallenge, /count: 'exact', head: true \}\)\.eq\('challenger_id', challenger\.id\)\.gte\('created_at', sevenDaysAgo\)/);
});

test('respond-to-challenge records why a challenge was cancelled and blocks pending wash', () => {
  // Pending challenges cannot be washed (closing the loophole that let a
  // challenged player dodge Declining = Forfeit). Wash only applies once
  // accepted/scheduled; cancel withdraws pending challenges and clears expired ones.
  assert.match(respondToChallenge, /if \(challenge\.status === 'pending'\) \{\s*\n\s*return new Response\(JSON\.stringify\(\{ error: 'A pending challenge cannot be washed/);
  assert.match(respondToChallenge, /\.update\(\{ status: 'cancelled', cancel_reason: cancelReason \}\)/);
  assert.match(respondToChallenge, /\.update\(\{ status: 'cancelled', cancel_reason: 'withdrawn' \}\)/);
});

test('the wash and withdraw writes are guarded by their prior status AND act on the rowcount', () => {
  // A prior-status filter that nobody inspects is decoration: the handler would
  // still announce a wash it did not perform.
  assert.match(respondToChallenge, /\.in\('status', \['accepted', 'scheduled'\]\)\s*\n\s*\.select\('id'\);/);
  assert.match(respondToChallenge, /if \(!washed\?\.length\) \{/);
  assert.match(respondToChallenge, /\.eq\('status', 'pending'\)\s*\n\s*\.select\('id'\);/);
  assert.match(respondToChallenge, /if \(!withdrawn\?\.length\) \{/);
});

test('a wash cannot void a match that is already under way', () => {
  // challenges.status stays 'scheduled' for the whole life of a match -- only
  // matches.status advances -- so without this a player losing 4-1 could tap
  // "Couldn't agree" and erase the loss at no cost.
  assert.match(respondToChallenge, /if \(existingMatch && existingMatch\.status !== 'scheduled'\) \{/);
  assert.match(respondToChallenge, /This match is already under way/);
  // And the match close is scoped, so one that starts mid-request survives.
  assert.match(respondToChallenge, /\.update\(\{ status: 'resolved' \}\)\.eq\('challenge_id', challenge_id\)\.eq\('status', 'scheduled'\)/);
});

test('the wash guard returns a conflict status rather than a bare 200', () => {
  const washBranch = respondToChallenge.match(/action === 'wash'[\s\S]*?action === 'cancel'/);
  assert.ok(washBranch, 'expected a wash branch');
  // Assert WHICH guards conflict, not how many — a count breaks the moment a
  // legitimate fourth guard is added, which tells you nothing useful.
  assert.match(washBranch[0], /This match is already under way[\s\S]*?status: 409/);
  assert.match(washBranch[0], /This challenge has already moved on[\s\S]*?status: 409/);
  // And nothing in the branch reports a failure as success.
  assert.doesNotMatch(washBranch[0], /JSON\.stringify\(\{ error[^}]*\}\), \{ headers:/);
});

test('an admin cancelling a challenge routes through service-role edge function and does not charge the challenger', () => {
  assert.match(adminPage, /action: 'admin_cancel'/);
  assert.match(adminPage, /Could not cancel that challenge/);
  assert.match(respondToChallenge, /if \(action === 'admin_cancel'\) \{/);
  assert.match(respondToChallenge, /\.update\(\{ status: 'cancelled', cancel_reason: 'wash' \}\)/);
});

test('an admin action error is cleared when a different action is opened', () => {
  // Otherwise a failed cancel on one challenge renders its red error inside the
  // next challenge's fresh panel.
  assert.match(adminPage, /setActionType\('cancel'\); setActionError\(''\);/);
  assert.match(adminPage, /setActionType\('forfeit'\); setWinnerId\(''\); setActionError\(''\);/);
  assert.match(adminPage, /setActionType\('reverse_decline'\); setActionError\(''\);/);
});

test('a failed forfeit is reported rather than closing the panel as if it worked', () => {
  // A forfeit moves ladder positions; silently failing is a standings problem.
  // resolve-dispute now marks the challenge forfeited under service role.
  assert.match(adminPage, /Could not record that forfeit\. Nothing was changed\./);
  assert.match(adminPage, /is_forfeit: true/);
  assert.match(adminPage, /Connection problem — the forfeit was not recorded/);
  assert.match(resolveDispute, /status: markAsForfeit \? 'forfeited' : 'resolved'/);
});

test('a failed league-settings save is reported rather than showing Saved', () => {
  // Was pinned to the literal `Could not save: ${error.message}`. Pasting the
  // raw message in unconditionally is what produced "Could not save: Failed to
  // fetch" — a sentence that blames the save for a dropped request. The
  // reporting requirement is unchanged; the message now goes through the
  // filter that drops browser and Postgres internals.
  assert.match(adminPage, /setSaveError\(failureMessage\("Could not save", error\.message\)\)/);
  assert.match(adminPage, /\{saveError && \(/);
});

test('the in-app rulebook matches the shipped cooldown and play-window behaviour', () => {
  // RulesPage is the only rulebook most players will read. If it still says the
  // cooldown is loss-only, a blocked climber concludes the app is broken.
  // The loser's cooldown is unconditional (submit-result builds the loser row
  // before any rankChange test), so the copy must cover a challenger who loses
  // and does not move — the single most common outcome on the ladder — as well
  // as the climber. Only the successful defender is exempt.
  assert.match(rulesPage, /After you <strong>lose<\/strong> a match, or after a win that <strong>moves you up<\/strong> the list/);
  assert.match(rulesPage, /You can still challenge down/);
  assert.match(rulesPage, /Successfully defending your spot costs you nothing/);
  assert.match(rulesPage, /automatically ruled a wash/);
  assert.doesNotMatch(rulesPage, /After losing a match, you must wait/);
  assert.doesNotMatch(rulesPage, /you climbed, or you got passed/);
});

test('washing a challenge tells the other player with aligned challenge_cancelled type', () => {
  assert.match(respondToChallenge, /const otherPlayerId = isChallenger \? challenge\.challenged_id : challenge\.challenger_id;/);
  assert.match(respondToChallenge, /type: 'challenge_cancelled',/);
  assert.match(respondToChallenge, /await sendPush\(supabase, otherPlayerId,/);
});

test('every cancel-path write checks its error', () => {
  for (const name of ['cancelError', 'matchCancelError', 'washActivityError', 'washNotifyError', 'withdrawError', 'cancelActivityError']) {
    assert.match(respondToChallenge, new RegExp(`if \\(${name}\\) throw ${name};`));
  }
});

// --- README rule: the 10-day play window ------------------------------------

test('the play window comes from league_settings, not a hardcoded 10', () => {
  // Read where it is used: proposing validates the venue, agreeing sets the
  // deadline, so the two actions read different settings.
  assert.match(respondToChallenge, /\.select\('match_play_days'\)/);
  assert.match(respondToChallenge, /const matchPlayDays = settings\?\.match_play_days \?\? 10;/);
  assert.doesNotMatch(respondToChallenge, /Date\.now\(\) \+ 10 \* 24 \* 3600 \* 1000/);
});

test('the migration creates the production-only columns it depends on', () => {
  // match_deadline, challenge_response_hours and match_play_days all exist in
  // production but appear nowhere in this repo's migration history. A database
  // built from these files alone lacked them, so indexing match_deadline failed
  // on a fresh replay while working fine against production. Caught by the
  // migration-replay CI job, which no static assertion could have caught.
  assert.match(migration, /ALTER TABLE public\.challenges\s+ADD COLUMN IF NOT EXISTS match_deadline TIMESTAMPTZ/i);
  assert.match(migration, /ADD COLUMN IF NOT EXISTS challenge_response_hours INTEGER NOT NULL DEFAULT 48/i);
});

test('the migration adds the settings and columns the enforcement reads', () => {
  assert.match(migration, /ADD COLUMN IF NOT EXISTS match_play_days INTEGER NOT NULL DEFAULT 10/i);
  assert.match(migration, /ALTER TABLE public\.challenges\s+ADD COLUMN IF NOT EXISTS cancel_reason TEXT/i);
  assert.match(migration, /CHECK \(cancel_reason IS NULL OR cancel_reason IN \('wash', 'withdrawn', 'overdue'\)\)/i);
});

test('an overdue match is ruled a wash only when it never got under way', () => {
  assert.match(migration, /CREATE OR REPLACE FUNCTION public\.expire_overdue_matches\(\)/i);
  assert.match(migration, /c\.match_deadline < NOW\(\)/i);
  assert.match(migration, /cancel_reason = 'overdue'/i);
  // A match that reached in_progress/submitted/confirming was played; cancelling
  // it would destroy a real result.
  assert.match(migration, /AND NOT EXISTS \(\s*SELECT 1 FROM public\.matches m\s*WHERE m\.challenge_id = c\.id AND m\.status <> 'scheduled'/i);
  // Phrased as NOT EXISTS(beyond scheduled) rather than EXISTS(scheduled) so a
  // challenge stranded at 'scheduled' with no match row at all is also cleared —
  // accept writes the challenge and the match non-atomically.
  assert.doesNotMatch(migration, /AND EXISTS \(\s*SELECT 1 FROM public\.matches m\s*WHERE m\.challenge_id = c\.id AND m\.status = 'scheduled'/i);
});

test('re-running overdue enforcement cannot act on the same challenge twice', () => {
  // The claim is idempotence, so assert the mechanism: the qualifier requires
  // status='scheduled' and the same statement writes status='cancelled', so a
  // second run has nothing to match.
  const fn = migration.match(/CREATE OR REPLACE FUNCTION public\.expire_overdue_matches[\s\S]*?\n\$\$;/);
  assert.ok(fn, 'expected expire_overdue_matches body');
  assert.match(fn[0], /SET status\s*=\s*'cancelled'/i);
  assert.match(fn[0], /WHERE c\.status\s*=\s*'scheduled'/i);
});

test('overdue notifications name the opponent so a player knows which match', () => {
  assert.match(
    migration,
    /CROSS JOIN LATERAL \(VALUES \(n\.challenger_id, n\.challenged_name\),\s*\n?\s*\(n\.challenged_id, n\.challenger_name\)\) AS p\(player_id, opponent_name\)/i,
  );
  assert.match(migration, /' match with ' \|\| p\.opponent_name/);
});

// --- Privilege and scheduling hygiene ---------------------------------------

test('the new scheduled function is locked to service_role', () => {
  for (const fn of ['expire_overdue_matches']) {
    assert.match(migration, new RegExp(`REVOKE ALL ON FUNCTION public\\.${fn}\\(\\) FROM anon, authenticated`, 'i'));
    assert.match(migration, new RegExp(`GRANT EXECUTE ON FUNCTION public\\.${fn}\\(\\) TO service_role`, 'i'));
  }
  assert.doesNotMatch(migration, /GRANT EXECUTE ON FUNCTION public\.expire_overdue_matches\(\) TO authenticated/i);
});

test('the scheduled function pins its search_path', () => {
  const definers = migration.match(/SECURITY DEFINER\s*\n\s*SET search_path = public/gi) ?? [];
  assert.equal(definers.length, 1);
});

test('cron wiring follows the existing guarded, re-runnable pattern', () => {
  assert.match(migration, /IF EXISTS \(SELECT 1 FROM pg_extension WHERE extname = 'pg_cron'\)/i);
  // Deliberately NOT match-reminder-check: that name belongs to the live 24h/1h
  // reminder job from 20260807000000. Scheduling it here would unschedule a
  // working system and silently replace it.
  // Asserted on the CALLS, not on any mention: the comment above explains why
  // the name is absent, and that explanation is worth keeping in the file.
  assert.doesNotMatch(migration, /cron\.schedule\([\s\S]{0,20}'match-reminder-check'/);
  assert.doesNotMatch(migration, /cron\.unschedule\('match-reminder-check'\)/);
  for (const job of ['overdue-match-check']) {
    assert.match(migration, new RegExp(`IF EXISTS \\(SELECT 1 FROM cron\\.job WHERE jobname = '${job}'\\)`, 'i'));
    assert.match(migration, new RegExp(`PERFORM cron\\.unschedule\\('${job}'\\)`, 'i'));
    assert.match(migration, new RegExp(`'${job}',`, 'i'));
  }
});

test('the migration is safe against a database that already has these objects', () => {
  // Production runs ahead of this repo's migration history, so every statement
  // here has to be re-runnable.
  assert.doesNotMatch(migration, /^\s*CREATE TABLE (?!IF NOT EXISTS)/im);
  assert.doesNotMatch(migration, /^\s*CREATE INDEX (?!IF NOT EXISTS)/im);
  assert.doesNotMatch(migration, /ADD COLUMN (?!IF NOT EXISTS)/i);
  assert.match(migration, /DROP CONSTRAINT IF EXISTS challenges_cancel_reason_check/i);
});

// --- Types ------------------------------------------------------------------

test('the generated types carry the new columns', () => {
  // 'no_show' added 20260822150000, alongside the spot swap. The union has to
  // track the CHECK constraint: a value the database accepts and the types deny
  // is a compile error on perfectly legal data.
  assert.match(databaseTypes, /cancel_reason: 'wash' \| 'withdrawn' \| 'overdue' \| 'no_show' \| null;/);
  assert.match(databaseTypes, /locked_in: boolean;/);
  assert.match(databaseTypes, /lock_in_right: boolean;/);
});

// --- Encoding ---------------------------------------------------------------

test('nothing added in this package reintroduces mojibake or a BOM', () => {
  for (const [name, source] of Object.entries({ migration, cooldownMigration, submitResult, createChallenge, respondToChallenge, resolveDispute })) {
    assert.doesNotMatch(source, /Ã.|â€|ðŸ/, `${name} contains mojibake`);
    assert.ok(!source.startsWith('﻿'), `${name} starts with a BOM`);
  }
});
