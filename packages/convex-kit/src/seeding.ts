import { ConvexError } from 'convex/values';
import type { CodedErrorData } from './errors.js';

const LOOPBACK_HOSTS = ['127.0.0.1', 'localhost', '[::1]'];

/**
 * Whether `address` is an http(s) address on this machine. For `CONVEX_CLOUD_URL`,
 * which Convex sets on every deployment, that means a local backend. Unset, not a
 * URL or elsewhere is a no.
 *
 * Never enough alone for anything that writes or reroutes: a self-hosted backend
 * started without `CONVEX_CLOUD_ORIGIN` reports a loopback address too.
 */
export function isLoopbackUrl(address: string | undefined): boolean {
  if (!address) return false;
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    return false;
  }
  return LOOPBACK_HOSTS.includes(url.hostname) && (url.protocol === 'http:' || url.protocol === 'https:');
}

export type SeedingGuard = {
  /** The variable that switches seeding on, for the refusal: `SEED_ALLOWED`. */
  flagName: string;
  /** Its value. Only "true" switches it on. */
  flag: string | undefined;
  /** `process.env.CONVEX_CLOUD_URL`. */
  deploymentUrl: string | undefined;
};

/**
 * Refuses unless the flag is "true" and the deployment is on this machine. Both,
 * because neither is enough alone: the flag is one `convex env set` away on any
 * deployment, and see `isLoopbackUrl` for the address. A seed is an internal
 * function, so this is against its owner's mistake: the wrong deployment.
 */
export function assertSeedingAllowed({ flagName, flag, deploymentUrl }: SeedingGuard): void {
  const reason =
    flag !== 'true' ? `${flagName} is not "true"`
    : !isLoopbackUrl(deploymentUrl) ? `this deployment is ${deploymentUrl ? `at ${deploymentUrl}` : 'unknown: CONVEX_CLOUD_URL is unset'}`
    : null;
  if (reason === null) return;
  throw new ConvexError<CodedErrorData>({ code: 'SeedingNotAllowed', message: `Seeding is for a local backend: ${reason}` });
}
