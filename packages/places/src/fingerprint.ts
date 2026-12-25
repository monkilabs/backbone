/**
 * A fingerprint of data as it is saved: the same for the same data, whatever
 * order an object's keys are in, with fields that are `undefined` left out, as
 * JSON leaves them out.
 *
 * No crypto API, because the browser's is async. Not a security measure: 53
 * bits are plenty to tell two versions of a place apart.
 */
export function fingerprint(data: unknown): string {
  return cyrb53(stable(data)).toString(16).padStart(14, '0');
}

/** JSON with every object's keys in order. */
function stable(x: unknown): string {
  if (Array.isArray(x)) return `[${x.map((v) => (v === undefined ? 'null' : stable(v))).join(',')}]`;
  if (x && typeof x === 'object') {
    const entries = Object.entries(x)
      .filter(([, v]) => v !== undefined)
      .sort(byKey);
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stable(v)}`).join(',')}}`;
  }
  return JSON.stringify(x) ?? 'null';
}

/** By the key itself, not by a language's alphabet, which is another in another place. */
export const byKey = ([a]: readonly [string, unknown], [b]: readonly [string, unknown]): number => (a < b ? -1 : a > b ? 1 : 0);

/** cyrb53 (public domain): a fast 53-bit string hash. */
function cyrb53(s: string): number {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) {
    const ch = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return 4294967296 * (2097151 & h2) + (h1 >>> 0);
}
