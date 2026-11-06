import { createHash } from 'node:crypto';
import { ConvexError } from 'convex/values';
import * as email from '../email';
import * as emailLocale from '../emailLocale';
import * as userSettings from '../userSettings';
import { fakeConvex } from './fakeConvex';

const mockWelcomeEmail = jest.fn((_name: string, _locale: string) => ({ subject: 'Welcome', html: '<p>Welcome</p>' }));
jest.mock('../../packages/email/src/templates', () => ({
  welcomeEmail: (name: string, locale: string) => mockWelcomeEmail(name, locale),
}));
jest.mock('../../packages/email/src/resend', () => ({ sendEmail: jest.fn(async () => undefined) }));

const MINUTE = 60 * 1000;
const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');
const codeOf = (e: unknown) => (e as ConvexError<{ code: string }>).data;

const resendKey = process.env.AUTH_RESEND_KEY;
afterEach(() => {
  jest.restoreAllMocks();
  if (resendKey === undefined) delete process.env.AUTH_RESEND_KEY;
  else process.env.AUTH_RESEND_KEY = resendKey;
});

/** A project that has added German emails to SUPPORTED_LOCALES. */
const supportGerman = () => jest.spyOn(emailLocale, 'isSupportedLocale').mockImplementation((locale) => locale === 'en' || locale === 'de');

function backend() {
  const t = fakeConvex({ functions: { userSettings, email } });
  const user = t.insert('users', { email: 'ada@example.com', name: 'Ada' });
  return { t, user, settingsOf: (userId: string) => t.rows('userSettings').find((row) => row.userId === userId) };
}

describe('getSettings', () => {
  it('returns the named settings, never the password-change code', async () => {
    const t = fakeConvex({ functions: { userSettings } });
    const user = t.insert('users', { email: 'ada@example.com' });
    t.insert('userSettings', {
      userId: user,
      locale: 'en',
      welcomeEmailSent: true,
      createdAt: 1,
      passwordChangeCode: sha256('24681357'),
      passwordChangeCodeExpiresAt: Date.now() + 10 * MINUTE,
    });

    const settings = await t.run(userSettings.getSettings, {}, { userId: user });

    // A session alone must not yield what proves access to the inbox.
    expect(settings).toEqual({ locale: 'en', welcomeEmailSent: true, createdAt: 1 });
  });

  it('returns null signed out, or before the settings exist', async () => {
    const t = fakeConvex({ functions: { userSettings } });
    const user = t.insert('users', { email: 'ada@example.com' });

    await expect(t.run(userSettings.getSettings, {}, { userId: null })).resolves.toBeNull();
    await expect(t.run(userSettings.getSettings, {}, { userId: user })).resolves.toBeNull();
  });
});

describe('init', () => {
  it('keeps the language the account was made in', async () => {
    supportGerman();
    const { t, user, settingsOf } = backend();

    await t.run(userSettings.init, { locale: 'de' }, { userId: user });

    expect(settingsOf(user)).toEqual(expect.objectContaining({ locale: 'de', welcomeEmailSent: true }));
    expect(t.scheduled).toEqual([
      expect.objectContaining({ name: 'email/sendTransactionalEmail', args: expect.objectContaining({ userId: user, type: 'welcome' }) }),
    ]);
  });

  it('writes the welcome email in that language', async () => {
    supportGerman();
    process.env.AUTH_RESEND_KEY = 'test-key';
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    const { t, user } = backend();
    await t.run(userSettings.init, { locale: 'de' }, { userId: user });

    await t.run(email.sendTransactionalEmail, t.scheduled[0]!.args);

    expect(mockWelcomeEmail).toHaveBeenCalledWith('Ada', 'de');
  });

  it('stores English for a language the app has no emails in', async () => {
    const { t, user, settingsOf } = backend();

    await t.run(userSettings.init, { locale: 'xx' }, { userId: user });

    expect(settingsOf(user)!.locale).toBe('en');
  });

  it("keeps an existing account's language, and sends no second welcome", async () => {
    supportGerman();
    const { t, user, settingsOf } = backend();
    await t.run(userSettings.init, { locale: 'en' }, { userId: user });

    await t.run(userSettings.init, { locale: 'de' }, { userId: user });

    // Opening the app in another language isn't a choice to change it; setLocale is.
    expect(settingsOf(user)!.locale).toBe('en');
    expect(t.rows('userSettings')).toHaveLength(1);
    expect(t.scheduled).toHaveLength(1);
  });

  it('requires a session', async () => {
    const { t } = backend();

    await expect(t.run(userSettings.init, { locale: 'en' }, { userId: null })).rejects.toThrow('Not authenticated');
  });
});

describe('setLocale', () => {
  it("changes the signed-in account's language, and no one else's", async () => {
    supportGerman();
    const { t, user, settingsOf } = backend();
    const other = t.insert('users', { email: 'bob@example.com' });
    await t.run(userSettings.init, { locale: 'en' }, { userId: user });
    await t.run(userSettings.init, { locale: 'en' }, { userId: other });

    await t.run(userSettings.setLocale, { locale: 'de' }, { userId: user });

    expect(settingsOf(user)!.locale).toBe('de');
    expect(settingsOf(other)!.locale).toBe('en');
  });

  it('refuses a language the app has no emails in, with an error the client can read', async () => {
    const { t, user, settingsOf } = backend();
    await t.run(userSettings.init, { locale: 'en' }, { userId: user });

    const caught = await t.run(userSettings.setLocale, { locale: 'xx' }, { userId: user }).catch((e: unknown) => e);

    // A ConvexError: a production deployment shows any other error as "Server Error".
    expect(caught).toBeInstanceOf(ConvexError);
    expect(codeOf(caught)).toEqual({ code: 'UnsupportedLocale' });
    expect(settingsOf(user)!.locale).toBe('en');
  });

  it('refuses an account whose settings were never created, rather than create them without the welcome email', async () => {
    const { t, user } = backend();

    const caught = await t.run(userSettings.setLocale, { locale: 'en' }, { userId: user }).catch((e: unknown) => e);

    expect(caught).toBeInstanceOf(ConvexError);
    expect((caught as Error).message).toContain('Settings not initialized');
    expect(t.rows('userSettings')).toEqual([]);
  });

  it('requires a session', async () => {
    const { t } = backend();

    await expect(t.run(userSettings.setLocale, { locale: 'en' }, { userId: null })).rejects.toThrow('Not authenticated');
  });
});
