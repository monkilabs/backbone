/**
 * Tolgee HTTP client + env validation.
 *
 * Reads TOLGEE_URL, TOLGEE_API_KEY and TOLGEE_PROJECT_ID. There is no default
 * server: every value comes from the environment (locally .env.d/tolgee.env,
 * aggregated into .env.local by `npm run env:sync` and loaded by direnv; in CI
 * the repository's Actions variables and secret), so a run without them stops
 * before it calls anything. The API key is never logged.
 *
 * Plain `fetch` rather than the official `@tolgee/cli`: the sync needs
 * control over namespace filtering, structured exports and error reporting
 * that the CLI does not expose.
 *
 * A Tolgee server behind Cloudflare's bot management refuses Node's default
 * fetch User-Agent (`undici/...`), so every request names this tool instead
 * (USER_AGENT below).
 */

export const USER_AGENT = '{{projectName}}-i18n-sync/1.0';

export interface TolgeeContext {
  apiUrl: string;
  apiKey: string;
  projectId: number;
}

/**
 * Hosts a plain-http TOLGEE_URL may name: a server on this machine. Anywhere
 * else the API key, sent in a header on every request, would cross the
 * network readable. `URL.hostname` keeps the brackets of an IPv6 address.
 */
const LOOPBACK_HOSTS: ReadonlySet<string> = new Set(['localhost', '127.0.0.1', '[::1]']);

function readEnv(name: string): string | undefined {
  const value = process.env[name];
  return value && value.length > 0 ? value : undefined;
}

export function loadTolgeeContext(): TolgeeContext {
  const apiUrlRaw = readEnv('TOLGEE_URL');
  const apiKey = readEnv('TOLGEE_API_KEY');
  const projectIdRaw = readEnv('TOLGEE_PROJECT_ID');

  const missing: string[] = [];
  if (!apiUrlRaw) missing.push('TOLGEE_URL');
  if (!apiKey) missing.push('TOLGEE_API_KEY');
  if (!projectIdRaw) missing.push('TOLGEE_PROJECT_ID');
  if (!apiUrlRaw || !apiKey || !projectIdRaw) {
    console.error(
      `\x1b[31m✗ Missing required environment variable(s): ${missing.join(', ')}\x1b[0m\n` +
        `  Locally: add them to .env.d/tolgee.env and run \`npm run env:sync\`. In CI: set TOLGEE_URL and\n` +
        `  TOLGEE_PROJECT_ID as repository variables and TOLGEE_API_KEY as a repository secret.`,
    );
    process.exit(1);
  }

  let parsedUrl: URL | undefined;
  try {
    parsedUrl = new URL(apiUrlRaw);
  } catch (err) {
    console.error(`\x1b[31m✗ TOLGEE_URL is not a URL (${err instanceof Error ? err.message : String(err)})\x1b[0m`);
    process.exit(1);
  }
  const loopbackHttp = parsedUrl.protocol === 'http:' && LOOPBACK_HOSTS.has(parsedUrl.hostname);
  if (parsedUrl.protocol !== 'https:' && !loopbackHttp) {
    // The scheme only: the host can be a private server's name, and this
    // message lands in CI logs.
    console.error(
      `\x1b[31m✗ TOLGEE_URL must be an https URL, or http on localhost, 127.0.0.1 or ::1 (got: ${parsedUrl.protocol})\x1b[0m`,
    );
    process.exit(1);
  }

  // Digits only: parseInt alone would read "12abc" as project 12.
  const projectId = /^\d+$/.test(projectIdRaw) ? Number(projectIdRaw) : Number.NaN;
  if (!Number.isSafeInteger(projectId) || projectId <= 0) {
    console.error(`\x1b[31m✗ TOLGEE_PROJECT_ID must be a positive integer (got: ${projectIdRaw})\x1b[0m`);
    process.exit(1);
  }

  // Strip a trailing slash so request paths can always start with `/v2/...`
  // without producing `//` (some Tolgee endpoints 404 on the double slash).
  const apiUrl = apiUrlRaw.replace(/\/+$/, '');

  return { apiUrl, apiKey, projectId };
}

export interface TolgeeRequestOptions {
  method?: string;
  query?: Record<string, string | number | boolean | string[] | undefined>;
  body?: unknown;
  /** Send `body` as multipart/form-data (a FormData instance). */
  multipart?: FormData;
  /** Per-call timeout, default 60s. */
  timeoutMs?: number;
}

function buildQuery(query: TolgeeRequestOptions['query']): string {
  if (!query) return '';
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) {
    if (v === undefined) continue;
    if (Array.isArray(v)) {
      for (const item of v) params.append(k, String(item));
    } else {
      params.append(k, String(v));
    }
  }
  const s = params.toString();
  return s ? `?${s}` : '';
}

/**
 * Make an authenticated Tolgee API call.
 *
 * For JSON-returning endpoints the parsed body is returned as `T`. Non-2xx
 * responses throw with the body included so the caller's catch block can
 * surface a useful error.
 */
export async function tolgeeRequest<T = unknown>(
  ctx: TolgeeContext,
  pathname: string,
  opts: TolgeeRequestOptions = {},
): Promise<T> {
  const { method = 'GET', query, body, multipart, timeoutMs = 60_000 } = opts;
  const url = `${ctx.apiUrl}${pathname}${buildQuery(query)}`;

  const headers: Record<string, string> = {
    'X-API-Key': ctx.apiKey,
    'User-Agent': USER_AGENT,
    Accept: 'application/json',
  };

  const init: RequestInit = { method, headers };
  if (multipart) {
    // fetch sets the multipart boundary itself, so Content-Type is left to it.
    init.body = multipart;
  } else if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(body);
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  init.signal = controller.signal;

  let resp: Response;
  try {
    resp = await fetch(url, init);
  } finally {
    clearTimeout(timer);
  }

  if (!resp.ok) {
    const text = await resp.text();
    // Tolgee returns short JSON errors like {"code":"...","params":null}; up to
    // 1 KB is enough to act on without printing a whole HTML error page.
    const snippet = text.length > 1024 ? text.slice(0, 1024) + '…' : text;
    throw new Error(`Tolgee API ${method} ${pathname} -> HTTP ${resp.status}: ${snippet}`);
  }

  // Some endpoints (e.g. DELETE) return 204 No Content.
  if (resp.status === 204) return undefined as T;

  const contentType = resp.headers.get('content-type') ?? '';
  if (contentType.includes('application/json')) {
    return (await resp.json()) as T;
  }
  // The export endpoint returns a zip: hand back the raw bytes.
  return (await resp.arrayBuffer()) as unknown as T;
}

/**
 * Replace every occurrence of the Tolgee API key with `[REDACTED]`. Used
 * before printing an error or, under DEBUG=1, its stack: the request code
 * never logs the key, and this keeps it that way for logging added later.
 */
export function redactToken(text: string): string {
  const token = readEnv('TOLGEE_API_KEY');
  if (!token) return text;
  const escaped = token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return text.replace(new RegExp(escaped, 'g'), '[REDACTED]');
}
