/**
 * Compares two strings in a time that says nothing about how much of them
 * matched, for a signature or a digest somebody else supplied. The lengths may
 * be told apart, so compare digests, not secrets of different lengths.
 */
export function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let difference = 0;
  for (let i = 0; i < a.length; i++) difference |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return difference === 0;
}

/**
 * Settles as `work` does, but no sooner than `ms` from now, when it throws as
 * well: a password reset that answers an unknown address faster than a known one
 * tells who has an account. Choose an `ms` that the slowest path stays under, or
 * that path still shows. For actions: Convex has no timers in queries and mutations.
 */
export async function noSoonerThan<T>(ms: number, work: () => T | Promise<T>): Promise<T> {
  const started = (async () => work())();
  await Promise.allSettled([started, new Promise<void>((resolve) => setTimeout(resolve, ms))]);
  return started;
}
