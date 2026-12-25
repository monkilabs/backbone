#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { UNKNOWN } from './reason.js';
import { syncUnleashFlags, UnleashSyncError } from './sync.js';

const USAGE = `Usage: sync-unleash-flags <file>

Writes the flag definitions of an Unleash server to <file>, the snapshot an app
falls back on when it cannot reach that server.

Environment:
  UNLEASH_SERVER_API_URL    the server API, such as https://flags.example.com/api
  UNLEASH_SERVER_API_TOKEN  a token that reads definitions
  UNLEASH_APP_NAME          the name Unleash lists this fetch under (bootstrap-sync)

Exits 1 when there is no new snapshot. A file from before is left as it was.`;

/** Puts it on the summary page of a GitHub Actions run, where a step that may fail still gets seen. */
function annotate(level: 'error' | 'warning', title: string, message: string): void {
  if (process.env.GITHUB_ACTIONS) console.log(`::${level} title=${title}::${message}`);
}

function readFileArgument(): string | null {
  const { positionals, values } = parseArgs({ allowPositionals: true, options: { help: { type: 'boolean', short: 'h' } } });
  if (values.help) return null;
  const [file, ...more] = positionals;
  if (!file || more.length > 0) throw new Error();
  return file;
}

async function main(): Promise<void> {
  let file: string | null;
  try {
    file = readFileArgument();
  } catch {
    // Without the arguments, which parseArgs quotes. One can be a token that is in the wrong place.
    console.error(`Name one file to write the snapshot to, and no option.\n\n${USAGE}`);
    process.exitCode = 2;
    return;
  }
  if (file === null) {
    console.log(USAGE);
    return;
  }

  try {
    const { features, segments } = await syncUnleashFlags({
      file,
      url: process.env.UNLEASH_SERVER_API_URL,
      token: process.env.UNLEASH_SERVER_API_TOKEN,
      appName: process.env.UNLEASH_APP_NAME || undefined,
    });
    console.log(`Wrote ${features} feature definition(s)${segments ? ` and ${segments} segment(s)` : ''}.`);
    if (features === 0) {
      const warning = 'The flag server has no features for this token. If it should have some, check that the token is for the right project and environment.';
      console.error(warning);
      annotate('warning', 'The Unleash flag snapshot is empty', warning);
    }
  } catch (error) {
    const reason = error instanceof UnleashSyncError ? error.message : UNKNOWN;
    console.error(`Unleash flag sync failed: ${reason}`);
    if (error instanceof UnleashSyncError && error.tokenRejected) {
      annotate(
        'error',
        'Unleash token rejected',
        `${reason}. Flag changes no longer reach the snapshot. Make a new token for this environment in Unleash and put it in UNLEASH_SERVER_API_TOKEN.`,
      );
    } else {
      annotate('warning', 'Unleash flag sync failed', `${reason}. This build has no new flag snapshot.`);
    }
    process.exitCode = 1;
  }
}

void main();
