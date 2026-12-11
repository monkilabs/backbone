import { afterEach, describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// npm-audit-gate.mjs is a CI guard with no dependencies, tested as a black box:
// each test writes an `npm audit --json` report and an allowlist into a temp
// directory and runs the real script in a real node process, as CI does.

const TEMPLATES = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../templates');
const SCRIPT = path.join(TEMPLATES, 'ci', 'scripts', 'npm-audit-gate.mjs');
const TODAY = '2026-11-13';

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function tempDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'npm-audit-gate-'));
  dirs.push(dir);
  return dir;
}

type Advisory = { ghsa: string; severity: string; name: string; title?: string };

/** The shape `npm audit --json` (report v2) prints: one entry per package, advisories under `via`. */
function report(advisories: Advisory[], extraPackages: Record<string, unknown> = {}) {
  const vulnerabilities: Record<string, unknown> = { ...extraPackages };
  for (const { ghsa, severity, name, title } of advisories) {
    vulnerabilities[name] = {
      name,
      severity,
      isDirect: false,
      via: [{ source: 1, name, dependency: name, title: title ?? `${name} is vulnerable`, url: `https://github.com/advisories/${ghsa}`, severity, range: '<9' }],
      effects: [],
      range: '<9',
      nodes: [`node_modules/${name}`],
      fixAvailable: true,
    };
  }
  return { auditReportVersion: 2, vulnerabilities, metadata: {} };
}

type Entry = { id?: unknown; reason?: unknown; reviewBy?: unknown; package?: string };

function run(
  auditReport: unknown,
  entries: Entry[] | string,
  options: { today?: string } = {},
): { code: number | null; out: string; err: string } {
  const dir = tempDir();
  const reportFile = path.join(dir, 'report.json');
  const allowlistFile = path.join(dir, 'allowlist.json');
  writeFileSync(reportFile, typeof auditReport === 'string' ? auditReport : JSON.stringify(auditReport));
  writeFileSync(allowlistFile, typeof entries === 'string' ? entries : JSON.stringify({ advisories: entries }));
  const r = spawnSync(
    process.execPath,
    [SCRIPT, '--report', reportFile, '--allowlist', allowlistFile, '--today', options.today ?? TODAY],
    { encoding: 'utf8' },
  );
  return { code: r.status, out: r.stdout, err: r.stderr };
}

const HIGH: Advisory = { ghsa: 'GHSA-68fv-2mgg-jv7q', severity: 'high', name: 'source-map-js' };
const accept = (id: string, reviewBy = '2026-12-13'): Entry => ({ id, reason: 'Build time only.', reviewBy });

describe('npm-audit-gate.mjs', () => {
  it('passes when there is no advisory at all', () => {
    const r = run(report([]), []);
    expect(r.code).toBe(0);
    expect(r.out).toContain('0 advisories in production dependencies, 0 high or critical.');
  });

  it('passes moderate and low advisories without an entry, and lists them', () => {
    const r = run(
      report([
        { ghsa: 'GHSA-rxp7-6hxx-x8q5', severity: 'moderate', name: 'ip-address' },
        { ghsa: 'GHSA-gcqx-w48m-w2h4', severity: 'low', name: 'deepmerge' },
      ]),
      [],
    );
    expect(r.code).toBe(0);
    expect(r.out).toContain('not gated: GHSA-rxp7-6hxx-x8q5 moderate in ip-address');
  });

  it.each(['high', 'critical'])('fails a %s advisory that the allowlist does not accept', (severity) => {
    const r = run(report([{ ...HIGH, severity }]), []);
    expect(r.code).toBe(1);
    expect(r.err).toContain(`::error title=GHSA-68fv-2mgg-jv7q::GHSA-68fv-2mgg-jv7q ${severity} in source-map-js`);
    expect(r.err).toContain('https://github.com/advisories/GHSA-68fv-2mgg-jv7q');
  });

  it('passes a high advisory the allowlist accepts, and says until when', () => {
    const r = run(report([HIGH]), [accept(HIGH.ghsa)]);
    expect(r.code).toBe(0);
    expect(r.out).toContain('accepted until 2026-12-13: GHSA-68fv-2mgg-jv7q high in source-map-js');
  });

  it('still fails the advisories the allowlist does not name', () => {
    const r = run(report([HIGH, { ghsa: 'GHSA-aaaa-bbbb-cccc', severity: 'critical', name: 'left-pad' }]), [accept(HIGH.ghsa)]);
    expect(r.code).toBe(1);
    expect(r.err).toContain('GHSA-aaaa-bbbb-cccc critical in left-pad');
    expect(r.err).not.toContain('title=GHSA-68fv-2mgg-jv7q');
  });

  it('counts one advisory once, however many packages report it', () => {
    const shared = report([HIGH]);
    const via = (shared.vulnerabilities['source-map-js'] as { via: unknown[] }).via;
    const r = run(
      { ...shared, vulnerabilities: { ...shared.vulnerabilities, postcss: { name: 'postcss', severity: 'high', via: ['source-map-js', ...via] } } },
      [],
    );
    expect(r.out).toContain('1 advisory in production dependencies, 1 high or critical.');
    expect(r.err.match(/::error title=/g)).toHaveLength(1);
  });

  it('accepts an entry on its review-by day, and fails it the day after', () => {
    expect(run(report([HIGH]), [accept(HIGH.ghsa, TODAY)]).code).toBe(0);
    const expired = run(report([HIGH]), [accept(HIGH.ghsa, '2026-11-12')]);
    expect(expired.code).toBe(1);
    expect(expired.err).toContain('GHSA-68fv-2mgg-jv7q: its review-by date, 2026-11-12, has passed.');
    // An expired entry accepts nothing, so the advisory itself is reported too.
    expect(expired.err).toContain('::error title=GHSA-68fv-2mgg-jv7q::');
  });

  it('fails an expired entry even when the advisory is gone, so the list is re-read', () => {
    const r = run(report([]), [accept(HIGH.ghsa, '2026-10-01')]);
    expect(r.code).toBe(1);
    expect(r.err).toContain('has passed');
  });

  it('refuses a review-by date more than 92 days ahead', () => {
    expect(run(report([HIGH]), [accept(HIGH.ghsa, '2027-02-13')]).code).toBe(0);
    const far = run(report([HIGH]), [accept(HIGH.ghsa, '2027-02-14')]);
    expect(far.code).toBe(1);
    expect(far.err).toContain('more than 92 days ahead');
  });

  it.each<[string, Entry, string]>([
    ['no id', { reason: 'x', reviewBy: '2026-12-01' }, '`id` must be the advisory'],
    ['an id that is not an advisory', { id: 'source-map-js', reason: 'x', reviewBy: '2026-12-01' }, '`id` must be the advisory'],
    ['no reason', { id: HIGH.ghsa, reviewBy: '2026-12-01' }, '`reason` must say why'],
    ['a blank reason', { id: HIGH.ghsa, reason: '  ', reviewBy: '2026-12-01' }, '`reason` must say why'],
    ['no review-by date', { id: HIGH.ghsa, reason: 'x' }, '`reviewBy` must be a YYYY-MM-DD date'],
    ['a date that does not exist', { id: HIGH.ghsa, reason: 'x', reviewBy: '2026-11-31' }, '`reviewBy` must be a YYYY-MM-DD date'],
  ])('fails an entry with %s', (_why, entry, message) => {
    const r = run(report([HIGH]), [entry]);
    expect(r.code).toBe(1);
    expect(r.err).toContain(message);
  });

  it('fails an advisory listed twice', () => {
    const r = run(report([HIGH]), [accept(HIGH.ghsa), accept(HIGH.ghsa)]);
    expect(r.code).toBe(1);
    expect(r.err).toContain('GHSA-68fv-2mgg-jv7q is listed twice');
  });

  it('fails an allowlist that is not JSON, or has no advisories list', () => {
    expect(run(report([]), '{ not json').err).toContain('could not be read as JSON');
    const noList = run(report([]), '{"advisories": {}}');
    expect(noList.code).toBe(1);
    expect(noList.err).toContain('`advisories` must be a list');
  });

  it('warns, without failing, about an entry npm audit no longer reports as high', () => {
    const r = run(report([{ ...HIGH, severity: 'moderate' }]), [accept(HIGH.ghsa)]);
    expect(r.code).toBe(0);
    expect(r.out).toContain('::warning::GHSA-68fv-2mgg-jv7q is in');
    expect(r.out).toContain('remove the entry');
  });

  it.each([
    ['a report that is not JSON', 'npm ERR! something', 'did not print a JSON report'],
    ['an npm error', JSON.stringify({ error: { code: 'ENOAUDIT', summary: 'registry unreachable' } }), 'npm audit failed, so nothing was checked: registry unreachable'],
    ['a report with no vulnerabilities', JSON.stringify({ auditReportVersion: 2 }), 'printed no `vulnerabilities`'],
    // What npm 11 prints when the registry cannot be reached: the reason is in a
    // top-level `message`, and `error.summary` is empty.
    [
      'an unreachable registry',
      JSON.stringify({
        message: 'request to http://127.0.0.1:9/-/npm/v1/security/advisories/bulk failed, reason: connect ECONNREFUSED 127.0.0.1:9',
        error: { summary: '', detail: '' },
      }),
      'npm audit failed, so nothing was checked: request to http://127.0.0.1:9/-/npm/v1/security/advisories/bulk failed, reason: connect ECONNREFUSED',
    ],
  ])('fails visibly on %s, rather than passing on nothing', (_why, text, message) => {
    const r = run(text, []);
    expect(r.code).toBe(1);
    expect(r.err).toContain(message);
  });

  it('refuses a --today that is not a date', () => {
    const r = run(report([]), [], { today: 'tomorrow' });
    expect(r.code).toBe(1);
    expect(r.err).toContain('--today tomorrow is not a YYYY-MM-DD date');
  });

  it('reads the allowlist a scaffold ships as valid and empty', () => {
    const allowlistFile = path.join(TEMPLATES, 'ci', 'npm-audit-allowlist.json');
    const reportFile = path.join(tempDir(), 'report.json');
    writeFileSync(reportFile, JSON.stringify(report([])));
    const r = spawnSync(process.execPath, [SCRIPT, '--report', reportFile, '--allowlist', allowlistFile, '--today', TODAY], {
      encoding: 'utf8',
    });
    expect(r.status).toBe(0);
    expect(r.stderr).toBe('');
    expect(r.stdout).not.toContain('::warning::');
  });

  it('runs npm audit itself, for production dependencies at the high level, when given no report', () => {
    // A stand-in `npm` first on PATH: it records its arguments and prints a report.
    const bin = tempDir();
    const argsFile = path.join(bin, 'args.txt');
    const reportFile = path.join(bin, 'report.json');
    writeFileSync(reportFile, JSON.stringify(report([HIGH])));
    writeFileSync(path.join(bin, 'npm'), `#!/bin/sh\necho "$@" > '${argsFile}'\ncat '${reportFile}'\nexit 1\n`);
    chmodSync(path.join(bin, 'npm'), 0o755);
    const allowlistFile = path.join(bin, 'allowlist.json');
    writeFileSync(allowlistFile, JSON.stringify({ advisories: [] }));

    const r = spawnSync(process.execPath, [SCRIPT, '--allowlist', allowlistFile, '--today', TODAY], {
      encoding: 'utf8',
      env: { ...process.env, PATH: `${bin}${path.delimiter}${process.env['PATH'] ?? ''}` },
    });

    expect(readFileSync(argsFile, 'utf8').trim()).toBe('audit --omit=dev --audit-level=high --json');
    expect(r.stdout).toContain('$ npm audit --omit=dev --audit-level=high --json');
    // npm audit's own exit 1 (it found something) is not the verdict; the advisory is.
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('::error title=GHSA-68fv-2mgg-jv7q::');
  });
});
