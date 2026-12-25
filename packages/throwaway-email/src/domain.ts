/** The longest address SMTP can carry (RFC 5321). It also bounds the work on hostile input. */
const LONGEST_ADDRESS = 254;
/** No space, no invisible character, and none that starts a name, a comment or a second address. */
const LOCAL_PART = /^[^\s\p{C}<>()[\],;:"\\]+$/u;
/** Letters, digits, hyphens and dots, the full stops of East Asian keyboards included. */
const DOMAIN = /^[\p{L}\p{M}\p{N}.\u3002\uff0e\uff61-]+$/u;
const LABEL = /^[a-z0-9-]{1,63}$/;

/**
 * The domain of one plain address such as `jo@example.com`, lower-cased and in
 * the ASCII form that DNS and the list use, or null for anything else.
 *
 * Strict on purpose. A mail service also delivers to `Jo <jo@example.com>`,
 * `jo@(work)example.com` or `jo@example。com`, and each has its own idea of what
 * else it accepts. A reader that guesses along misses one of them, and the
 * domain on the list gets through. Null says: do not use this address.
 */
export function emailDomain(email: string): string | null {
  const address = email.trim();
  if (address.length > LONGEST_ADDRESS) return null;
  const [local = '', written = '', ...more] = address.split('@');
  if (more.length > 0 || !LOCAL_PART.test(local) || !DOMAIN.test(written)) return null;
  const domain = toAscii(written).replace(/\.$/, '');
  const labels = domain.split('.');
  // An IP address has dots and is no domain. `URL` makes one of a lone number, too.
  if (labels.length < 2 || /^\d+$/.test(labels.at(-1) ?? '')) return null;
  return labels.every((label) => LABEL.test(label)) ? domain : null;
}

/** `bücher.example` is `xn--bcher-kva.example` to DNS and on the list. Empty when it has no such form. */
function toAscii(domain: string): string {
  if (/^[\w.-]+$/.test(domain)) return domain.toLowerCase();
  try {
    return new URL(`http://${domain}`).hostname;
  } catch {
    return '';
  }
}
