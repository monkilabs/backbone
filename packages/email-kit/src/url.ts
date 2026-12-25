const LINK = /^(?:https?:\/\/[^\s/?#]+(?:[/?#]|$)|(?:mailto|tel):\s*\S)/i;
const IMAGE = /^https?:\/\/[^\s/?#]+(?:[/?#]|$)/i;

/**
 * The address as a mail app can open it: a space in it is encoded, and one
 * around it, as an environment variable often has, is dropped.
 *
 * Throws where there is none. A mail app has no page to resolve a relative
 * address against, so `undefined/settings`, from a site address that is not
 * set, is refused too. `what` names the link in the error.
 */
export function address(value: unknown, what: string, kind: 'link' | 'image' = 'link'): string {
  const given = typeof value === 'string' ? value.trim() : '';
  if (!(kind === 'image' ? IMAGE : LINK).test(given)) {
    const starts = kind === 'image' ? 'https:// or http://' : 'https://, http://, mailto: or tel:';
    // Only its start: the rest may hold a token, and the message ends up in a log.
    throw new TypeError(`${what} has no address a mail app can open: ${start(String(value))}. It has to start with ${starts}, and its host has no space in it`);
  }
  // A space in a number is there to be read, not dialled.
  if (/^tel:/i.test(given)) return given.replace(/\s+/g, '');
  return given.replace(/[\s\u0000-\u001f\u007f-\u009f]/g, (character) => encodeURIComponent(character));
}

/** The start of a text, to find it by in an error, without all of what may be secret in it. */
export const start = (text: string): string => JSON.stringify(text.length > 20 ? `${text.slice(0, 20)}…` : text);
