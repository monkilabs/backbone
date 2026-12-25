/**
 * Signed tokens for the unsubscribe link of an email, which has to work without a
 * session, in one click (RFC 8058), and for as long as the email exists. So a
 * token never expires, and a format that was once mailed can never be dropped.
 * There are two:
 *
 * - `signToken` and `readToken`: any JSON payload,
 *   `<base64url(JSON)>.<base64url(HMAC-SHA256 of the first part)>`.
 * - `signShortToken` and `readShortToken`: only a kind of recipient and an id,
 *   `<kind>.<id>.<16 hex digits>`, short enough that no mail client wraps it.
 *
 * The secret is always passed in. To replace one, sign with the new one and read
 * with both, `[newSecret, oldSecret]`, for as long as mail signed with the old
 * one is around.
 */
import { fromBase64Url, hmacSha256, toBase64Url, toHex } from './crypto.js';
import { constantTimeEqual } from './timing.js';

/** One secret, or the current one and those before it. */
export type Secrets = string | readonly string[];

/** 64 bits: far past guessing for a link that can only take somebody off a list. */
const SHORT_SIGNATURE_BYTES = 8;

function assertSecret(secret: string): void {
  // Web Crypto may accept it, and anybody could then sign.
  if (secret === '') throw new Error('The secret for unsubscribe tokens is empty');
}

/** Whether one of the secrets makes this signature. */
async function isSigned(secrets: Secrets, matches: (secret: string) => Promise<boolean>): Promise<boolean> {
  const list = typeof secrets === 'string' ? [secrets] : secrets;
  if (list.length === 0) throw new Error('There is no secret to read unsubscribe tokens with');
  list.forEach(assertSecret);
  for (const secret of list) if (await matches(secret)) return true;
  return false;
}

/** A token that carries `payload`, readable by anyone who has it. */
export async function signToken(secret: string, payload: object): Promise<string> {
  assertSecret(secret);
  const body = toBase64Url(new TextEncoder().encode(JSON.stringify(payload)));
  return `${body}.${toBase64Url(await hmacSha256(secret, body))}`;
}

/**
 * The payload of a token, or null when it is malformed or its signature is not
 * ours. `read` turns the JSON into the app's payload, or null when it is not one:
 * a payload signed by an older version of the app is still ours, and may lack a
 * field added since.
 */
export async function readToken<Payload>(secrets: Secrets, token: string, read: (payload: unknown) => Payload | null): Promise<Payload | null> {
  const [body, signature, ...more] = token.split('.');
  const given = signature === undefined ? null : fromBase64Url(signature);
  if (body === undefined || given === null || more.length > 0) return null;
  if (!(await isSigned(secrets, async (secret) => constantTimeEqual(toHex(await hmacSha256(secret, body)), toHex(given))))) return null;
  const json = fromBase64Url(body);
  if (json === null) return null;
  let payload: unknown;
  try {
    payload = JSON.parse(new TextDecoder().decode(json));
  } catch {
    // Signed by us and not JSON: a token of some other use of the same secret.
    return null;
  }
  return read(payload);
}

/** What a short token signs. A `:` in the kind, or a `.` in either, would let two recipients share a token. */
const recipientKey = (kind: string, id: string) => (kind === '' || id === '' || /[.:]/.test(kind) || id.includes('.') ? null : `${kind}:${id}`);

const shortSignature = async (secret: string, key: string) => toHex((await hmacSha256(secret, key)).subarray(0, SHORT_SIGNATURE_BYTES));

/** A token that names a recipient: `kind` is the table or list they are on. */
export async function signShortToken(secret: string, kind: string, id: string): Promise<string> {
  assertSecret(secret);
  const key = recipientKey(kind, id);
  if (key === null) throw new Error(`An unsubscribe token cannot name the kind "${kind}" and the id "${id}": neither may be empty or hold a dot, nor the kind a colon`);
  return `${kind}.${id}.${await shortSignature(secret, key)}`;
}

/** Whom a short token names, or null when it is malformed, of a kind not in `kinds`, or its signature is not ours. */
export async function readShortToken<Kind extends string>(secrets: Secrets, token: string, kinds: readonly Kind[]): Promise<{ kind: Kind; id: string } | null> {
  const [named, id, signature, ...more] = token.split('.');
  const kind = kinds.find((candidate) => candidate === named);
  if (kind === undefined || id === undefined || signature === undefined || more.length > 0) return null;
  const key = recipientKey(kind, id);
  if (key === null || !(await isSigned(secrets, async (secret) => constantTimeEqual(await shortSignature(secret, key), signature)))) return null;
  return { kind, id };
}
