import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import AdmZip from 'adm-zip';
import { reportPullFailure, runPull } from '../run-pull';
import { TOLGEE_TARGETS } from '../locale-map';
import { FakeTolgee, firstTarget, jsonResponse, trapExit, useTolgeeEnv } from './fake-tolgee';

// i18n-pull rewrites the repo's locale files from a Tolgee export. These drive
// the real script against a fake Tolgee: what it asks for, which zip entries it
// takes, which values it keeps from the repo, and that a locale below the
// coverage floor writes nothing at all.

const EXPORT = '/v2/projects/7/export';
const TRANSLATIONS = '/v2/projects/7/translations';
const { tag: TAG, repo: REPO } = firstTarget();

let root: string;
let tolgee: FakeTolgee;
let exit: jest.SpyInstance;
let log: jest.SpyInstance;
let warn: jest.SpyInstance;
let error: jest.SpyInstance;
const OLD_ENV = process.env;

const messagesDir = (): string => path.join(root, 'apps/web/messages');
const readLocale = (name: string): unknown => JSON.parse(readFileSync(path.join(messagesDir(), name), 'utf8'));

function writeMessages(files: Record<string, unknown>): void {
  mkdirSync(messagesDir(), { recursive: true });
  for (const [name, data] of Object.entries(files)) {
    writeFileSync(path.join(messagesDir(), name), JSON.stringify(data));
  }
}

/** Tolgee's export: a zip of `<languageTag>.json` files (and whatever else it holds). */
function exportZip(entries: Record<string, string | null>): void {
  const zip = new AdmZip();
  for (const [name, content] of Object.entries(entries)) {
    if (content === null) zip.addFile(name, Buffer.alloc(0)); // a directory entry
    else zip.addFile(name, Buffer.from(content));
  }
  const bytes = new Uint8Array(zip.toBuffer());
  tolgee.on('POST', EXPORT, () => new Response(bytes, { headers: { 'content-type': 'application/zip' } }));
}

/** The keys whose translation in TAG Tolgee flags outdated, one page per array. */
function outdatedPages(...pages: string[][]): void {
  tolgee.on('GET', TRANSLATIONS, (req) => {
    const page = Number(req.query.get('page') ?? '0');
    return jsonResponse({
      _embedded: {
        keys: (pages[page] ?? []).map((keyName) => ({ keyName, translations: { [TAG]: { outdated: true } } })),
      },
      page: { totalPages: pages.length },
    });
  });
}

beforeEach(() => {
  process.env = { ...OLD_ENV };
  delete process.env.DEBUG;
  root = mkdtempSync(path.join(tmpdir(), 'tolgee-pull-'));
  tolgee = new FakeTolgee();
  outdatedPages();
  tolgee.install();
  useTolgeeEnv(tolgee.apiUrl);
  exit = trapExit();
  log = jest.spyOn(console, 'log').mockImplementation(() => undefined);
  warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  error = jest.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(() => {
  tolgee.restore();
  rmSync(root, { recursive: true, force: true });
  for (const spy of [exit, log, warn, error]) spy.mockRestore();
});

afterAll(() => {
  process.env = OLD_ENV;
});

describe('runPull', () => {
  // A public repository's CI log is public: the pull never names the server.
  it('never logs the server', async () => {
    writeMessages({ 'en.json': { a: 'A' }, [`${REPO}.json`]: { a: 'old' } });
    exportZip({ [`${TAG}.json`]: JSON.stringify({ a: 'Á' }) });

    await runPull(root, ['--project=web']);

    const out = [log, warn, error].flatMap((spy) => spy.mock.calls.flat()).join('\n');
    expect(out).toContain('(ns=web)');
    expect(out).not.toContain(new URL(tolgee.apiUrl).hostname);
  });

  it('requests every target locale of the namespace as one JSON+ICU export', async () => {
    writeMessages({ 'en.json': { a: 'A' }, [`${REPO}.json`]: { a: 'old' } });
    exportZip({ [`${TAG}.json`]: JSON.stringify({ a: 'Á' }) });

    await runPull(root, ['--project=web']);

    expect(tolgee.sent('POST', EXPORT)[0].json).toEqual({
      format: 'JSON',
      messageFormat: 'ICU',
      filterNamespace: ['web'],
      languages: [...TOLGEE_TARGETS],
      structureDelimiter: '.',
      fileStructureTemplate: '{languageTag}.{extension}',
    });
    // The outdated flags, for every target: the endpoint returns only some
    // languages unless it is told which.
    const [flags] = tolgee.sent('GET', TRANSLATIONS);
    expect(flags.query.get('filterNamespace')).toBe('web');
    expect(flags.query.getAll('languages')).toEqual([...TOLGEE_TARGETS]);
  });

  it('writes the locale under its repo name, sorted, with English filling the gaps', async () => {
    writeMessages({ 'en.json': { b: { y: 'Y', x: 'X' }, a: 'A', c: 'C' } });
    exportZip({ [`nested/${TAG}.json`]: JSON.stringify({ b: { y: 'Ý' }, a: 'Á', c: '' }) });

    await runPull(root, ['--project=web', '--min-coverage=0']);

    const written = readFileSync(path.join(messagesDir(), `${REPO}.json`), 'utf8');
    expect(written).toBe(`${JSON.stringify({ a: 'Á', b: { x: 'X', y: 'Ý' }, c: 'C' }, null, 2)}\n`);
  });

  it('keeps keys only the export has, so the parity report can flag them', async () => {
    writeMessages({ 'en.json': { a: 'A' } });
    exportZip({ [`${TAG}.json`]: JSON.stringify({ a: 'Á', extra: 'navíc' }) });

    await runPull(root, ['--project=web']);

    expect(readLocale(`${REPO}.json`)).toEqual({ a: 'Á', extra: 'navíc' });
  });

  // The push sends English only, so a translation typed into a repo file has
  // never reached Tolgee. Without this the pull would put English back.
  it('keeps a repo translation Tolgee has no translation for, and lists it', async () => {
    writeMessages({ 'en.json': { a: 'A', b: 'B' }, [`${REPO}.json`]: { a: 'Á', b: 'Bé' } });
    exportZip({ [`${TAG}.json`]: JSON.stringify({ a: 'Á', b: 'B' }) });

    await runPull(root, ['--project=web']);

    expect(readLocale(`${REPO}.json`)).toEqual({ a: 'Á', b: 'Bé' });
    const warnings = warn.mock.calls.flat().join('\n');
    expect(warnings).toContain('Kept 1 repo translation(s) that Tolgee has no translation for');
    expect(warnings).toContain(`${REPO.padEnd(4)} 1: b`);
  });

  // Its English was reworded after it was translated, so it can carry the old
  // meaning or an old placeholder.
  it('never takes a translation Tolgee flags outdated, on any page of the flags', async () => {
    writeMessages({
      'en.json': { a: 'A', hint: '~{minutes} min', cta: 'Start now' },
      [`${REPO}.json`]: { a: 'Á', hint: '~{minutes} min', cta: 'Začít' },
    });
    exportZip({ [`${TAG}.json`]: JSON.stringify({ a: 'Á', hint: '~4 min', cta: 'Začněte' }) });
    outdatedPages(['hint'], ['cta']);

    await runPull(root, ['--project=web']);

    // hint falls back to the English (the repo has no translation of it), cta keeps the repo's.
    expect(readLocale(`${REPO}.json`)).toEqual({ a: 'Á', hint: '~{minutes} min', cta: 'Začít' });
    expect(tolgee.sent('GET', TRANSLATIONS).map((r) => r.query.get('page'))).toEqual(['0', '1']);
    const warnings = warn.mock.calls.flat().join('\n');
    expect(warnings).toContain('Skipped 2 Tolgee translation(s) flagged outdated');
    expect(warnings).toContain(`${REPO.padEnd(4)} 2: cta, hint`);
  });

  it('skips directory entries, non-JSON files, en.json and locales it cannot map', async () => {
    writeMessages({ 'en.json': { a: 'A' } });
    exportZip({
      'folder/': null,
      'README.txt': 'not a locale',
      'en.json': JSON.stringify({ a: 'should not overwrite the source' }),
      'xx-XX.json': JSON.stringify({ a: 'Ä' }),
      [`${TAG}.json`]: JSON.stringify({ a: 'Á' }),
    });

    await runPull(root, ['--project=web']);

    expect(readLocale('en.json')).toEqual({ a: 'A' });
    expect(existsSync(path.join(messagesDir(), 'xx-XX.json'))).toBe(false);
    const warnings = warn.mock.calls.flat().join('\n');
    expect(warnings).toContain('Skipping en.json');
    expect(warnings).toContain('Unknown locale in export: xx-XX');
  });

  it('writes nothing and exits when a locale is below the coverage floor', async () => {
    writeMessages({ 'en.json': { a: 'A', b: 'B' }, [`${REPO}.json`]: { a: 'kept' } });
    exportZip({ [`${TAG}.json`]: JSON.stringify({ a: 'Á' }) }); // b falls back to English: 50 %

    await expect(runPull(root, ['--project=web', '--min-coverage=0.9'])).rejects.toThrow('process.exit(1)');

    expect(readLocale(`${REPO}.json`)).toEqual({ a: 'kept' });
    expect(error.mock.calls.flat().join('\n')).toContain('below the minimum translation coverage threshold (90%)');
  });

  it('warns about a local locale file that Tolgee does not export', async () => {
    writeMessages({ 'en.json': { a: 'A' }, 'xx.json': { a: 'x' } });
    exportZip({ [`${TAG}.json`]: JSON.stringify({ a: 'Á' }) });

    await runPull(root, ['--project=web']);

    expect(warn.mock.calls.flat().join('\n')).toContain('Locale files on disk but not in Tolgee: xx');
  });

  it('fails when the export holds no locale for the namespace', async () => {
    writeMessages({ 'en.json': { a: 'A' } });
    exportZip({ 'en.json': JSON.stringify({ a: 'A' }) });

    await expect(runPull(root, ['--project=web'])).rejects.toThrow(/No locale files found in the Tolgee export for namespace "web"/);
  });

  it('names the entry when a file in the export is not valid JSON', async () => {
    writeMessages({ 'en.json': { a: 'A' } });
    exportZip({ [`${TAG}.json`]: '{ not json' });

    await expect(runPull(root, ['--project=web'])).rejects.toThrow(new RegExp(`Failed to parse ${TAG}\\.json`));
  });

  it.each(['--min-coverage=1.5', '--min-coverage=x'])('refuses %s before calling Tolgee', async (arg) => {
    writeMessages({ 'en.json': { a: 'A' } });
    await expect(runPull(root, ['--project=web', arg])).rejects.toThrow('process.exit(1)');
    expect(tolgee.requests).toHaveLength(0);
  });
});

describe('reportPullFailure', () => {
  it('redacts the token, and prints the redacted stack only under DEBUG', () => {
    reportPullFailure(new Error('HTTP 401 tgpak_testtoken'));
    expect(error.mock.calls.flat().join('\n')).toBe('✗ Tolgee pull failed: HTTP 401 [REDACTED]');

    error.mockClear();
    process.env.DEBUG = '1';
    const err = new Error('boom');
    err.stack = 'Error: boom\n    at tgpak_testtoken';
    reportPullFailure(err);
    expect(error.mock.calls.flat().join('\n')).toContain('at [REDACTED]');
  });

  it('accepts a non-Error rejection', () => {
    reportPullFailure(42);
    expect(error.mock.calls.flat().join('\n')).toContain('Tolgee pull failed: 42');
  });
});
