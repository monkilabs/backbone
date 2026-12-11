/**
 * Random codes: the sign-in, password-reset and password-change codes, in
 * place of the deprecated `oslo`. Web Crypto's `crypto.getRandomValues`, which
 * the Convex runtime, Node actions and browsers all have: the call `oslo` made.
 */

/** The ten digits: the codes a user types back from an email. */
export const DIGIT_ALPHABET = '0123456789';

/** One byte chooses among at most this many characters. */
const BYTE_VALUES = 256;

/** The most bytes one `getRandomValues` call may fill (Web Crypto's quota). */
const MAX_BYTES_PER_CALL = 65_536;

/**
 * `length` characters, each drawn on its own and uniformly from `alphabet` by
 * the platform's cryptographic random generator.
 *
 * Each random byte below the largest multiple of the alphabet's size that fits
 * in a byte picks the character `byte % size`; a byte at or above that limit
 * is thrown away and another drawn. Taking every byte `% size` would favour the
 * first `256 % size` characters: for 36 characters, four of them by an eighth.
 *
 * The alphabet is read as Unicode characters (code points), so a character
 * outside the BMP is never split in half.
 *
 * Call it inside a function handler, never at module load. Convex's runtime
 * draws import-time randomness from a seed stored with the deployment and kept
 * across pushes, so a code made at module load would be the same on every load.
 *
 * @throws RangeError when `length` is not a whole number of at least 1, when
 *   the alphabet has fewer than 2 or more than 256 characters, or when it
 *   repeats a character (which would then come up twice as often).
 */
export function randomString(length: number, alphabet: string): string {
  if (!Number.isSafeInteger(length) || length < 1) {
    throw new RangeError(`randomString: length must be a whole number of at least 1, got ${length}`);
  }
  const characters = Array.from(alphabet);
  if (characters.length < 2 || characters.length > BYTE_VALUES) {
    throw new RangeError(`randomString: the alphabet must have 2 to ${BYTE_VALUES} characters, got ${characters.length}`);
  }
  const seen = new Set<string>();
  for (const character of characters) {
    if (seen.has(character)) {
      throw new RangeError(`randomString: the alphabet repeats "${character}", which would make it twice as likely as the others`);
    }
    seen.add(character);
  }

  const size = characters.length;
  const limit = BYTE_VALUES - (BYTE_VALUES % size);
  const result: string[] = [];
  while (result.length < length) {
    // Never more bytes than characters still missing, so the loop cannot overshoot.
    const bytes = crypto.getRandomValues(new Uint8Array(Math.min(length - result.length, MAX_BYTES_PER_CALL)));
    for (const byte of bytes) {
      if (byte < limit) result.push(characters[byte % size]!);
    }
  }
  return result.join('');
}
