import { createServer, request } from 'node:http';
import { type Fake, listen } from './server.js';

export interface PlainHttpOptions {
  port?: number;
  /** The port the app listens on, on this machine. */
  target: number;
}

// They describe this connection, not the response. Node writes its own.
const HOP_BY_HOP = new Set(['connection', 'keep-alive', 'proxy-connection', 'transfer-encoding', 'upgrade']);

/** Several policies can share a header, with a comma between them. */
function withoutUpgrade(csp: string): string {
  return csp
    .split(',')
    .map((policy) =>
      policy
        .split(';')
        .map((directive) => directive.trim())
        .filter((directive) => directive !== '' && directive.toLowerCase() !== 'upgrade-insecure-requests')
        .join('; '),
    )
    .filter((policy) => policy !== '')
    .join(', ');
}

/** A browser refuses a `SameSite=None`, `__Host-` or `__Secure-` cookie without `Secure`, so those keep it. */
function withoutSecure(cookie: string): string {
  const parts = cookie.split(';').map((part) => part.trim());
  if (/^__(host|secure)-/i.test(cookie.trim()) || parts.some((part) => /^samesite\s*=\s*none$/i.test(part))) return cookie;
  return parts.filter((part) => part.toLowerCase() !== 'secure').join('; ');
}

/**
 * Stands before a production build served without TLS, so that WebKit can use it.
 *
 * On a real site `upgrade-insecure-requests` in the policy and `Secure` on a
 * cookie change nothing. On http://localhost Chromium makes an exception for
 * both, and WebKit does not: it asks for every script over https, where nothing
 * answers, and drops the cookies. This passes everything on and takes only
 * those two off.
 */
export function startPlainHttp({ port, target }: PlainHttpOptions): Promise<Fake> {
  const server = createServer((req, res) => {
    if (/\bwebsocket\b/i.test(req.headers.upgrade ?? '')) {
      console.error(`[e2e-kit plain-http] ${req.url} 501: no WebSockets`);
      res.writeHead(501, { 'content-type': 'text/plain', connection: 'close' });
      res.end('e2e-kit plain-http: no WebSockets');
      return;
    }
    // With the Host header the browser sent, so the app builds its addresses for
    // this port. An offer of another protocol is left out: this could not go on in it.
    const { upgrade: _offer, ...asked } = req.headers;
    // Node's own agent keeps the connections. One for each request would use up
    // the machine's ports within 16,000 of them.
    const upstream = request({ host: '127.0.0.1', port: target, method: req.method, path: req.url, headers: asked }, (answer) => {
      const headers: Record<string, string | string[]> = {};
      for (const [name, value] of Object.entries(answer.headers)) {
        if (value === undefined || HOP_BY_HOP.has(name)) continue;
        if (name === 'content-security-policy' && typeof value === 'string') {
          const policy = withoutUpgrade(value);
          if (policy) headers[name] = policy;
        } else {
          headers[name] = name === 'set-cookie' && Array.isArray(value) ? value.map(withoutSecure) : value;
        }
      }
      res.writeHead(answer.statusCode ?? 502, answer.statusMessage, headers);
      // Node would hold them back until the body starts, which may be long after: an event stream is open once they are here.
      res.flushHeaders();
      // Cut off here too, so the browser does not take half a page for a whole one.
      answer.on('error', () => res.destroy());
      answer.pipe(res);
    });
    upstream.on('error', (error) => {
      // The browser has gone, and this is what it took with it.
      if (res.destroyed) return;
      console.error(`[e2e-kit plain-http] ${req.method} ${req.url}: ${error.message}`);
      if (res.headersSent) {
        res.destroy();
        return;
      }
      res.writeHead(502, { 'content-type': 'text/plain' });
      res.end('e2e-kit plain-http: the app did not answer');
    });
    // The browser gave up: a page that hangs in the app must not hold it.
    res.on('close', () => upstream.destroy());
    req.pipe(upstream);
  });
  return listen(server, port);
}
