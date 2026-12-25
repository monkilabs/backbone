// What the helpers for a test share: they talk to this machine and to nothing else.

const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]']);

/**
 * The address, without a slash at the end. Throws when it is missing or is not on
 * this machine: a helper signs events and settles payments, and must never do
 * that to a real deployment.
 */
export function localUrl(what: string, raw: string | undefined): string {
  if (!raw) throw new Error(`${what} has no address. Is the variable set that should carry it?`);
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error(`${what}: ${JSON.stringify(raw)} is no address`);
  }
  if (!LOOPBACK.has(url.hostname) || (url.protocol !== 'http:' && url.protocol !== 'https:')) {
    throw new Error(`${what} must be on this machine (127.0.0.1, localhost or [::1]), not on ${url.host || url.protocol}`);
  }
  return raw.replace(/\/+$/, '');
}

/** The address of a stand-in, which listens on 127.0.0.1 alone. An app may listen on `[::1]`. */
export function standInUrl(what: string, raw: string | undefined): string {
  const url = localUrl(what, raw);
  if (new URL(url).hostname === '[::1]') throw new Error(`${what} listens on 127.0.0.1, and never on [::1]`);
  return url;
}

/**
 * fetch(), but it stays on this machine: by itself it follows a redirect to any
 * other, and takes a signed event along.
 */
export function fetchHere(url: string, init: RequestInit = {}): Promise<Response> {
  return fetch(url, { ...init, redirect: 'manual' });
}

/** What came back, for an error: the body, or where a redirect would have led. */
function answerOf(response: Response, body: string): string {
  const { status, headers } = response;
  return status >= 300 && status < 400 ? `a redirect to ${headers.get('location')}, which is not followed` : body;
}

/** Asks a stand-in's control path, and throws with its own words when it refuses. */
export async function control<T>(what: string, base: string, method: 'GET' | 'POST', path: string, body?: object): Promise<T> {
  const response = await fetchHere(`${base}/__e2e/${path}`, {
    method,
    ...(body ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}),
  });
  const text = await response.text();
  if (!response.ok) throw new Error(`${what} answered ${response.status} to ${method} ${path}: ${answerOf(response, text)}`);
  return JSON.parse(text) as T;
}

/** What a delivery of an event got back. */
export interface Delivery {
  /** The event's id, to deliver it again. */
  id: string;
  status: number;
  body: string;
}

/**
 * Posts an event. Any answer but a 2xx throws, since a test that goes on after
 * a refused event fails much later, for a reason nobody can see. That goes for a
 * redirect too: the service would not follow it either. `expected` is the status
 * a test of a refusal waits for.
 */
export async function deliver(
  url: string,
  event: { id: string; type: string; body: string; headers: Record<string, string> },
  expected?: number,
): Promise<Delivery> {
  const response = await fetchHere(url, { method: 'POST', headers: event.headers, body: event.body });
  const body = await response.text();
  const asExpected = expected === undefined ? response.ok : response.status === expected;
  if (!asExpected) {
    throw new Error(`The app answered ${response.status} to ${event.type}, not ${expected ?? 'a 2xx'}: ${answerOf(response, body)}`);
  }
  return { id: event.id, status: response.status, body };
}

/** Asks until there is an answer. `complaint` says, at the end, what was missing. */
export async function until<T>(ask: () => Promise<T | undefined>, timeout: number, complaint: () => string): Promise<T> {
  const end = Date.now() + timeout;
  for (;;) {
    const answer = await ask();
    if (answer !== undefined) return answer;
    if (Date.now() >= end) throw new Error(complaint());
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}
