import { type Answer, CONTROL, type Fake, parseJson, Refusal, type Request, serve } from '../server.js';

/** What the flag server's client API answers. */
export interface FlagDefinitions {
  version: 2;
  features: {
    name: string;
    type: 'release';
    enabled: boolean;
    stale: false;
    impressionData: false;
    strategies: { name: 'default'; parameters: Record<string, never>; constraints: never[] }[];
    variants: never[];
  }[];
}

/** Definitions with these flags on or off for everybody. The same shape fits a snapshot an app is built with. */
export function flagDefinitions(flags: Record<string, boolean>): FlagDefinitions {
  return {
    version: 2,
    features: Object.entries(flags).map(([name, enabled]) => ({
      name,
      type: 'release',
      enabled,
      stale: false,
      impressionData: false,
      strategies: [{ name: 'default', parameters: {}, constraints: [] }],
      variants: [],
    })),
  };
}

export interface UnleashFakeOptions {
  port?: number;
  /** The flags, on or off. An app that asks for any other gets its own default. */
  flags: Record<string, boolean>;
  /** The token the app must send. Without it, any does. */
  key?: string;
  /** Called for `POST /__e2e/stop`. */
  onStop?: () => void;
}

/** Unleash's client API, `http://127.0.0.1:<port>/api`: the definitions, and the posts an SDK makes beside them. */
export function startUnleashFake({ port, flags, key, onStop }: UnleashFakeOptions): Promise<Fake> {
  let now = { ...flags };
  let reads = 0;

  function answer({ method, path, headers }: Request): Answer {
    const token = headers.authorization?.replace(/^Bearer(\s+|$)/i, '');
    // One answer for both, as at Unleash.
    if (!token || (key !== undefined && token !== key)) {
      throw new Refusal({ status: 401 }, 'This endpoint requires an API token. Please add an authorization header to your request with a valid token');
    }
    if (method === 'GET' && path === '/api/client/features') {
      reads += 1;
      return { status: 200, json: flagDefinitions(now) };
    }
    // Nothing to keep.
    if (method === 'POST' && (path === '/api/client/register' || path === '/api/client/metrics')) return { status: 202, json: {} };
    throw new Refusal({ status: 404 }, `this stand-in for Unleash has only the client API, not ${method} ${path}`);
  }

  return serve({
    name: 'unleash',
    port,
    onStop,
    answer,
    control({ method, path, body }) {
      const at = `${method} ${path.slice(CONTROL.length)}`;
      if (at === 'GET reads') return { status: 200, json: { reads } };
      if (at !== 'POST flags') return undefined;
      const changes = parseJson(body) as Record<string, boolean>;
      // A flag nobody has: more likely a typo than a new one.
      const unknown = Object.keys(changes).filter((name) => !Object.hasOwn(now, name));
      if (unknown.length > 0) throw new Refusal({ status: 400 }, `no such flag: ${unknown.join(', ')}. It was started with ${Object.keys(now).join(', ')}`);
      now = { ...now, ...changes };
      return { status: 200, json: now };
    },
    error: (_status, message) => ({ name: 'E2eKitError', message }),
  });
}
