import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Returns the relative paths of AdminPage and every extracted admin tab module.
 */
export function listAdminFiles(root = process.cwd()) {
  const adminDir = join(root, 'src', 'components', 'admin');
  const tabFiles = readdirSync(adminDir)
    .filter((name) => name.endsWith('.tsx'))
    .sort()
    .map((name) => `src/components/admin/${name}`);
  return ['src/pages/AdminPage.tsx', ...tabFiles];
}

/**
 * Reads AdminPage and all lazy-loaded tab modules concatenated, for source-level
 * security and invariant tests that span the admin surface.
 */
export function readAdminSources(root = process.cwd()) {
  return listAdminFiles(root)
    .map((rel) => readFileSync(join(root, rel), 'utf8'))
    .join('\n');
}
