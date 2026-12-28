// The minimum race is one league rule that used to be written down in six
// places: two database constraints, the settings row, the server's fallback,
// the rules screen's fallback, and a literal on the challenge screen. The
// literal meant changing the rule in Admin had no effect for a player sending a
// challenge. These checks keep every copy on the same number.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';

const root = join(import.meta.dirname, '..');
const read = (path) => readFileSync(join(root, path), 'utf8');
const MINIMUM = 5;

const migrations = readdirSync(join(root, 'supabase/migrations'))
  .filter((name) => name.endsWith('.sql'))
  .sort()
  .map((name) => read(`supabase/migrations/${name}`).replace(/--.*$/gm, ''))
  .join('\n');

/** The CHECK the last migration to touch this constraint left in place. */
const latestCheck = (constraint) =>
  [...migrations.matchAll(new RegExp(`ADD CONSTRAINT ${constraint}\\s+CHECK \\(([^)]*)\\)`, 'gi'))].at(-1)?.[1].trim();

test('challenges and matches both accept the minimum race and set no maximum', () => {
  assert.equal(latestCheck('challenges_race_length_check'), `race_length >= ${MINIMUM}`);
  assert.equal(latestCheck('matches_race_length_check'), `race_length >= ${MINIMUM}`);
});

test('the challenge screen follows the league setting instead of a typed-in number', () => {
  const page = read('src/pages/ChallengePage.tsx');
  assert.match(page, new RegExp(`const minRace = leagueSettings\\?\\.min_race \\?\\? ${MINIMUM};`));
  assert.doesNotMatch(page, /(race|n) (<|>=) \d|Math\.max\(\d|min=\{\d|[Mm]inimum race (length is|to) \d/);
});

test('every fallback and written rule says the same minimum', () => {
  for (const file of ['src/pages/RulesPage.tsx', 'supabase/functions/create-challenge/index.ts']) {
    assert.match(read(file), new RegExp(`min_race \\?\\? ${MINIMUM};`), file);
  }
  assert.match(read('src/data/coachCopy.ts'), new RegExp(`Race to at least ${MINIMUM}'`));
  assert.match(read('README.md'), /\*\*Minimum race to five\.\*\*/);
});
