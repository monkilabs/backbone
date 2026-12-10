/**
 * `nx affected` with a guard for dependency changes; the rules are in
 * nx-scope.ts. CI and the pre-push hook call this instead of `nx affected`.
 *
 *   npx tsx scripts/nx-affected.ts --scope-only [--base=<ref>] [--head=<ref>]
 *     Prints one line, "<all|affected> <reason>".
 *
 *   npx tsx scripts/nx-affected.ts --target=<t> [--base=<ref>] [--head=<ref>] [nx options]
 *     Runs `nx affected` with these options, or `nx run-many --all` without
 *     the base and head when the scope is all. AFFECTED_SCOPE (all|affected),
 *     when set, is the scope: CI decides it once per job.
 *
 * base defaults to NX_BASE, else origin/main, and head to NX_HEAD, else HEAD;
 * give them as `--base=<ref>` and `--head=<ref>`.
 *
 * Run from the workspace root. No top-level await and no import.meta: tsx
 * runs this as CommonJS in a workspace whose package.json is not a module.
 */
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import { nxArgv, nxScope, parseRefs, type Scope } from './nx-scope';

async function main(args: readonly string[]): Promise<number> {
  const { base, head } = parseRefs(args);

  if (args.includes('--scope-only')) {
    const { scope, reason } = await nxScope(base, head);
    console.log(`${scope} ${reason}`);
    return 0;
  }

  let scope: Scope;
  const preset = process.env['AFFECTED_SCOPE'];
  if (preset === 'all' || preset === 'affected') {
    scope = preset;
    console.error(`Nx scope: ${scope} (AFFECTED_SCOPE)`);
  } else if (preset) {
    console.error(`AFFECTED_SCOPE is "${preset}"; it must be all or affected.`);
    return 2;
  } else {
    const decision = await nxScope(base, head);
    scope = decision.scope;
    console.error(`Nx scope: ${scope}, ${decision.reason}`);
  }

  const nx = createRequire(path.join(process.cwd(), 'package.json')).resolve('nx/bin/nx.js');
  const result = spawnSync(process.execPath, [nx, ...nxArgv(scope, args)], { stdio: 'inherit' });
  if (result.error) throw result.error;
  return result.status ?? 1;
}

main(process.argv.slice(2)).then(
  (code) => process.exit(code),
  (error: unknown) => {
    console.error(error);
    process.exit(1);
  },
);
