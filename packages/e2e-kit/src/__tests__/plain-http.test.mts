import { createServer, type RequestListener } from 'node:http';
import { type AddressInfo, connect } from 'node:net';
import { afterEach, expect, it } from 'vitest';
import { startPlainHttp } from '../index.js';
import { quiet } from './quiet.mjs';

quiet();
const open: (() => unknown)[] = [];
afterEach(async () => {
  for (const close of open.splice(0)) await close();
});

/** The proxy before an app that answers like this. */
async function before(app: RequestListener) {
  const server = createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const proxy = await startPlainHttp({ target: (server.address() as AddressInfo).port });
  open.push(proxy.close, () => (server.closeAllConnections(), server.close()));
  return proxy;
}

it('takes off what WebKit takes at its word on http, and nothing else', async () => {
  const { url } = await before((_req, res) => {
    res.writeHead(201, {
      'content-security-policy': "default-src 'self'; Upgrade-Insecure-Requests; img-src data:",
      'x-frame-options': 'DENY',
      'set-cookie': ['a=1; Path=/; Secure; HttpOnly', 'b=2; SameSite=None; Secure', 'c=Secure; secure', '__Host-d=4; Path=/; Secure', '__secure-e=5; Secure'],
    });
    res.end('ok');
  });
  const response = await fetch(url);
  expect(response.status).toBe(201);
  expect(response.headers.get('content-security-policy')).toBe("default-src 'self'; img-src data:");
  expect(response.headers.get('x-frame-options')).toBe('DENY');
  expect(response.headers.getSetCookie()).toEqual(['a=1; Path=/; HttpOnly', 'b=2; SameSite=None; Secure', 'c=Secure', '__Host-d=4; Path=/; Secure', '__secure-e=5; Secure']);
  expect(await response.text()).toBe('ok');
});

it('keeps several policies apart, and drops one that said only that', async () => {
  const { url } = await before((_req, res) => {
    res.writeHead(200, { 'content-security-policy': "upgrade-insecure-requests, default-src 'self'; upgrade-insecure-requests, img-src data:" }).end();
  });
  expect((await fetch(url)).headers.get('content-security-policy')).toBe("default-src 'self', img-src data:");
  const only = await before((_req, res) => void res.writeHead(200, { 'content-security-policy': 'upgrade-insecure-requests' }).end());
  expect((await fetch(only.url)).headers.has('content-security-policy')).toBe(false);
});

it('hands the request on as it came', async () => {
  const { url, port } = await before((req, res) => {
    let body = '';
    req.on('data', (chunk: Buffer) => (body += chunk.toString()));
    req.on('end', () => res.end(JSON.stringify({ method: req.method, url: req.url, host: req.headers.host, cookie: req.headers.cookie, body })));
  });
  const response = await fetch(`${url}/a?b=c`, { method: 'POST', headers: { cookie: 'a=1' }, body: 'hello' });
  expect(await response.json()).toEqual({ method: 'POST', url: '/a?b=c', host: `127.0.0.1:${port}`, cookie: 'a=1', body: 'hello' });
});

it('refuses a WebSocket at once', async () => {
  let asked = 0;
  const { port } = await before((_req, res) => void ((asked += 1), res.end()));
  const answer = await new Promise<string>((resolve, reject) => {
    let got = '';
    const socket = connect(port, '127.0.0.1', () =>
      socket.write('GET /live HTTP/1.1\r\nHost: localhost\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: eA==\r\n\r\n'),
    );
    socket.on('data', (chunk: Buffer) => (got += chunk.toString())).on('error', reject).on('close', () => resolve(got));
  });
  expect(answer).toMatch(/^HTTP\/1\.1 501 /);
  expect(answer).toContain('e2e-kit plain-http: no WebSockets');
  expect(asked).toBe(0);
});

it('passes the headers on before the body starts', async () => {
  const { url } = await before((_req, res) => {
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    res.flushHeaders();
  });
  const response = await fetch(url, { signal: AbortSignal.timeout(2_000) });
  expect(response.headers.get('content-type')).toBe('text/event-stream');
  await response.body?.cancel();
});

it('keeps its connections to the app: one for each request would use up the ports', async () => {
  const sockets = new Set<unknown>();
  const { url } = await before((req, res) => void (sockets.add(req.socket), res.end('ok')));
  for (let i = 0; i < 3; i += 1) expect(await (await fetch(url)).text()).toBe('ok');
  expect(sockets.size).toBe(1);
});

it('leaves out an offer of another protocol', async () => {
  const { port } = await before((req, res) => void res.end(`offered: ${req.headers.upgrade}`));
  const answer = await new Promise<string>((resolve, reject) => {
    let got = '';
    const socket = connect(port, '127.0.0.1', () => socket.write('GET / HTTP/1.1\r\nHost: localhost\r\nConnection: Upgrade, close\r\nUpgrade: h2c\r\n\r\n'));
    socket.on('data', (chunk: Buffer) => (got += chunk.toString())).on('error', reject).on('close', () => resolve(got));
  });
  expect(answer).toContain('offered: undefined');
});

it('says 502 when the app does not answer', async () => {
  const { url } = await before((req) => req.socket.destroy());
  const response = await fetch(url);
  expect(response.status).toBe(502);
  expect(await response.text()).toContain('the app did not answer');
});

it('cuts a page off that the app cuts off', async () => {
  const { url } = await before((req, res) => {
    res.write('half a page');
    setTimeout(() => req.socket.destroy(), 50);
  });
  await expect(fetch(url).then((response) => response.text())).rejects.toThrow();
});

it('lets the app know that the browser gave up', async () => {
  let gaveUp = (): void => undefined;
  const closed = new Promise<void>((resolve) => (gaveUp = resolve));
  const { url } = await before((_req, res) => void res.on('close', gaveUp));
  const abort = new AbortController();
  const page = fetch(url, { signal: abort.signal }).catch(() => undefined);
  setTimeout(() => abort.abort(), 50);
  await page;
  await closed;
});
