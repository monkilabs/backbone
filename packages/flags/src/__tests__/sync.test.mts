import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { syncUnleashFlags, UnleashSyncError, type SyncUnleashFlagsOptions } from '../sync.js';
import { closeFlagServers, flagServer, json, silentFlagServer } from './flag-server.mjs';

// A build bakes the snapshot in. A wrong one is worse than an old one, so every
// failure here must leave the file alone, and say why without a secret.

const FEATURES = [{ name: 'a', enabled: true, strategies: [] }];
const OLD = '{"version":2,"features":["from the last build"]}\n';

let dir: string;
let file: string;
const sync = (url: string | undefined, options: Partial<SyncUnleashFlagsOptions> = {}) =>
  syncUnleashFlags({ file, url, token: 'a-token', ...options });

/** Syncs over a file from the last build, which must be all there is afterwards. */
async function failure(url: string | undefined, options?: Partial<SyncUnleashFlagsOptions>): Promise<UnleashSyncError> {
  writeFileSync(file, OLD);
  const error: unknown = await sync(url, options).then(
    () => undefined,
    (reason: unknown) => reason,
  );
  expect(error).toBeInstanceOf(UnleashSyncError);
  expect(readFileSync(file, 'utf8')).toBe(OLD);
  expect(readdirSync(dir)).toEqual([path.basename(file)]);
  return error as UnleashSyncError;
}

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'unleash sync '));
  file = path.join(dir, 'snapshot.json');
});

afterEach(async () => {
  vi.restoreAllMocks();
  rmSync(dir, { recursive: true, force: true });
  await closeFlagServers();
});

describe('syncUnleashFlags', () => {
  it('asks for the client features with the bare token, under a name of its own', async () => {
    const { url, requests } = await flagServer(json({ features: [] }));
    await sync(url);
    await sync(`${url}//`, { appName: 'an-app-build' });
    expect(requests.map(({ method, url: asked, headers }) => [method, asked, headers.authorization, headers['unleash-appname'], headers['unleash-instanceid']])).toEqual([
      ['GET', '/api/client/features', 'a-token', 'bootstrap-sync', 'bootstrap-sync'],
      ['GET', '/api/client/features', 'a-token', 'an-app-build', 'bootstrap-sync'],
    ]);
  });

  it('writes the features, segments and query, and nothing else the server sent', async () => {
    const snapshot = { version: 3, features: FEATURES, segments: [{ id: 1 }], query: { project: ['default'] } };
    const { url } = await flagServer(json({ ...snapshot, meta: { token: 'not for a file' } }));
    file = path.join(dir, 'made', 'for it', 'snapshot.json');
    await expect(sync(url)).resolves.toEqual({ features: 1, segments: 1 });
    expect(readFileSync(file, 'utf8')).toBe(`${JSON.stringify(snapshot, null, 2)}\n`);
  });

  it('writes version 2 and no segments or query when the server sent none', async () => {
    writeFileSync(file, OLD);
    const { url } = await flagServer(json({ features: FEATURES }));
    await expect(sync(url)).resolves.toEqual({ features: 1, segments: 0 });
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({ version: 2, features: FEATURES });
  });

  it.each([{ url: undefined }, { url: '' }, { token: undefined }, { token: '' }])('asks nobody without an address or a token: %j', async (missing) => {
    const { url, requests } = await flagServer(json({ features: [] }));
    expect((await failure(url, missing)).message).toBe('UNLEASH_SERVER_API_URL and UNLEASH_SERVER_API_TOKEN must be set');
    expect(requests).toEqual([]);
  });

  it.each([
    [401, true],
    [403, true],
    [404, false],
    [503, false],
  ])('refuses the answer to a %i, and tells a rejected token from the rest', async (status, tokenRejected) => {
    const error = await failure((await flagServer(json({ message: 'token a-tok... is wrong', features: [] }, status))).url);
    expect(error.message).toMatch(new RegExp(`^the Unleash API responded ${status} [A-Z][A-Za-z ]+$`));
    expect(error.tokenRejected).toBe(tokenRejected);
  });

  it.each([
    ['another object', json({ error: 'a detail', hint: 'another' }), 'the answer has no features array, only these keys: ["error","hint"]'],
    ['an empty object', json({}), 'the answer has no features array, only these keys: []'],
    ['features that are no array', json({ features: 'a detail' }), 'the answer has no features array, only these keys: ["features"]'],
    ['null', json(null), 'the answer has no features array, only these keys: []'],
    ['a string', json('a detail'), 'the answer has no features array, only these keys: []'],
    ['a web page', ((_request, response) => response.end('a detail')) as ReturnType<typeof json>, 'the Unleash API answered with something that is not JSON'],
  ])('refuses %s, and does not repeat what is in it', async (_what, answer, message) => {
    const error = await failure((await flagServer(answer)).url);
    expect(error.message).toBe(message);
    expect(error.tokenRejected).toBe(false);
  });

  it('says why a server was not reached', async () => {
    expect((await failure('http://127.0.0.1:2/api')).message).toBe('TypeError: fetch failed (ECONNREFUSED)');
  });

  it('gives a server that hangs 15 seconds', async () => {
    // Shortened, so that the test need not wait for them.
    const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(AbortSignal.timeout(100));
    expect((await failure((await silentFlagServer()).url)).message).toMatch(/^TimeoutError: /);
    expect(timeout).toHaveBeenLastCalledWith(15_000);
  });

  it('does not repeat a token that fetch cannot send', async () => {
    const { message } = await failure('http://127.0.0.1:2/api', { token: 'my secret\ntoken' });
    expect(message).toContain('[REDACTED]');
    expect(message).not.toContain('my secret');
  });
});
