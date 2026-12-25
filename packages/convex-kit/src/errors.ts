/**
 * What an error thrown on purpose carries: `new ConvexError({ code: 'Taken' })`.
 * Convex hides the message of any other error from clients in production, so a
 * refusal a client must tell apart needs a code. The message is for logs.
 */
export type CodedErrorData = { code: string; message?: string };

const dataOf = (error: unknown): unknown => (error as { data?: unknown } | null | undefined)?.data;

/**
 * The code a refusal carries, or null for any other failure. Branch on this and
 * translate from it, never on or from the message. It reads `data`, not the
 * class, so it also holds when a bundle has a second copy of `convex`.
 */
export function errorCode(error: unknown): string | null {
  const data = dataOf(error);
  const code = typeof data === 'object' && data !== null ? (data as { code?: unknown }).code : undefined;
  return typeof code === 'string' ? code : null;
}

/**
 * What went wrong, for a log or an admin page: the refusal's own sentence, else
 * its code, else the error's message. (A `ConvexError`'s `message` is its data
 * as JSON, behind Convex's request details in a browser.) Not for a user: what
 * they read is translated from the code.
 */
export function errorText(error: unknown): string {
  const data = dataOf(error);
  if (typeof data === 'string' && data !== '') return data;
  const code = errorCode(error);
  if (code === null) return error instanceof Error ? error.message : String(error);
  const { message } = data as { message?: unknown };
  return typeof message === 'string' && message !== '' ? message : code;
}
