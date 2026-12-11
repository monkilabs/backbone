import { createHash } from 'node:crypto';
import { ConvexError } from 'convex/values';
import { getAuthSessionId, invalidateSessions, modifyAccountCredentials } from '@convex-dev/auth/server';
import * as email from '../email';
import * as passwordChange from '../passwordChange';
import { DIGIT_ALPHABET, randomString } from '../random';
import * as rateLimit from '../rateLimit';
import * as userSettings from '../userSettings';
import { fakeConvex } from './fakeConvex';

// Changing the password from Settings, on the fake backend: the code's hash
// lives on the caller's own userSettings row, the code itself only in the
// email, and another account with a live code of its own sits beside it. Only
// the email provider and the library's credential write are stand-ins.

// The real code generator, watched, so a test can check what a code is made of.
jest.mock('../random', () => {
  const actual = jest.requireActual<typeof import('../random')>('../random');
  return { ...actual, randomString: jest.fn(actual.randomString) };
});
type Message = { to: string; html: string; text?: string };
const mockSendEmail = jest.fn(async (_message: Message) => undefined);
jest.mock('../../packages/email/src/resend', () => ({
  sendEmail: (message: Message) => mockSendEmail(message),
}));
jest.mock('../../packages/email/src/templates', () => ({
  passwordResetEmail: (code: string) => ({ subject: 'Reset', html: `<p>${code}</p>`, text: `Code: ${code}` }),
  verificationCodeEmail: (code: string) => ({ subject: 'Verify', html: `<p>${code}</p>` }),
  welcomeEmail: () => ({ subject: 'Welcome', html: '<p>Welcome</p>' }),
}));

const NOW = Date.UTC(2026, 0, 15, 12);
const MINUTE = 60 * 1000;
/** The code the last email carried. */
function emailedCode(): string {
  const calls = mockSendEmail.mock.calls;
  const code = /<p>(\d+)<\/p>/.exec(calls[calls.length - 1]?.[0].html ?? '')?.[1];
  if (!code) throw new Error('no code was emailed');
  return code;
}
const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');

beforeEach(() => {
  jest.spyOn(Date, 'now').mockReturnValue(NOW);
});
afterEach(() => {
  jest.restoreAllMocks();
});

function backend() {
  const t = fakeConvex({ functions: { passwordChange, userSettings, email, rateLimit } });
  const user = t.insert('users', { email: 'ada@example.com' });
  const settings = t.insert('userSettings', { userId: user, locale: 'en', createdAt: 1 });
  // Another account, mid-change with its own code.
  const neighbour = t.insert('users', { email: 'bob@example.com' });
  const neighbourSettings = t.insert('userSettings', {
    userId: neighbour,
    locale: 'en',
    createdAt: 1,
    passwordChangeCode: sha256('99999999'),
    passwordChangeCodeExpiresAt: NOW + 10 * MINUTE,
  });
  const neighbourRow = t.doc(neighbourSettings);
  const neighbourUntouched = () => expect(t.doc(neighbourSettings)).toEqual(neighbourRow);
  return { t, user, settings, neighbour, neighbourUntouched };
}

describe('requestPasswordChange', () => {
  it('emails the code and keeps only its hash', async () => {
    const { t, user, settings, neighbourUntouched } = backend();

    await t.run(passwordChange.requestPasswordChange, {}, { userId: user });

    const code = emailedCode();
    // With the plain-text part, which opens with the code.
    expect(mockSendEmail).toHaveBeenCalledWith(expect.objectContaining({ to: 'ada@example.com', text: `Code: ${code}` }));
    expect(code).toMatch(/^\d{8}$/);
    expect(randomString).toHaveBeenCalledTimes(1);
    expect(randomString).toHaveBeenCalledWith(8, DIGIT_ALPHABET);
    expect(code).toBe(jest.mocked(randomString).mock.results[0]?.value);
    const row = t.doc(settings)!;
    expect(row.passwordChangeCode).toBe(sha256(code));
    expect(JSON.stringify(row)).not.toContain(code);
    expect(row.passwordChangeCodeExpiresAt).toBe(NOW + 15 * MINUTE);
    neighbourUntouched();
  });

  it('sends at most 5 codes an hour', async () => {
    const { t, user } = backend();
    for (let i = 0; i < 5; i++) await t.run(passwordChange.requestPasswordChange, {}, { userId: user });

    const sixth = await t.run(passwordChange.requestPasswordChange, {}, { userId: user }).catch((e: unknown) => e);

    expect((sixth as ConvexError<{ code: string }>).data).toEqual(expect.objectContaining({ code: 'RateLimited' }));
    expect(mockSendEmail).toHaveBeenCalledTimes(5);
  });

  it("counts each account's requests apart, so one account's limit never blocks another's", async () => {
    const { t, user, neighbour } = backend();
    for (let i = 0; i < 5; i++) await t.run(passwordChange.requestPasswordChange, {}, { userId: user });

    await t.run(passwordChange.requestPasswordChange, {}, { userId: neighbour });

    expect(mockSendEmail).toHaveBeenLastCalledWith(expect.objectContaining({ to: 'bob@example.com' }));
  });

  it('sends nothing for an account whose settings were never created', async () => {
    const { t } = backend();
    const stranger = t.insert('users', { email: 'new@example.com' });

    await expect(t.run(passwordChange.requestPasswordChange, {}, { userId: stranger })).rejects.toThrow('Settings not initialized');
    expect(mockSendEmail).not.toHaveBeenCalled();
  });

  it('requires a session', async () => {
    const { t } = backend();

    await expect(t.run(passwordChange.requestPasswordChange, {}, { userId: null })).rejects.toThrow('Not authenticated');
  });
});

describe('confirmPasswordChange', () => {
  const confirm = (t: ReturnType<typeof backend>['t'], userId: string, code: string, newPassword = 'correct horse') =>
    t.run(passwordChange.confirmPasswordChange, { code, newPassword }, { userId });

  it('sets the new password through the auth library and clears the code', async () => {
    const { t, user, settings, neighbourUntouched } = backend();
    await t.run(passwordChange.requestPasswordChange, {}, { userId: user });

    await confirm(t, user, emailedCode());

    expect(modifyAccountCredentials).toHaveBeenCalledWith(expect.anything(), {
      provider: 'password',
      account: { id: 'ada@example.com', secret: 'correct horse' },
    });
    expect(t.doc(settings)!.passwordChangeCode).toBeUndefined();
    neighbourUntouched();
  });

  it("ends the account's other sessions, keeping the one that made the change", async () => {
    const { t, user } = backend();
    await t.run(passwordChange.requestPasswordChange, {}, { userId: user });
    jest.mocked(getAuthSessionId).mockResolvedValueOnce('session-1' as never);

    await confirm(t, user, emailedCode());

    // A stolen session must not outlive the change.
    expect(invalidateSessions).toHaveBeenCalledWith(expect.anything(), { userId: user, except: ['session-1'] });
  });

  it('ends no session when the code is wrong', async () => {
    const { t, user } = backend();
    await t.run(passwordChange.requestPasswordChange, {}, { userId: user });

    await expect(confirm(t, user, '00000000')).rejects.toThrow('Invalid code');
    expect(invalidateSessions).not.toHaveBeenCalled();
  });

  it("refuses the neighbour's code", async () => {
    const { t, user } = backend();
    await t.run(passwordChange.requestPasswordChange, {}, { userId: user });

    await expect(confirm(t, user, '99999999')).rejects.toThrow('Invalid code');
    expect(modifyAccountCredentials).not.toHaveBeenCalled();
  });

  it.each([
    ['one digit short', (code: string) => code.slice(0, 7)],
    ['the code with a digit added', (code: string) => `${code}0`],
  ])('refuses a code of the wrong length: %s', async (_case, alter) => {
    const { t, user } = backend();
    await t.run(passwordChange.requestPasswordChange, {}, { userId: user });

    await expect(confirm(t, user, alter(emailedCode()))).rejects.toThrow('Invalid code');
    expect(modifyAccountCredentials).not.toHaveBeenCalled();
  });

  it('refuses the stored hash given as the code', async () => {
    const { t, user, settings } = backend();
    await t.run(passwordChange.requestPasswordChange, {}, { userId: user });

    // Whoever reads the row (a leaked backup, an admin query) must still need the email.
    await expect(confirm(t, user, t.doc(settings)!.passwordChangeCode as string)).rejects.toThrow('Invalid code');
    expect(modifyAccountCredentials).not.toHaveBeenCalled();
  });

  it('refuses a code stored in plain text by an earlier version', async () => {
    const { t, user } = backend();
    // What the settings row held before codes were hashed: the code itself.
    await t.run(userSettings.storePasswordChangeCode, { userId: user, codeHash: '24681357', expiresAt: NOW + 10 * MINUTE });

    await expect(confirm(t, user, '24681357')).rejects.toThrow('Invalid code');
    expect(modifyAccountCredentials).not.toHaveBeenCalled();
  });

  it('refuses an expired code', async () => {
    const { t, user } = backend();
    await t.run(passwordChange.requestPasswordChange, {}, { userId: user });
    jest.spyOn(Date, 'now').mockReturnValue(NOW + 16 * MINUTE);

    await expect(confirm(t, user, emailedCode())).rejects.toThrow('Code expired or not found');
  });

  it('counts wrong guesses, and refuses even the right code after 10', async () => {
    const { t, user } = backend();
    await t.run(passwordChange.requestPasswordChange, {}, { userId: user });
    for (let i = 0; i < 10; i++) {
      await expect(confirm(t, user, String(10000000 + i))).rejects.toThrow('Invalid code');
    }

    const eleventh = await confirm(t, user, emailedCode()).catch((e: unknown) => e);

    expect((eleventh as ConvexError<{ code: string }>).data).toEqual(expect.objectContaining({ code: 'RateLimited' }));
    expect(modifyAccountCredentials).not.toHaveBeenCalled();
  });

  it('refuses a password under 8 characters, which the library only checks in its own flows', async () => {
    const { t, user } = backend();
    await t.run(passwordChange.requestPasswordChange, {}, { userId: user });

    await expect(confirm(t, user, emailedCode(), 'short')).rejects.toThrow('Invalid password');
    expect(modifyAccountCredentials).not.toHaveBeenCalled();
  });
});

describe('cancelPasswordChange', () => {
  it('clears the pending code so the email no longer works', async () => {
    const { t, user, settings } = backend();
    await t.run(passwordChange.requestPasswordChange, {}, { userId: user });

    await t.run(passwordChange.cancelPasswordChange, {}, { userId: user });

    expect(t.doc(settings)!.passwordChangeCode).toBeUndefined();
    await expect(
      t.run(passwordChange.confirmPasswordChange, { code: emailedCode(), newPassword: 'correct horse' }, { userId: user }),
    ).rejects.toThrow('Code expired or not found');
  });
});
