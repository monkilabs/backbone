/**
 * What a flag server's credentials look like: a `token=` in a URL, a Bearer
 * header, a personal access key, and the `<project>:<environment>.<hash>` that
 * goes out as the bare Authorization header (`*` for every project, `[]` for a
 * list of them).
 */
const CREDENTIALS: [RegExp, string][] = [
  [/(token|api[_-]?key|authorization)=[^\s&'"]+/gi, '$1=[REDACTED]'],
  [/Bearer\s+\S+/gi, 'Bearer [REDACTED]'],
  [/tgpak_\S+/gi, 'tgpak_[REDACTED]'],
  [/(?:\[\]|[\w*.~-]+):[\w.~-]+\.[a-f0-9]{16,}/gi, '[REDACTED]'],
];

/**
 * An error as one line for a log: its name and message, without credentials.
 *
 * Not `String(error)` or the error itself: some fetch wrappers put the request
 * in there. `secrets` are the values known to be secret, whatever they look
 * like: fetch quotes the whole header when a token has a line break in it.
 */
export function describeError(error: unknown, secrets: readonly (string | undefined)[] = []): string {
  if (!(error instanceof Error)) return 'unknown';
  let message = error.message;
  for (const secret of secrets) if (secret) message = message.replaceAll(secret, '[REDACTED]');
  for (const [pattern, replacement] of CREDENTIALS) message = message.replace(pattern, replacement);
  // fetch says "fetch failed" for everything, and why only in the cause.
  const code = (error.cause as { code?: unknown } | null | undefined)?.code;
  return `${error.name}: ${message}${typeof code === 'string' ? ` (${code})` : ''}`;
}
