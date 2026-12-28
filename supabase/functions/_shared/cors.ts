/**
 * Shared CORS headers for Supabase Edge Functions.
 *
 * Restricts browser origins to the TOC production domains, TOC Vercel preview
 * deployments, and local Vite dev/preview servers instead of wildcard `*`.
 * Additional origins may be comma-separated in ALLOWED_ORIGINS if needed.
 */

const DEFAULT_PRODUCTION_ORIGIN = 'https://toc.monster';

const EXACT_ALLOWED_ORIGINS = new Set<string>([
  'https://toc.monster',
  'https://www.toc.monster',
  'http://localhost:5173',
  'http://localhost:4173',
  'http://127.0.0.1:5173',
  'http://127.0.0.1:4173',
]);

// Vercel preview deployments for the toc-app project.
const VERCEL_PREVIEW_RE = /^https:\/\/toc-app(?:-[a-z0-9-]+)?\.vercel\.app$/i;

function extraAllowedOrigins(): Set<string> {
  const raw = typeof Deno !== 'undefined' ? Deno.env?.get?.('ALLOWED_ORIGINS') : undefined;
  if (!raw) return new Set();
  return new Set(
    raw
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
  );
}

export function isAllowedOrigin(origin: string | null | undefined): origin is string {
  if (!origin) return false;
  if (EXACT_ALLOWED_ORIGINS.has(origin)) return true;
  if (VERCEL_PREVIEW_RE.test(origin)) return true;
  if (extraAllowedOrigins().has(origin)) return true;
  return false;
}

export function corsHeadersFor(req: Request): Record<string, string> {
  const origin = req.headers.get('Origin');
  const allowOrigin = isAllowedOrigin(origin) ? origin : DEFAULT_PRODUCTION_ORIGIN;
  return {
    'Access-Control-Allow-Origin': allowOrigin,
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Vary': 'Origin',
  };
}
