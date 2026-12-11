import { ConvexError } from 'convex/values';
import * as emailLocale from '../emailLocale';
import * as rateLimit from '../rateLimit';
import { ResendOTP } from '../ResendOTP';
import { RESET_SEND_TIMEOUT_MS, ResendOTPPasswordReset } from '../ResendOTPPasswordReset';
import { DIGIT_ALPHABET, randomString } from '../random';
import { fakeConvex } from './fakeConvex';

// The two code emails the auth library sends: a sign-up/verification code and
// a password-reset code. Only the email provider is a stand-in.

// The real code generator, watched, so a test can check what a code is made of.
jest.mock('../random', () => {
  const actual = jest.requireActual<typeof import('../random')>('../random');
  return { ...actual, randomString: jest.fn(actual.randomString) };
});
type Message = { to: string; html: string; text?: string; timeoutMs?: number };
const mockSendEmail = jest.fn(async (_message: Message) => undefined);
jest.mock('../../packages/email/src/resend', () => ({
  sendEmail: (message: Message) => mockSendEmail(message),
}));
jest.mock('../../packages/email/src/templates', () => ({
  verificationCodeEmail: (code: string) => ({ subject: 'Verify', html: `<p>${code}</p>`, text: `Code: ${code}` }),
  passwordResetEmail: (code: string) => ({ subject: 'Reset', html: `<p>${code}</p>`, text: `Code: ${code}` }),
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

/** An action context whose mutations finish only after the current turn, as real ones do. */
function slowContext(t: ReturnType<typeof backend>) {
  const ctx = t.actionContext();
  return {
    ...ctx,
    runMutation: (ref: unknown, args: unknown) =>
      new Promise((resolve) => setTimeout(resolve, 0)).then(() => (ctx.runMutation as (r: unknown, a: unknown) => Promise<unknown>)(ref, args)),
  };
}

describe.each([
  ['ResendOTP', ResendOTP],
  ['ResendOTPPasswordReset', ResendOTPPasswordReset],
])('%s', (_name, provider) => {
  it('sends the code in the stored language, and has deleted the stored row by then', async () => {
    const t = backend();
    await t.run(emailLocale.storeLocale, { email: 'ada@example.com', locale: 'en' });
    let rowsWhenSent = -1;
    mockSendEmail.mockImplementationOnce(async () => {
      rowsWhenSent = t.rows('emailLocales').length;
    });

    await provider.sendVerificationRequest({ identifier: 'ada@example.com', token: '24681357' }, slowContext(t) as never);

    // The plain-text part goes too: without it Resend derives one from the
    // HTML, with the code below the heading and the body.
    expect(mockSendEmail).toHaveBeenCalledWith(
      expect.objectContaining({ to: 'ada@example.com', html: '<p>24681357</p>', text: 'Code: 24681357' }),
    );
    // Awaited: a deletion still pending when the action returns may never run.
    expect(rowsWhenSent).toBe(0);
  });

  it('makes an 8-digit code from the cryptographic generator', () => {
    const token = provider.generateVerificationToken();

    expect(token).toMatch(/^[0-9]{8}$/);
    expect(randomString).toHaveBeenCalledTimes(1);
    expect(randomString).toHaveBeenCalledWith(8, DIGIT_ALPHABET);
    expect(token).toBe(jest.mocked(randomString).mock.results[0]?.value);
  });

  // The library finds a code by its hash alone and then hands this check the
  // account the code was sent for. Without it (and before @convex-dev/auth
  // 0.0.96 checked resets itself), the reset code emailed to your own account
  // would change the password of any address you typed. 0.0.96 catches the
  // refusal and fails the code as a wrong one, which auth.test.ts covers.
  describe('the code check', () => {
    const account = { providerAccountId: 'owner@example.com' };
    const refusal = (params: Record<string, unknown>) => provider.authorize(params, account).catch((e: unknown) => e);

    it('refuses a code sent to another account, with the answer a wrong code gets', async () => {
      const caught = await refusal({ email: 'victim@example.com', code: '24681357', flow: 'reset-verification' });

      expect(caught).toBeInstanceOf(ConvexError);
      expect((caught as ConvexError<{ code: string }>).data).toEqual({ code: 'InvalidCode' });
    });

    it('refuses a request that names no email', async () => {
      expect(await refusal({ code: '24681357' })).toBeInstanceOf(ConvexError);
    });

    it('accepts the code for the address it was sent to', async () => {
      await expect(provider.authorize({ email: 'owner@example.com', code: '24681357' }, account)).resolves.toBeUndefined();
    });
  });
});

describe('ResendOTPPasswordReset', () => {
  it('bounds the send, so the reset answers within its fixed time', async () => {
    const t = backend();

    await ResendOTPPasswordReset.sendVerificationRequest({ identifier: 'ada@example.com', token: '24681357' }, t.actionContext() as never);

    expect(mockSendEmail).toHaveBeenCalledWith(expect.objectContaining({ timeoutMs: RESET_SEND_TIMEOUT_MS }));
  });

  it('leaves the per-address limit to convex/auth.ts, which counts before the library replaces the code', async () => {
    const t = backend();
    for (let i = 0; i < 5; i++) {
      await ResendOTPPasswordReset.sendVerificationRequest({ identifier: 'ada@example.com', token: '24681357' }, t.actionContext() as never);
    }

    expect(mockSendEmail).toHaveBeenCalledTimes(5);
    expect(t.rows('rateLimitAttempts')).toEqual([]);
  });
});

describe('ResendOTP', () => {
  const send = (t: ReturnType<typeof backend>, email = 'ada@example.com') =>
    // An action context, which is what the library hands the sender.
    ResendOTP.sendVerificationRequest({ identifier: email, token: '24681357' }, t.actionContext() as never);

  it('sends at most 5 codes an hour per address, counting any letter case as one address', async () => {
    const t = backend();
    for (let i = 0; i < 5; i++) await send(t, i % 2 ? 'ADA@example.com' : 'ada@example.com');

    const refused = await send(t).catch((e: unknown) => e);

    expect(refused).toBeInstanceOf(ConvexError);
    expect((refused as ConvexError<{ code: string }>).data).toEqual(expect.objectContaining({ code: 'RateLimited' }));
    expect(mockSendEmail).toHaveBeenCalledTimes(5);
  });

  it('sends again once the hour has passed', async () => {
    const t = backend();
    for (let i = 0; i < 5; i++) await send(t);
    now = NOW + HOUR;

    await send(t);

    expect(mockSendEmail).toHaveBeenCalledTimes(6);
  });

  it("doesn't count another address's sends", async () => {
    const t = backend();
    for (let i = 0; i < 5; i++) await send(t, 'bob@example.com');

    await send(t, 'ada@example.com');

    expect(mockSendEmail).toHaveBeenLastCalledWith(expect.objectContaining({ to: 'ada@example.com' }));
  });
});
