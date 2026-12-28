import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Returns the relative paths of SettingsPage and every extracted settings module.
 */
export function listSettingsFiles(root = process.cwd()) {
  const settingsDir = join(root, 'src', 'components', 'settings');
  const cardFiles = readdirSync(settingsDir)
    .filter((name) => name.endsWith('.tsx'))
    .sort()
    .map((name) => `src/components/settings/${name}`);
  return ['src/pages/SettingsPage.tsx', ...cardFiles];
}

/**
 * Reads SettingsPage and all extracted settings card modules concatenated, for
 * source-level invariant tests that span the settings surface.
 */
export function readSettingsSources(root = process.cwd()) {
  return listSettingsFiles(root)
    .map((rel) => readFileSync(join(root, rel), 'utf8'))
    .join('\n');
}
