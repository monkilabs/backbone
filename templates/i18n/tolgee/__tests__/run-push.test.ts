import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { reportPushFailure, runPush } from '../run-push';
import { FakeTolgee, firstTarget, jsonResponse, trapExit, useTolgeeEnv } from './fake-tolgee';

// i18n-push runs on every merge that touches en.json and DELETES every Tolgee
// key of the namespace that en.json no longer has. These drive the real script
// against a fake Tolgee and pin exactly what it creates, overwrites and deletes.

const TRANSLATIONS = '/v2/projects/7/translations';
const IMPORT = '/v2/projects/7/single-step-import';
const KEYS = '/v2/projects/7/keys';

interface RemoteKey {
  keyId: number;
  keyName: string;
  en: string;
}

let root: string;
let tolgee: FakeTolgee;
let log: jest.SpyInstance;
let warn: jest.SpyInstance;
let error: jest.SpyInstance;
const OLD_ENV = process.env;

function writeMessages(files: Record<string, unknown>): void {
  const dir = path.join(root, 'apps/web/messages');
  mkdirSync(dir, { recursive: true });
  for (const [name, data] of Object.entries(files)) writeFileSync(path.join(dir, name), JSON.stringify(data));
}

/** Tolgee's current English for the `web` namespace. */
function remote(keys: RemoteKey[], totalElements = keys.length): void {
  tolgee.on('GET', TRANSLATIONS, () =>
    jsonResponse({
      _embedded: {
        keys: keys.map((k) => ({
          keyId: k.keyId,
          keyName: k.keyName,
          keyNamespace: 'web',
          translations: { en: { text: k.en } },
        })),
      },
      page: { totalElements },
    }),
  );
}

/** The (namespace, language, file name, parsed file) of each single-step import. */
async function imports(): Promise<Array<{ mapping: unknown; forceMode: unknown; file: string; content: unknown }>> {
  return Promise.all(
    tolgee.sent('POST', IMPORT).map(async (req) => {
      const params = JSON.parse(await (req.form?.get('params') as Blob).text()) as {
        fileMappings: unknown[];
        forceMode: unknown;
      };
      const file = req.form?.get('files') as File;
      return {
        mapping: params.fileMappings[0],
        forceMode: params.forceMode,
        file: file.name,
        content: JSON.parse(await file.text()),
      };
    }),
  );
}

beforeEach(() => {
  process.env = { ...OLD_ENV };
  delete process.env.DEBUG;
  root = mkdtempSync(path.join(tmpdir(), 'tolgee-push-'));
  tolgee = new FakeTolgee();
  tolgee.on('POST', IMPORT, () => jsonResponse({}));
  tolgee.on('DELETE', KEYS, () => new Response(null, { status: 204 }));
  tolgee.install();
  useTolgeeEnv(tolgee.apiUrl);
  log = jest.spyOn(console, 'log').mockImplementation(() => undefined);
  warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  error = jest.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(() => {
  tolgee.restore();
  rmSync(root, { recursive: true, force: true });
  log.mockRestore();
  warn.mockRestore();
  error.mockRestore();
});

afterAll(() => {
  process.env = OLD_ENV;
});

describe('runPush', () => {
  // A public repository's CI log is public: it names the project, not the server.
  it('logs the namespace and the Tolgee project id, never the server', async () => {
    writeMessages({ 'en.json': { a: 'A2' } });
    remote([{ keyId: 1, keyName: 'a', en: 'A' }]);

    await runPush(root, ['--project=web']);

    const out = [log, warn, error].flatMap((spy) => spy.mock.calls.flat()).join('\n');
    expect(out).toContain('(ns=web) → Tolgee project 7');
    expect(out).not.toContain(new URL(tolgee.apiUrl).hostname);
  });

  it('asks Tolgee for this namespace only, in one full page', async () => {
    writeMessages({ 'en.json': { a: 'A' } });
    remote([{ keyId: 1, keyName: 'a', en: 'A' }]);

    await runPush(root, ['--project=web']);

    const [listing] = tolgee.sent('GET', TRANSLATIONS);
    expect(listing.query.get('filterNamespace')).toBe('web');
    expect(listing.query.get('languages')).toBe('en');
    expect(listing.query.get('size')).toBe('2000');
  });

  it('uploads nothing and deletes nothing when en.json matches Tolgee', async () => {
    writeMessages({ 'en.json': { home: { title: 'Hi' } } });
    remote([{ keyId: 1, keyName: 'home.title', en: 'Hi' }]);

    await runPush(root, ['--project=web']);

    expect(tolgee.sent('POST', IMPORT)).toHaveLength(0);
    expect(tolgee.sent('DELETE', KEYS)).toHaveLength(0);
  });

  it('imports en.json over the English source when keys are added or changed', async () => {
    writeMessages({ 'en.json': { a: 'A2', b: 'B' } });
    remote([{ keyId: 1, keyName: 'a', en: 'A' }]);

    await runPush(root, ['--project=web']);

    expect(await imports()).toEqual([
      {
        mapping: { fileName: 'en.json', namespace: 'web', languageTag: 'en', format: 'JSON_ICU' },
        forceMode: 'OVERRIDE',
        file: 'en.json',
        content: { a: 'A2', b: 'B' },
      },
    ]);
    expect(tolgee.sent('DELETE', KEYS)).toHaveLength(0);
  });

  it('deletes exactly the keys en.json no longer has, by id', async () => {
    writeMessages({ 'en.json': { kept: 'K', nested: { kept: 'N' } } });
    remote([
      { keyId: 10, keyName: 'kept', en: 'K' },
      { keyId: 11, keyName: 'nested.kept', en: 'N' },
      { keyId: 12, keyName: 'gone', en: 'G' },
      { keyId: 13, keyName: 'nested.gone', en: 'NG' },
    ]);

    await runPush(root, ['--project=web']);

    const deletes = tolgee.sent('DELETE', KEYS);
    expect(deletes).toHaveLength(1);
    expect(deletes[0].json).toEqual({ ids: [12, 13] });
    // The removal alone counts as a source change, so en.json is re-imported too.
    expect(tolgee.sent('POST', IMPORT)).toHaveLength(1);
  });

  it('deletes nothing when Tolgee returns a truncated page', async () => {
    writeMessages({ 'en.json': { a: 'A' } });
    remote([{ keyId: 1, keyName: 'a', en: 'A' }], 2500);

    await expect(runPush(root, ['--project=web'])).rejects.toThrow(/Refusing to continue/);
    expect(tolgee.sent('DELETE', KEYS)).toHaveLength(0);
    expect(tolgee.sent('POST', IMPORT)).toHaveLength(0);
  });

  it('ignores remote keys that have no English text', async () => {
    writeMessages({ 'en.json': { a: 'A' } });
    tolgee.on('GET', TRANSLATIONS, () =>
      jsonResponse({
        _embedded: {
          keys: [
            { keyId: 1, keyName: 'a', keyNamespace: 'web', translations: { en: { text: 'A' } } },
            { keyId: 2, keyName: 'untranslated', keyNamespace: 'web', translations: {} },
          ],
        },
      }),
    );

    await runPush(root, ['--project=web']);

    expect(tolgee.sent('DELETE', KEYS)).toHaveLength(0);
  });

  it('with --seed, uploads only the actual translations of each mapped file, and skips unmapped ones', async () => {
    const { tag, repo } = firstTarget();
    writeMessages({
      'en.json': { a: 'A', b: 'B', c: { d: 'D' } },
      // b is still the English placeholder a scaffold or a pull wrote.
      [`${repo}.json`]: { a: 'Á', b: 'B', c: { d: 'Ď' } },
      'xx.json': { a: '?' },
    });
    remote([
      { keyId: 1, keyName: 'a', en: 'A' },
      { keyId: 2, keyName: 'b', en: 'B' },
      { keyId: 3, keyName: 'c.d', en: 'D' },
    ]);

    await runPush(root, ['--project=web', '--seed']);

    expect(await imports()).toEqual([
      {
        mapping: { fileName: `${repo}.json`, namespace: 'web', languageTag: tag, format: 'JSON_ICU' },
        forceMode: 'OVERRIDE',
        file: `${repo}.json`,
        content: { a: 'Á', c: { d: 'Ď' } },
      },
    ]);
    expect(warn.mock.calls.flat().join('\n')).toContain('Skipping xx.json');
  });

  // A file the scaffold copied from en.json would otherwise store English as
  // every translation of the language.
  it('with --seed, sends nothing for a file that holds only English placeholders', async () => {
    const { repo } = firstTarget();
    writeMessages({ 'en.json': { a: 'A' }, [`${repo}.json`]: { a: 'A' } });
    remote([{ keyId: 1, keyName: 'a', en: 'A' }]);

    await runPush(root, ['--project=web', '--seed']);

    expect(tolgee.sent('POST', IMPORT)).toHaveLength(0);
    expect(warn.mock.calls.flat().join('\n')).toContain(`Skipping ${repo}.json — it holds no translation`);
  });

  it('treats a namespace Tolgee returns no keys for as empty, and colours output on a terminal', async () => {
    const tty = Object.getOwnPropertyDescriptor(process.stdout, 'isTTY');
    Object.defineProperty(process.stdout, 'isTTY', { value: true, configurable: true });
    try {
      writeMessages({ 'en.json': { a: 'A' } });
      tolgee.on('GET', TRANSLATIONS, () => jsonResponse({}));

      await runPush(root, ['--project=web']);

      expect(tolgee.sent('POST', IMPORT)).toHaveLength(1);
      expect(log.mock.calls.flat().join('\n')).toContain('\x1b[32m');
    } finally {
      if (tty) Object.defineProperty(process.stdout, 'isTTY', tty);
      else delete (process.stdout as { isTTY?: boolean }).isTTY;
    }
  });

  it('with --seed, skips a mapped locale that is not a Tolgee target', async () => {
    writeMessages({ 'en.json': { a: 'A' }, 'xx.json': { a: 'x' } });
    remote([{ keyId: 1, keyName: 'a', en: 'A' }]);
    let isolated!: typeof import('../run-push');
    jest.isolateModules(() => {
      jest.doMock('../locale-map', () => ({
        ...jest.requireActual<typeof import('../locale-map')>('../locale-map'),
        REPO_TO_TOLGEE: { en: 'en', xx: 'xx-XX' },
        TOLGEE_TARGETS: new Set<string>(),
      }));
      isolated = require('../run-push') as typeof import('../run-push');
    });

    await isolated.runPush(root, ['--project=web', '--seed']);

    expect(tolgee.sent('POST', IMPORT)).toHaveLength(0);
    expect(warn.mock.calls.flat().join('\n')).toContain('Skipping xx.json (xx-XX) — not configured as a Tolgee target');
  });

  it('exits before calling Tolgee when --project is missing', async () => {
    const exit = trapExit();
    try {
      await expect(runPush(root, [])).rejects.toThrow('process.exit(1)');
      expect(tolgee.requests).toHaveLength(0);
    } finally {
      exit.mockRestore();
    }
  });

  it('exits before calling Tolgee when TOLGEE_URL is not set', async () => {
    delete process.env.TOLGEE_URL;
    writeMessages({ 'en.json': { a: 'A' } });
    const exit = trapExit();
    try {
      await expect(runPush(root, ['--project=web'])).rejects.toThrow('process.exit(1)');
      expect(tolgee.requests).toHaveLength(0);
    } finally {
      exit.mockRestore();
    }
  });
});

describe('reportPushFailure', () => {
  it('redacts the token and adds a scope hint for a refused key', () => {
    reportPushFailure(new Error('Tolgee API DELETE /keys -> HTTP 403 for tgpak_testtoken'));
    const out = error.mock.calls.flat().join('\n');
    expect(out).toContain('Tolgee push failed: Tolgee API DELETE /keys -> HTTP 403 for [REDACTED]');
    expect(out).toContain('keys.edit / translations.edit');
    expect(out).not.toContain('tgpak_testtoken');
  });

  it('prints the redacted stack under DEBUG and no hint for other failures', () => {
    process.env.DEBUG = '1';
    const err = new Error('socket hang up');
    err.stack = 'Error: socket hang up\n    at tgpak_testtoken';
    reportPushFailure(err);
    const out = error.mock.calls.flat().join('\n');
    expect(out).toContain('at [REDACTED]');
    expect(out).not.toContain('Hint');
  });

  it('accepts a non-Error rejection', () => {
    reportPushFailure('plain string');
    expect(error.mock.calls.flat().join('\n')).toContain('Tolgee push failed: plain string');
  });
});
