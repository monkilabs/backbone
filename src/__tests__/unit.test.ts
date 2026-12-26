import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { UNIT_USAGE, parseUnitArgs, unitCommand } from '../cli/unit.js';

const PATH = 'packages/features/src/password-reset';
let root: string;
let output: string;

const write = (file: string, text: string) => {
  mkdirSync(dirname(join(root, file)), { recursive: true });
  writeFileSync(join(root, file), text);
};
const read = (file: string) => readFileSync(join(root, file), 'utf8');
const filesIn = (dir: string) =>
  readdirSync(join(root, dir), { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name).slice(join(root, dir).length + 1))
    .sort();
const unit = (...argv: string[]) => unitCommand(argv, root);

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'backbone-unit-'));
  output = '';
  for (const method of ['log', 'error'] as const) {
    vi.spyOn(console, method).mockImplementation((text: string) => void (output += `${text}\n`));
  }
  write('package.json', JSON.stringify({ devDependencies: { jest: '30.0.0' } }));
});

afterEach(() => {
  vi.restoreAllMocks();
  rmSync(root, { recursive: true, force: true });
});

describe('backbone unit', () => {
  it('writes the spec, contract, tests, record and code of a new unit', async () => {
    expect(await unit(PATH, '--risk', 'critical', '--owner', 'identity team', '--prefix', 'PWR')).toBe(0);
    expect(filesIn(PATH)).toEqual(['SPEC.md', 'acceptance/password-reset.test.ts', 'contract.ts', 'src/index.ts', 'unit.json']);

    const spec = read(`${PATH}/SPEC.md`);
    expect(spec).toMatch(/^---\nid: features\.password-reset\nrisk: critical\nowner: identity team\ndepends_on: \[\]\n---\n\n# Password reset\n/);
    expect(spec).toMatch(/^- PWR-1 {2}/m);
    expect(read(`${PATH}/acceptance/password-reset.test.ts`)).toContain("it.todo('PWR-1 …')");
    for (const file of filesIn(PATH)) expect(read(`${PATH}/${file}`), file).not.toContain('{{');
  });

  it('records what made the unit, and leaves the rest to other tools', async () => {
    await unit(PATH);
    const { version } = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as { version: string };
    expect(JSON.parse(read(`${PATH}/unit.json`))).toEqual({
      id: 'features.password-reset',
      spec: null,
      built: { model: null, tool: null, date: null, generator: `@monkilabs/backbone@${version}`, edited_by_hand: null },
      acceptance_tests_by: null,
      strength: null,
      parts: { tests: null, requirements: null, production: null, structure: null, rebuild: null },
    });
  });

  it('asks a low-risk unit for a purpose and a contract only', async () => {
    expect(await unit('apps/web/src/about', '--risk', 'low')).toBe(0);
    expect(filesIn('apps/web/src/about')).toEqual(['SPEC.md', 'contract.ts', 'src/index.ts', 'unit.json']);
    expect(read('apps/web/src/about/SPEC.md')).not.toContain('## Requirements');
    expect(read('apps/web/src/about/SPEC.md')).toContain('risk: low');
  });

  it('asks every unit how somebody gets to it, and what it stores', async () => {
    await unit(PATH);
    await unit('apps/web/src/about', '--risk', 'low');
    for (const path of [PATH, 'apps/web/src/about']) {
      // `OPEN:` stops the merge until somebody has answered.
      expect(read(`${path}/SPEC.md`), path).toMatch(/^## Way in\n\nOPEN: .*start page\?/m);
      expect(read(`${path}/SPEC.md`), path).toMatch(/^## Stored data\n\nOPEN: /m);
    }
  });

  it('adds a unit around code that is already there, and leaves that code alone', async () => {
    write(`${PATH}/index.ts`, 'export const kept = true;\n');
    write(`${PATH}/contract.ts`, 'export type Kept = true;\n');
    expect(await unit(PATH)).toBe(0);
    expect(filesIn(PATH)).toEqual(['SPEC.md', 'acceptance/password-reset.test.ts', 'contract.ts', 'index.ts', 'unit.json']);
    expect(read(`${PATH}/index.ts`)).toBe('export const kept = true;\n');
    expect(read(`${PATH}/contract.ts`)).toBe('export type Kept = true;\n');
    expect(output).toContain(`kept  ${PATH}/contract.ts`);
  });

  it("imports the test functions from Vitest where the unit's own package uses it", async () => {
    write('packages/features/package.json', JSON.stringify({ devDependencies: { vitest: '4.0.0' } }));
    await unit(PATH);
    await unit('packages/util/src/money');
    expect(read(`${PATH}/acceptance/password-reset.test.ts`)).toMatch(/^import \{ describe, it \} from 'vitest';\n\n/);
    expect(read('packages/util/src/money/acceptance/money.test.ts')).not.toContain('import');
  });

  it('reads the same folder however it is written', async () => {
    const expected = { path: PATH, id: 'features.password-reset', prefix: 'PR' };
    for (const path of [PATH, `./${PATH}/`, `packages/../${PATH}`, join(root, PATH)]) {
      expect(parseUnitArgs([path], root), path).toMatchObject(expected);
    }
    expect(parseUnitArgs(['packages/billing'], root)).toMatchObject({ id: 'billing', prefix: 'BILL' });
    // A folder that only groups units is no part of what a unit is called.
    expect(parseUnitArgs(['apps/universe/src/units/solar-system'], root)).toMatchObject({ id: 'universe.solar-system' });
  });

  it('prints its usage for --help', async () => {
    expect(await unit('--help')).toBe(0);
    expect(output).toContain(UNIT_USAGE);
  });
});

describe('backbone unit refuses, and writes nothing', () => {
  const refused = async (message: string, ...argv: string[]) => {
    const before = filesIn('.');
    expect(await unit(...argv), argv.join(' ')).toBe(1);
    expect(output).toContain(message);
    expect(filesIn('.')).toEqual(before);
  };

  it('a folder that is a unit already', async () => {
    write(`${PATH}/SPEC.md`, '---\nid: something.else\n---\n');
    await refused('is a unit already', PATH);
  });

  it('an id another unit has', async () => {
    write('packages/a/SPEC.md', '---\nid: "features.password-reset" # taken\n---\n');
    await refused('packages/a/SPEC.md has the id "features.password-reset"', PATH);
  });

  it('a prefix another unit numbers its requirements with', async () => {
    write('packages/a/SPEC.md', '---\nid: a\n---\n## Always true\n- PR-A1  Holds.\n');
    await refused('--prefix', PATH);
    // A longer prefix that starts the same is another one.
    expect(await unit('packages/b', '--prefix', 'P')).toBe(0);
  });

  it('a folder it cannot tell apart from the repository, or whose name is not kebab-case', async () => {
    await refused('not a folder inside this repository', '.');
    await refused('not a folder inside this repository', '../elsewhere');
    await refused('kebab-case', 'packages/PasswordReset');
    await refused('name the folder', '--risk', 'low');
    await refused('one folder at a time', 'packages/a', 'packages/b');
  });

  it('options it does not know', async () => {
    await refused('--risk is critical, standard, low', PATH, '--risk', 'medium');
    await refused('--prefix is capital letters', PATH, '--prefix', 'pwr');
    await refused('--id is words joined by dots', PATH, '--id', 'a b');
    await refused('--owner is a plain name', PATH, '--owner', 'a: b');
    await refused("Unknown option '--force'", PATH, '--force');
  });

  it('a directory that is not a repository root', async () => {
    rmSync(join(root, 'package.json'));
    await refused('no package.json here', PATH);
  });
});
