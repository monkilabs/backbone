#!/usr/bin/env node
/**
 * The npm packages under packages/: what to check, what to publish.
 *
 * For packages.yml:
 *   node scripts/packages.mjs plan <base>                    which packages to check and publish
 *   node scripts/packages.mjs require-version <name> <base>  fails when a package ships something new without
 *                                                            a higher version than it had at <base>
 *   node scripts/packages.mjs publish <name>                 publishes it, unless npm has that version by now
 * By hand:
 *   node scripts/packages.mjs publish-new                    the first version of each package npm lacks
 *
 * A package is a directory with a package.json, so a new one needs no change
 * here or in the workflow. packages/README.md says what each must have.
 */
import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';

process.chdir(fileURLToPath(new URL('..', import.meta.url)));

const WORKFLOW = 'packages.yml';
/** The environment of its publish job, which GitHub limits to main (packages/README.md, First version). */
const ENVIRONMENT = 'npm';
/** A change to one of these can change what happens to every package. */
const SHARED = [`.github/workflows/${WORKFLOW}`, 'scripts/packages.mjs'];

/** Something the reader can put right: shown as a message, without a stack. */
class Problem extends Error {
  constructor(message, file) {
    super(message.trim());
    this.file = file;
  }
}

function run(command, args, { cwd, show = false } = {}) {
  const r = spawnSync(command, args, { cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: show ? 'inherit' : 'pipe' });
  if (r.error) throw r.error;
  if (r.status !== 0) throw new Problem(`${command} ${args.join(' ')} failed${cwd ? ` in ${cwd}` : ''}${show ? '' : `:\n${r.stdout}${r.stderr}`}`);
  return r.stdout;
}
const git = (...args) => run('git', args);

const manifest = (dir) => JSON.parse(readFileSync(path.join(dir, 'package.json'), 'utf8'));
const packages = () =>
  readdirSync('packages')
    .filter((name) => existsSync(`packages/${name}/package.json`))
    .sort();

// ─── What npm has ───────────────────────────────────────────────────────────

const PLAIN = /^\d+\.\d+\.\d+$/;
/** Whether one plain version is higher than another. */
const higher = (a, b) => a.localeCompare(b, 'en', { numeric: true }) > 0;

/**
 * `published`, `superseded` (npm has a higher version, not this one), `missing`
 * (this version is the next) or `never-published`.
 */
function npmState({ name, version }) {
  // npm prints its answer as JSON either way: the versions, or the error.
  // Anything it does not explain fails here, because "npm could not be
  // reached" must not read as "not published yet".
  const { stdout } = spawnSync('npm', ['view', name, 'versions', '--json'], { encoding: 'utf8' });
  let answer = null;
  try {
    answer = JSON.parse(stdout);
  } catch {
    // Reported below, with what npm printed.
  }
  const known = typeof answer === 'string' ? [answer] : answer;
  if (Array.isArray(known)) {
    if (known.includes(version)) return 'published';
    return known.some((other) => PLAIN.test(other) && higher(other, version)) ? 'superseded' : 'missing';
  }
  if (known?.error?.code === 'E404') return 'never-published';
  throw new Problem(`npm did not say which versions of ${name} exist: ${stdout || 'no answer'}`);
}

// ─── plan ───────────────────────────────────────────────────────────────────

function plan(base) {
  // --no-renames: a file moved to another package counts for both.
  const changed = git('diff', '--name-only', '--no-renames', '-z', base, 'HEAD').split('\0');
  const all = changed.some((file) => SHARED.includes(file)) || process.env.GITHUB_EVENT_NAME === 'workflow_dispatch';
  const touched = packages().filter((name) => all || changed.some((file) => file.startsWith(`packages/${name}/`)));

  const publish = [];
  if (process.env.GITHUB_EVENT_NAME !== 'pull_request') {
    for (const name of packages()) {
      const pkg = manifest(`packages/${name}`);
      const state = npmState(pkg);
      console.log(`${pkg.name}@${pkg.version}: ${state}`);
      if (state === 'missing') publish.push(name);
      if (state === 'superseded') console.log(`::warning::npm has a higher version of ${pkg.name} than ${pkg.version}, so this one stays unpublished.`);
      if (state === 'never-published') {
        console.log(
          `::warning::${pkg.name} is not on npm yet, and npm can only trust this workflow for a package that exists. Publish the first version by hand (packages/README.md, First version).`,
        );
      }
    }
  }

  const check = packages().filter((name) => touched.includes(name) || publish.includes(name));
  console.log(`To check: ${check.join(', ') || 'nothing'}. To publish: ${publish.join(', ') || 'nothing'}.`);
  appendFileSync(process.env.GITHUB_OUTPUT, `check=${JSON.stringify(check)}\npublish=${JSON.stringify(publish)}\n`);
}

// ─── require-version ────────────────────────────────────────────────────────

/**
 * What an app gets from the package in `dir`, by path: the files its own
 * `files` names, after a build, as npm packs them. npm adds a README, a licence
 * and package.json to every package. The first two can wait for the next
 * version. Of package.json, only what an app never meets is left out, `overrides`
 * among it: npm reads them in the package it installs, not in a dependency. Its
 * dependencies count with their ranges: the ones tested here are the ones an app
 * should get, and dependabot.yml leaves a range alone while it still fits.
 */
function shipped(dir) {
  if (!existsSync(path.join(dir, 'node_modules'))) run('npm', ['ci', '--no-audit', '--no-fund'], { cwd: dir });
  run('npm', ['run', 'build', '--if-present'], { cwd: dir });
  const [pack] = JSON.parse(run('npm', ['pack', '--dry-run', '--json', '--ignore-scripts'], { cwd: dir }));
  const files = new Map();
  for (const { path: file, mode } of pack.files) {
    if (/^(readme|licen[cs]e)(\.[a-z]+)?$/i.test(file)) continue;
    files.set(file, `${mode} ${readFileSync(path.join(dir, file), 'base64')}`);
  }
  const { version, devDependencies, overrides, scripts = {}, ...seen } = manifest(dir);
  // The scripts npm runs in an app that installs the package.
  const { preinstall, install, postinstall } = scripts;
  return files.set('package.json', JSON.stringify({ ...seen, scripts: { preinstall, install, postinstall } }));
}

function requireVersion(name, base) {
  const dir = `packages/${name}`;
  const { name: npmName, version } = manifest(dir);
  const file = `${dir}/package.json`;
  // npm publishes a prerelease only under a tag of its own, which the workflow does not set.
  if (!PLAIN.test(version)) throw new Problem(`${npmName} has the version ${version}. It must be a plain one, such as 1.2.3.`, file);
  if (!git('ls-tree', '--name-only', base, file)) return console.log(`${npmName} is new, at ${version}.`);
  const before = JSON.parse(git('show', `${base}:${file}`)).version;
  if (higher(version, before)) return console.log(`${npmName}: ${before} before, ${version} now.`);
  const raise = `Raise it in package.json and package-lock.json: cd ${dir} && npm version <patch|minor|major> --no-git-tag-version`;
  if (before !== version) throw new Problem(`${npmName} goes back from ${before} to ${version}, which no app would get. ${raise}`, file);
  if (!git('diff', '--name-only', base, 'HEAD', '--', dir)) return console.log(`${npmName} did not change.`);

  // Both sides are built and compared, rather than guessed from which sources
  // changed: only the result says whether an app would get something else.
  const tree = mkdtempSync(path.join(tmpdir(), 'packages-base-'));
  let old;
  try {
    git('worktree', 'add', '--quiet', '--detach', tree, base);
    old = shipped(path.join(tree, dir));
  } finally {
    rmSync(tree, { recursive: true, force: true });
    git('worktree', 'prune');
  }
  const now = shipped(dir);
  const changed = [...new Set([...old.keys(), ...now.keys()])].filter((file) => old.get(file) !== now.get(file)).sort();
  if (changed.length === 0) return console.log(`${npmName}@${version} ships what it shipped before.`);
  throw new Problem(
    `This changes what ${npmName} ships (${changed.join(', ')}), and its version is still ${version}, so no app would get it. ${raise}`,
    file,
  );
}

// ─── publish ────────────────────────────────────────────────────────────────

function publish(name) {
  const dir = `packages/${name}`;
  const pkg = manifest(dir);
  // Runs on main overlap, so another one may have published this version, or a
  // higher one that holds this change too, since `plan` asked.
  const there = () => ['published', 'superseded'].includes(npmState(pkg));
  const done = () => console.log(`::notice::npm has ${pkg.name}@${pkg.version} or a higher version by now; nothing to publish.`);
  if (there()) return done();

  const { status, stdout, stderr, error } = spawnSync('npm', ['publish', '--ignore-scripts', '--access', 'public'], { cwd: dir, encoding: 'utf8' });
  if (error) throw error;
  process.stdout.write(stdout);
  process.stderr.write(stderr);
  if (status === 0) return;
  // npm's answer above can be a few minutes old. Its refusals of a version it
  // has, and of one below the highest, both speak of the "previously published
  // version". It also refuses for good a version that somebody unpublished.
  if (/previously published version/i.test(stdout + stderr)) {
    if (there()) return done();
    return console.log(
      `::warning::npm refused ${pkg.name}@${pkg.version} as published before, but does not list it. If it was published a moment ago, all is well. ` +
        `If it was unpublished, npm never takes that version again, so this change reaches no app until the version is raised.`,
    );
  }
  // npm checks a trusted publisher only at publish time, and refuses a mismatch
  // as a 404 or an authentication error.
  throw new Problem(
    `npm refused to publish ${pkg.name}. If its error above is a 404, ENEEDAUTH or another authentication error, npm does not trust this run: ` +
      `on npmjs.com, the package's Settings → Trusted publishing must name GitHub Actions, monkilabs, backbone, ${WORKFLOW} and the environment ${ENVIRONMENT}, and allow npm publish.`,
  );
}

// ─── publish-new ────────────────────────────────────────────────────────────

/** npm 11.15 is the first whose `npm trust` can allow a publish. */
const trustCommand = ({ name }) =>
  `  npx --yes npm@11.21.3 trust github ${name} --repository monkilabs/backbone --file ${WORKFLOW} --environment ${ENVIRONMENT} --allow-publish --yes`;

async function publishNew() {
  const all = packages().map((name) => ({ dir: `packages/${name}`, ...manifest(`packages/${name}`) }));
  const fresh = all.filter((pkg) => npmState(pkg) === 'never-published');
  const known = all.filter((pkg) => !fresh.includes(pkg));
  if (known.length > 0) {
    // Here too, for the run after one that stopped halfway.
    console.log(`On npm already. For each that does not trust ${WORKFLOW} yet:\n${known.map(trustCommand).join('\n')}\n`);
  }
  if (fresh.length === 0) return console.log('npm has every package under packages/. The workflow publishes their next versions.');

  // A version on npm can never be replaced, so it comes from what was merged.
  git('fetch', '--quiet', 'origin', 'main');
  if (git('status', '--porcelain', '--', 'packages') || git('rev-parse', 'HEAD') !== git('rev-parse', 'FETCH_HEAD')) {
    throw new Problem('Publish from main as merged: commit or stash your changes, then git switch main && git pull --ff-only');
  }
  console.log(`npm account: ${run('npm', ['whoami']).trim()}\n\nNot on npm yet:\n${fresh.map((pkg) => `  ${pkg.name}@${pkg.version}`).join('\n')}\n`);
  const prompt = createInterface({ input: process.stdin, output: process.stdout });
  const answer = await prompt.question('Test and publish these, for everyone and for good? Type yes: ');
  prompt.close();
  if (answer.trim() !== 'yes') return console.log('Nothing was published.');

  for (const pkg of fresh) {
    run('npm', ['ci', '--no-audit', '--no-fund'], { cwd: pkg.dir, show: true });
    run('npm', ['test'], { cwd: pkg.dir, show: true });
    // Its prepublishOnly script builds.
    run('npm', ['publish', '--access', 'public'], { cwd: pkg.dir, show: true });
    // At once: the next package can fail, and stop this.
    console.log(`\n${pkg.name} is published. To let ${WORKFLOW} publish its next versions (packages/README.md, First version):\n${trustCommand(pkg)}\n`);
  }
}

// ────────────────────────────────────────────────────────────────────────────

const [command, ...args] = process.argv.slice(2);
const commands = { plan: [plan, 1], 'require-version': [requireVersion, 2], publish: [publish, 1], 'publish-new': [publishNew, 0] };
const [action, arity] = commands[command] ?? [];
if (!action || args.length !== arity || args.includes('')) {
  console.error('Usage: node scripts/packages.mjs plan <base> | require-version <name> <base> | publish <name> | publish-new');
  process.exit(2);
}
try {
  await action(...args);
} catch (error) {
  if (!(error instanceof Problem)) throw error;
  // GitHub shows this form on the pull request, from one line: %0A is its line break.
  const line = error.message.replaceAll('%', '%25').replaceAll('\r', '%0D').replaceAll('\n', '%0A');
  console.error(process.env.GITHUB_ACTIONS ? `::error${error.file ? ` file=${error.file}` : ''}::${line}` : error.message);
  process.exit(1);
}
