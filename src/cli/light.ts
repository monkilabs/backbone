import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { monorepoSign, runChecks } from './check.js';
import { CONFIG_FILE, ConfigError, readConfig, type CheckConfig } from './check/config.js';
import { packageDirectories } from './check/dependabot.js';
import { exists, readIfExists, readRepo, type Repo } from './check/repo.js';
import { dependabotDay, withPackageDirectories } from './generators/github-actions.js';

const TEMPLATES = join(dirname(fileURLToPath(import.meta.url)), '../..', 'templates');

export const LIGHT_USAGE = `Usage: backbone light [path]

Add the baseline to a repo that holds one package, whatever it is built with:
a small site, a tool or a prototype that is about to go online. Make the package
first, for example with \`npm create vite@latest\`. Path defaults to the current
directory.

It writes:
  .github/workflows/ci.yml           lint, typecheck, tests and build, one job
  .github/workflows/secret-scan.yml  looks for committed secrets
  .github/workflows/pin-check.yml    keeps every action pinned to a commit
  .github/dependabot.yml             updates, grouped, once a month
  .infisical-scan.toml               the secret scan's settings
  ${CONFIG_FILE}                      says that the repo is one package, so that
                                     \`backbone check\` doesn't ask for a monorepo

It never overwrites a file, and it changes no code. Then it lists what
\`backbone check\` still finds missing.

An app with accounts, stored data or payments wants the whole preset instead:
\`backbone <name> --preset fullstack\`.

Options:
  -h, --help   Show this help
`;

export class LightError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'LightError';
  }
}

/** The workflows install with npm, so a lockfile of another tool means they would fail. */
const OTHER_LOCKFILES = ['pnpm-lock.yaml', 'yarn.lock', 'bun.lock', 'bun.lockb'];

/** Each of these updates dependencies already, or would be a second copy of dependabot.yml. */
const OTHER_UPDATERS = ['.github/dependabot.yaml', 'renovate.json', '.github/renovate.json'];

const isPresent = (err: unknown): boolean => err instanceof Error && 'code' in err && err.code === 'EEXIST';

async function firstOf(dir: string, names: readonly string[]): Promise<string | undefined> {
  for (const name of names) if (await exists(join(dir, name))) return name;
  return undefined;
}

/** The package's own name, or its folder's. It ends up in a TOML string, so only a plain one counts. */
async function projectName(dir: string): Promise<string> {
  let named: unknown;
  try {
    named = (JSON.parse((await readIfExists(join(dir, 'package.json'))) ?? '') as { name?: unknown }).name;
  } catch {
    throw new LightError('package.json is not valid JSON.');
  }
  const plain = [named, basename(dir)].find((name): name is string => typeof name === 'string' && /^[\w@./-]+$/.test(name));
  return plain ?? 'app';
}

async function refuseUnfit(dir: string, repo: Repo): Promise<void> {
  if (!(await exists(join(dir, 'package.json')))) {
    throw new LightError('there is no package.json here. Make the package first, for example with `npm create vite@latest`, and run this from its root.');
  }
  const sign = await monorepoSign(dir, repo);
  if (sign) throw new LightError(`this is a monorepo (${sign}), and this command is for a repo of one package. Run \`backbone check\` to see what the repo lacks.`);
  const lockfile = await firstOf(dir, OTHER_LOCKFILES);
  if (lockfile) throw new LightError(`the workflow installs with npm, and this repo has ${lockfile}. Move it to npm first: delete ${lockfile}, run \`npm install\` and commit package-lock.json.`);
}

export interface LightResult {
  written: string[];
  /** Files that were there already, and stay as they were. */
  kept: string[];
  /** What is left for somebody to do, in the order to do it. */
  left: string[];
}

/** Adds the files under `dir`. Throws LightError or ConfigError before it writes anything. */
export async function addLightBaseline(dir: string): Promise<LightResult> {
  const before = await readRepo(dir);
  await refuseUnfit(dir, before);
  // Read first: a file that can't be read should stop this, not surprise the next command.
  await readConfig(dir);

  const name = await projectName(dir);
  const day = String(dependabotDay(name));
  const packageFolders = await packageDirectories(before);
  const template = (file: string): Promise<string> => readFile(join(TEMPLATES, file), 'utf8');
  const updater = await firstOf(dir, OTHER_UPDATERS);

  const files: Record<string, string> = {
    '.github/workflows/ci.yml': await template('light/ci.yml'),
    '.github/workflows/secret-scan.yml': await template('ci/workflows/secret-scan.yml'),
    '.github/workflows/pin-check.yml': await template('ci/workflows/pin-check.yml'),
    ...(updater === undefined && {
      '.github/dependabot.yml': withPackageDirectories(await template('light/dependabot.yml'), packageFolders).replaceAll('{{dependabotDay}}', day),
    }),
    '.infisical-scan.toml': (await template('ci/infisical-scan.toml')).replaceAll('{{projectName}}', name),
    [CONFIG_FILE]: `${JSON.stringify({ layout: 'single-package' }, null, 2)}\n`,
  };

  const written: string[] = [];
  const kept: string[] = updater === undefined ? [] : [updater];
  for (const [file, content] of Object.entries(files)) {
    const target = join(dir, file);
    await mkdir(dirname(target), { recursive: true });
    try {
      await writeFile(target, content, { encoding: 'utf8', flag: 'wx' });
      written.push(file);
    } catch (err) {
      if (!isPresent(err)) throw err;
      kept.push(file);
    }
  }

  return { written, kept, left: await whatIsLeft(dir, before, written) };
}

async function whatIsLeft(dir: string, before: Repo, written: readonly string[]): Promise<string[]> {
  const left: string[] = [];
  if (!(await exists(join(dir, 'package-lock.json')))) left.push('Run `npm install` and commit package-lock.json: CI installs from it.');

  const config: CheckConfig = await readConfig(dir);
  if (!config.layout) left.push(`Add "layout": "single-package" to ${CONFIG_FILE}.`);

  // A second workflow that runs the same checks is paid for on every push.
  const ours = new Set(['ci.yml', 'secret-scan.yml', 'pin-check.yml']);
  const others = before.files.flatMap((file) => file.match(/^\.github\/workflows\/([^/]+\.ya?ml)$/)?.[1] ?? []).filter((file) => !ours.has(file));
  if (others.length > 0 && written.includes('.github/workflows/ci.yml')) {
    left.push(`Look at ${others.join(', ')}: move any check it runs into ci.yml, so that nothing runs twice.`);
  }

  const { results } = await runChecks(dir, {
    ...(config.profiles && { profiles: { names: config.profiles, from: CONFIG_FILE } }),
    layout: 'single-package',
  });
  for (const { label, level, passed, detail } of results) {
    if (level === 'required' && !passed) left.push(`${label} — ${detail}`);
  }
  return left;
}

/** Runs `backbone light [path]`; returns the process exit code. */
export async function lightCommand(argv: string[], cwd = process.cwd()): Promise<number> {
  try {
    let parsed;
    try {
      parsed = parseArgs({ args: argv, allowPositionals: true, options: { help: { type: 'boolean', short: 'h', default: false } } });
    } catch (err) {
      throw new LightError(err instanceof Error ? err.message : String(err));
    }
    if (parsed.values.help) {
      console.log(LIGHT_USAGE);
      return 0;
    }
    if (parsed.positionals.length > 1) throw new LightError(`one folder at a time, got: ${parsed.positionals.join(' ')}.`);
    const dir = resolve(cwd, parsed.positionals[0] ?? '.');
    if (!(await exists(dir))) throw new LightError(`directory not found: ${dir}.`);

    const { written, kept, left } = await addLightBaseline(dir);
    for (const file of written) console.log(`  wrote ${file}`);
    for (const file of kept) console.log(`  kept  ${file}`);
    console.log(
      left.length === 0
        ? '\nNothing required is missing. `backbone check` lists the recommended rest.'
        : ['\nStill to do:', ...left.map((item) => `  - ${item}`), '\nThen run `backbone check`.'].join('\n'),
    );
    return 0;
  } catch (err) {
    if (!(err instanceof LightError) && !(err instanceof ConfigError)) throw err;
    console.error(`Error: ${err.message}\nRun \`backbone light --help\` for what this does.`);
    return 1;
  }
}
