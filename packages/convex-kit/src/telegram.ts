/**
 * The text of an alert for the team, as Telegram takes it with `parse_mode: 'HTML'`.
 * Everything comes in as plain text and is escaped here: one unescaped `<` in an
 * error message, and Telegram refuses the alert about it.
 */

/** Telegram refuses a longer message, counted without the markup. */
const MAX_LENGTH = 4096;

// The part before the @ may be quoted, and then have spaces in it. In a URL the @
// is `%40`, or `%2540` where one URL is inside another. The lengths are what an
// address may have: without them the search takes the square of a long text's length.
const ADDRESS = /(?:"(?:\\"|[^"\r\n]){1,64}"|[^\s@<>"'`,;:()]{1,64})(?:@|%(?:25){0,3}40)[^\s@<>"'`,;:()%]{1,190}\.\p{L}[^\s@<>"'`,;:()%]{1,62}/gu;

export type Alert = {
  /** One line, set in bold. */
  headline: string;
  /** Which app and deployment it is about: the same alert comes from each. */
  source: string;
  /** One line each. */
  details?: readonly string[];
};

export const escapeHtml = (text: string): string => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/**
 * `text` without email addresses, the ones in a URL included. A chat service that is no processor of the
 * users' data must not be told who they are, and an error message can quote an
 * address: a mail provider's names the recipient. Name an account by a pseudonym.
 */
export const withoutAddresses = (text: string): string => text.replace(ADDRESS, '<address>');

/** The alert as HTML for Telegram, cut to the length it takes, and whole as plain text for an email or a log. Neither has an email address in it. */
export function layOutAlert({ headline, source, details = [] }: Alert): { html: string; text: string } {
  const text = withoutAddresses([headline, source, ...details].join('\n'));
  // Cut before it is escaped, so no tag and no escaped character is cut in two, and not between the halves of an emoji.
  const shown = text.length <= MAX_LENGTH ? text : `${text.slice(0, MAX_LENGTH - 1).replace(/[\uD800-\uDBFF]$/, '')}…`;
  const [first = '', ...rest] = shown.split('\n').map(escapeHtml);
  return { html: [`<b>${first}</b>`, ...rest].join('\n'), text };
}
