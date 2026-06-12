/**
 * Throws when `condition` is falsy; narrows the type when it is truthy.
 *
 * Use for "this can never happen" assumptions so they fail loudly instead of
 * surfacing as undefined-behaviour three calls later.
 */
export function invariant(condition: unknown, message: string): asserts condition {
  if (!condition) {
    throw new Error(`Invariant violation: ${message}`);
  }
}
