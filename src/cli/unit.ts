import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, normalize, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '../..');
const TEMPLATE_DIR = join(ROOT, 'templates', 'unit');

const RISKS = ['critical', 'standard', 'low'] as const;
type Risk = (typeof RISKS)[number];

const isRisk = (value: string): value is Risk => (RISKS as readonly string[]).includes(value);

export interface UnitOptions {
  /** The unit's folder, relative to the repository root, with forward slashes. */
  path: string;
  id: string;
  risk: Risk;
  owner: string;
  /** The start of its requirement IDs: `PWR` in `PWR-1`. */
  prefix: string;
}

export const UNIT_USAGE = `Usage: backbone unit <path> [options]

Add a unit: a folder whose code can be deleted and built again from what is
left. Run it from the repository root, for example:

  backbone unit packages/features/src/password-reset --risk critical --prefix PWR

It writes:
  SPEC.md        what the unit does, as requirements with IDs
  contract.ts    its public types
  acceptance/    tests through its public interface, named after requirements
  unit.json      who built it and how it scores; only tools write it
  src/           the code, and its own unit tests

In a folder that already has code, it adds the spec, contract, tests and record
around that code. It never overwrites a file.

Options:
  --risk critical|standard|low   What a failure would cost (default: standard).
                                 A low-risk unit gets a purpose and a contract,
                                 with no requirements or acceptance tests.
  --owner <name>                 The person or team who answers for the unit
  --id <id>                      Default: from the path, such as
                                 features.password-reset
  --prefix <PREFIX>              Default: from the folder's name, such as PR
  -h, --help                     Show this help
`;

export class UnitError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UnitError';
  }
}

/** Folders that only group units, and say nothing about one. */
const GROUPING_DIRS = new Set(['apps', 'packages', 'src', 'units']);

/** `packages/features/src/password-reset` → `features.password-reset`. */
function idFromPath(path: string): string {
  const parts = path.split('/').filter((part) => !GROUPING_DIRS.has(part));
  return parts.join('.');
}

/** `password-reset` → `PR`; one word gives its first four letters: `billing` → `BILL`. */
function prefixFromName(name: string): string {
  const words = name.split('-').filter(Boolean);
  const letters = words.length > 1 ? words.map((word) => word[0]).join('') : name.slice(0, 4);
  return letters.toUpperCase();
}

/** Reads the arguments after `unit`. Throws UnitError with what to correct. */
export function parseUnitArgs(argv: string[], cwd: string): UnitOptions | 'help' {
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        risk: { type: 'string', default: 'standard' },
        owner: { type: 'string', default: '' },
        id: { type: 'string' },
        prefix: { type: 'string' },
        help: { type: 'boolean', short: 'h', default: false },
      },
    });
  } catch (err) {
    throw new UnitError(err instanceof Error ? err.message : String(err));
  }
  const { values, positionals } = parsed;
  if (values.help) return 'help';
  if (positionals.length !== 1) {
    throw new UnitError(positionals.length === 0 ? 'name the folder of the unit.' : `one folder at a time, got: ${positionals.join(' ')}`);
  }

  const raw = positionals[0];
  const path = normalize(isAbsolute(raw) ? relative(cwd, raw) : raw).split(sep).join('/').replace(/\/+$/, '');
  if (path === '.' || path.startsWith('..')) throw new UnitError(`"${raw}" is not a folder inside this repository.`);
  const name = path.slice(path.lastIndexOf('/') + 1);
  if (!/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(name)) {
    throw new UnitError(`name the folder in kebab-case, such as "password-reset", got "${name}".`);
  }

  if (!isRisk(values.risk)) throw new UnitError(`--risk is ${RISKS.join(', ')}, got "${values.risk}".`);
  const id = values.id ?? idFromPath(path);
  if (!/^[a-z0-9@][\w@-]*(?:\.[\w@-]+)*$/i.test(id)) throw new UnitError(`--id is words joined by dots, such as "auth.password-reset", got "${id}".`);
  const prefix = values.prefix ?? prefixFromName(name);
  if (!/^[A-Z][A-Z0-9]*$/.test(prefix)) throw new UnitError(`--prefix is capital letters and digits, such as PWR, got "${prefix}".`);
  // Anything else would need quoting in the front matter.
  if (!/^[\w@./ -]*$/.test(values.owner)) throw new UnitError(`--owner is a plain name, got "${values.owner}".`);

  return { path, id, risk: values.risk, owner: values.owner.trim(), prefix };
}

const SKIPPED_DIRS = new Set(['node_modules', 'dist', 'build', 'out', 'coverage']);

/** Every SPEC.md in the repository, as text by path. */
async function readSpecs(root: string): Promise<Map<string, string>> {
  const specs = new Map<string, string>();
  const visit = async (dir: string): Promise<void> => {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!entry.name.startsWith('.') && !SKIPPED_DIRS.has(entry.name)) await visit(full);
      } else if (entry.isFile() && entry.name === 'SPEC.md') {
        specs.set(relative(root, full).split(sep).join('/'), await readFile(full, 'utf8'));
      }
    }
  };
  await visit(root);
  return specs;
}

const isMissing = (err: unknown): boolean => err instanceof Error && 'code' in err && err.code === 'ENOENT';
const isPresent = (err: unknown): boolean => err instanceof Error && 'code' in err && err.code === 'EEXIST';

async function entriesIn(dir: string): Promise<string[]> {
  try {
    return await readdir(dir);
  } catch (err) {
    if (isMissing(err)) return [];
    throw err;
  }
}

/** This package's name and version, recorded as what made the unit. */
async function generatorName(): Promise<string> {
  const { name, version } = JSON.parse(await readFile(join(ROOT, 'package.json'), 'utf8')) as { name: string; version: string };
  return `${name}@${version}`;
}

/** Whether the unit's tests run under Vitest, from the nearest package.json that names a runner. */
async function usesVitest(root: string, path: string): Promise<boolean> {
  const parts = path.split('/');
  for (let depth = parts.length; depth >= 0; depth--) {
    let raw: string;
    try {
      raw = await readFile(join(root, ...parts.slice(0, depth), 'package.json'), 'utf8');
    } catch (err) {
      if (isMissing(err)) continue;
      throw err;
    }
    const { dependencies, devDependencies } = JSON.parse(raw) as Record<string, Record<string, string> | undefined>;
    const names = Object.keys({ ...dependencies, ...devDependencies });
    if (names.includes('jest') || names.includes('@nx/jest')) return false;
    if (names.includes('vitest')) return true;
  }
  return false;
}

export interface UnitResult {
  written: string[];
  /** Files that were there already, and stay as they were. */
  kept: string[];
}

/** Writes the unit under `root`. Throws UnitError before it writes anything it should not. */
export async function createUnit(root: string, options: UnitOptions): Promise<UnitResult> {
  const { path, id, risk, owner, prefix } = options;
  if (!(await entriesIn(root)).includes('package.json')) {
    throw new UnitError('there is no package.json here: run this from the repository root.');
  }
  for (const [file, text] of await readSpecs(root)) {
    if (file === `${path}/SPEC.md`) throw new UnitError(`${file} exists: this folder is a unit already.`);
    if (new RegExp(`^id:\\s*["']?${id.replaceAll('.', '\\.')}["']?\\s*(?:#.*)?$`, 'm').test(text)) {
      throw new UnitError(`${file} has the id "${id}": pass another with --id.`);
    }
    if (risk !== 'low' && new RegExp(`^[-*+]\\s+${prefix}-A?\\d`, 'm').test(text)) {
      throw new UnitError(`${file} numbers its requirements ${prefix}-1 and on: pass another prefix with --prefix.`);
    }
  }

  const name = path.slice(path.lastIndexOf('/') + 1);
  const title = name.charAt(0).toUpperCase() + name.slice(1).replaceAll('-', ' ');
  const values: Record<string, string> = { id, risk, owner, prefix, title };
  const fill = async (template: string): Promise<string> =>
    (await readFile(join(TEMPLATE_DIR, template), 'utf8')).replace(/\{\{(\w+)\}\}/g, (_, key: string) => values[key] ?? '');

  const record = {
    id,
    spec: null,
    built: { model: null, tool: null, date: null, generator: await generatorName(), edited_by_hand: null },
    acceptance_tests_by: null,
    strength: null,
    parts: { tests: null, requirements: null, production: null, structure: null, rebuild: null },
  };
  const files: Record<string, string> = {
    'SPEC.md': await fill(risk === 'low' ? 'SPEC.low.md' : 'SPEC.md'),
    'contract.ts': await fill('contract.ts'),
    'unit.json': `${JSON.stringify(record, null, 2)}\n`,
  };
  if (risk !== 'low') {
    // Jest's functions are globals; Vitest's are only where a config says so.
    const imports = (await usesVitest(root, path)) ? "import { describe, it } from 'vitest';\n\n" : '';
    files[`acceptance/${name}.test.ts`] = imports + (await fill('acceptance.test.ts'));
  }
  // A folder with code keeps the layout it has.
  if ((await entriesIn(join(root, path))).length === 0) files['src/index.ts'] = await fill('index.ts');

  const result: UnitResult = { written: [], kept: [] };
  for (const [file, content] of Object.entries(files)) {
    const target = join(root, path, file);
    await mkdir(dirname(target), { recursive: true });
    try {
      await writeFile(target, content, { encoding: 'utf8', flag: 'wx' });
      result.written.push(`${path}/${file}`);
    } catch (err) {
      if (!isPresent(err)) throw err;
      result.kept.push(`${path}/${file}`);
    }
  }
  return result;
}

/** Runs `backbone unit`; returns the process exit code. */
export async function unitCommand(argv: string[], cwd = process.cwd()): Promise<number> {
  try {
    const options = parseUnitArgs(argv, cwd);
    if (options === 'help') {
      console.log(UNIT_USAGE);
      return 0;
    }
    const { written, kept } = await createUnit(cwd, options);
    for (const file of written) console.log(`  wrote ${file}`);
    for (const file of kept) console.log(`  kept  ${file}`);
    console.log(
      options.risk === 'low'
        ? `\nNext: say what it is for in ${options.path}/SPEC.md.`
        : `\nNext: write the requirements in ${options.path}/SPEC.md, then the acceptance tests, then the code.`,
    );
    return 0;
  } catch (err) {
    if (!(err instanceof UnitError)) throw err;
    console.error(`Error: ${err.message}\nRun \`backbone unit --help\` for the options.`);
    return 1;
  }
}
