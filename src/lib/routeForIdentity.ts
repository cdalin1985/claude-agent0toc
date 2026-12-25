import type { IdentityStatus } from '../stores/authStore';

// Where a visitor belongs, given what we currently know about them.
//
// This lived inside a useEffect in Layout, which made it impossible to test and
// easy to get wrong -- and it was wrong. It read a null `player` as "has not
// claimed a profile", when null also meant "the read failed and we have no
// idea". A single dropped request therefore sent a member who claimed their
// profile weeks ago to the Claim screen, where their name no longer appears
// because they already took it. Nothing on that screen could help them.
//
// The rule that fixes it: never route on identity until identity is resolved.
// An unresolved answer is not an answer.

export const PUBLIC_PATHS = ['/login', '/auth/callback'];

const PUBLIC_BROWSE_EXACT = new Set(['/', '/rankings', '/matches', '/activity', '/rules']);
const PUBLIC_BROWSE_PREFIXES = ['/player/', '/match/'];

/** True when a signed-out visitor may view this route read-only. */
export function isPublicBrowsePath(path: string): boolean {
  const normalized = path.length > 1 ? path.replace(/\/$/, '') : path;
  if (PUBLIC_BROWSE_EXACT.has(normalized)) return true;
  return PUBLIC_BROWSE_PREFIXES.some((prefix) => normalized.startsWith(prefix));
}

/** True when a signed-in Guest account may access this route. */
export function isGuestAllowedPath(path: string): boolean {
  const normalized = path.length > 1 ? path.replace(/\/$/, '') : path;
  return isPublicBrowsePath(normalized) || normalized === '/settings';
}

export interface IdentityRoutingState {
  path: string;
  hasSession: boolean;
  hasPlayer: boolean;
  isGuest?: boolean;
  identityStatus: IdentityStatus;
}

/** The path to redirect to, or null to stay where we are. */
export function routeForIdentity({
  path,
  hasSession,
  hasPlayer,
  isGuest = false,
  identityStatus,
}: IdentityRoutingState): string | null {
  if (PUBLIC_PATHS.includes(path)) return null;

  if (!hasSession) {
    return isPublicBrowsePath(path) ? null : '/login';
  }

  // 'unknown' (still asking) and 'failed' (asked, no answer) both mean we do
  // not know. Guessing in either case is what broke this.
  if (identityStatus !== 'resolved') return null;

  // Guests are read-only visitors: never send them to Claim, and keep them off
  // member-only routes (challenges, notifications, treasury, admin).
  if (isGuest) {
    return isGuestAllowedPath(path) ? null : '/';
  }

  if (!hasPlayer && path !== '/claim') return '/claim';
  if (hasPlayer && path === '/claim') return '/';

  return null;
}
