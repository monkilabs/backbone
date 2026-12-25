import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

/**
 * `require` as a file in the working directory's root would call it. The Nx to
 * ask is the workspace's own: a plain import starts from this file, and in a
 * strict node_modules, or through a linked copy of this package, it finds no
 * Nx or another one.
 */
export function workspaceRequire(): NodeJS.Require {
  return createRequire(path.join(process.cwd(), 'package.json'));
}

/** What a reader should run to have `tool` write its files: the package.json script that calls it, whatever it is named. */
export function commandFor(tool: string): string {
  const scripts: Record<string, string> = existsSync('package.json') ? (JSON.parse(readFileSync('package.json', 'utf8')).scripts ?? {}) : {};
  const script = Object.entries(scripts).find(([, run]) => new RegExp(`(^|\\s)${tool}(\\s|$)`).test(run) && !run.includes('--check'));
  return script ? `npm run ${script[0]}` : tool;
}
