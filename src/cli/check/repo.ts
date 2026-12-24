import { readFile, readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';

export async function exists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

export async function readIfExists(path: string): Promise<string | undefined> {
  try {
    return await readFile(path, 'utf8');
  } catch {
    return undefined;
  }
}

export interface PackageJson {
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  engines?: Record<string, string>;
  workspaces?: string[] | { packages?: string[] };
}

export interface PackageFile {
  /** Its folder, relative to the repo with forward slashes; '' is the root. */
  dir: string;
  json: PackageJson;
}

/** What the checks read of a repo. The walk happens once, however many checks ask. */
export interface Repo {
  /** Every file that could be a source file, relative with forward slashes, in alphabetical order. */
  files: string[];
  /** Every package.json that parses, the root's first. */
  packages: PackageFile[];
  read(file: string): Promise<string | undefined>;
}

/** Installed, built or made for tests: what is in there says nothing about the repo itself. */
const SKIPPED_DIRS = new Set(['node_modules', 'dist', 'build', 'out', 'coverage', 'storybook-static', 'fixtures', '__fixtures__']);

/** Tools keep caches, copies and whole worktrees in hidden folders. Only `.github` holds what a check reads. */
const isSkipped = (name: string): boolean => SKIPPED_DIRS.has(name) || (name.startsWith('.') && name !== '.github');

async function filesUnder(root: string, rel = ''): Promise<string[]> {
  const entries = await readdir(join(root, rel), { withFileTypes: true }).catch(() => []);
  const found: string[] = [];
  for (const entry of entries) {
    const child = rel === '' ? entry.name : `${rel}/${entry.name}`;
    if (entry.isFile()) found.push(child);
    else if (entry.isDirectory() && !isSkipped(entry.name)) found.push(...(await filesUnder(root, child)));
  }
  return found;
}

/** The folder a file is in; '' for the root. */
export const folderOf = (file: string): string => file.slice(0, Math.max(0, file.lastIndexOf('/')));

export async function readRepo(dir: string): Promise<Repo> {
  const files = (await filesUnder(dir)).sort();
  const read = (file: string): Promise<string | undefined> => readIfExists(join(dir, file));

  const packages: PackageFile[] = [];
  for (const file of files.filter((name) => name === 'package.json' || name.endsWith('/package.json'))) {
    try {
      const json: unknown = JSON.parse((await read(file)) ?? '');
      if (json !== null && typeof json === 'object') packages.push({ dir: folderOf(file), json });
    } catch {
      // The package-json check reports a root that doesn't parse; any other one npm reports itself.
    }
  }
  packages.sort((a, b) => Number(a.dir !== '') - Number(b.dir !== ''));
  return { files, packages, read };
}

/** Every package a package.json installs, with the range it asks for. */
export const installedBy = ({ json }: PackageFile): Record<string, string> => ({ ...json.devDependencies, ...json.dependencies });
