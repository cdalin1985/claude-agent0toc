import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { sentryVitePlugin } from '@sentry/vite-plugin';

const sentryAuthToken = process.env.SENTRY_AUTH_TOKEN;
const sentryOrg = process.env.SENTRY_ORG;
const sentryProject = process.env.SENTRY_PROJECT;
const appRelease =
  process.env.VITE_SENTRY_RELEASE ||
  process.env.VERCEL_GIT_COMMIT_SHA ||
  process.env.GITHUB_SHA ||
  '';
const uploadSentrySourceMaps = Boolean(sentryAuthToken);

export default defineConfig({
  define: {
    __APP_RELEASE__: JSON.stringify(appRelease),
  },
  build: {
    // Emit hidden source maps only when uploading to Sentry; the plugin deletes
    // .map files after upload so they are never exposed publicly in dist/.
    sourcemap: uploadSentrySourceMaps ? 'hidden' : false,
  },
  plugins: [
    react(),
    tailwindcss(),
    // Must stay last in plugins[] so source maps cover every transform.
    // Strictly a no-op when SENTRY_AUTH_TOKEN is unset (local dev, CI, previews).
    ...(uploadSentrySourceMaps
      ? [
          sentryVitePlugin({
            org: sentryOrg,
            project: sentryProject,
            authToken: sentryAuthToken,
            release: appRelease ? { name: appRelease } : undefined,
            sourcemaps: {
              delete: true,
            },
            telemetry: false,
          }),
        ]
      : []),
  ],
});
