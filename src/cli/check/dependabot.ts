import { parse } from 'yaml';
import { folderOf, type Repo } from './repo.js';

/** `undefined`: the question doesn't come up in this repo. */
export type DependabotVerdict = { passed: boolean; detail?: string } | undefined;

interface UpdateEntry {
  ecosystem: string;
  directories: string[];
  /** At least one group takes version updates. */
  isGrouped: boolean;
}

const isRecord = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);
const stringsIn = (value: unknown): string[] => (Array.isArray(value) ? value.filter((item) => typeof item === 'string') : []);

/** `/libs/ui`, however it was written: `libs/ui/`, `./libs/ui`. */
const asDirectory = (path: string): string => `/${path.replace(/^\.?\/+|\/+$/g, '')}`;

function readEntry(entry: unknown): UpdateEntry[] {
  if (!isRecord(entry) || typeof entry['package-ecosystem'] !== 'string') return [];
  const single = typeof entry.directory === 'string' ? [entry.directory] : [];
  const groups = isRecord(entry.groups) ? Object.values(entry.groups) : [];
  return [
    {
      ecosystem: entry['package-ecosystem'],
      directories: [...single, ...stringsIn(entry.directories)].map(asDirectory),
      isGrouped:
        typeof entry['multi-ecosystem-group'] === 'string' ||
        groups.some((group) => isRecord(group) && group['applies-to'] !== 'security-updates'),
    },
  ];
}

const CONFIG_FILES = ['.github/dependabot.yml', '.github/dependabot.yaml'];

/** The entries of dependabot.yml, undefined without one, or what keeps it from being read. */
async function readEntries(repo: Repo): Promise<UpdateEntry[] | string | undefined> {
  const file = CONFIG_FILES.find((name) => repo.files.includes(name));
  if (file === undefined) return undefined;
  let config: unknown;
  try {
    config = parse((await repo.read(file)) ?? '');
  } catch (error) {
    return `${file} is not valid YAML: ${(error instanceof Error ? error.message : String(error)).split('\n')[0]}`;
  }
  if (!isRecord(config) || !Array.isArray(config.updates)) return `${file} has no \`updates\` list`;
  return config.updates.flatMap(readEntry);
}

/** Dependabot's globs: `*` stays inside one folder, `**\/` stands for any number of them, none included. */
function matches(pattern: string, path: string): boolean {
  const source = pattern
    .replace(/[.+?^${}()|[\]\\]/g, '\\$&')
    .replace(/\*\*\/|\*+/g, (stars) => (stars === '**/' ? '(?:.*/)?' : stars.length > 1 ? '.*' : '[^/]*'));
  return new RegExp(`^${source}$`).test(path);
}

/** The folders npm or pnpm workspaces name; none in a repo of one package. */
export async function workspacePatterns(repo: Repo): Promise<string[]> {
  const declared = repo.packages.find(({ dir }) => dir === '')?.json.workspaces;
  const npm = stringsIn(Array.isArray(declared) ? declared : declared?.packages);
  let pnpm: string[] = [];
  try {
    const config: unknown = parse((await repo.read('pnpm-workspace.yaml')) ?? '');
    if (isRecord(config)) pnpm = stringsIn(config.packages);
  } catch {
    // pnpm itself refuses a file it can't read, long before this check.
  }
  return [...npm, ...pnpm].filter((pattern) => !pattern.startsWith('!')).map(asDirectory);
}

/** Every folder whose package.json installs something. The root's entry updates its workspaces too. */
export async function packageDirectories(repo: Repo): Promise<string[]> {
  const workspaces = await workspacePatterns(repo);
  return repo.packages
    .filter(({ json }) => Object.keys({ ...json.dependencies, ...json.devDependencies }).length > 0)
    .map(({ dir }) => asDirectory(dir))
    .filter((dir) => dir === '/' || !workspaces.some((pattern) => matches(pattern, dir)));
}

/** `/` stands for the workflows; every composite action has a folder of its own, which `/` doesn't reach. */
async function actionDirectories(repo: Repo): Promise<string[]> {
  const found: string[] = repo.files.some((file) => /^\.github\/workflows\/[^/]+\.ya?ml$/.test(file)) ? ['/'] : [];
  for (const file of repo.files.filter((name) => /(^|\/)action\.ya?ml$/.test(name))) {
    if (/^\s*using:\s*["']?composite\b/m.test((await repo.read(file)) ?? '')) found.push(asDirectory(folderOf(file)));
  }
  return [...new Set(found)];
}

/** The ecosystems this check knows the folders of. pnpm and Yarn repos use `npm` as well. */
const KINDS = [
  { name: 'npm', ecosystems: ['npm', 'bun'], directories: packageDirectories },
  { name: 'github-actions', ecosystems: ['github-actions'], directories: actionDirectories },
];

/** Whether an entry reaches every package folder and every composite action. */
export async function checkCoverage(repo: Repo): Promise<DependabotVerdict> {
  const entries = await readEntries(repo);
  if (entries === undefined) return undefined;
  if (typeof entries === 'string') return { passed: false, detail: entries };
  const missed: string[] = [];
  let anyDirectory = false;
  for (const kind of KINDS) {
    const directories = await kind.directories(repo);
    anyDirectory ||= directories.length > 0;
    const patterns = entries.filter(({ ecosystem }) => kind.ecosystems.includes(ecosystem)).flatMap((entry) => entry.directories);
    const uncovered = directories.filter((dir) => !patterns.some((pattern) => matches(pattern, dir)));
    if (uncovered.length > 0) missed.push(`${kind.name}: ${uncovered.join(', ')}`);
  }
  if (!anyDirectory) return undefined;
  return missed.length === 0 ? { passed: true } : { passed: false, detail: `no entry updates ${missed.join('; ')}` };
}

/** Whether version updates come in groups instead of one pull request for each package. */
export async function checkGroups(repo: Repo): Promise<DependabotVerdict> {
  const entries = await readEntries(repo);
  if (entries === undefined) return undefined;
  if (typeof entries === 'string') return { passed: false, detail: entries };
  const known = entries.filter(({ ecosystem }) => KINDS.some(({ ecosystems }) => ecosystems.includes(ecosystem)));
  if (known.length === 0) return undefined;
  const ungrouped = known.filter(({ isGrouped }) => !isGrouped);
  if (ungrouped.length === 0) return { passed: true };
  const named = ungrouped.map(({ ecosystem, directories }) => `${ecosystem} for ${directories.join(', ')}`);
  return { passed: false, detail: `no group takes version updates: ${named.join('; ')}` };
}
