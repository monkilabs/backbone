/**
 * The app's security headers.
 *
 * next.config.ts sends the fixed ones (securityHeaders) with every production
 * response. The Content-Security-Policy carries a nonce, fresh for every
 * request, so src/proxy.ts builds it per page with contentSecurityPolicy().
 * Next.js reads the nonce from that header and puts it on its own scripts.
 *
 * The browser may talk to the app itself and to the backend whose URL the
 * build bakes into the client: a Convex deployment (Convex Cloud or
 * self-hosted) or a Supabase project, over HTTPS and its WebSocket. A fixed
 * list (it was *.convex.cloud) blocks every request to a self-hosted Convex or
 * to Supabase in production, so the origins come from the same NEXT_PUBLIC_
 * URLs the client uses.
 */
// The shape of process.env, which next.config.ts and src/proxy.ts pass in.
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

/** 128 random bits, base64: a nonce no one can guess or carry over from another response. */
export function createNonce(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return btoa(String.fromCharCode(...bytes));
}

// Base64, as createNonce writes it: anything else could end the source
// expression and start one of its own.
const NONCE = /^[A-Za-z0-9+/]+={0,2}$/;

export interface CspOptions {
  /** This request's nonce, from createNonce(). */
  nonce: string;
  /** Under `next dev`: React's development build evals, and localhost has no TLS. */
  dev: boolean;
  /**
   * The origins the browser calls beyond the app itself: the backend's, from
   * backendOrigins(). Each goes into connect-src with its WebSocket twin, and
   * into img-src (file storage URLs). An origin you add by hand (an analytics
   * collector, an API) belongs in the one directive it needs, not here.
   */
  origins: readonly string[];
}

export function contentSecurityPolicy({ nonce, dev, origins }: CspOptions): string {
  if (!NONCE.test(nonce)) {
    throw new Error('The Content-Security-Policy needs a base64 nonce');
  }
  // Convex syncs, and Supabase Realtime listens, over a WebSocket to the same host.
  const sockets = origins.map((origin) => origin.replace(/^http/, 'ws'));
  return [
    "default-src 'self'",
    // A script runs only if it carries this response's nonce, or if a script
    // that does loaded it ('strict-dynamic'). Next.js puts the nonce on its own
    // scripts; an injected <script> has none and is blocked. Browsers that
    // know 'strict-dynamic' ignore 'self', which stays because Next's own
    // example policy carries it. No 'unsafe-inline' fallback: it serves only
    // browsers without nonce support, all older than the ones Next.js 16
    // supports, which can't run the app anyway.
    // No 'unsafe-eval' in production, which never evals; React's development
    // build does. Zod probes for eval when it builds its first schema, and
    // src/lib/zod.ts turns that probe off, so form pages log no violation.
    ["script-src 'self'", `'nonce-${nonce}'`, "'strict-dynamic'", ...(dev ? ["'unsafe-eval'"] : [])].join(' '),
    // React server-renders style attributes (next/image's, those of Next's
    // built-in error pages), which no nonce can cover, so styles keep
    // 'unsafe-inline': a nonce here would make browsers ignore it. Injected
    // CSS can't run code; injected script is what the nonce stops.
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    ["img-src 'self' data: blob:", ...origins].join(' '),
    "font-src 'self' data: https://fonts.gstatic.com",
    ["connect-src 'self'", ...origins, ...sockets].join(' '),
    "frame-ancestors 'none'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    // `next dev` serves plain http on localhost, where an upgrade fails.
    ...(dev ? [] : ['upgrade-insecure-requests']),
  ].join('; ');
}

/** The headers every production response gets; the CSP comes from src/proxy.ts. */
export function securityHeaders(): { key: string; value: string }[] {
  return [
    { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
    { key: 'X-Content-Type-Options', value: 'nosniff' },
    { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
    { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
    { key: 'Strict-Transport-Security', value: 'max-age=63072000; includeSubDomains; preload' },
  ];
}
