#!/usr/bin/env node
import { UsageError } from './usage.js';

const USAGE = `monkilabs-basemap <command>

  cut <folder>        cut an area out of Protomaps' build of OpenStreetMap
  assets <folder>     download the fonts and icons the basemap draws with
  upload <path> <key> put a file or a folder in an R2 bucket
  check <url>         read an extract the way the app does

  monkilabs-basemap <command> --help says what each one takes.`;

const COMMANDS: Record<string, () => Promise<{ usage: string; run: (args: string[]) => Promise<void> }>> = {
  cut: () => import('./cut.js'),
  assets: () => import('./assets.js'),
  upload: () => import('./upload.js'),
  check: () => import('./check.js'),
};

async function main([name, ...args]: string[]): Promise<void> {
  if (!name || name === '--help' || name === '-h') {
    console.log(USAGE);
    return;
  }
  const load = COMMANDS[name];
  if (!load) throw new UsageError(`no command "${name}"\n\n${USAGE}`);
  const { usage, run } = await load();
  if (args.includes('--help') || args.includes('-h')) {
    console.log(usage);
    return;
  }
  try {
    await run(args);
  } catch (error) {
    // What parseArgs throws for an option it does not know.
    if (error instanceof TypeError && 'code' in error && String(error.code).startsWith('ERR_PARSE_ARGS')) throw new UsageError(`${error.message}\n\n${usage}`);
    throw error;
  }
}

main(process.argv.slice(2)).catch((error: unknown) => {
  const { message, cause } = error instanceof Error ? error : new Error(String(error));
  // A request that failed says only "fetch failed" itself.
  console.error(`monkilabs-basemap: ${message}${cause instanceof Error ? `: ${cause.message}` : ''}`);
  process.exitCode = error instanceof UsageError ? 2 : 1;
});
