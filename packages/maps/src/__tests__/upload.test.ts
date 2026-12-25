import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { encodeKey, signedHeaders } from '../cli/s3.js';
import { endpointOf, filesFor, put, run } from '../cli/upload.js';
import { UsageError } from '../cli/usage.js';

const sha256 = (text: string): string => createHash('sha256').update(text).digest('hex');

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

describe('what goes where', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'maps-upload-'));
    mkdirSync(join(dir, 'fonts/Noto Sans Regular'), { recursive: true });
    writeFileSync(join(dir, 'fonts/Noto Sans Regular/0-255.pbf'), 'font');
    writeFileSync(join(dir, 'basemap.pmtiles'), 'tiles');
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
      expect(sent?.body).toBe('font');
      expect(sent?.request.method).toBe('PUT');
      expect(sent?.request.url).toBe('/tiles/fonts/Noto%20Sans%20Regular/0-255.pbf');
      expect(sent?.request.headers).toMatchObject({
        'cache-control': 'public, max-age=60',
        'content-length': '4',
        'content-type': 'application/x-protobuf',
        'x-amz-content-sha256': sha256('font'),
      });
    });

    it('fails with what the bucket said, and without the secret', async () => {
      status = 403;
      const failure = await put(join(dir, 'basemap.pmtiles'), 'basemap.pmtiles', bucket(), 'public').catch((error: Error) => error.message);
      expect(failure).toContain('403');
      expect(failure).toContain('AccessDenied');
      expect(failure).not.toContain('secret');
    });
  });
});
