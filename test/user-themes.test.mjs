import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');

test('themeTypes defines all 6 themes and 4 customizable color slots', () => {
  const src = fs.readFileSync(path.join(ROOT, 'src/theme/themeTypes.ts'), 'utf8');
  for (const id of [
    'classic',
    'neon-billiards',
    'obys-grids',
    'santioni-notturno',
    'lando-track',
    'era-residence',
  ]) {
    assert.ok(src.includes(`'${id}'`), `missing theme id ${id}`);
  }
  for (const slot of ["key: 'bg'", "key: 'surface'", "key: 'accent'", "key: 'accent2'"]) {
    assert.ok(src.includes(slot), `missing color slot ${slot}`);
  }
});

test('migration expands league_settings_theme_name_check to all 6 themes', () => {
  const sql = fs.readFileSync(
    path.join(ROOT, 'supabase/migrations/20261227190000_expand_league_theme_names.sql'),
    'utf8',
  );
  assert.match(sql, /drop constraint if exists league_settings_theme_name_check/i);
  for (const id of [
    'classic',
    'neon-billiards',
    'obys-grids',
    'santioni-notturno',
    'lando-track',
    'era-residence',
  ]) {
    assert.ok(sql.includes(`'${id}'`), `migration missing theme id ${id}`);
  }
});

test('ThemeSettingsCard is wired into SettingsPage for individual users', () => {
  const settings = fs.readFileSync(path.join(ROOT, 'src/pages/SettingsPage.tsx'), 'utf8');
  assert.ok(settings.includes('ThemeSettingsCard'), 'SettingsPage should render ThemeSettingsCard');
});

test('ThemeProvider lazy-loads Google Fonts instead of bloating index.html', () => {
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  assert.ok(!html.includes('Cormorant+Garamond'), 'index.html should not eagerly load theme-only fonts');
  assert.ok(!html.includes('Instrument+Serif'), 'index.html should not eagerly load theme-only fonts');

  const provider = fs.readFileSync(path.join(ROOT, 'src/theme/ThemeProvider.tsx'), 'utf8');
  assert.ok(provider.includes('toc-theme-google-fonts'), 'ThemeProvider should dynamically manage theme fonts');
  assert.ok(provider.includes('USER_THEME_STORAGE_KEY'), 'ThemeProvider should persist per-user theme');
  assert.ok(provider.includes('USER_COLORS_STORAGE_KEY'), 'ThemeProvider should persist per-user 4-color overrides');
});
