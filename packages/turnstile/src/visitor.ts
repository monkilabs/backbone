/** The part of `Headers` these functions read, which framework header objects have too. */
export interface HeaderReader {
  get(name: string): string | null;
}

/**
 * The visitor's IP address, for a site behind Cloudflare.
 *
 * Cloudflare sets `CF-Connecting-IP` and replaces any value a client sends.
 * That makes it the visitor only when nobody can reach the server around
 * Cloudflare, so the server must accept Cloudflare's addresses alone.
 *
 * `X-Forwarded-For` is never read. Cloudflare appends to what the client sent,
 * so its first entry is the client's own claim, and a proxy on the server may
 * set it to the address of the Cloudflare server, which a whole city shares.
 *
 * `X-Real-IP` is for a request that did not come through Cloudflare, as on a
 * development server behind a plain proxy. With neither header the answer is
 * undefined.
 */
export function clientIp(headers: HeaderReader): string | undefined {
  return headers.get('cf-connecting-ip')?.trim() || headers.get('x-real-ip')?.trim() || undefined;
}

/**
 * The key a per-visitor rate limit counts under. An IPv6 visitor is their /64:
 * one host is routinely given a whole /64, so a limit on the full address
 * would let it pass as 2^64 visitors. A request without an address is
 * `unknown`, and all of those share one key.
 */
export function visitorKey(headers: HeaderReader): string {
  const ip = clientIp(headers)?.toLowerCase();
  if (!ip) return 'unknown';
  // An IPv4 address written as IPv6 (::ffff:192.0.2.1) is that IPv4 visitor.
  return /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(ip)?.[1] ?? prefix64(ip) ?? ip;
}

/** The /64 of an IPv6 address, or null for anything whose first 64 bits do not name one visitor. */
function prefix64(ip: string): string | null {
  const [head = '', tail, more] = ip.split('::');
  if (more !== undefined) return null;
  const left = head ? head.split(':') : [];
  const right = tail ? tail.split(':') : [];
  const zeros = tail === undefined ? 0 : 8 - left.length - right.length;
  if (tail !== undefined && zeros < 1) return null;

  const groups = [...left, ...Array<string>(zeros).fill('0'), ...right];
  if (groups.length !== 8 || !groups.every((group) => /^[0-9a-f]{1,4}$/.test(group))) return null;

  const prefix = groups.slice(0, 4).map((group) => group.replace(/^0+(?=.)/, ''));
  // Unrelated visitors share these two: the zero prefix (loopback, and IPv4
  // written in hex, ::ffff:c000:201) and Teredo's (2001:0::/32, one /64 per
  // relay server).
  if (prefix.every((group) => group === '0') || (prefix[0] === '2001' && prefix[1] === '0')) return null;
  return `${prefix.join(':')}::/64`;
}
