/**
 * Throws unless a link or an image in an email can use this address. A mail
 * client has no page to resolve a relative address against, so
 * `undefined/settings`, from a site address that is not set, is refused too.
 */
export function requireUrl(value: unknown): asserts value is string {
  if (typeof value === 'string' && /^(?:https?:\/\/[^\s/?#]|mailto:[^\s]|tel:[^\s])\S*$/i.test(value)) return;
  // Only its start: the rest may hold a token, and the message ends up in a log.
  throw new TypeError(`Not an address for an email: ${JSON.stringify(String(value).slice(0, 20))}… Use http, https, mailto or tel, in full`);
}
