import { spawnSync, type SpawnSyncReturns } from 'node:child_process';

/** Runs a command in a directory with the terminal attached. Injected in tests. */
export type Runner = (command: string, args: string[], cwd: string) => Pick<SpawnSyncReturns<Buffer>, 'status' | 'error'>;

const run: Runner = (command, args, cwd) =>
  spawnSync(command, args, { cwd, stdio: 'inherit', shell: process.platform === 'win32' });

/**
 * `--setup-db`: installs the new project's packages and runs its
 * `npm run db:setup` (templates/backend/convex-scripts/db-setup.mjs), so a
 * scaffold ends with a local backend that people can sign in to. The one
 * step of the CLI that goes to the network, and only when asked.
 */
export function setupDatabase(projectDir: string, admin: string | undefined, runner: Runner = run): void {
  const steps: [string, string[]][] = [
    ['npm', ['install']],
    ['npm', ['run', 'db:setup', ...(admin ? ['--', '--admin', admin] : [])]],
  ];
  for (const [command, args] of steps) {
    const result = runner(command, args, projectDir);
    if (result.error) throw result.error;
    if (result.status !== 0) {
      throw new Error(`\`${command} ${args.join(' ')}\` failed in ${projectDir} (exit ${result.status}). The project is scaffolded; run it there again once fixed.`);
    }
  }
}
