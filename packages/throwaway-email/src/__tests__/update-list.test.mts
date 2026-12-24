import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

// The real script, run from a copy, because it writes beside itself.

const SCRIPT = fileURLToPath(new URL('../../scripts/update-list.mjs', import.meta.url));

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** A download of `count` plausible domains, and `extra`. */
function update(count: number, extra = '') {
  const dir = mkdtempSync(path.join(tmpdir(), 'update-list-'));
  dirs.push(dir);
  for (const name of ['src', 'scripts']) mkdirSync(path.join(dir, name));
  copyFileSync(SCRIPT, path.join(dir, 'scripts', 'update-list.mjs'));
  const target = path.join(dir, 'src', 'domains.ts');
  writeFileSync(target, 'the last good list');
  writeFileSync(path.join(dir, 'download'), `${Array.from({ length: count }, (_, i) => `throwaway-${i}.example`).join('\n')}\n${extra}`);
  const r = spawnSync(process.execPath, ['scripts/update-list.mjs', 'download'], { cwd: dir, encoding: 'utf8' });
  return { code: r.status, err: r.stderr, written: readFileSync(target, 'utf8') };
}

describe('npm run update-list', () => {
  it('writes plain domains, lower-cased, sorted and once each, with the extra ones', () => {
    const { code, written } = update(1200, '# a comment\n\nMailinator.COM\nmailinator.com\n');
    expect(code).toBe(0);
    const domains = /const DOMAINS = `\n([^`]*)\n`;/.exec(written)?.[1]?.split('\n') ?? [];
    expect(domains).toHaveLength(1203);
    expect(domains).toEqual([...new Set(domains)].sort());
    expect(domains).toEqual(expect.arrayContaining(['mailinator.com', 'tempmail.com', 'tempmail.net', 'throwaway-0.example']));
    expect(written).toContain('/** 1203 domains. */');
    expect(written).toContain('CC0 1.0');
  });

  it.each([
    ['a line that is code', 1200, 'evil.com`; process.exit(1); `\n', 'not a plain domain'],
    ['a line without a dot', 1200, 'nodot\n', 'not a plain domain'],
    ['a download that looks truncated', 10, '', 'truncated'],
  ])('keeps the last list on %s', (_what, count, extra, message) => {
    const { code, err, written } = update(count, extra);
    expect(code).not.toBe(0);
    expect(err).toContain(message);
    expect(written).toBe('the last good list');
  });
});
