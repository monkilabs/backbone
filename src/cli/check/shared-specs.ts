import { createRequire } from 'node:module';
import type { Repo } from './repo.js';

/** This package's own package.json: the one place that lists the shared specs, as exports. */
const own = createRequire(import.meta.url)('../../../package.json') as { version: string; exports: Record<string, unknown> };

export const BACKBONE_VERSION = own.version;

const EXPORT_PREFIX = './specs/';

/** The names of the specs this package shares, such as `rate-limit`. */
export const SHARED_SPECS: readonly string[] = Object.keys(own.exports)
  .filter((key) => key.startsWith(EXPORT_PREFIX))
  .map((key) => key.slice(EXPORT_PREFIX.length))
  .sort();

export interface SharedSpecUse {
  name: string;
  /** The test files that import it; none when the repo doesn't run it. */
  files: string[];
}

const isTestFile = (file: string): boolean => /\.(test|spec)\.[cm]?[jt]sx?$/.test(file) || /(^|\/)__tests__\/.+\.[cm]?[jt]sx?$/.test(file);

/** An import that loads the cases, wherever its statement began; not one in a comment. */
const IMPORT = /^(?!\s*(?:\/\/|\*)).*?\b(?:from|import|require)\s*\(?\s*["']@monkilabs\/backbone\/specs\/([\w-]+)["']/gm;
/** `import type` is gone once the test runs, so it proves nothing. */
const TYPE_IMPORT = /\bimport\s+type\s[^'"]*["'][^'"]*["']/g;

/** Which shared specs the repo runs its own code against. Whether they pass, its own test run says. */
export async function findSharedSpecs(repo: Repo): Promise<SharedSpecUse[]> {
  const uses = new Map<string, string[]>(SHARED_SPECS.map((name) => [name, []]));
  for (const file of repo.files.filter(isTestFile)) {
    const imported = new Set([...((await repo.read(file)) ?? '').replace(TYPE_IMPORT, '').matchAll(IMPORT)].map((match) => match[1]!));
    for (const name of imported) uses.get(name)?.push(file);
  }
  return [...uses].map(([name, files]) => ({ name, files }));
}
