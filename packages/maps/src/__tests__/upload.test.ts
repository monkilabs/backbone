import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { encodeKey, signedHeaders } from '../cli/s3.js';
import { endpointOf, filesFor, put, run } from '../cli/upload.js';
import { UsageError } from '../cli/usage.js';
import { archive } from './helpers/archive.js';

const sha256 = (text: string | Buffer): string => createHash('sha256').update(text).digest('hex');

describe('signedHeaders', () => {
  // The worked examples in Amazon's documentation of Signature Version 4 for S3, with the keys it uses in them.
  // In parts, because a secret scanner cannot tell them from real ones.
  const credentials = { accessKeyId: ['AKIA', 'IOSFODNN7EXAMPLE'].join(''), secretAccessKey: ['wJalrXUtnFEMI', 'K7MDENG', 'bPxRfiCYEXAMPLEKEY'].join('/') };
  const at = new Date('2013-05-24T00:00:00Z');

  it("signs Amazon's example of reading a range", () => {
    const { authorization } = signedHeaders(
      { method: 'GET', url: new URL('https://examplebucket.s3.amazonaws.com/test.txt'), headers: { range: 'bytes=0-9' }, bodyHash: sha256(''), at },
      credentials,
      'us-east-1',
    );
    expect(authorization).toBe(
      `AWS4-HMAC-SHA256 Credential=${credentials.accessKeyId}/20130524/us-east-1/s3/aws4_request, SignedHeaders=host;range;x-amz-content-sha256;x-amz-date, Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41`,
    );
  });

  it("signs Amazon's example of an upload whose key needs encoding", () => {
    const { authorization } = signedHeaders(
      {
        method: 'PUT',
        url: new URL(`https://examplebucket.s3.amazonaws.com/${encodeKey('test$file.text')}`),
        headers: { date: 'Fri, 24 May 2013 00:00:00 GMT', 'x-amz-storage-class': 'REDUCED_REDUNDANCY' },
        bodyHash: sha256('Welcome to Amazon S3.'),
        at,
      },
      credentials,
      'us-east-1',
    );
    expect(authorization).toMatch(/Signature=98ad721746da40c64f1a55b78f14c238d841ea1380cd77a1b5971af0ece108bd$/);
  });
});

/** A block of characters as the fonts have them: one stack, whose first field is its name. */
const FONT = Buffer.from('\n\x0c\n\x04Noto\x12\x040-25', 'latin1');
const PNG = Buffer.from('\x89PNG\r\n\x1a\n and the picture', 'latin1');

describe('what goes where', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'maps-upload-'));
    mkdirSync(join(dir, 'fonts/Noto Sans Regular'), { recursive: true });
    writeFileSync(join(dir, 'fonts/Noto Sans Regular/0-255.pbf'), FONT);
    writeFileSync(join(dir, 'basemap.pmtiles'), archive());
    writeFileSync(join(dir, '.DS_Store'), 'not ours');
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('puts a file at its key', () => {
    const file = join(dir, 'basemap.pmtiles');
    expect(filesFor(file, '/north/basemap.pmtiles')).toEqual([{ file, key: 'north/basemap.pmtiles' }]);
  });

  it('refuses a folder as the key of a file', () => {
    expect(() => filesFor(join(dir, 'basemap.pmtiles'), 'north/')).toThrow(UsageError);
    expect(() => filesFor(join(dir, 'basemap.pmtiles'), '')).toThrow(UsageError);
  });

  it("puts a folder's files under the key, without the system's own", () => {
    const keys = (key: string) => filesFor(dir, key).map((entry) => entry.key);
    expect(keys('north/')).toEqual(['north/basemap.pmtiles', 'north/fonts/Noto Sans Regular/0-255.pbf']);
    expect(keys('')).toEqual(['basemap.pmtiles', 'fonts/Noto Sans Regular/0-255.pbf']);
  });

  it("knows an account by its id or by its whole endpoint, a regional one too", () => {
    expect(endpointOf('0123abcd').href).toBe('https://0123abcd.r2.cloudflarestorage.com/');
    expect(endpointOf('https://0123abcd.r2.cloudflarestorage.com/bucket').href).toBe('https://0123abcd.r2.cloudflarestorage.com/');
    expect(endpointOf('0123abcd.eu').href).toBe('https://0123abcd.eu.r2.cloudflarestorage.com/');
    expect(() => endpointOf('not an id')).toThrow(UsageError);
  });

  it('names the setting that is missing', async () => {
    const env = { R2_ACCOUNT_ID: '0123abcd', R2_BUCKET: 'tiles', R2_ACCESS_KEY_ID: 'id' };
    await expect(run([dir, 'north'], env)).rejects.toThrow('R2_SECRET_ACCESS_KEY is not set');
  });

  describe('to a bucket', () => {
    let server: Server;
    let status: number;
    const got: Array<{ request: IncomingMessage; body: string }> = [];
    beforeEach(async () => {
      status = 200;
      got.length = 0;
      server = createServer((request, response) => {
        const chunks: Buffer[] = [];
        request.on('data', (chunk: Buffer) => chunks.push(chunk));
        request.on('end', () => {
          got.push({ request, body: Buffer.concat(chunks).toString() });
          response.writeHead(status).end(status === 200 ? '' : '<Error><Code>AccessDenied</Code></Error>');
        });
      });
      await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    });
    afterEach(() => new Promise((done) => server.close(done)));
    const bucket = () => ({
      endpoint: new URL(`http://127.0.0.1:${(server.address() as AddressInfo).port}`),
      name: 'tiles',
      credentials: { accessKeyId: 'id', secretAccessKey: 'secret' },
    });

    it('sends the file whole, with its size, type and how long to keep it', async () => {
      await put(join(dir, 'fonts/Noto Sans Regular/0-255.pbf'), 'fonts/Noto Sans Regular/0-255.pbf', bucket(), 'public, max-age=60');
      const [sent, ...others] = got;
      expect(others).toEqual([]);
      expect(sent?.body).toBe(FONT.toString());
      expect(sent?.request.method).toBe('PUT');
      expect(sent?.request.url).toBe('/tiles/fonts/Noto%20Sans%20Regular/0-255.pbf');
      expect(sent?.request.headers).toMatchObject({
        'cache-control': 'public, max-age=60',
        'content-length': String(FONT.length),
        'content-type': 'application/x-protobuf',
        'x-amz-content-sha256': sha256(FONT),
      });
    });

    it('fails with what the bucket said, and without the secret', async () => {
      status = 403;
      const failure = await put(join(dir, 'basemap.pmtiles'), 'basemap.pmtiles', bucket(), 'public').catch((error: Error) => error.message);
      expect(failure).toContain('403');
      expect(failure).toContain('AccessDenied');
      expect(failure).not.toContain('secret');
    });

    describe('is looked at before any of it is sent', () => {
      const page = '<!DOCTYPE html>\n<title>502 Bad Gateway</title>\n';
      beforeEach(() => {
        vi.spyOn(console, 'log').mockImplementation(() => {});
        const { fetch } = globalThis;
        // `run` knows only real accounts: its requests go to the server here.
        vi.stubGlobal('fetch', (url: URL, init: RequestInit) => fetch(new URL(url.pathname, bucket().endpoint), init));
      });
      afterEach(() => {
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
      });
      const upload = (at = dir, key = 'north') => run([at, key], { R2_ACCOUNT_ID: '0123abcd', R2_BUCKET: 'tiles', R2_ACCESS_KEY_ID: 'id', R2_SECRET_ACCESS_KEY: 'secret' });

      it('and sent when every file is what its name says', async () => {
        writeFileSync(join(dir, 'light.png'), PNG);
        writeFileSync(join(dir, 'light.json'), '{}');
        writeFileSync(join(dir, 'area.geojson'), '{"type":"FeatureCollection","features":[]}');
        writeFileSync(join(dir, 'OFL.txt'), 'SIL Open Font License');
        writeFileSync(join(dir, 'LICENSE.md'), '# MIT');
        await upload();
        expect(got.map(({ request }) => request.url)).toEqual(
          ['LICENSE.md', 'OFL.txt', 'area.geojson', 'basemap.pmtiles', 'fonts/Noto%20Sans%20Regular/0-255.pbf', 'light.json', 'light.png'].map((name) => `/tiles/north/${name}`),
        );
      });

      it.each([
        ['a web page', 'basemap.pmtiles', page, 'is not a PMTiles archive of version 3'],
        ['nothing', 'basemap.pmtiles', '', 'is not a PMTiles archive of version 3'],
        ['an archive of version 2', 'basemap.pmtiles', archive({ version: 2 }), 'is not a PMTiles archive of version 3'],
        ['another binary file', 'basemap.pmtiles', Buffer.concat([Buffer.from('SQLite '), archive().subarray(7)]), 'is not a PMTiles archive of version 3'],
        ['the start of an archive', 'basemap.pmtiles', archive().subarray(0, 50), 'is not a PMTiles archive of version 3'],
        ['half an archive', 'basemap.pmtiles', archive().subarray(0, 150), 'is 150 bytes, and its header says 200'],
        ['what a cut left', 'basemap.pmtiles.part', archive(), 'is of a kind this command does not know'],
        ['a web page', 'z.png', page, 'is not a PNG picture'],
        ['a web page', 'z.json', page, 'is not JSON'],
        ['half a file', 'z.geojson', '{"type":', 'is not JSON'],
        ['a web page', 'z.pbf', page, 'is not a font'],
        // A line feed is also how a font begins.
        ['a web page after an empty line', 'z.pbf', `\n${page}`, 'is not a font'],
        ['text', 'z.pbf', 'a:\n  b', 'is not a font'],
        ['a web page after an empty line', 'z.txt', `\n${page}`, 'is a web page'],
        ['a web page', 'z.md', page.toLowerCase(), 'is a web page'],
        ['nothing', 'z.txt', '', 'is empty'],
      ])('and refused whole for %s in %s', async (_, name, content, reason) => {
        writeFileSync(join(dir, name), content);
        await expect(upload()).rejects.toThrow(`${join(dir, name)} ${reason}`);
        expect(got).toEqual([]);
      });

      it('and refused as one file too, with every reason at once for a folder', async () => {
        writeFileSync(join(dir, 'basemap.pmtiles'), page);
        writeFileSync(join(dir, 'z.png'), page);
        await expect(upload(join(dir, 'basemap.pmtiles'), 'north/basemap.pmtiles')).rejects.toThrow('nothing was uploaded');
        const reasons = await upload().catch((error: Error) => error.message);
        expect(reasons).toContain('basemap.pmtiles is not');
        expect(reasons).toContain('z.png is not');
        expect(got).toEqual([]);
      });
    });
  });
});
