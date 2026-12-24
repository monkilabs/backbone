/**
 * The module graph: every project of an Nx workspace, and which project's code
 * uses which. Read from Nx's own project graph, so it finds what `nx affected`
 * finds: tsconfig aliases, package names and relative imports alike.
 */
import { existsSync } from 'node:fs';
import path from 'node:path';
import { mermaidId, mermaidText } from './mermaid.js';
import { workspaceRequire } from './workspace.js';

/** The parts of Nx's project graph this reads. */
export interface ProjectGraph {
  nodes: Record<string, { type: string; data: { root: string; sourceRoot?: string; metadata?: { js?: { packageName?: string } } } }>;
  dependencies: Record<string, ReadonlyArray<{ target: string; type: string }>>;
}

/** Nx's file map: for each project its files, and the projects each file uses. */
export type FileMap = Record<string, ReadonlyArray<{ file: string; deps?: readonly FileDependency[] }>>;
type FileDependency = string | readonly [target: string, type: string] | readonly [source: string, target: string, type: string];

export interface Workspace {
  graph: ProjectGraph;
  files: FileMap;
  /** `compilerOptions.paths` of the root tsconfig. */
  aliases: Record<string, readonly string[]>;
}

export interface ModulesConfig {
  /** Project name → what to say about it. Listed projects are drawn first, in this order. */
  modules: Record<string, string>;
  /** Projects (`scripts`) and edges (`ui -> util`) to leave out. */
  exclude: readonly string[];
}

/**
 * Files whose imports are not the module's own dependencies: they ship with
 * nothing. Matched below the project's root, so that a project named `test`
 * is not one big test.
 */
const TEST_FILE = /(^|\/)(__tests__|__mocks__|tests?)\/|\.(test|spec|stories)\.[cm]?[jt]sx?$/;

const CLASSES = [
  ['app', 'fill:#4A90D9,color:#fff,stroke:#2171B5'],
  ['backend', 'fill:#E8954E,color:#fff,stroke:#C7622B'],
  ['pkg', 'fill:#5BAD72,color:#fff,stroke:#3A8A50'],
] as const;
type ModuleClass = (typeof CLASSES)[number][0];

export async function loadWorkspace(): Promise<Workspace> {
  // Nx reads both when it loads. The first, when it leaks in from another
  // checkout's shell, makes Nx answer for that checkout. The daemon builds
  // the graph in another process and writes the file map in its own time, and
  // the map read below must be the one that belongs to this graph.
  delete process.env['NX_WORKSPACE_ROOT_PATH'];
  process.env['NX_DAEMON'] = 'false';

  if (!existsSync('nx.json')) throw new Error(`no nx.json in ${process.cwd()}: run this from the root of an Nx workspace`);

  const load = workspaceRequire();
  const devkit = load('nx/src/devkit-exports') as typeof import('nx/src/devkit-exports');
  const cache = load('nx/src/project-graph/nx-deps-cache') as typeof import('nx/src/project-graph/nx-deps-cache');

  const graph = await devkit.createProjectGraphAsync({ exitOnError: false });
  const files = cache.readFileMapCache()?.fileMap.projectFileMap;
  if (!files) throw new Error('Nx kept no file map beside its project graph, so imports from tests cannot be told apart');

  const tsconfig = ['tsconfig.base.json', 'tsconfig.json'].find((name) => existsSync(name));
  const options = tsconfig ? devkit.readJsonFile(tsconfig).compilerOptions : undefined;
  const aliases: Record<string, string[]> = {};
  for (const [alias, targets] of Object.entries<string[]>(options?.paths ?? {})) {
    aliases[alias] = targets.map((target) => path.posix.join(options.baseUrl ?? '.', target));
  }
  return { graph, files, aliases };
}

/** The Mermaid source of the graph. `backend` is the root of the project that holds the backend, if any. */
export function moduleDependencies({ graph, files, aliases }: Workspace, config: ModulesConfig, backend?: string): string {
  const { modules, exclude } = config;
  const excludedEdges = new Set(exclude.filter((entry) => entry.includes('->')).map((entry) => entry.split('->').map((s) => s.trim()).join(' -> ')));
  const excludedProjects = new Set(exclude.filter((entry) => !entry.includes('->')));
  for (const name of [...Object.keys(modules), ...excludedProjects]) {
    if (!graph.nodes[name]) throw new Error(`the configuration names "${name}", and this workspace has no such project`);
  }

  const classOf = (name: string): ModuleClass => {
    const node = graph.nodes[name]!;
    if (backend !== undefined && node.data.root === backend) return 'backend';
    return node.type === 'app' ? 'app' : 'pkg';
  };
  const rank = (name: string) => CLASSES.findIndex(([id]) => id === classOf(name));

  // An e2e project uses the app it tests and nothing uses it, so it says
  // nothing about how the code is put together. Listing one draws it.
  const names = [
    ...Object.keys(modules),
    ...Object.keys(graph.nodes)
      .filter((name) => !(name in modules) && graph.nodes[name]!.type !== 'e2e')
      .sort((a, b) => rank(a) - rank(b) || compare(a, b)),
  ].filter((name) => !excludedProjects.has(name));

  const edges: Array<[from: string, to: string]> = [];
  for (const from of [...names].sort(compare)) {
    const targets = new Set((graph.dependencies[from] ?? []).map(({ target }) => target));
    for (const to of [...targets].filter((target) => target !== from && names.includes(target)).sort(compare)) {
      if (isOwnDependency(graph, files, from, to)) edges.push([from, to]);
    }
  }
  for (const edge of excludedEdges) {
    if (!edges.some(([from, to]) => `${from} -> ${to}` === edge)) {
      throw new Error(`the configuration excludes "${edge}", and the graph has no such edge`);
    }
  }

  const label = (name: string) => {
    const { root, sourceRoot, metadata } = graph.nodes[name]!.data;
    const place = root.includes('/') ? root : `${root}/`;
    const title = classOf(name) === 'pkg' ? (aliasOf(root, sourceRoot, aliases) ?? metadata?.js?.packageName ?? place) : place;
    return mermaidText(modules[name] ? `${title} (${modules[name]})` : title);
  };

  const lines = ['graph TD', ''];
  for (const name of names) lines.push(`  ${mermaidId(name)}["${label(name)}"]`);
  lines.push('');
  for (const [from, to] of edges) {
    if (!excludedEdges.has(`${from} -> ${to}`)) lines.push(`  ${mermaidId(from)} --> ${mermaidId(to)}`);
  }
  lines.push('');
  const used = CLASSES.map(([id, style]) => ({ id, style, members: names.filter((name) => classOf(name) === id) })).filter(
    ({ members }) => members.length > 0,
  );
  for (const { id, style } of used) lines.push(`  classDef ${id} ${style}`);
  for (const { id, members } of used) lines.push(`  class ${members.map(mermaidId).join(',')} ${id}`);
  return lines.join('\n');
}

/** By code unit, so the order depends on no locale. */
function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Whether `from` itself uses `to`, and not only one of its tests. */
function isOwnDependency(graph: ProjectGraph, files: FileMap, from: string, to: string): boolean {
  if (graph.dependencies[from]?.some(({ target, type }) => target === to && type === 'implicit')) return true;
  const root = graph.nodes[from]!.data.root;
  const importers = (files[from] ?? []).filter(({ deps }) => deps?.some((dep) => targetOf(dep) === to));
  // Named by no file at all: an Nx plugin added it, from a manifest for one.
  return importers.length === 0 || importers.some(({ file }) => !TEST_FILE.test(path.posix.relative(root, file)));
}

function targetOf(dep: FileDependency): string {
  if (typeof dep === 'string') return dep;
  return dep.length === 2 ? dep[0] : dep[1];
}

/** The name other projects import a library by: `@ui` for `"@ui": ["packages/ui/src/index.ts"]` or `"@ui/*": ["packages/ui/src/*"]`. */
function aliasOf(root: string, sourceRoot: string | undefined, aliases: Workspace['aliases']): string | undefined {
  const homes = new Set([root, sourceRoot ?? root]);
  for (const [alias, targets] of Object.entries(aliases)) {
    if (targets.some((target) => homes.has(target.replace(/\/(\*|index\.[cm]?[jt]sx?)$/, '')))) return alias.replace(/\/\*$/, '');
  }
  return undefined;
}
