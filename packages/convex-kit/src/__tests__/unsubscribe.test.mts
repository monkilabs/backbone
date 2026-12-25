import { createHmac } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readShortToken, readToken, signShortToken, signToken } from '../unsubscribe.js';

const SECRET = 'a-secret-only-for-this-test';
const anything = (payload: unknown) => payload;

// Tokens in mail that was sent have to work for as long as the mail exists.
// These were made by the code this module replaces: they must be read, and made
// the same, by every version of it. Never change one to make a test pass.
const MAILED = [
  {
    payload: { v: 1, kind: 'user', id: 'k57abc', cat: 'all', loc: 'cs' },
    token: 'eyJ2IjoxLCJraW5kIjoidXNlciIsImlkIjoiazU3YWJjIiwiY2F0IjoiYWxsIiwibG9jIjoiY3MifQ.tQSkQNrbyXdi8gqyXRzZBqqOfFAtb2WHp8u8IHuZgI0',
  },
  {
    payload: { v: 1, kind: 'waitlist', id: 'žluťoučký?>~', cat: 'marketing' },
    token: 'eyJ2IjoxLCJraW5kIjoid2FpdGxpc3QiLCJpZCI6IsW-bHXFpW91xI1rw70_Pn4iLCJjYXQiOiJtYXJrZXRpbmcifQ.mbBkUI040w6jH20f8byJH6UXBFi4VSmWZO3WR63RBUM',
  },
];
const MAILED_SHORT = { kind: 'lead', id: 'k57abc', token: 'lead.k57abc.6ff5d586afb02b45' };

describe('a token with a payload', () => {
  it.each(MAILED)('reads and makes the ones that were mailed: $payload.id', async ({ payload, token }) => {
    expect(await readToken(SECRET, token, anything)).toEqual(payload);
    expect(await signToken(SECRET, payload)).toBe(token);
  });

  it('is read where atob insists on the padding', async () => {
    const lenient = atob;
    vi.stubGlobal('atob', (text: string) => {
      if (text.length % 4 !== 0) throw new Error('the length is not a multiple of 4');
      return lenient(text);
    });
    for (const { payload, token } of MAILED) expect(await readToken(SECRET, token, anything)).toEqual(payload);
  });
  afterEach(() => void vi.unstubAllGlobals());

  it('is what the format says, by another implementation of it', async () => {
    const [body, signature] = (await signToken(SECRET, { id: 1 })).split('.');
    expect(Buffer.from(body!, 'base64url').toString()).toBe('{"id":1}');
    expect(signature).toBe(createHmac('sha256', SECRET).update(body!).digest('base64url'));
  });

  const { token } = MAILED[0]!;
  const [body, signature] = token.split('.') as [string, string];
  const signedText = (text: string) => {
    const part = Buffer.from(text).toString('base64url');
    return `${part}.${createHmac('sha256', SECRET).update(part).digest('base64url')}`;
  };
  it.each([
    ['nothing', ''],
    ['no signature', body],
    ['an empty signature', `${body}.`],
    ['a signature cut short', token.slice(0, -4)],
    ['another signature', `${body}.${signature.replace('t', 'u')}`],
    ['a payload changed after it was signed', `${Buffer.from('{"v":1,"kind":"user","id":"else","cat":"all"}').toString('base64url')}.${signature}`],
    ['a part too many', `${token}.x`],
    ['a signature that is not base64', `${body}.***`],
    ['a signed text that is not JSON', signedText('{')],
  ])('is null for %s', async (_what, wrong) => {
    expect(await readToken(SECRET, wrong, anything)).toBeNull();
  });

  it('leaves it to the app whether the payload is one of its own', async () => {
    const read = (payload: unknown) => ((payload as { v?: unknown }).v === 2 ? 'two' : null);
    expect(await readToken(SECRET, await signToken(SECRET, { v: 2 }), read)).toBe('two');
    expect(await readToken(SECRET, token, read)).toBeNull();
  });
});

describe('a short token', () => {
  const { kind, id, token } = MAILED_SHORT;

  it('reads and makes the ones that were mailed', async () => {
    expect(await readShortToken(SECRET, token, ['other', 'lead'])).toEqual({ kind, id });
    expect(await signShortToken(SECRET, kind, id)).toBe(token);
    expect(token.split('.')[2]).toBe(createHmac('sha256', SECRET).update('lead:k57abc').digest('hex').slice(0, 16));
  });

  it.each([
    ['nothing', ''],
    ['no signature', 'lead.k57abc'],
    ['an empty signature', 'lead.k57abc.'],
    ['the whole digest', `lead.k57abc.${createHmac('sha256', SECRET).update('lead:k57abc').digest('hex')}`],
    ['another id', token.replace('k57abc', 'k57abd')],
    ['no id', 'lead..6ff5d586afb02b45'],
    ['a part too many', `${token}.x`],
    ['a kind that is not asked for', `user.k57abc.${createHmac('sha256', SECRET).update('user:k57abc').digest('hex').slice(0, 16)}`],
  ])('is null for %s', async (_what, wrong) => {
    expect(await readShortToken(SECRET, wrong, ['lead'])).toBeNull();
  });

  it.each([['', 'x'], ['lead', ''], ['le.ad', 'x'], ['lead', 'x.y'], ['lead:x', 'y']])('is not made for the kind "%s" and the id "%s"', async (wrongKind, wrongId) => {
    await expect(signShortToken(SECRET, wrongKind, wrongId)).rejects.toThrow(/cannot name/);
  });
});

describe('the secret', () => {
  const [{ token }] = MAILED as [(typeof MAILED)[0]];

  it('can be replaced while the old mail is around', async () => {
    const both = ['the-new-secret', SECRET];
    expect(await readToken(both, token, anything)).not.toBeNull();
    expect(await readShortToken(both, MAILED_SHORT.token, ['lead'])).not.toBeNull();
    expect(await readToken('the-new-secret', token, anything)).toBeNull();
    expect(await readShortToken(['the-new-secret'], MAILED_SHORT.token, ['lead'])).toBeNull();
  });

  it('is never empty: anybody could sign with that', async () => {
    const forged = `lead.x.${createHmac('sha256', '').update('lead:x').digest('hex').slice(0, 16)}`;
    await expect(signToken('', {})).rejects.toThrow(/secret .*is empty/);
    await expect(signShortToken('', 'lead', 'x')).rejects.toThrow(/secret .*is empty/);
    await expect(readShortToken('', forged, ['lead'])).rejects.toThrow(/secret .*is empty/);
    await expect(readToken([SECRET, ''], token, anything)).rejects.toThrow(/secret .*is empty/);
    await expect(readToken([], token, anything)).rejects.toThrow(/no secret/);
  });
});
