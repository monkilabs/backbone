import { createServer, type IncomingHttpHeaders, type Server } from 'node:http';
import { type AddressInfo, createConnection } from 'node:net';

/** A running stand-in. */
export interface Fake {
  /** `http://127.0.0.1:<port>` */
  readonly url: string;
  readonly port: number;
  close(): Promise<void>;
}

export interface Request {
  method: string;
  path: string;
  query: URLSearchParams;
  headers: IncomingHttpHeaders;
  body: string;
}

export interface Answer {
  status: number;
  /** Sent as JSON, or as it is when it is `html`. */
  json?: unknown;
  html?: string;
  headers?: Record<string, string>;
}

/** A request the stand-in does not answer the way the caller hoped. Logged, and kept for `refused()`. */
export class Refusal extends Error {
  constructor(
    readonly answer: Answer,
    message: string,
  ) {
    super(message);
  }
}

/** One request a stand-in refused, as a test reads it back. */
export interface Refused {
  method: string;
  path: string;
  status: number;
  message: string;
}

export interface Api {
  name: string;
  port?: number | undefined;
  /** The real service's own paths. */
  answer(request: Request): Answer;
  /** What only a test asks, under `/__e2e/`. `undefined` when there is no such path. */
  control(request: Request): Answer | undefined;
  /** The error the real service's client understands. */
  error(status: number, message: string): unknown;
  /** Called for `POST /__e2e/stop`. */
  onStop?: (() => void) | undefined;
}

/** The control paths start with this, and no real service has such a path. */
export const CONTROL = '/__e2e/';

/** The body, or a refusal the test can read. */
export function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw new Refusal({ status: 400 }, 'the body is not JSON');
  }
}

/** What an `Authorization` header carries, without the word before it. */
export function bearer(headers: IncomingHttpHeaders): string {
  return /^Bearer (.+)$/i.exec(headers.authorization ?? '')?.[1]?.trim() ?? '';
}

/** Whether anything answers there, on any address that `localhost` can mean. */
async function taken(port: number): Promise<boolean> {
  const answers = await Promise.all(
    ['127.0.0.1', '::1'].map(
      (host) =>
        new Promise<boolean>((resolve) => {
          const socket = createConnection({ host, port, timeout: 1000 });
          const say = (answer: boolean) => () => {
            socket.destroy();
            resolve(answer);
          };
          socket.once('connect', say(true)).once('error', say(false)).once('timeout', say(false));
        }),
    ),
  );
  return answers.includes(true);
}

/**
 * Listens on 127.0.0.1 and has no option for any other address: what a stand-in
 * accepts, nobody but this machine may send.
 */
export async function listen(server: Server, port = 0): Promise<Fake> {
  // macOS lets it listen beside a server that has the port on all addresses, and
  // `localhost` can then lead to that one.
  if (port !== 0 && (await taken(port))) {
    throw Object.assign(new Error(`listen EADDRINUSE: address already in use 127.0.0.1:${port}`), { code: 'EADDRINUSE' });
  }
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen({ port, host: '127.0.0.1', exclusive: true }, () => {
      server.off('error', reject);
      resolve();
    });
  });
  const bound = (server.address() as AddressInfo).port;
  return {
    url: `http://127.0.0.1:${bound}`,
    port: bound,
    close: () =>
      new Promise((resolve) => {
        server.close(() => resolve());
        // A browser keeps its connection open, and close() would wait for it.
        server.closeAllConnections();
      }),
  };
}

/** Serves a stand-in: its API, its control paths, and the log of what it refused. */
export function serve(api: Api): Promise<Fake> {
  const refused: Refused[] = [];

  function route(request: Request): Answer {
    if (!request.path.startsWith(CONTROL)) return api.answer(request);
    const at = `${request.method} ${request.path.slice(CONTROL.length)}`;
    if (at === 'GET ready') return { status: 200, json: { name: api.name, pid: process.pid } };
    if (at === 'GET refused') return { status: 200, json: refused };
    if (at === 'POST stop' && api.onStop) {
      // Once the answer is out.
      setImmediate(api.onStop);
      return { status: 200, json: {} };
    }
    const answer = api.control(request);
    if (!answer) throw new Refusal({ status: 404 }, `there is no ${request.method} ${request.path}`);
    return answer;
  }

  function answerTo(request: Request): Answer {
    try {
      return route(request);
    } catch (error) {
      const { answer, message } = error instanceof Refusal ? error : new Refusal({ status: 500 }, `it broke: ${String(error)}`);
      console.error(`[e2e-kit ${api.name}] ${request.method} ${request.path} ${answer.status}: ${message}`);
      if (!(error instanceof Refusal)) console.error(error);
      refused.push({ method: request.method, path: request.path, status: answer.status, message });
      return answer.json === undefined ? { ...answer, json: api.error(answer.status, message) } : answer;
    }
  }

  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => {
      const [path = '/', query = ''] = (req.url ?? '/').split(/\?(.*)/s);
      const { status, json, html, headers } = answerTo({
        method: req.method ?? 'GET',
        path,
        query: new URLSearchParams(query),
        headers: req.headers,
        body: Buffer.concat(chunks).toString('utf8'),
      });
      const type = html === undefined ? 'application/json' : 'text/html; charset=utf-8';
      res.writeHead(status, { 'content-type': type, ...headers });
      res.end(html ?? JSON.stringify(json));
    });
  });
  return listen(server, api.port);
}
