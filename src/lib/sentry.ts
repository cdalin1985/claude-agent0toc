import * as Sentry from '@sentry/react';

const dsn = import.meta.env.VITE_SENTRY_DSN as string | undefined;

export function resolveSentryRelease(): string | undefined {
  const fromEnv = (import.meta.env.VITE_SENTRY_RELEASE as string | undefined)?.trim();
  if (fromEnv) return fromEnv;
  const fromBuild = typeof __APP_RELEASE__ === 'string' ? __APP_RELEASE__.trim() : '';
  return fromBuild || undefined;
}

/**
 * Initialize Sentry error monitoring.
 * No-ops when VITE_SENTRY_DSN is not set (local dev, preview builds),
 * so the app never depends on Sentry being configured.
 */
export function initSentry(): void {
  if (!dsn) return;
  Sentry.init({
    dsn,
    environment: import.meta.env.MODE,
    release: resolveSentryRelease(),
    sendDefaultPii: false,
  });
}

/**
 * Attach an anonymized user ID + role tag to Sentry scope.
 * Never attaches email, username, IP address, or display name so
 * `sendDefaultPii: false` guarantees hold end to end.
 */
export function setSentryUserContext(
  user: { id: string; role?: string | null } | null,
): void {
  if (!dsn) return;
  if (!user) {
    Sentry.setUser(null);
    Sentry.setTag('user_role', 'anonymous');
    return;
  }
  Sentry.setUser({ id: user.id });
  Sentry.setTag('user_role', user.role || 'authenticated');
}

/**
 * React 19 root options that report render errors to Sentry.
 * Safe to pass even when Sentry is not initialized.
 */
export const sentryRootOptions = {
  onUncaughtError: Sentry.reactErrorHandler(),
  onCaughtError: Sentry.reactErrorHandler(),
  onRecoverableError: Sentry.reactErrorHandler(),
};
