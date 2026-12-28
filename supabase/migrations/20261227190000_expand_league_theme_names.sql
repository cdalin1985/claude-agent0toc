-- Expand league_settings.theme_name CHECK constraint to allow the 4 late-2026
-- award-inspired themes alongside classic and neon-billiards.

begin;

alter table public.league_settings
  drop constraint if exists league_settings_theme_name_check;

alter table public.league_settings
  add constraint league_settings_theme_name_check
  check (
    theme_name in (
      'classic',
      'neon-billiards',
      'obys-grids',
      'santioni-notturno',
      'lando-track',
      'era-residence'
    )
  );

commit;
