import { existsSync, mkdirSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { reasonOf, reasonOfStatus, reasonOfWrite } from './reason.js';

/** For a flag server that is only slow. A build has more time than a page. */
const TIMEOUT_MS = 15_000;

export interface SyncUnleashFlagsOptions {
  /** Where the snapshot goes. Its directory is made when it is not there. */
  file: string;
  /** The server API, such as `https://flags.example.com/api`. */
  url: string | undefined;
  /** A token that reads definitions, in Unleash a client (backend) token. */
  token: string | undefined;
  /** The name Unleash lists this fetch under, apart from the app's own. */
  appName?: string | undefined;
}

/**
 * Why there is no new snapshot. It is safe to print: the message is this
 * package's own, and the error behind it is not in `cause`, since fetch quotes
 * tokens and addresses.
 */
export class UnleashSyncError extends Error {
  override name = 'UnleashSyncError';
  constructor(
    message: string,
    /** The server refused the token. Someone has to replace it; trying again does not help. */
    readonly tokenRejected = false,
  ) {
    super(message);
  }
}

/**
 * Writes the flag definitions to a file, for `createGetDefinitions` to fall
 * back on. Without a full answer it does not touch the file: flags from the
 * last build are better than none.
 */
export async function syncUnleashFlags({
  file,
  url,
  token,
  appName = 'bootstrap-sync',
}: SyncUnleashFlagsOptions): Promise<{ features: number; segments: number }> {
  if (!url || !token) throw new UnleashSyncError('UNLEASH_SERVER_API_URL and UNLEASH_SERVER_API_TOKEN must be set');

  let answer: unknown;
  try {
    const response = await fetch(`${url.replace(/\/+$/, '')}/client/features`, {
      headers: {
        // The bare token. Unleash knows no `Bearer` scheme here.
        Authorization: token,
        'Content-Type': 'application/json',
        'UNLEASH-APPNAME': appName,
        'UNLEASH-INSTANCEID': 'bootstrap-sync',
      },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) {
      await response.body?.cancel();
      const tokenRejected = response.status === 401 || response.status === 403;
      throw new UnleashSyncError(`the Unleash API responded ${reasonOfStatus(response.status)}`, tokenRejected);
    }
    answer = await response.json();
  } catch (error) {
    if (error instanceof UnleashSyncError) throw error;
    throw new UnleashSyncError(reasonOf(error, { url, token, appName }));
  }

  const payload = (typeof answer === 'object' && answer !== null ? answer : {}) as Record<string, unknown>;
  const { version = 2, features, segments, query } = payload;
  if (!Array.isArray(features)) {
    throw new UnleashSyncError('the answer has no features array; check that the address is the one of the server API, which ends in /api');
  }

  const snapshot = { version, features, ...(segments ? { segments } : {}), ...(query ? { query } : {}) };
  replaceFile(file, `${JSON.stringify(snapshot, null, 2)}\n`);
  return { features: features.length, segments: Array.isArray(segments) ? segments.length : 0 };
}

/**
 * Writes next to the file, then renames. A write that stops halfway, on a full
 * disk or a killed job, must not leave half a snapshot in the old one's place:
 * the build fails on that.
 */
function replaceFile(file: string, content: string): void {
  let temporary: string | undefined;
  try {
    mkdirSync(path.dirname(file), { recursive: true });
    // A rename would put a file in the place of a link, and leave what it points to old.
    const target = existsSync(file) ? realpathSync(file) : file;
    // In the same directory, since a rename does not cross file systems.
    temporary = `${target}.${process.pid}.tmp`;
    writeFileSync(temporary, content);
    renameSync(temporary, target);
  } catch (error) {
    try {
      if (temporary) rmSync(temporary, { force: true });
    } catch {
      // What went wrong first is what to report.
    }
    throw new UnleashSyncError(reasonOfWrite(error));
  }
}
