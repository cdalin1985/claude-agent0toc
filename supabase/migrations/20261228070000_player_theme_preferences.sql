-- Persist per-user theme & 4-color overrides in player_preferences so a
-- member's appearance follows them across devices, while localStorage continues
-- to handle instant first paint and anonymous/guest sessions.

ALTER TABLE public.player_preferences
  ADD COLUMN IF NOT EXISTS theme_name TEXT,
  ADD COLUMN IF NOT EXISTS custom_theme_colors JSONB NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE public.player_preferences
  DROP CONSTRAINT IF EXISTS player_preferences_theme_name_check;
ALTER TABLE public.player_preferences
  ADD CONSTRAINT player_preferences_theme_name_check
  CHECK (
    theme_name IS NULL
    OR theme_name IN (
      'classic',
      'neon-billiards',
      'obys-grids',
      'santioni-notturno',
      'lando-track',
      'era-residence'
    )
  );

ALTER TABLE public.player_preferences
  DROP CONSTRAINT IF EXISTS player_preferences_custom_theme_colors_check;
ALTER TABLE public.player_preferences
  ADD CONSTRAINT player_preferences_custom_theme_colors_check
  CHECK (
    jsonb_typeof(custom_theme_colors) = 'object'
    AND pg_column_size(custom_theme_colors) <= 4096
  );

-- Ensure anon never inherits table-level UPDATE on player_preferences while
-- granting authenticated players column-level UPDATE on the new theme columns.
REVOKE UPDATE ON public.player_preferences FROM anon;
GRANT UPDATE (theme_name, custom_theme_colors)
  ON public.player_preferences TO authenticated;
