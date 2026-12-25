import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describeError } from './redact.js';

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

/** Why there is no new snapshot. The message is safe to print. */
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
      // Not the body, here or below: the one of a 401 or 403 can hold a part of the token.
      await response.body?.cancel();
      const tokenRejected = response.status === 401 || response.status === 403;
      throw new UnleashSyncError(`the Unleash API responded ${response.status} ${response.statusText}`.trimEnd(), tokenRejected);
    }
    const body = await response.text();
    try {
      answer = JSON.parse(body);
    } catch {
      // The parser's own message quotes the text it stopped at.
      throw new UnleashSyncError('the Unleash API answered with something that is not JSON');
    }
  } catch (error) {
    if (error instanceof UnleashSyncError) throw error;
    throw new UnleashSyncError(describeError(error, [token]));
  }

  const payload = (typeof answer === 'object' && answer !== null ? answer : {}) as Record<string, unknown>;
  const { version = 2, features, segments, query } = payload;
  if (!Array.isArray(features)) {
    throw new UnleashSyncError(`the answer has no features array, only these keys: ${JSON.stringify(Object.keys(payload))}`);
  }

  mkdirSync(path.dirname(file), { recursive: true });
  const snapshot = { version, features, ...(segments ? { segments } : {}), ...(query ? { query } : {}) };
  writeFileSync(file, `${JSON.stringify(snapshot, null, 2)}\n`);
  return { features: features.length, segments: Array.isArray(segments) ? segments.length : 0 };
}
