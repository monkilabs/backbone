import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { formatWithOptions, inspect } from 'node:util';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createGetDefinitions } from '../index.js';
import { syncUnleashFlags, UnleashSyncError } from '../sync.js';
import { closeFlagServers } from './flag-server.mjs';
import { HOSTILE, leaked, NOBODY } from './hostile.mjs';

// Nothing of a token, an address or an answer may reach a log. The command and
// its annotations go through the same table in installed.test.mts.

const SNAPSHOT = { version: 2, features: [] };
/** With all an error can carry: its stack, its cause, and fields that do not show by themselves. */
const everything = { depth: Infinity, showHidden: true };

let written: string;
beforeEach(() => {
  written = '';
  vi.stubEnv('UNLEASH_APP_NAME', undefined);
  vi.stubEnv('NEXT_PUBLIC_UNLEASH_SERVER_API_URL', undefined);
  for (const method of ['debug', 'error', 'info', 'log', 'warn'] as const) {
    vi.spyOn(console, method).mockImplementation((...args: unknown[]) => void (written += `${formatWithOptions(everything, ...args)}\n`));
  }
  for (const stream of [process.stdout, process.stderr]) {
    vi.spyOn(stream, 'write').mockImplementation((chunk) => {
      written += String(chunk);
      return true;
    });
  }
});

afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  await closeFlagServers();
});

describe('nothing secret is written about', () => {
  it.each(HOSTILE)('%s, by the function for a page', async (_what, make) => {
    const { token, url, secrets } = await make();
    vi.stubEnv('UNLEASH_SERVER_API_URL', url);
    vi.stubEnv('UNLEASH_SERVER_API_TOKEN', token);
    const ask = createGetDefinitions({ loadSnapshot: () => SNAPSHOT });
    await expect(ask()).resolves.toEqual(SNAPSHOT);

    vi.stubEnv('UNLEASH_SERVER_API_URL', NOBODY);
    vi.stubEnv('UNLEASH_SERVER_API_TOKEN', 'another');
    await expect(ask({ token, url: `${url}/client/features` })).resolves.toEqual(SNAPSHOT);

    expect(written.match(/live API unavailable \(.+\); serving bootstrap snapshot/g)).toHaveLength(2);
    expect(leaked(written, secrets)).toEqual([]);
  });

  it.each(HOSTILE)('%s, by the function for a build, or carried by what it throws', async (_what, make) => {
    const { token, url, secrets } = await make();
    const dir = mkdtempSync(path.join(tmpdir(), 'unleash-log-'));
    try {
      const file = path.join(dir, 'snapshot.json');
      writeFileSync(file, 'from the last build');
      const error: unknown = await syncUnleashFlags({ file, url, token }).catch((reason: unknown) => reason);
      expect(error).toBeInstanceOf(UnleashSyncError);
      const { message, stack, cause } = error as UnleashSyncError;
      expect(message).not.toBe('');
      expect(cause).toBeUndefined();
      expect(leaked(written + message + String(stack) + inspect(error, everything), secrets)).toEqual([]);
      expect(readFileSync(file, 'utf8')).toBe('from the last build');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('what a fetch of the app itself throws, whatever that is', async () => {
    vi.stubEnv('UNLEASH_SERVER_API_URL', NOBODY);
    const secret = 'PASSWORD1-and-more';
    const thrown = [
      new TypeError(`fetch failed: ${secret}`, { cause: Object.assign(new Error(secret), { code: secret }) }),
      Object.assign(new Error(secret), { name: secret, code: secret }),
      { url: secret, name: secret },
      secret,
      null,
      undefined,
    ];
    for (const reason of thrown) {
      vi.spyOn(globalThis, 'fetch').mockRejectedValue(reason);
      await expect(createGetDefinitions({ loadSnapshot: () => SNAPSHOT })()).resolves.toEqual(SNAPSHOT);
      const error: unknown = await syncUnleashFlags({ file: 'not-written.json', url: NOBODY, token: 'a-token' }).catch((failure: unknown) => failure);
      expect(leaked(inspect(error, everything), [secret])).toEqual([]);
    }
    expect(written.match(/live API unavailable/g)).toHaveLength(thrown.length);
    expect(written.match(/unavailable \(unknown error; /g)).toHaveLength(thrown.length - 1);
    expect(leaked(written, [secret])).toEqual([]);
  });
});

describe('the reason', () => {
  // Without a cause code to go by: fetch says TypeError for all of them.
  it.each([
    ['a token with a line break', { token: 'one\ntwo\n' }, 'the token holds a character that cannot be sent, probably a line break'],
    ['an app name no header can hold', { appName: 'an-app\u2026' }, 'the app name holds a character that cannot be sent'],
    ['an address that is none', { url: 'flags' }, 'the address is not one'],
    ['an address without http', { url: 'localhost:4242/api' }, 'the address does not start with http:// or https://'],
    ['a password in the address', { url: 'http://a:b@127.0.0.1:2/api' }, 'the address has a user name or a password in it'],
    ['a user name alone in the address', { url: 'http://a@127.0.0.1:2/api' }, 'the address has a user name or a password in it'],
    ['a port fetch does not ask', { url: 'http://127.0.0.1:1/api' }, 'the request failed; check the address, the token'],
  ])('for %s says what to check', async (_what, wrong, reason) => {
    const { url, token, appName } = { url: NOBODY, token: 'a-token', appName: 'an-app', ...wrong };
    await expect(syncUnleashFlags({ file: 'not-written.json', url, token, appName })).rejects.toThrow(`TypeError: ${reason}`);

    const ask = createGetDefinitions({ loadSnapshot: () => null });
    await ask({ url: `${url}/client/features`, token, appName });
    vi.stubEnv('UNLEASH_SERVER_API_URL', url);
    vi.stubEnv('UNLEASH_SERVER_API_TOKEN', token);
    vi.stubEnv('UNLEASH_APP_NAME', appName);
    await ask();
    expect(written.split(`live API unavailable (TypeError: ${reason}`)).toHaveLength(3);
  });

  it.each([
    ['ECONNREFUSED', 'nothing listens at the address'],
    ['ENOTFOUND', 'the host of the address was not found'],
    ['EAI_AGAIN', 'the host of the address was not found'],
    ['ETIMEDOUT', 'no connection to the address'],
    ['UND_ERR_CONNECT_TIMEOUT', 'no connection to the address'],
    ['UND_ERR_HEADERS_TIMEOUT', 'no full answer in time'],
    ['ECONNRESET', 'the connection was cut'],
    ['UND_ERR_SOCKET', 'the connection was cut'],
    ['CERT_HAS_EXPIRED', 'the certificate of the flag server is not valid here'],
    ['SELF_SIGNED_CERT_IN_CHAIN', 'the certificate of the flag server is not valid here'],
    ['ERR_SSL_WRONG_VERSION_NUMBER', 'no secure connection'],
    ['HPE_INVALID_CONSTANT', 'the answer is not proper HTTP'],
  ])('has the code %s, which only the cause holds, and what to check', async (code, reason) => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('fetch failed', { cause: Object.assign(new Error(), { code }) }));
    const sync = syncUnleashFlags({ file: 'not-written.json', url: NOBODY, token: 'a-token' });
    await expect(sync).rejects.toThrow(`TypeError, ${code}: ${reason}`);
  });
});

describe('the table', () => {
  it('finds a piece of a secret, and nothing in a text without one', () => {
    expect(leaked('Headers.append: "my-secret\nsecond-half" is invalid', ['my-secret\nsecond-half\n'])).not.toEqual([]);
    expect(leaked('ends in d-half', ['my-secret\nsecond-half'])).toEqual(['d-half']);
    expect(leaked('ends in -half', ['my-secret\nsecond-half'])).toEqual([]);
  });
});
