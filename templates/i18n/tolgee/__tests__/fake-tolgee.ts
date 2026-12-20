/**
 * A stand-in for the Tolgee HTTP API, installed as `global.fetch`. Each test
 * routes requests to handlers by method and path and reads back what was sent,
 * so the sync scripts run end to end with the real client and no network.
 */
import { REPO_TO_TOLGEE, TOLGEE_TARGETS, tolgeeToRepo } from '../locale-map';

export interface RecordedRequest {
  method: string;
  path: string;
  query: URLSearchParams;
  headers: Record<string, string>;
  /** Parsed JSON body, when one was sent as JSON. */
  json?: unknown;
  /** The multipart body, when one was sent as FormData. */
  form?: FormData;
}

type Handler = (req: RecordedRequest) => Response | Promise<Response>;

export function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });
}

export class FakeTolgee {
  readonly requests: RecordedRequest[] = [];
  private readonly routes = new Map<string, Handler>();
  private readonly realFetch = global.fetch;

  constructor(readonly apiUrl = 'https://tolgee.example.test') {}

  /** Route `METHOD /path` (no query string) to a handler. */
  on(method: string, path: string, handler: Handler): this {
    this.routes.set(`${method} ${path}`, handler);
    return this;
  }

  install(): void {
    global.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(String(input));
      const method = init?.method ?? 'GET';
      const req: RecordedRequest = {
        method,
        path: url.pathname,
        query: url.searchParams,
        headers: { ...(init?.headers as Record<string, string> | undefined) },
      };
      if (init?.body instanceof FormData) req.form = init.body;
      else if (typeof init?.body === 'string') req.json = JSON.parse(init.body);
      this.requests.push(req);
      const handler = this.routes.get(`${method} ${url.pathname}`);
      if (!handler) return new Response(`no route for ${method} ${url.pathname}`, { status: 404 });
      return handler(req);
    }) as typeof fetch;
  }

  restore(): void {
    global.fetch = this.realFetch;
  }

  /** The requests sent to `METHOD /path`. */
  sent(method: string, path: string): RecordedRequest[] {
    return this.requests.filter((r) => r.method === method && r.path === path);
  }
}

/** Point the Tolgee client at a fake: the three variables loadTolgeeContext reads. */
export function useTolgeeEnv(apiUrl: string, projectId = 7): void {
  process.env.TOLGEE_URL = apiUrl;
  process.env.TOLGEE_API_KEY = 'tgpak_testtoken';
  process.env.TOLGEE_PROJECT_ID = String(projectId);
}

/** process.exit that throws, so a test can assert an exit instead of ending the run. */
export function trapExit(): jest.SpyInstance {
  return jest.spyOn(process, 'exit').mockImplementation(((code?: number) => {
    throw new Error(`process.exit(${code})`);
  }) as typeof process.exit);
}

/**
 * The first target language of this repository's Tolgee project, under both
 * names: the tests drive the scripts with the real locale map.
 */
export function firstTarget(): { tag: string; repo: string } {
  const [tag] = [...TOLGEE_TARGETS].sort();
  if (!tag) throw new Error(`locale-map.ts maps no target language: ${JSON.stringify(REPO_TO_TOLGEE)}`);
  return { tag, repo: tolgeeToRepo(tag) };
}
