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
