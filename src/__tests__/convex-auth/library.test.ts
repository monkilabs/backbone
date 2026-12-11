import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { TEMPLATE_VERSIONS } from '../../cli/versions.js';
import { convexBackend, setAuthEnv, type Answer } from './harness.js';

// The generated app's convex/auth.ts and code providers, driven through the
// real @convex-dev/auth (the devDependency pinned to the version scaffolds
// install, checked below). The template's own Jest suites mock the library,
// so a release that stopped calling a code provider's authorize, or changed
// reset-verification, would pass them; it fails these.

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const CONVEX = join(ROOT, 'templates/backend/convex');

const INVALID_CODE: Answer = { convexError: { code: 'InvalidCode' } };
const INVALID_CREDENTIALS: Answer = { convexError: { code: 'InvalidCredentials' } };
const ACCOUNT_EXISTS: Answer = { convexError: { code: 'AccountExists' } };
const SIGNED_IN: Answer = { tokens: true };
const NOT_SIGNED_IN: Answer = { tokens: null };

let modules: Record<string, Record<string, unknown>>;
let backend: ReturnType<typeof convexBackend>;

beforeAll(async () => {
  setAuthEnv();
  modules = {
    auth: await import(join(CONVEX, 'auth.ts')),
    rateLimit: await import(join(CONVEX, 'rateLimit.ts')),
    emailLocale: await import(join(CONVEX, 'emailLocale.ts')),
  };
});

beforeEach(() => {
  // A reset answers after a fixed floor, and its email has a deadline: both
  // are timers, run here on fake time so the suite doesn't wait them out.
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  backend = convexBackend(modules);
  vi.stubGlobal('fetch', backend.fetchStub);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** Moves fake time on, letting real async work (hashing) run, until the call answers. */
async function settle<T>(promise: Promise<T>): Promise<T> {
  let done = false;
  void promise.then(
    () => (done = true),
    () => (done = true),
  );
  while (!done) {
    await vi.advanceTimersByTimeAsync(100);
    await new Promise((resolveTurn) => setImmediate(resolveTurn));
  }
  return promise;
}

const signIn = (provider: string | undefined, params: Record<string, unknown>) => settle(backend.signIn(provider, params));
const password = (flow: string, params: Record<string, unknown>) => signIn('password', { ...params, flow });

function lastCode(to: string): string {
  const mail = [...backend.mailbox].reverse().find((candidate) => candidate.to === to);
  if (!mail?.code) throw new Error(`no code was mailed to ${to}`);
  return mail.code;
}

const isVerified = (email: string) =>
  backend.rows('authAccounts').find((account) => account.provider === 'password' && account.providerAccountId === email)?.emailVerified !== undefined;

async function verifiedAccount(email: string, secret: string): Promise<void> {
  expect(await password('signUp', { email, password: secret })).toEqual(NOT_SIGNED_IN);
  expect(await password('email-verification', { email, code: lastCode(email) })).toEqual(SIGNED_IN);
}

async function requestReset(email: string): Promise<string> {
  expect(await password('reset', { email })).toEqual(NOT_SIGNED_IN);
  return lastCode(email);
}

const ATTACKER = 'attacker@example.com';
const VICTIM = 'victim@example.com';

// Password hashing (scrypt) is real here, and slow on a loaded CI runner.
describe('the generated Convex auth on the real @convex-dev/auth', { timeout: 30_000 }, () => {
  it("refuses the attacker's own reset code for the victim's address, and leaves the victim's password alone", async () => {
    await verifiedAccount(ATTACKER, 'attacker-pass-1');
    await verifiedAccount(VICTIM, 'victim-pass-1');
    const attackerCode = await requestReset(ATTACKER);

    const attack = await password('reset-verification', { email: VICTIM, code: attackerCode, newPassword: 'pwned-pass-1' });

    expect(attack).toEqual(INVALID_CODE);
    expect(await password('signIn', { email: VICTIM, password: 'victim-pass-1' })).toEqual(SIGNED_IN);
    expect(await password('signIn', { email: VICTIM, password: 'pwned-pass-1' })).toEqual(INVALID_CREDENTIALS);
  });

  it("lets the owner reset with their own code, and the new password signs in", async () => {
    await verifiedAccount(VICTIM, 'victim-pass-1');
    const code = await requestReset(VICTIM);

    expect(await password('reset-verification', { email: VICTIM, code, newPassword: 'victim-pass-2' })).toEqual(SIGNED_IN);

    expect(await password('signIn', { email: VICTIM, password: 'victim-pass-2' })).toEqual(SIGNED_IN);
    expect(await password('signIn', { email: VICTIM, password: 'victim-pass-1' })).toEqual(INVALID_CREDENTIALS);
  });

  it('refuses a verification code used for another account, which stays unverified', async () => {
    expect(await password('signUp', { email: VICTIM, password: 'victim-pass-1' })).toEqual(NOT_SIGNED_IN);
    expect(await password('signUp', { email: ATTACKER, password: 'attacker-pass-1' })).toEqual(NOT_SIGNED_IN);

    const attack = await password('email-verification', { email: VICTIM, code: lastCode(ATTACKER) });

    expect(attack).toEqual(INVALID_CODE);
    expect(isVerified(VICTIM)).toBe(false);
    expect(isVerified(ATTACKER)).toBe(false);
    // The refused code still works for the account it was sent to.
    expect(await password('email-verification', { email: ATTACKER, code: lastCode(ATTACKER) })).toEqual(SIGNED_IN);
  });

  it('answers a provider-less signIn({ code }) the same for a live code as for a wrong one, and spends neither', async () => {
    await verifiedAccount(VICTIM, 'victim-pass-1');
    const liveReset = await requestReset(VICTIM);
    expect(await password('signUp', { email: ATTACKER, password: 'attacker-pass-1' })).toEqual(NOT_SIGNED_IN);
    const liveVerify = lastCode(ATTACKER);

    const wrong = await signIn(undefined, { code: '00000000' });

    // Under 0.0.80 a live code answered "Provider … is not configured" instead:
    // an unthrottled way to find live codes.
    expect(wrong).toEqual(NOT_SIGNED_IN);
    expect(await signIn(undefined, { code: liveReset })).toEqual(wrong);
    expect(await signIn(undefined, { code: liveVerify })).toEqual(wrong);
    expect(await signIn(undefined, { email: VICTIM, code: liveReset })).toEqual(wrong);
    expect(await password('reset-verification', { email: VICTIM, code: liveReset, newPassword: 'victim-pass-2' })).toEqual(SIGNED_IN);
  });

  it('refuses reset-verification without a code, and sends no email, for an account and an unknown address alike', async () => {
    await verifiedAccount(VICTIM, 'victim-pass-1');
    const mailed = backend.mailbox.length;

    const known = await password('reset-verification', { email: VICTIM, newPassword: 'pwned-pass-1' });
    const unknown = await password('reset-verification', { email: 'nobody@example.com', newPassword: 'pwned-pass-1' });

    expect(known).toEqual(INVALID_CODE);
    expect(unknown).toEqual(known);
    expect(backend.mailbox).toHaveLength(mailed);
    expect(backend.rows('users').map((user) => user.email)).toEqual([VICTIM]);
    expect(await password('signIn', { email: VICTIM, password: 'victim-pass-1' })).toEqual(SIGNED_IN);
  });

  it.each(['reset-verification', 'email-verification'])('%s answers an unknown address as it answers a wrong code', async (flow) => {
    await verifiedAccount(VICTIM, 'victim-pass-1');
    if (flow === 'reset-verification') await requestReset(VICTIM);

    const wrongCode = await password(flow, { email: VICTIM, code: '00000000', newPassword: 'pwned-pass-1' });
    const unknownAddress = await password(flow, { email: 'nobody@example.com', code: '00000000', newPassword: 'pwned-pass-1' });

    expect(wrongCode).toEqual(INVALID_CODE);
    expect(unknownAddress).toEqual(wrongCode);
  });

  it('answers a reset that carries a code like any reset, redeeming nothing and signing no one in', async () => {
    await verifiedAccount(VICTIM, 'victim-pass-1');
    const code = await requestReset(VICTIM);
    const mailed = backend.mailbox.length;
    const sessions = backend.rows('authSessions').length;

    expect(await password('reset', { email: VICTIM, code })).toEqual(NOT_SIGNED_IN);

    expect(backend.rows('authSessions')).toHaveLength(sessions);
    expect(backend.mailbox).toHaveLength(mailed);
    // The code is still the owner's to use.
    expect(await password('reset-verification', { email: VICTIM, code, newPassword: 'victim-pass-2' })).toEqual(SIGNED_IN);
  });

  it("refuses an unverified account's sign-in that carries another account's verification code", async () => {
    expect(await password('signUp', { email: VICTIM, password: 'victim-pass-1' })).toEqual(NOT_SIGNED_IN);
    expect(await password('signUp', { email: ATTACKER, password: 'attacker-pass-1' })).toEqual(NOT_SIGNED_IN);
    const victimId = backend.rows('users').find((user) => user.email === VICTIM)?._id;

    const attack = await password('signIn', { email: ATTACKER, password: 'attacker-pass-1', code: lastCode(VICTIM) });

    expect(attack).not.toEqual(SIGNED_IN);
    expect(isVerified(VICTIM)).toBe(false);
    expect(backend.rows('authSessions').filter((session) => session.userId === victimId)).toEqual([]);
  });

  it('refuses a sign-up that carries a code, creating no account', async () => {
    await verifiedAccount(VICTIM, 'victim-pass-1');
    const code = await requestReset(VICTIM);

    expect(await password('signUp', { email: 'new@example.com', password: 'new-pass-1', code })).toEqual(INVALID_CODE);

    expect(backend.rows('users').map((user) => user.email)).toEqual([VICTIM]);
  });

  it('keeps one account per mailbox, whatever capitals or spaces are typed', async () => {
    expect(await password('signUp', { email: ' Victim@Example.COM ', password: 'victim-pass-1' })).toEqual(NOT_SIGNED_IN);
    expect(await password('email-verification', { email: 'VICTIM@example.com', code: lastCode(VICTIM) })).toEqual(SIGNED_IN);

    expect(await password('signUp', { email: VICTIM, password: 'victim-pass-2' })).toEqual(ACCOUNT_EXISTS);
    expect(await password('signIn', { email: 'Victim@example.com', password: 'victim-pass-1' })).toEqual(SIGNED_IN);
    expect(backend.rows('authAccounts').map((account) => account.providerAccountId)).toEqual([VICTIM]);
    expect(backend.rows('users').map((user) => user.email)).toEqual([VICTIM]);
  });

  // The library counts wrong codes per address exactly as it is given. Under
  // other spellings, guesses at one account's code would each start afresh.
  it.each(['email-verification', 'reset-verification'])('%s counts wrong codes under every spelling against the one account', async (flow) => {
    let code: string;
    if (flow === 'reset-verification') {
      await verifiedAccount(VICTIM, 'victim-pass-1');
      code = await requestReset(VICTIM);
    } else {
      expect(await password('signUp', { email: VICTIM, password: 'victim-pass-1' })).toEqual(NOT_SIGNED_IN);
      code = lastCode(VICTIM);
    }
    const wrong = code === '00000000' ? '11111111' : '00000000';
    const spellings = ['VICTIM@EXAMPLE.COM', ` ${VICTIM}`, 'Victim@Example.com '];

    for (let guess = 0; guess < 10; guess++) {
      const attempt = await password(flow, { email: spellings[guess % spellings.length], code: wrong, newPassword: 'new-pass-1' });
      expect(attempt).toEqual(INVALID_CODE);
    }

    // Ten wrong guesses lock the code out, even for its owner.
    expect(await password(flow, { email: VICTIM, code, newPassword: 'new-pass-1' })).toEqual(INVALID_CODE);
    expect(isVerified(VICTIM)).toBe(flow === 'reset-verification');
  });

  it('refuses a sign-up that names a phone beside the address, and sends nothing', async () => {
    expect(await password('signUp', { email: VICTIM, phone: '+15550100', password: 'victim-pass-1' })).toEqual(INVALID_CREDENTIALS);

    expect(backend.mailbox).toEqual([]);
    expect(backend.rows('users')).toEqual([]);
  });
});

describe('the library these tests run', () => {
  type PackageJson = { version?: string; devDependencies?: Record<string, string> };
  const read = (path: string) => JSON.parse(readFileSync(join(ROOT, path), 'utf8')) as PackageJson;

  it('is the version generated apps pin, with the same companions', () => {
    const devDependencies = read('package.json').devDependencies!;

    expect(devDependencies['@convex-dev/auth']).toBe(TEMPLATE_VERSIONS.convexDevAuth);
    expect(devDependencies['@auth/core']).toBe(TEMPLATE_VERSIONS.authCore);
    expect(devDependencies.convex).toBe(TEMPLATE_VERSIONS.convex);
  });

  it('is installed at exactly that version, which a caret on 0.0.x allows alone', () => {
    const pinned = TEMPLATE_VERSIONS.convexDevAuth;
    expect(pinned).toMatch(/^\^0\.0\.\d+$/);

    expect(read('node_modules/@convex-dev/auth/package.json').version).toBe(pinned.slice(1));
  });
});
