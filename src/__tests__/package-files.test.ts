import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, posix, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { generateNxWorkspace } from '../cli/generators/nx.js';
import { PRESETS } from '../cli/types.js';

/**
 * The published package is not the checkout. `npm pack` leaves some files out
 * of every package whatever `files` says (`.npmrc` among them) and reads a
 * nested `.gitignore` as ignore rules, so a template can be in the repo, pass
 * every test that reads `templates/`, and still never reach a project made
 * with `npx @monkilabs/backbone`. scaffold-smoke.yml scaffolds from the packed
 * tarball; this catches the same loss in seconds.
 */
const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

/** Repo-relative paths of every file under `rel`, with `/` separators. */
function filesUnder(rel: string): string[] {
  return readdirSync(join(REPO, rel), { withFileTypes: true }).flatMap((entry) => {
    if (entry.name === '.DS_Store') return [];
    const child = posix.join(rel, entry.name);
    return entry.isDirectory() ? filesUnder(child) : [child];
  });
}

let packed: Set<string>;

beforeAll(() => {
  const out = execFileSync('npm', ['pack', '--dry-run', '--json', '--ignore-scripts'], {
    cwd: REPO,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const [pack] = JSON.parse(out) as Array<{ files: Array<{ path: string }> }>;
  packed = new Set(pack.files.map((file) => file.path));
}, 60_000);

describe('the npm package', () => {
  it('packs every file under templates/', () => {
    const missing = filesUnder('templates').filter((file) => !packed.has(file));
    expect(
      missing,
      'npm pack leaves these out of the published package; ship a dotfile it drops under an _ name (see src/cli/generators/nx.ts)',
    ).toEqual([]);
  });

  // The compiled tests are in dist/, which a checkout may not have built yet.
  it('packs the text of every shared spec beside its compiled tests', () => {
    const { exports } = JSON.parse(readFileSync(join(REPO, 'package.json'), 'utf8')) as { exports: Record<string, unknown> };
    const specs = readdirSync(join(REPO, 'src/specs'), { withFileTypes: true }).filter((entry) => entry.isDirectory());
    expect(specs).not.toEqual([]);
    for (const { name } of specs) {
      expect(packed.has(`src/specs/${name}/SPEC.md`), `src/specs/${name}/SPEC.md`).toBe(true);
      expect(exports[`./specs/${name}`], `exports["./specs/${name}"]`).toEqual({
        types: `./dist/specs/${name}/index.d.cts`,
        default: `./dist/specs/${name}/index.cjs`,
      });
    }
  });

  // npmjs.com shows this README but resolves a relative image against the
  // GitHub repo, which is private, so the README loads its images from the
  // published package through jsDelivr instead. Each must be in the package.
  it('packs every file the README loads from the CDN', () => {
    const readme = readFileSync(join(REPO, 'README.md'), 'utf8');
    const loaded = [...readme.matchAll(/https:\/\/cdn\.jsdelivr\.net\/npm\/@monkilabs\/backbone\/([^\s"')]+)/g)].map(
      (match) => match[1],
    );
    expect(loaded).not.toEqual([]);
    expect(loaded.filter((file) => !packed.has(file))).toEqual([]);
  });
});

describe('the Nx workspace scaffold', () => {
  let outDir: string;

  beforeAll(async () => {
    outDir = mkdtempSync(join(tmpdir(), 'backbone-package-files-'));
    await generateNxWorkspace('demo', outDir, { ...PRESETS.fullstack, projectName: 'demo', preset: 'fullstack' });
  });

  afterAll(() => {
    rmSync(outDir, { recursive: true, force: true });
  });

  // Every `_name` under templates/nx stands for a dotfile npm would drop.
  const aliases = filesUnder('templates/nx')
    .filter((file) => basename(file).startsWith('_'))
    .map((file) => posix.relative('templates/nx', file));

  it.each(aliases)('writes the template %s under its dot name', (alias) => {
    const dotted = posix.join(posix.dirname(alias), `.${posix.basename(alias).slice(1)}`);
    expect(existsSync(join(outDir, dotted)), `${dotted} is missing`).toBe(true);
    expect(existsSync(join(outDir, alias)), `${alias} was written as is`).toBe(false);
  });

  // apps/web/Dockerfile copies it by name: without it the image build stops
  // at that COPY.
  it('writes the .npmrc the Dockerfile copies', () => {
    expect(readFileSync(join(outDir, '.npmrc'), 'utf8')).toMatch(/^legacy-peer-deps=true$/m);
  });
});
