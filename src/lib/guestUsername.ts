/**
 * Validation for Guest account usernames.
 * Mirrors the Postgres CHECK constraint `profiles_username_valid` in
 * 20261225020000_public_browsing_guests_and_comments.sql.
 */
const GUEST_USERNAME_RE = /^[A-Za-z0-9][A-Za-z0-9 _.-]{1,23}$/;

export const GUEST_PRIVACY_NOTICE =
  'Guest accounts are read-only — you can browse the ladder, matches, and activity feed and post comments, but you cannot issue challenges. Your username is shown publicly on your comments, and your full email address is visible to signed-in league members and admins.';

export function validateGuestUsername(raw: string): string | null {
  const trimmed = raw.trim();
  if (trimmed.length < 2 || trimmed.length > 24) {
    return 'Username must be between 2 and 24 characters.';
  }
  if (!GUEST_USERNAME_RE.test(trimmed)) {
    return 'Start with a letter or number and use only letters, numbers, spaces, dots, dashes, or underscores.';
  }
  return null;
}

export function isDuplicateUsernameError(err: { code?: string; message?: string } | null | undefined): boolean {
  if (!err) return false;
  if (err.code === '23505') return true;
  return /idx_profiles_username_lower_unique|duplicate key/i.test(err.message ?? '');
}
