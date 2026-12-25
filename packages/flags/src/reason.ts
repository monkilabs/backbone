/**
 * Why there are no definitions, for a log anyone may read: only words that are
 * written in this file, and a status number.
 *
 * Never an error's message, a status text or a piece of an answer, not even
 * cleaned up. fetch quotes a header it cannot send, and an address with a
 * password in it, and it changes them first, so that a search for the token
 * does not find it. A server can quote the token anywhere.
 */

export const UNKNOWN = 'unknown error; its text is left out, since it can hold the token';
const LATE = 'no full answer in time; check that the flag server is up, and that it can be reached from here';
const NOT_THE_API = 'check that the address is the one of the server API, which ends in /api';
const A_PAGE = `${NOT_THE_API}, and that no proxy in front of it answers with a page of its own`;

const NAMES: Record<string, string> = {
  TimeoutError: LATE,
  AbortError: 'the request was called off before there was an answer',
  SyntaxError: `the answer is not JSON; ${A_PAGE}`,
};

/** What fetch keeps in the cause of its "fetch failed". */
const CODES: [RegExp, string][] = [
  [/^ECONNREFUSED$/, 'nothing listens at the address; check the address, and that the flag server is up'],
  [/^(ENOTFOUND|EAI_AGAIN)$/, 'the host of the address was not found; check the address, and DNS'],
  [/^(ETIMEDOUT|EHOSTUNREACH|ENETUNREACH|UND_ERR_CONNECT_TIMEOUT)$/, 'no connection to the address; check the address, and any firewall on the way'],
  [/^UND_ERR_(HEADERS|BODY)_TIMEOUT$/, LATE],
  [/^(ECONNRESET|EPIPE|UND_ERR_SOCKET)$/, 'the connection was cut; check the flag server, and any proxy in front of it'],
  [
    /^(CERT_[A-Z_]+|ERR_TLS_CERT_ALTNAME_INVALID|DEPTH_ZERO_SELF_SIGNED_CERT|SELF_SIGNED_CERT_IN_CHAIN|UNABLE_TO_GET_ISSUER_CERT(_LOCALLY)?|UNABLE_TO_VERIFY_LEAF_SIGNATURE)$/,
    'the certificate of the flag server is not valid here; check its date, its name and who signed it',
  ],
  [/^(EPROTO|ERR_SSL_[A-Z0-9_]+)$/, 'no secure connection; check whether the address should start with http:// or https://'],
  [/^(HPE|UND_ERR)_[A-Z0-9_]+$/, 'the answer is not proper HTTP; check the address, and any proxy on the way'],
];

export interface Asked {
  url?: string | undefined;
  token?: string | undefined;
  appName?: string | undefined;
}

/** What fetch refuses before it asks anyone. It says so with a TypeError, and what only in the message. */
function refused({ url, token, appName }: Asked): string {
  let address: URL | undefined;
  try {
    address = new URL(url ?? '');
  } catch {
    return 'the address is not one; it looks like https://flags.example.com/api';
  }
  if (!/^https?:$/.test(address.protocol)) return 'the address does not start with http:// or https://';
  if (address.username || address.password) return 'the address has a user name or a password in it, and fetch takes none; remove it';
  if (!canBeSent(token)) return 'the token holds a character that cannot be sent, probably a line break; copy it again, in one line';
  if (!canBeSent(appName)) return 'the app name holds a character that cannot be sent; use plain letters';
  return 'the request failed; check the address, the token, and where the flag server redirects to';
}

function canBeSent(value = ''): boolean {
  try {
    new Headers({ value });
    return true;
  } catch {
    return false;
  }
}

/** Looks at an error's name and its cause's code, and repeats them only when they are listed above. */
export function reasonOf(error: unknown, asked: Asked): string {
  // Not `instanceof Error`: in Jest, fetch throws the errors of another realm.
  const { name, cause } = (error ?? {}) as { name?: unknown; cause?: { code?: unknown } | null };
  if (typeof name !== 'string') return UNKNOWN;
  if (Object.hasOwn(NAMES, name)) return `${name}: ${NAMES[name]}`;
  if (name !== 'TypeError') return UNKNOWN;
  const code = cause?.code;
  const known = typeof code === 'string' ? CODES.find(([pattern]) => pattern.test(code)) : undefined;
  return known ? `TypeError, ${String(code)}: ${known[1]}` : `TypeError: ${refused(asked)}`;
}

export function reasonOfStatus(status: number): string {
  if (status === 401 || status === 403) return `${status}, the token was refused`;
  if (status === 404) return `${status}; ${NOT_THE_API}`;
  if (status >= 500) return `${status}; check the flag server, the fault is on its side`;
  return `${status}; check the address and the token`;
}

const WRITE_CODES = /^(EACCES|EDQUOT|EEXIST|EFBIG|EIO|EISDIR|ELOOP|EMFILE|ENAMETOOLONG|ENFILE|ENOENT|ENOSPC|ENOTDIR|EPERM|EROFS)$/;

export function reasonOfWrite(error: unknown): string {
  const code = (error as { code?: unknown } | null | undefined)?.code;
  const known = typeof code === 'string' && WRITE_CODES.test(code);
  return `the snapshot could not be written${known ? `, ${code}` : ''}; check its directory, the rights to it, and the space on the disk`;
}
