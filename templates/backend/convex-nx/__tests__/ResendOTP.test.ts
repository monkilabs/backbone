import { ConvexError } from 'convex/values';
import * as emailLocale from '../emailLocale';
import * as rateLimit from '../rateLimit';
import { ResendOTP } from '../ResendOTP';
import { ResendOTPPasswordReset } from '../ResendOTPPasswordReset';
import { fakeConvex } from './fakeConvex';

// The two code emails the auth library sends: a sign-up/verification code and
// a password-reset code. Only the email provider is a stand-in.

// oslo is ESM-only, which this CommonJS Jest cannot load.
jest.mock('oslo/crypto', () => ({
  alphabet: jest.fn(() => '0123456789'),
  generateRandomString: jest.fn(() => '24681357'),
}));
const mockSendEmail = jest.fn(async (_message: { to: string; html: string }) => undefined);
jest.mock('../../packages/email/src/resend', () => ({
  sendEmail: (message: { to: string; html: string }) => mockSendEmail(message),
}));
jest.mock('../../packages/email/src/templates', () => ({
  verificationCodeEmail: (code: string) => ({ subject: 'Verify', html: `<p>${code}</p>` }),
  passwordResetEmail: (code: string) => ({ subject: 'Reset', html: `<p>${code}</p>` }),
}));

const NOW = Date.UTC(2026, 0, 15, 12);
const HOUR = 60 * 60 * 1000;
let now = NOW;
beforeEach(() => {
  now = NOW;
  jest.spyOn(Date, 'now').mockImplementation(() => now);
});
afterEach(() => {
  jest.restoreAllMocks();
});

const backend = () => fakeConvex({ functions: { emailLocale, rateLimit } });

describe.each([
  ['ResendOTP', ResendOTP, 5, HOUR],
  ['ResendOTPPasswordReset', ResendOTPPasswordReset, 3, 24 * HOUR],
])('%s', (_name, provider, limit, windowMs) => {
  const send = (t: ReturnType<typeof backend>, email = 'ada@example.com') =>
    // An action context, which is what the library hands the sender.
    provider.sendVerificationRequest({ identifier: email, token: '24681357' }, t.actionContext() as never);

  it('sends the code in the stored language and deletes the stored row', async () => {
    const t = backend();
    await t.run(emailLocale.storeLocale, { email: 'ada@example.com', locale: 'en' });

    await send(t);

    expect(mockSendEmail).toHaveBeenCalledWith(expect.objectContaining({ to: 'ada@example.com', html: '<p>24681357</p>' }));
    // Awaited: a row deleted after the action returned may never be deleted.
    expect(t.rows('emailLocales')).toEqual([]);
  });

  it(`sends at most ${limit} codes per address in the window, counting any letter case as one address`, async () => {
    const t = backend();
    for (let i = 0; i < limit; i++) await send(t, i % 2 ? 'ADA@example.com' : 'ada@example.com');

    const refused = await send(t).catch((e: unknown) => e);

    expect(refused).toBeInstanceOf(ConvexError);
    expect((refused as ConvexError<{ code: string }>).data).toEqual(expect.objectContaining({ code: 'RateLimited' }));
    expect(mockSendEmail).toHaveBeenCalledTimes(limit);
  });

  it('sends again once the window has passed', async () => {
    const t = backend();
    for (let i = 0; i < limit; i++) await send(t);
    now = NOW + windowMs;

    await send(t);

    expect(mockSendEmail).toHaveBeenCalledTimes(limit + 1);
  });

  it("doesn't count another address's sends", async () => {
    const t = backend();
    for (let i = 0; i < limit; i++) await send(t, 'bob@example.com');

    await send(t, 'ada@example.com');

    expect(mockSendEmail).toHaveBeenLastCalledWith(expect.objectContaining({ to: 'ada@example.com' }));
  });
});
