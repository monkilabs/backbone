/**
 * The security headers next.config.ts sends with every production response.
 *
 * The browser may talk to the app itself and to the backend whose URL the
 * build bakes into the client: a Convex deployment (Convex Cloud or
 * self-hosted) or a Supabase project, over HTTPS and its WebSocket. A fixed
 * list (it was *.convex.cloud) blocks every request to a self-hosted Convex or
 * to Supabase in production, so the origins come from the same NEXT_PUBLIC_
 * URLs the client uses.
 */
// The shape of process.env, which next.config.ts passes in.
export type BackendEnv = Readonly<Record<string, string | undefined>>;

/** The URL's origin, or undefined when unset. A value that isn't an http(s) URL fails the build. */
function originOf(name: string, value: string | undefined): string | undefined {
  if (!value) return undefined;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`${name} is not a URL: ${value}`);
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new Error(`${name} must be an http(s) URL: ${value}`);
  }
  // The origin goes into the header as it is, and URL keeps a `;` or `,` in a
  // host (`https://a.com;script-src …`), which would end the directive and
  // start another: only a host name (letters, digits, - and _, dot-separated,
  // a trailing dot allowed) or a bracketed IPv6 address passes.
  if (!/^(?:[a-z0-9_-]+(?:\.[a-z0-9_-]+)*\.?|\[[0-9a-f:.]+\])$/i.test(url.hostname)) {
    throw new Error(`${name} has a host a Content-Security-Policy can't carry: ${value}`);
  }
  return url.origin;
}

/** The backend origins the client may call, each once. */
export function backendOrigins(env: BackendEnv): string[] {
  const origins = [
    originOf('NEXT_PUBLIC_CONVEX_URL', env.NEXT_PUBLIC_CONVEX_URL),
    originOf('NEXT_PUBLIC_SUPABASE_URL', env.NEXT_PUBLIC_SUPABASE_URL),
  ].filter((origin): origin is string => origin !== undefined);
  return [...new Set(origins)];
}

export function contentSecurityPolicy(env: BackendEnv): string {
  const origins = backendOrigins(env);
  // Convex syncs, and Supabase Realtime listens, over a WebSocket to the same host.
  const sockets = origins.map((origin) => origin.replace(/^http/, 'ws'));
  return [
    "default-src 'self'",
    // No 'unsafe-eval': a production build never evals. React's development
    // build does, but next.config.ts sends no headers under `next dev`. Zod
    // probes for eval when it builds its first schema; src/lib/zod.ts turns
    // that probe off, so form pages log no violation.
    "script-src 'self' 'unsafe-inline'",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    ["img-src 'self' data: blob:", ...origins].join(' '),
    "font-src 'self' data: https://fonts.gstatic.com",
    ["connect-src 'self'", ...origins, ...sockets].join(' '),
    "frame-ancestors 'none'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    'upgrade-insecure-requests',
  ].join('; ');
}

export function securityHeaders(env: BackendEnv): { key: string; value: string }[] {
  return [
    { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
    { key: 'X-Content-Type-Options', value: 'nosniff' },
    { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
    { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
    { key: 'Strict-Transport-Security', value: 'max-age=63072000; includeSubDomains; preload' },
    { key: 'Content-Security-Policy', value: contentSecurityPolicy(env) },
  ];
}
