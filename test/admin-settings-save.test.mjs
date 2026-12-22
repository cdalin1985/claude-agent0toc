// Admin Settings must not report a save that did not happen.
//
// Only a super admin may write league_settings. Row level security refuses
// everybody else by matching no rows, with no error, so checking `error` alone
// told a regular admin "Saved" while every rule stayed exactly as it was.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';

const admin = readFileSync(join(import.meta.dirname, '..', 'src/pages/AdminPage.tsx'), 'utf8');
const settingsTab = admin.slice(admin.indexOf('function SettingsTab'), admin.indexOf('function AuditTab'));

test('every settings write asks for the row back and checks that it came', () => {
  const writes = admin.match(/from\('league_settings'\)\s*\.update\([\s\S]*?;/g) ?? [];
  assert.ok(writes.length >= 2, 'expected the rules form and the #1 pause switch');
  for (const write of writes) assert.match(write, /\.select\('id'\)/);
  assert.match(settingsTab, /if \(!data\?\.length\) \{\s*setSaveError\(/);
});

test('a regular admin can read the rules but is not offered a save', () => {
  assert.match(settingsTab, /disabled=\{!isSuperAdmin\}/);
  assert.match(settingsTab, /\{isSuperAdmin \? \(\s*<Button[\s\S]*?Save Settings/);
  assert.match(settingsTab, /Only a super admin can change league rules\./);
});
