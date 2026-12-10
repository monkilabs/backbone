/**
 * Decides whether `nx affected` may trust Nx with a lockfile change, or whether
 * every project must run.
 *
 * nx.json sets `projectsAffectedByDependencyUpdates: "auto"`. When the lockfile
 * changes, Nx then marks only the projects that reach a changed package through
 * the project graph, instead of every project (the default, "all"). A pull
 * request that bumps a package only the web app imports runs web's checks,
 * not every project's.
 *
 * That answer is wrong for the root tooling every project runs through but no
 * project imports: jest, eslint and its plugins, nx itself. A bump of one of
 * those reaches no project, so `nx affected` would select nothing and the
 * check would go green without running. So everything runs when:
 *
 *   - a changed package is root tooling (ROOT_TOOLING), even when some project
 *     also imports it: a script that imports typescript or eslint makes Nx
 *     mark only its own project, yet every project's typecheck or lint runs
 *     them;
 *   - a changed package reaches no project: nothing says which project it
 *     affects, so every project is, as before "auto";
 *   - git, the lockfile or Nx's graph cannot be read (fail safe).
 *
 * Otherwise Nx's own answer stands. The changed packages are Nx's own
 * (`lockFileDependencyChanges`, the function `nx affected` uses), read at the
 * same revisions Nx reads: the merge base of base and head when git can find
 * one, else base. So this and `nx affected` never disagree on what changed.
 *
 * main still runs every project after each merge (coverage-baseline.yml), so
 * a change the guard misses shows up there.
 *
 * The CLI is scripts/nx-affected.ts.
 */
import { execFileSync } from 'node:child_process';

export type Scope = 'all' | 'affected';

export interface ScopeDecision {
  scope: Scope;
  reason: string;
}

/**
 * Packages every project runs through without importing them: the test
 * runner, the type checker and the types it reads, the linter, Nx, Vite and
 * Playwright. Matched against the package name of each changed lockfile entry.
 */
export const ROOT_TOOLING: readonly RegExp[] = [
  /^nx$/,
  /^@nx\//,
  /^typescript$/,
  /^@types\//,
  /^jest$/,
  /^jest-/,
  /^@jest\//,
  /^ts-jest$/,
  /^eslint$/,
  /^eslint-/,
  /^@eslint\//,
  /^@typescript-eslint\//,
  /^typescript-eslint$/,
  /^vite$/,
  /^@vitejs\//,
  /^playwright$/,
  /^playwright-core$/,
  /^@playwright\//,
];

/** The lockfiles `projectsAffectedByDependencyUpdates` reads, in Nx's order. */
const LOCK_FILES = ['package-lock.json', 'yarn.lock', 'pnpm-lock.yaml', 'bun.lock'] as const;

interface ExternalNode {
  name: string;
  data: { packageName?: string; version?: string };
}

/** The parts of Nx's project graph this reads. */
export interface Graph {
  nodes: Record<string, unknown>;
  externalNodes?: Record<string, ExternalNode>;
  dependencies: Record<string, ReadonlyArray<{ target: string }>>;
}

/** What `lockFileDependencyChanges` returns. */
export interface LockFileChanges {
  externals: string[];
  changedExternalTypes: string[];
  projects: string[];
}

/**
 * The scope for a lockfile change, as Nx reports it. `null` when the lockfile
 * did not change.
 */
export function decideScope(changes: LockFileChanges | null, graph: Graph): ScopeDecision {
  if (changes === null) {
    return { scope: 'affected', reason: 'the lockfile did not change' };
  }
  if (changes.changedExternalTypes.length > 0 || changes.projects.length > 0) {
    // Nx did not name the changed packages: it could not pin the change to
    // them (a removed package, a lockfile it could not parse), or nx.json no
    // longer says "auto". Either way it marks projects without telling which
    // packages moved, so the guard cannot check them.
    return { scope: 'all', reason: 'Nx did not name the packages the lockfile change touches' };
  }
  if (changes.externals.length === 0) {
    return { scope: 'affected', reason: 'the lockfile changed, but no package in it did' };
  }

  const externalNodes = graph.externalNodes ?? {};
  const label = (name: string): string => {
    const data = externalNodes[name]?.data;
    if (!data?.packageName) return name.replace(/^npm:/, '');
    const version = versionOf(data.version);
    return version ? `${data.packageName}@${version}` : data.packageName;
  };

  const tooling = changes.externals.filter((name) => {
    const packageName = externalNodes[name]?.data.packageName ?? name.replace(/^npm:/, '');
    return ROOT_TOOLING.some((pattern) => pattern.test(packageName));
  });
  if (tooling.length > 0) {
    return { scope: 'all', reason: `root tooling changed: ${listOf(tooling.map(label))}` };
  }

  const reaches = projectReach(graph);
  const unused = changes.externals.filter((name) => !reaches(name));
  if (unused.length > 0) {
    return { scope: 'all', reason: `changed packages no project uses: ${listOf(unused.map(label))}` };
  }

  return {
    scope: 'affected',
    reason: `${changes.externals.length} changed package(s), each used by a project: ${listOf(changes.externals.map(label))}`,
  };
}

/** Whether a node reaches a project, walking the graph's edges backwards. */
function projectReach(graph: Graph) {
  const dependents = new Map<string, string[]>();
  for (const [source, deps] of Object.entries(graph.dependencies)) {
    for (const { target } of deps) {
      const list = dependents.get(target);
      if (list) list.push(source);
      else dependents.set(target, [source]);
    }
  }
  return (start: string): boolean => {
    const seen = new Set([start]);
    const queue = [start];
    for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
      if (next in graph.nodes) return true;
      for (const source of dependents.get(next) ?? []) {
        if (!seen.has(source)) {
          seen.add(source);
          queue.push(source);
        }
      }
    }
    return false;
  };
}

/**
 * The version Nx records, for display. Its npm parser records a hoisted
 * package by its tarball URL, which ends in the version.
 */
function versionOf(recorded: string | undefined): string | undefined {
  if (!recorded) return undefined;
  const tarball = /-(\d[^/]*)\.tgz$/.exec(recorded);
  if (tarball) return tarball[1];
  return /[/:]/.test(recorded) ? undefined : recorded;
}

function listOf(names: readonly string[], max = 8): string {
  const sorted = [...names].sort();
  const shown = sorted.slice(0, max).join(', ');
  return sorted.length > max ? `${shown} and ${sorted.length - max} more` : shown;
}

/**
 * The argv for nx: `affected` with the caller's options, or `run-many --all`
 * without the base and head, which run-many does not take.
 */
export function nxArgv(scope: Scope, args: readonly string[]): string[] {
  if (scope === 'affected') return ['affected', ...args];
  return ['run-many', '--all', ...args.filter((arg) => !/^--(base|head)=/.test(arg))];
}

/**
 * The base and head: `--base=` and `--head=` when given, else NX_BASE and
 * NX_HEAD (which Nx reads too, and nrwl/nx-set-shas sets), else origin/main
 * and HEAD.
 */
export function parseRefs(
  args: readonly string[],
  env: Readonly<Record<string, string | undefined>> = process.env,
): { base: string; head: string } {
  let base = env['NX_BASE'] || 'origin/main';
  let head = env['NX_HEAD'] || 'HEAD';
  for (const arg of args) {
    if (arg === '--base' || arg === '--head') {
      throw new Error(`${arg} takes its value after "=" here (${arg}=<ref>)`);
    }
    if (arg.startsWith('--base=')) base = arg.slice('--base='.length);
    if (arg.startsWith('--head=')) head = arg.slice('--head='.length);
  }
  return { base, head };
}

function runGit(args: readonly string[]): string {
  return execFileSync('git', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
}

// Types taken from implementations rather than written as function types:
// an ESLint config that applies the base no-unused-vars rule to TypeScript
// reports a parameter name in a function type as unused.
export type Git = typeof runGit;

/** Nx's base revision: the merge base, else the fork point, else base itself. */
export function mergeBase(base: string, head: string, git: Git = runGit): string {
  for (const args of [
    ['merge-base', base, head],
    ['merge-base', '--fork-point', base, head],
  ]) {
    try {
      return git(args).trim();
    } catch {
      // no shared history in a shallow clone: try the next, as Nx does
    }
  }
  return base;
}

/**
 * The lockfile and its two revisions, or `null` when it did not change. Throws
 * when git cannot answer.
 */
export function readLockFileChange(
  base: string,
  head: string,
  git: Git = runGit,
): { file: string; baseContent: string; headContent: string } | null {
  const from = mergeBase(base, head, git);
  const file = LOCK_FILES.find((name) => {
    try {
      git(['cat-file', '-e', `${head}:${name}`]);
      return true;
    } catch {
      return false;
    }
  });
  if (!file) throw new Error(`no lockfile at ${head} (looked for ${LOCK_FILES.join(', ')})`);
  if (git(['diff', '--name-only', '--no-renames', from, head, '--', file]).trim() === '') return null;
  return { file, baseContent: git(['show', `${from}:${file}`]), headContent: git(['show', `${head}:${file}`]) };
}

/** The Nx functions this needs, loaded lazily so the tests can pass fakes. */
export type NxApi = Awaited<ReturnType<typeof loadNx>>;

/**
 * A CommonJS module's exports. tsx's ESM loader puts them under `default`;
 * Jest's CommonJS transform returns them directly.
 */
function cjs<T extends object>(namespace: T): T {
  return (namespace as { default?: T }).default ?? namespace;
}

export async function loadNx() {
  const devkit = cjs(await import('nx/src/devkit-exports'));
  const nxJson = cjs(await import('nx/src/config/nx-json'));
  const fileUtils = cjs(await import('nx/src/project-graph/file-utils'));
  const lockFileChanges = cjs(await import('nx/src/plugins/js/project-graph/affected/lock-file-changes'));
  return {
    graph: () => devkit.createProjectGraphAsync({ exitOnError: false }) as Promise<Graph>,
    lockFileDependencyChanges: (file: string, baseContent: string, headContent: string, graph: Graph): LockFileChanges =>
      lockFileChanges.lockFileDependencyChanges(
        [{ file, getChanges: () => [new fileUtils.LockFileChange(baseContent, headContent)] }],
        graph.nodes as never,
        nxJson.readNxJson(),
        fileUtils.readPackageJson(),
        graph as never,
      ),
  };
}

/** The scope for base..head. Never throws: what it cannot read runs everything. */
export async function nxScope(
  base: string,
  head: string,
  deps: { git?: Git; nx?: () => Promise<NxApi> } = {},
): Promise<ScopeDecision> {
  try {
    const change = readLockFileChange(base, head, deps.git);
    if (change === null) return decideScope(null, { nodes: {}, dependencies: {} });
    const nx = await (deps.nx ?? loadNx)();
    const graph = await nx.graph();
    return decideScope(
      nx.lockFileDependencyChanges(change.file, change.baseContent, change.headContent, graph),
      graph,
    );
  } catch (error) {
    const message = error instanceof Error ? error.message.split('\n')[0] : String(error);
    return { scope: 'all', reason: `could not tell what the change affects (${message}), so everything runs` };
  }
}
