import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// The packed tarball, installed into a workspace whose path has a space, and
// every command run from its node_modules as an app runs it, with the real git
// and the real Nx. An Nx release that moves the functions nx-scope.ts and
// architecture-modules.ts call fails here.

const PACKAGE = fileURLToPath(new URL('../..', import.meta.url));
const BINS = ['architecture-docs', 'env-manifest', 'nx-affected', 'verify-npm-audit', 'verify-workflow-shells', 'verify-workflow-yaml'];

// Without what a git hook, an npm script or an Nx run around this suite sets:
// GIT_DIR would point git at another repository, NX_* at another workspace.
const ENV = Object.fromEntries(
  Object.entries(process.env).filter(([name]) => !/^(GIT_|NX_|npm_|AFFECTED_SCOPE$|NODE_OPTIONS$)/i.test(name)),
);

let temp: string;
let repo: string;

function run(command: string, args: string[], options: { cwd?: string; env?: Record<string, string> } = {}) {
  const r = spawnSync(command, args, {
    cwd: options.cwd ?? repo,
    encoding: 'utf8',
    env: { ...ENV, NX_DAEMON: 'false', NX_NO_CLOUD: 'true', ...options.env },
  });
  if (r.error) throw r.error;
  return { code: r.status, out: r.stdout, err: r.stderr };
}

function ok(command: string, args: string[], options?: Parameters<typeof run>[2]) {
  const r = run(command, args, options);
  if (r.code !== 0) throw new Error(`${command} ${args.join(' ')} exited ${r.code}\n${r.out}\n${r.err}`);
  return r;
}

const tool = (name: string, args: string[] = [], env?: Record<string, string>) =>
  run(path.join(repo, 'node_modules', '.bin', name), args, env ? { env } : {});

function write(files: Record<string, unknown>) {
  for (const [rel, content] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true });
    writeFileSync(path.join(repo, rel), typeof content === 'string' ? content : `${JSON.stringify(content, null, 2)}\n`);
  }
}

const git = (...args: string[]) => ok('git', ['-c', 'user.name=test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', ...args]);

function commit(message: string) {
  git('add', '-A');
  git('commit', '-qm', message);
}

/** Rewrites one package's version in the lockfile, as an update does. */
function bump(name: string, version: string) {
  const file = path.join(repo, 'package-lock.json');
  const lock = JSON.parse(readFileSync(file, 'utf8'));
  lock.packages[`node_modules/${name}`] = {
    ...lock.packages[`node_modules/${name}`],
    version,
    resolved: `https://registry.npmjs.org/${name}/-/${name.split('/').pop()}-${version}.tgz`,
    integrity: `sha512-${version}`,
  };
  write({ 'package-lock.json': lock });
}

const project = (name: string, root: string, projectType: string, extra = {}) => ({
  [`${root}/project.json`]: {
    name,
    projectType,
    sourceRoot: `${root}/src`,
    targets: {
      hello: { executor: 'nx:run-commands', options: { command: `echo hello from ${name}` } },
      broken: { executor: 'nx:run-commands', options: { command: 'exit 3' } },
    },
    ...extra,
  },
});

beforeAll(() => {
  temp = realpathSync(mkdtempSync(path.join(tmpdir(), 'repo tools ')));
  repo = path.join(temp, 'a repo');
  mkdirSync(repo);

  ok('npm', ['run', 'build'], { cwd: PACKAGE });
  ok('npm', ['pack', '--pack-destination', temp], { cwd: PACKAGE });
  const tarball = readdirSync(temp).find((name) => name.endsWith('.tgz'));

  write({
    'package.json': { name: 'fixture', private: true, scripts: { 'docs:arch': 'architecture-docs' } },
    '.gitignore': 'node_modules\n.nx\n',
    'nx.json': { pluginsConfig: { '@nx/js': { projectsAffectedByDependencyUpdates: 'auto' } } },
    'tsconfig.base.json': '{\n  // a comment, which tsc allows\n  "compilerOptions": { "paths": { "@demo/ui": ["./packages/ui/src/index.ts"] } }\n}\n',
    ...project('shop', 'apps/shop', 'application'),
    'apps/shop/src/index.ts': "import { parse } from 'yaml';\nimport { ui } from '@demo/ui';\nexport const page = [parse, ui];\n",
    ...project('ui', 'packages/ui', 'library'),
    'packages/ui/src/index.ts': 'export const ui = 1;\n',
    'packages/ui/src/__tests__/ui.test.ts': "import { find } from '../../../../convex/users';\nexport const used = find;\n",
    ...project('convex', 'convex', 'library', { sourceRoot: 'convex' }),
    'convex/schema.ts': 'export default defineSchema({\n  users: defineTable({\n    name: v.string(),\n  }),\n});\n',
    'convex/users.ts': 'export const find = query({});\n',
    'npm-audit-allowlist.json': { advisories: [] },
    '.github/workflows/ci.yml': 'name: ci\non: push\njobs:\n  build:\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo ok\n',
  });
  ok('npm', ['install', '--save-dev', '--ignore-scripts', '--no-audit', '--no-fund', '--prefer-offline', path.join(temp, tarball!)]);
  // This package's own Nx, which would take a minute to install once more.
  // The lockfile gains a root tool no project imports.
  symlinkSync(path.join(PACKAGE, 'node_modules', 'nx'), path.join(repo, 'node_modules', 'nx'));
  bump('typescript', '5.0.0');
  git('init', '-q', '-b', 'main');
  commit('first');
}, 240_000);

afterAll(() => {
  if (temp) rmSync(temp, { recursive: true, force: true });
});

it('ships compiled JavaScript and the README, and no test or source', () => {
  const root = path.join(repo, 'node_modules', '@monkilabs', 'repo-tools');
  const files = readdirSync(root, { recursive: true, encoding: 'utf8' });
  expect(files).toContain('README.md');
  expect(files).toContain('LICENSE');
  expect(files.filter((file) => file.endsWith('.ts') || file.includes('__tests__'))).toEqual([]);
  expect(readdirSync(path.join(repo, 'node_modules', '.bin'))).toEqual(expect.arrayContaining(BINS));
});

describe('nx-affected', () => {
  const scope = (args = ['--base=HEAD~1', '--head=HEAD']) => tool('nx-affected', ['--scope-only', ...args]);

  it('prints exactly one line, which callers split on the first space', () => {
    expect(scope(['--base=HEAD', '--head=HEAD'])).toEqual({ code: 0, out: 'affected the lockfile did not change\n', err: '' });
  });

  it('takes its arguments through npx, called as the README says', () => {
    expect(run('npx', ['--no', '--', 'nx-affected', '--scope-only', '--base=HEAD', '--head=HEAD']).out).toBe('affected the lockfile did not change\n');
  });

  it('trusts Nx with a package a project uses', () => {
    bump('yaml', '2.99.0');
    commit('update yaml');
    expect(scope()).toEqual({ code: 0, out: 'affected 1 changed package(s), each used by a project: yaml@2.99.0\n', err: '' });
  });

  it('runs everything for root tooling, and for a package no project uses', () => {
    bump('typescript', '5.0.1');
    commit('update typescript');
    expect(scope().out).toBe('all root tooling changed: typescript@5.0.1\n');
    bump('@monkilabs/repo-tools', '9.9.9');
    commit('update these tools');
    expect(scope().out).toBe('all changed packages no project uses: @monkilabs/repo-tools@9.9.9\n');
  });

  it("runs the workspace's Nx, over the affected projects or all of them", () => {
    write({ 'apps/shop/src/more.ts': 'export {};\n' });
    commit('change the shop');
    const affected = tool('nx-affected', ['--target=hello', '--base=HEAD~1', '--head=HEAD', '--output-style=static']);
    expect(affected.err).toContain('Nx scope: affected, the lockfile did not change');
    expect(affected.code).toBe(0);
    expect(affected.out).toContain('hello from shop');
    expect(affected.out).not.toContain('hello from ui');

    const all = tool('nx-affected', ['-t', 'hello', '--base=HEAD~1', '--head=HEAD', '--output-style=static'], { AFFECTED_SCOPE: 'all' });
    expect(all.err).toContain('Nx scope: all (AFFECTED_SCOPE)');
    expect(all.code).toBe(0);
    expect(all.out).toContain('hello from ui');
  });

  it("passes on Nx's failure, and refuses a scope it does not know", () => {
    expect(tool('nx-affected', ['--target=broken'], { AFFECTED_SCOPE: 'all' }).code).not.toBe(0);
    const r = tool('nx-affected', ['--target=hello'], { AFFECTED_SCOPE: 'some' });
    expect(r.code).toBe(2);
    expect(r.err).toContain('AFFECTED_SCOPE is "some"; it must be all or affected.');
  });
});

// A linked copy of this package has an Nx of its own beside it, which may be
// another version than the workspace's.
describe('the Nx of the working directory, not the one beside this package', () => {
  const linked = () => path.join(temp, 'linked');
  const bin = (name: string, args: string[], env: Record<string, string> = {}) =>
    run(process.execPath, [path.join(PACKAGE, 'dist', `${name}.js`), ...args], { cwd: linked(), env });

  beforeAll(() => {
    const nx = path.join(linked(), 'node_modules', 'nx');
    mkdirSync(path.join(nx, 'bin'), { recursive: true });
    mkdirSync(path.join(nx, 'src'), { recursive: true });
    writeFileSync(path.join(linked(), 'package.json'), '{}');
    writeFileSync(path.join(linked(), 'nx.json'), '{}');
    writeFileSync(path.join(nx, 'package.json'), '{ "name": "nx" }');
    writeFileSync(path.join(nx, 'bin', 'nx.js'), 'console.log(JSON.stringify(process.argv.slice(2))); process.exit(7);');
    writeFileSync(path.join(nx, 'src', 'devkit-exports.js'), "throw new Error('asked the Nx of this workspace');");
  });

  it('runs the targets, and its exit code is the verdict', () => {
    const r = bin('nx-affected', ['--target=lint', '--base=a', '--parallel=2'], { AFFECTED_SCOPE: 'all' });
    expect(r.out).toBe('["run-many","--all","--target=lint","--parallel=2"]\n');
    expect(r.code).toBe(7);
  });

  it('answers for the graph', () => {
    expect(bin('architecture-docs', [])).toEqual({ code: 1, out: '', err: 'architecture-docs: asked the Nx of this workspace\n' });
  });
});

describe('architecture-docs', () => {
  const read = (name: string) => readFileSync(path.join(repo, 'docs', 'architecture', name), 'utf8');

  it('fails --check until the docs are written, naming each stale one', () => {
    const before = tool('architecture-docs', ['--check']);
    expect(before.code).toBe(1);
    expect(before.err).toBe(`These architecture docs are stale. Run \`npm run docs:arch\` and commit the result:

  docs/architecture/module-dependencies.md
  docs/architecture/erd.md
  docs/architecture/convex-functions.md
  docs/architecture/convex-call-graph.md
`);

    expect(ok('npm', ['run', 'docs:arch']).code).toBe(0);
    expect(tool('architecture-docs', ['--check'])).toEqual({ code: 0, out: '[architecture-docs] 4 file(s) are current.\n', err: '' });

    write({ 'convex/users.ts': 'export const find = query({});\nexport const add = mutation({});\n' });
    const after = tool('architecture-docs', ['--check']);
    expect(after.code).toBe(1);
    expect(after.err).toContain('\n\n  docs/architecture/convex-functions.md\n');
    expect(after.err).not.toContain('erd.md');
  });

  it("draws Nx's graph without the imports only a test makes", () => {
    ok('npm', ['run', 'docs:arch']);
    expect(read('module-dependencies.md')).toBe(`# Module Dependency Graph

> Generated by \`npm run docs:arch\` — do not edit by hand.

\`\`\`mermaid
graph TD

  shop["apps/shop"]
  convex["convex/"]
  ui["@demo/ui"]

  shop --> ui

  classDef app fill:#4A90D9,color:#fff,stroke:#2171B5
  classDef backend fill:#E8954E,color:#fff,stroke:#C7622B
  classDef pkg fill:#5BAD72,color:#fff,stroke:#3A8A50
  class shop app
  class convex backend
  class ui pkg
\`\`\`
`);
  });

  it('writes the same bytes on every run, in any language and with a leaked workspace path', () => {
    write({ 'convex/checkout.ts': 'export const pay = action({});\n', 'convex/crons.ts': 'export const run = internalAction({});\n', 'convex/hooks.ts': 'export const on = action({});\n' });
    ok('npm', ['run', 'docs:arch']);
    const names = readdirSync(path.join(repo, 'docs', 'architecture'));
    const first = names.map(read);
    // Czech sorts "ch" after "h".
    ok('npm', ['run', 'docs:arch'], { env: { LC_ALL: 'cs_CZ.UTF-8', LANG: 'cs_CZ.UTF-8', NX_WORKSPACE_ROOT_PATH: PACKAGE } });
    expect(names.map(read)).toEqual(first);
  });

  it('takes other directories and a configuration, and refuses one it does not understand', () => {
    write({ 'arch.json': { modules: { ui: 'Components' }, exclude: ['shop'] } });
    expect(tool('architecture-docs', ['--out', 'out dir', '--config=arch.json']).code).toBe(0);
    expect(readFileSync(path.join(repo, 'out dir', 'module-dependencies.md'), 'utf8')).toContain('  ui["@demo/ui (Components)"]\n  convex["convex/"]\n\n');

    const refusals: Array<[string[], string]> = [
      [['--convex', 'backend'], '--convex: there is no backend here'],
      [['--config', 'gone.json'], 'gone.json could not be read as JSON'],
      [['--chekc'], "Unknown option '--chekc'"],
    ];
    write({ 'typo.json': { module: {} } });
    refusals.push([['--config', 'typo.json'], 'typo.json: unknown key "module"']);
    write({ 'list.json': { modules: ['ui'] } });
    refusals.push([['--config', 'list.json'], '"modules" must map project names']);
    write({ 'text.json': { exclude: 'ui' } });
    refusals.push([['--config', 'text.json'], '"exclude" must be a list']);
    for (const [args, message] of refusals) {
      const r = tool('architecture-docs', args);
      expect(r.code).toBe(1);
      expect(r.err).toContain(message);
    }
  });

  it('writes only the module graph where there is no Convex backend', () => {
    rmSync(path.join(repo, 'convex'), { recursive: true });
    rmSync(path.join(repo, 'docs'), { recursive: true });
    ok('npm', ['run', 'docs:arch']);
    expect(readdirSync(path.join(repo, 'docs', 'architecture'))).toEqual(['module-dependencies.md']);
  });
});

// In a directory of its own, with no Nx to be found from it.
describe('env-manifest', () => {
  const app = () => path.join(temp, 'an app');
  const manifest = (args: string[] = [], env: Record<string, string> = {}) =>
    run(process.execPath, [path.join(repo, 'node_modules', '@monkilabs', 'repo-tools', 'dist', 'env-manifest.js'), ...args], { cwd: app(), env });
  const put = (name: string, content: unknown) => {
    mkdirSync(path.dirname(path.join(app(), name)), { recursive: true });
    writeFileSync(path.join(app(), name), typeof content === 'string' ? content : JSON.stringify(content));
  };
  const written = () => readFileSync(path.join(app(), 'env-manifest.json'), 'utf8');

  beforeAll(() => {
    put('package.json', { name: 'app', scripts: { 'docs:env': 'env-manifest', 'verify:env': 'env-manifest --check' } });
    put('next.config.mjs', 'export default {};\n');
    put('app/page.tsx', "export default () => [process.env.NEXT_PUBLIC_URL, process.env.API_KEY!, process.env.TITLE ?? 'none'];\n");
  });

  it('fails --check until the manifest is written, and then names what changed', () => {
    const before = manifest(['--check']);
    expect(before).toEqual({ code: 1, out: '', err: 'env-manifest.json is stale. Run `npm run docs:env` and commit the result:\n\n  it does not exist\n' });

    expect(manifest()).toEqual({ code: 0, out: '  wrote env-manifest.json\n', err: '' });
    expect(written()).toBe(`{
  "//": "Generated by \`npm run docs:env\` from the code. Do not edit by hand.",
  "apps": {
    "web": {
      "build": {
        "NEXT_PUBLIC_URL": {
          "in": [
            "app/page.tsx"
          ]
        }
      },
      "runtime": {
        "API_KEY": {
          "in": [
            "app/page.tsx"
          ]
        },
        "TITLE": {
          "in": [
            "app/page.tsx"
          ]
        }
      }
    }
  }
}
`);
    // The same bytes in a language that sorts "ch" after "h", and with values set.
    expect(manifest(['--check'], { LC_ALL: 'cs_CZ.UTF-8', API_KEY: 'a-secret' })).toEqual({ code: 0, out: '[env-manifest] env-manifest.json is current.\n', err: '' });

    put('app/page.tsx', "import { key } from './key';\nexport default () => [process.env.NEXT_PUBLIC_URL, key, process.env.ADDED];\n");
    put('app/key.ts', 'export const key = process.env.API_KEY;\n');
    const after = manifest(['--check']);
    expect(after.code).toBe(1);
    expect(after.err).toBe('env-manifest.json is stale. Run `npm run docs:env` and commit the result:\n\n  + web, runtime: ADDED\n  ~ web, runtime: API_KEY\n  - web, runtime: TITLE\n');
    expect(written()).not.toContain('ADDED');
  });

  it('writes nothing while something cannot be followed, and takes the explanation', () => {
    put('app/page.tsx', "import './gone';\nexport default function Page(name: string) {\n  return process.env[name] ?? 'a-default';\n}\n");
    const before = written();
    for (const args of [[], ['--check']]) {
      const refused = manifest(args);
      expect(refused.code).toBe(1);
      expect(refused.err).toContain('\n\n  app/page.tsx: Page\n    the name is worked out in a way this command cannot follow (web, runtime)\n  app/page.tsx: import ./gone\n    there is no such code (web, runtime)\n\n');
      expect(refused.out + refused.err).not.toMatch(/process\.env|a-default/);
    }
    expect(written()).toBe(before);

    put('env-manifest.config.json', {
      unresolved: [
        { file: 'app/page.tsx', in: 'Page', reason: 'shows any of them' },
        { file: 'app/page.tsx', import: './gone', reason: 'made by the build' },
      ],
    });
    expect(manifest(['--out', 'other.json']).code).toBe(0);
    expect(JSON.parse(readFileSync(path.join(app(), 'other.json'), 'utf8')).apps.web.unresolved).toEqual({ 'app/page.tsx: Page': 'shows any of them', 'app/page.tsx: import ./gone': 'made by the build' });
    put('empty.json', {});
    expect(manifest(['--config', 'empty.json']).code).toBe(1);
  });

  it('refuses options and files it does not understand', () => {
    expect(manifest(['--chekc']).err).toContain("env-manifest: Unknown option '--chekc'");
    expect(manifest(['--config', 'gone.json']).err).toContain('env-manifest: gone.json could not be read');
    put('broken.json', '{');
    expect(manifest(['--check', '--out', 'broken.json']).err).toContain('env-manifest: broken.json is not valid JSON\n');
  });

  it('is found by its name in the workspace that installed it', () => {
    write({ 'convex/ping.ts': 'export const ping = process.env.PING;\n' });
    expect(tool('env-manifest', ['--check']).err).toContain('env-manifest.json is stale. Run `env-manifest` and commit the result:');
  });
});

describe('the guards', () => {
  it('read .github and the allowlist of the working directory', () => {
    expect(tool('verify-workflow-shells')).toEqual({ code: 0, out: '[workflow-shells] 1 workflow files checked, no unguarded pipes.\n', err: '' });
    expect(tool('verify-workflow-yaml').out).toBe(
      '[workflow-yaml] 1 files parsed strictly, 0 composite(s) and 0 reusable workflow(s) checked against every call site.\n',
    );
    write({ 'report.json': { auditReportVersion: 2, vulnerabilities: {} } });
    expect(tool('verify-npm-audit', ['--report', 'report.json'])).toEqual({
      code: 0,
      out: '0 advisories in production dependencies, 0 high or critical.\n',
      err: '',
    });
  });

  it('fail on a workflow with a pipe and a duplicate key', () => {
    write({ '.github/workflows/bad.yml': 'name: bad\non: push\njobs:\n  a:\n    runs-on: x\n    runs-on: y\n    steps:\n      - name: a\n        run: a | b\n' });
    expect(tool('verify-workflow-shells').code).toBe(1);
    expect(tool('verify-workflow-yaml').code).toBe(1);
  });
});
