-- Minimum race is five, not six (league rule change, 2026-12-22).
--
-- Two CHECK constraints hold this number, not one. matches_race_length_check
-- exists in production but was never captured in a migration, so a rebuild of
-- this repo did not have it and nothing here mentioned it. Lowering only the
-- challenges constraint would have let a race to 5 be sent and then failed the
-- moment the other player agreed a time, when respond-to-challenge copies
-- race_length onto the new match. Both are set here, so production and a
-- rebuild now agree.
--
-- Still no maximum: league_settings.max_race stays NULL.

ALTER TABLE public.challenges DROP CONSTRAINT IF EXISTS challenges_race_length_check;
ALTER TABLE public.challenges ADD CONSTRAINT challenges_race_length_check
  CHECK (race_length >= 5);

ALTER TABLE public.matches DROP CONSTRAINT IF EXISTS matches_race_length_check;
ALTER TABLE public.matches ADD CONSTRAINT matches_race_length_check
  CHECK (race_length >= 5);

ALTER TABLE public.league_settings ALTER COLUMN min_race SET DEFAULT 5;

UPDATE public.league_settings
SET min_race = 5, updated_at = now();

INSERT INTO public.audit_events (action, target_type, detail)
VALUES (
  'settings.minimum_race_changed',
  'league_settings',
  jsonb_build_object('min_race', 5, 'previous', 6, 'note', 'Minimum race lowered from 6 to 5. Still no maximum.')
);
