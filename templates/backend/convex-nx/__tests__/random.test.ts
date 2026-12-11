import { DIGIT_ALPHABET, randomString } from '../random';

afterEach(() => jest.restoreAllMocks());

/** 36 characters: taking each byte `% 36` would favour four of them. */
const CAPITALS_AND_DIGITS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';

/** 256 distinct characters, from U+0100 on (all in the BMP). */
const ALPHABET_256 = Array.from({ length: 256 }, (_, i) => String.fromCharCode(0x100 + i)).join('');

/**
 * Feeds `crypto.getRandomValues` the given bytes, in order, and records how
 * many each call asked for. Running out of bytes fails the test.
 */
function stubRandomBytes(bytes: readonly number[]): { requested: number[] } {
  const queue = [...bytes];
  const requested: number[] = [];
  jest.spyOn(crypto, 'getRandomValues').mockImplementation((array) => {
    if (!(array instanceof Uint8Array)) throw new Error('randomString should ask for a Uint8Array');
    requested.push(array.length);
    if (queue.length < array.length) throw new Error(`the stub has ${queue.length} bytes left, asked for ${array.length}`);
    array.set(queue.splice(0, array.length));
    return array;
  });
  return { requested };
}

describe('DIGIT_ALPHABET', () => {
  it("is oslo's alphabet('0-9'), character for character", () => {
    expect(DIGIT_ALPHABET).toBe('0123456789');
  });
});

describe('randomString', () => {
  it.each([
    ['sign-in, reset and password-change codes', 8, DIGIT_ALPHABET],
    ['one character', 1, DIGIT_ALPHABET],
    ['two characters to choose from', 64, 'ab'],
    ['256 characters to choose from', 64, ALPHABET_256],
  ])('%s: the asked length, from the alphabet only', (_use, length, alphabet) => {
    for (let run = 0; run < 50; run += 1) {
      const value = randomString(length, alphabet);
      expect(Array.from(value)).toHaveLength(length);
      for (const character of value) expect(alphabet).toContain(character);
    }
  });

  it('gives a new 8-digit code on each call', () => {
    // 990 of 1,000, not 999: 10^8 codes expect 0.005 repeated pairs in 1,000
    // draws, so two repeats would come once in about 80,000 runs, and eleven
    // never. A constant or a cached value gives 1 distinct.
    const values = Array.from({ length: 1_000 }, () => randomString(8, DIGIT_ALPHABET));

    expect(new Set(values).size).toBeGreaterThanOrEqual(990);
  });

  it('throws where there is no Web Crypto, and never falls back to Math.random', () => {
    const webCrypto = Object.getOwnPropertyDescriptor(globalThis, 'crypto');
    if (!webCrypto) throw new Error('expected crypto to be an own property of globalThis');
    const mathRandom = jest.spyOn(Math, 'random');
    Object.defineProperty(globalThis, 'crypto', { configurable: true, value: undefined });
    try {
      expect(() => randomString(8, DIGIT_ALPHABET)).toThrow(TypeError);
      expect(mathRandom).not.toHaveBeenCalled();
    } finally {
      Object.defineProperty(globalThis, 'crypto', webCrypto);
    }
  });

  it('counts a character outside the BMP as one, and never splits it', () => {
    const value = randomString(40, '🐻🦊🦉');

    expect(Array.from(value)).toHaveLength(40);
    expect(value).toMatch(/^(🐻|🦊|🦉){40}$/u);
  });

  describe('refuses input that cannot give a uniform code, before drawing anything', () => {
    it.each([0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, Number.MAX_SAFE_INTEGER + 1])('length %p', (length) => {
      const draw = jest.spyOn(crypto, 'getRandomValues');

      expect(() => randomString(length, DIGIT_ALPHABET)).toThrow(RangeError);
      expect(() => randomString(length, DIGIT_ALPHABET)).toThrow(`randomString: length must be a whole number of at least 1, got ${length}`);
      expect(draw).not.toHaveBeenCalled();
    });

    it.each([
      ['no characters', '', 0],
      ['one character', '7', 1],
      ['one character outside the BMP', '🐻', 1],
      ['257 characters', `${ALPHABET_256}!`, 257],
    ])('an alphabet of %s', (_case, alphabet, size) => {
      const draw = jest.spyOn(crypto, 'getRandomValues');

      expect(() => randomString(8, alphabet)).toThrow(RangeError);
      expect(() => randomString(8, alphabet)).toThrow(`randomString: the alphabet must have 2 to 256 characters, got ${size}`);
      expect(draw).not.toHaveBeenCalled();
    });

    it.each([
      ['a repeated letter', 'ABCA', 'A'],
      ['a repeat right at the end of 256 characters', `${ALPHABET_256.slice(0, 255)}${ALPHABET_256[0]}`, ALPHABET_256[0]],
      ['a repeated character outside the BMP', '🐻🦊🐻', '🐻'],
    ])('an alphabet with %s', (_case, alphabet, repeated) => {
      const draw = jest.spyOn(crypto, 'getRandomValues');

      expect(() => randomString(8, alphabet)).toThrow(RangeError);
      expect(() => randomString(8, alphabet)).toThrow(`randomString: the alphabet repeats "${repeated}"`);
      expect(draw).not.toHaveBeenCalled();
    });
  });

  describe('with crypto.getRandomValues stubbed', () => {
    it('skips the bytes at or above the limit, maps the ones below to their character, and asks again only for what is missing', () => {
      // Ten digits: the limit is 250, the largest multiple of 10 in a byte.
      const { requested } = stubRandomBytes([250, 255, 0, 249, 9, /* again */ 10, 252, /* again */ 123]);

      expect(randomString(5, DIGIT_ALPHABET)).toBe('09903');
      expect(requested).toEqual([5, 2, 1]);
    });

    it.each([
      // [alphabet, its limit, the last character]
      ['capitals and digits (36)', CAPITALS_AND_DIGITS, 252, '9'],
      ['ten digits', DIGIT_ALPHABET, 250, '9'],
    ])('%s: the limit is skipped, the byte below it is the last character, and a byte of the size wraps to the first', (_name, alphabet, limit, last) => {
      const size = alphabet.length;
      stubRandomBytes([limit, limit - 1, 255, size, size - 1, 0]);

      expect(randomString(4, alphabet)).toBe(`${last}${alphabet[0]}${last}${alphabet[0]}`);
    });

    it('skips no byte when the alphabet has 256 characters, or 2', () => {
      stubRandomBytes([255, 0, 128]);
      expect(randomString(3, ALPHABET_256)).toBe(`${ALPHABET_256[255]}${ALPHABET_256[0]}${ALPHABET_256[128]}`);

      stubRandomBytes([255, 254, 1, 0]);
      expect(randomString(4, 'ab')).toBe('baba');
    });

    it('for every alphabet size from 2 to 256 and every byte: rejects exactly the bytes from the limit up, maps the rest to byte % size, and hits each character limit / size times', () => {
      for (let size = 2; size <= 256; size += 1) {
        const alphabet = ALPHABET_256.slice(0, size);
        // The largest multiple of the size that a byte can reach.
        const limit = Math.floor(256 / size) * size;
        const kept = Array.from({ length: limit }, (_, byte) => byte);
        const dropped = Array.from({ length: 256 - limit }, (_, i) => limit + i);
        // Every byte value once, the ones to drop first: asked for `limit`
        // characters, the helper must use all 256 bytes and no more.
        const { requested } = stubRandomBytes([...dropped, ...kept]);

        const value = randomString(limit, alphabet);

        const counts = new Map<string, number>();
        for (const character of value) counts.set(character, (counts.get(character) ?? 0) + 1);
        expect({ size, value, requested }).toEqual({
          size,
          value: kept.map((byte) => alphabet[byte % size]).join(''),
          requested: dropped.length > 0 ? [limit, dropped.length] : [limit],
        });
        expect({ size, counts: [...counts.values()] }).toEqual({ size, counts: new Array<number>(size).fill(limit / size) });
      }
    });

    it("never asks one call for more than Web Crypto's 65,536 bytes", () => {
      const { requested } = stubRandomBytes(new Array<number>(70_000).fill(7));

      expect(randomString(70_000, DIGIT_ALPHABET)).toBe('7'.repeat(70_000));
      expect(requested).toEqual([65_536, 70_000 - 65_536]);
    });
  });

  it('draws every character equally often, with real randomness', () => {
    // 36 characters, where taking a byte `% 36` would make four of them an
    // eighth more likely. 20,000 draws each: one standard deviation is about
    // 140, so ±1,000 is a 7σ bound that real randomness will not cross, and a
    // 12.5% bias (+2,500) cannot stay inside it.
    const perCharacter = 20_000;
    const value = randomString(CAPITALS_AND_DIGITS.length * perCharacter, CAPITALS_AND_DIGITS);
    const counts = new Map<string, number>();
    for (const character of value) counts.set(character, (counts.get(character) ?? 0) + 1);

    expect([...counts.keys()].sort()).toEqual([...CAPITALS_AND_DIGITS].sort());
    for (const [character, count] of counts) {
      expect({ character, withinBound: Math.abs(count - perCharacter) <= 1_000 }).toEqual({ character, withinBound: true });
    }
  });
});
