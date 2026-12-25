import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { TileType } from 'pmtiles';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { checkExtract, type Expected } from '../cli/check.js';

const app = 'https://example.com';
const town = { west: 10, south: 50, east: 10.2, north: 50.1 };

/** An archive's header, and as many bytes after it as the header says. */
function archive({ tileType = TileType.Mvt as number, version = 3 } = {}): Buffer {
  const bytes = Buffer.alloc(127 + 73);
  bytes.write('PMTiles', 'latin1');
  bytes.writeUInt8(version, 7);
  const parts = [[127, 10], [137, 10], [147, 0], [147, 53]] as const;
  parts.forEach(([offset, length], i) => {
    bytes.writeUInt32LE(offset, 8 + 16 * i);
    bytes.writeUInt32LE(length, 16 + 16 * i);
  });
  bytes.writeUInt8(1, 97);
  bytes.writeUInt8(2, 98);
  bytes.writeUInt8(tileType, 99);
  bytes.writeUInt8(0, 100);
  bytes.writeUInt8(15, 101);
  [town.west - 0.1, town.south - 0.1, town.east + 0.1, town.north + 0.1].forEach((degrees, i) => bytes.writeInt32LE(Math.round(degrees * 1e7), 102 + 4 * i));
  return bytes;
}

/** A tiles host that does everything right, and what each test takes away. */
interface Host {
  file: Buffer;
  ranges: boolean;
  headers: Record<string, string>;
  allowOrigin: string;
  exposed: string;
  preflight: string;
}
let host: Host;
let server: Server;
let url: string;

beforeEach(async () => {
  host = { file: archive(), ranges: true, headers: { 'cache-control': 'public, max-age=86400', etag: '"abc"' }, allowOrigin: app, exposed: 'ETag', preflight: 'range' };
  server = createServer((request, response) => {
    const cors = request.headers.origin === app || host.allowOrigin === '*' ? { 'access-control-allow-origin': host.allowOrigin } : {};
    if (request.method === 'OPTIONS') {
      response.writeHead(204, { ...cors, 'access-control-allow-headers': host.preflight }).end();
      return;
    }
    const common = { ...host.headers, ...cors, 'access-control-expose-headers': host.exposed };
    const [, from, to] = /^bytes=(\d+)-(\d+)$/.exec(request.headers.range ?? '') ?? [];
    if (!host.ranges || from === undefined) {
      response.writeHead(200, common).end(host.file);
      return;
    }
    response.writeHead(206, { ...common, 'content-range': `bytes ${from}-${to}/${host.file.length}` }).end(host.file.subarray(Number(from), Number(to) + 1));
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/basemap.pmtiles`;
});
afterEach(() => new Promise((done) => server.close(done)));

const everything: Expected = { origins: [app], bbox: town, minZoom: 0, maxZoom: 15, maxBytes: 1000, md5: 'abc' };
const failures = async (expected = everything) => (await checkExtract(url, expected)).failures;

describe('checkExtract', () => {
  it('passes a host that does everything right, and says what it read', async () => {
    const report = await checkExtract(url, everything);
    expect(report.failures).toEqual([]);
    expect(report.bytes).toBe(200);
    expect(report.header).toMatchObject({ minZoom: 0, maxZoom: 15 });
  });

  it('accepts a host that is open to everybody', async () => {
    Object.assign(host, { allowOrigin: '*', exposed: '*', preflight: '*' });
    expect(await failures()).toEqual([]);
  });

  it.each<[string, () => void, string]>([
    ['sends the whole file for a range', () => (host.ranges = false), 'does not serve byte ranges'],
    ['serves something else', () => (host.file = Buffer.alloc(200, 'x')), 'is not a PMTiles archive'],
    ['serves half an upload', () => (host.file = host.file.subarray(0, 150)), 'is 150 bytes, and its header says 200'],
    ['serves pictures', () => (host.file = archive({ tileType: TileType.Png })), 'holds pictures'],
    ['is not cacheable', () => (host.headers['cache-control'] = 'private, max-age=0'), 'Cache-Control is "private, max-age=0"'],
    ['is not cached at the edge', () => (host.headers['cf-cache-status'] = 'DYNAMIC'), 'cf-cache-status DYNAMIC'],
    ['still has the file before', () => (host.headers['etag'] = '"old"'), 'serves another file (ETag old'],
    ['hides the ETag', () => (host.exposed = 'Content-Length'), 'may not see its ETag'],
    ['refuses the range header', () => (host.preflight = 'content-type'), 'may not ask for a range'],
  ])('fails a host that %s', async (_, spoil, reason) => {
    spoil();
    const found = await failures();
    expect(found).toHaveLength(1);
    expect(found[0]).toContain(reason);
  });

  it('fails for an origin that may not read it', async () => {
    const found = await failures({ origins: [app, 'https://other.example.com'] });
    expect(found.length).toBeGreaterThan(0);
    for (const reason of found) expect(reason).toMatch(/^https:\/\/other\.example\.com /);
  });

  it('fails an extract of the wrong area, zooms or size, with every reason', async () => {
    const found = await failures({ bbox: { ...town, east: 11 }, minZoom: 0, maxZoom: 16, maxBytes: 199 });
    expect(found).toEqual([expect.stringContaining('covers 9.9000,49.9000,10.3000,50.2000, not all of'), 'stops at zoom 15, not 16', expect.stringContaining('over')]);
  });

  it('gives the status of a file that is not there', async () => {
    const report = await checkExtract(url, {}, (async () => new Response('', { status: 404 })) as typeof fetch);
    expect(report.failures).toEqual(['a range request got 404, not 206']);
  });
});
