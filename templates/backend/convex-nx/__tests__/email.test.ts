import * as email from '../email';
import { fakeConvex } from './fakeConvex';

const mockSendEmail = jest.fn(async (_message: { to: string; subject: string; idempotencyKey?: string }) => undefined);
jest.mock('../../packages/email/src/resend', () => ({
  sendEmail: (message: { to: string; subject: string; idempotencyKey?: string }) => mockSendEmail(message),
}));
jest.mock('../../packages/email/src/templates', () => ({
  welcomeEmail: (name: string) => ({ subject: 'Welcome', html: `<p>Welcome, ${name}</p>` }),
}));

const resendKey = process.env.AUTH_RESEND_KEY;
beforeEach(() => {
  process.env.AUTH_RESEND_KEY = 'test-key';
  jest.spyOn(console, 'log').mockImplementation(() => undefined);
});
afterEach(() => {
  jest.restoreAllMocks();
  mockSendEmail.mockClear();
  if (resendKey === undefined) delete process.env.AUTH_RESEND_KEY;
  else process.env.AUTH_RESEND_KEY = resendKey;
});

function backend() {
  const t = fakeConvex({ functions: { email } });
  const user = t.insert('users', { email: 'ada@example.com', name: 'Ada' });
  return { t, user };
}

describe('sendTransactionalEmail', () => {
  it("sends the email to the account's address", async () => {
    const { t, user } = backend();

    await t.run(email.sendTransactionalEmail, { userId: user, type: 'welcome', data: { name: 'Ada' } });

    expect(mockSendEmail).toHaveBeenCalledWith(expect.objectContaining({ to: 'ada@example.com', subject: 'Welcome' }));
    expect(mockSendEmail.mock.calls[0]![0].idempotencyKey).toBeUndefined();
  });

  // A caller that tries the same email again (a sweep, a redelivered webhook)
  // names it, so Resend sends it once.
  it("passes the caller's idempotency key to the send", async () => {
    const { t, user } = backend();

    await t.run(email.sendTransactionalEmail, { userId: user, type: 'welcome', idempotencyKey: 'scheduled-email/e1' });

    expect(mockSendEmail).toHaveBeenCalledWith(expect.objectContaining({ idempotencyKey: 'scheduled-email/e1' }));
  });

  it('sends nothing without an API key', async () => {
    delete process.env.AUTH_RESEND_KEY;
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const { t, user } = backend();

    await t.run(email.sendTransactionalEmail, { userId: user, type: 'welcome' });

    expect(mockSendEmail).not.toHaveBeenCalled();
  });
});
