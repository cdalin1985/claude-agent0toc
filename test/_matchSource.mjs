import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Returns the relative paths of MatchPage and every extracted match module.
 */
export function listMatchFiles(root = process.cwd()) {
  const matchDir = join(root, 'src', 'components', 'match');
  const modules = readdirSync(matchDir)
    .filter((name) => name.endsWith('.tsx'))
    .sort()
    .map((name) => `src/components/match/${name}`);
  return ['src/pages/MatchPage.tsx', ...modules];
}

/**
 * Reads MatchPage and all extracted match modules concatenated, for
 * source-level invariant tests that span the match surface.
 */
export function readMatchSources(root = process.cwd()) {
  return listMatchFiles(root)
    .map((rel) => readFileSync(join(root, rel), 'utf8'))
    .join('\n');
}
