/** @jest-environment node */
import { createHash } from 'node:crypto';
import { DEFAULT_SEND_TIMEOUT_MS, MAX_IDEMPOTENCY_KEY_LENGTH, emailApiUrl, isLocalDeployment, sendEmail } from '../resend';

const message = { to: 'ada@example.com', subject: 'Reset', html: '<p>24681357</p>', apiKey: 'test-key', from: 'noreply@example.com' };

/** A fetch that settles only when the test says so, and ignores its signal. */
function pendingFetch() {
  let settle: { resolve: (r: Response) => void; reject: (e: unknown) => void } | undefined;
  const fetchMock = jest.spyOn(globalThis, 'fetch').mockImplementation(
    () =>
      new Promise<Response>((resolve, reject) => {
        settle = { resolve, reject };
      }),
  );
  const signal = () => (fetchMock.mock.calls[0]?.[1] as RequestInit | undefined)?.signal;
  return { fetchMock, signal, settle: () => settle! };
}

/** Starts a send and reports whether it has settled, without letting a rejection go unhandled. */
function start(promise: Promise<void>) {
  const state: { settled: boolean; error?: unknown } = { settled: false };
  const done = promise.then(
    () => {
      state.settled = true;
    },
    (error: unknown) => {
      state.settled = true;
      state.error = error;
    },
  );
  return { state, done };
}

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe('sendEmail', () => {
  it('posts the message to Resend', async () => {
    const fetchMock = jest.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{}', { status: 200 }));

    await sendEmail(message);

    expect(fetchMock).toHaveBeenCalledWith(
      'https://api.resend.com/emails',
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({ Authorization: 'Bearer test-key' }),
        body: JSON.stringify({ from: 'noreply@example.com', to: ['ada@example.com'], subject: 'Reset', html: '<p>24681357</p>' }),
      }),
    );
  });

  it('passes text through as the plain-text part when given', async () => {
    const fetchMock = jest.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{}', { status: 200 }));
    await sendEmail({ ...message, text: 'Your code: 24681357' });
    const body = JSON.parse((fetchMock.mock.calls[0]?.[1] as RequestInit).body as string) as Record<string, unknown>;
    expect(body.text).toBe('Your code: 24681357');
  });

  it('omits text when not given, so Resend derives it from the HTML', async () => {
    const fetchMock = jest.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{}', { status: 200 }));
    await sendEmail(message);
    const body = JSON.parse((fetchMock.mock.calls[0]?.[1] as RequestInit).body as string) as Record<string, unknown>;
    expect(body).not.toHaveProperty('text');
  });

  it("fails with Resend's answer when it refuses the message", async () => {
    jest.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('invalid from', { status: 422 }));

    await expect(sendEmail(message)).rejects.toThrow('Resend error: 422 invalid from');
  });

  it('gives up at the deadline even when fetch ignores the abort', async () => {
    jest.useFakeTimers();
    const { signal } = pendingFetch();

    const { state, done } = start(sendEmail({ ...message, timeoutMs: 1500 }));
    await jest.advanceTimersByTimeAsync(1499);
    expect(state.settled).toBe(false);
    await jest.advanceTimersByTimeAsync(1);
    await done;

    // The password reset answers after a fixed floor above this bound; a send
    // that outlived it would show which addresses have an account.
    expect(state.error).toEqual(new Error('Resend request timed out after 1500 ms'));
    // The signal still goes along, so a fetch that honours it stops the request.
    expect(signal()?.aborted).toBe(true);
  });

  it('times out a response whose body never arrives', async () => {
    jest.useFakeTimers();
    const stalled = new Response('', { status: 500 });
    jest.spyOn(stalled, 'text').mockReturnValue(new Promise<string>(() => undefined));
    jest.spyOn(globalThis, 'fetch').mockResolvedValue(stalled);

    const { state, done } = start(sendEmail({ ...message, timeoutMs: 1500 }));
    await jest.advanceTimersByTimeAsync(1500);
    await done;

    expect(state.error).toEqual(new Error('Resend request timed out after 1500 ms'));
  });

  it('reports a request that fails after the deadline, except the abort it caused', async () => {
    jest.useFakeTimers();
    const logged = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const late = pendingFetch();
    const first = start(sendEmail({ ...message, timeoutMs: 1500 }));
    await jest.advanceTimersByTimeAsync(1500);
    await first.done;

    late.settle().reject(new DOMException('This operation was aborted', 'AbortError'));
    await jest.advanceTimersByTimeAsync(0);
    expect(logged).not.toHaveBeenCalled();

    const failing = pendingFetch();
    const second = start(sendEmail({ ...message, timeoutMs: 1500 }));
    await jest.advanceTimersByTimeAsync(1500);
    await second.done;
    const outage = new TypeError('fetch failed');
    failing.settle().reject(outage);
    await jest.advanceTimersByTimeAsync(0);

    expect(logged).toHaveBeenCalledWith(expect.stringContaining('after its deadline'), outage);
  });

  // An unbounded send would hold its Convex action, and its quota, for as
  // long as the API hangs: every send gets a deadline.
  it('gives up after 10 s when no deadline is given', async () => {
    jest.useFakeTimers();
    const { signal } = pendingFetch();

    const { state, done } = start(sendEmail(message));
    await jest.advanceTimersByTimeAsync(DEFAULT_SEND_TIMEOUT_MS - 1);
    expect(state.settled).toBe(false);
    await jest.advanceTimersByTimeAsync(1);
    await done;

    expect(DEFAULT_SEND_TIMEOUT_MS).toBe(10_000);
    expect(state.error).toEqual(new Error('Resend request timed out after 10000 ms'));
    expect(signal()?.aborted).toBe(true);
  });
});

// https://resend.com/docs/dashboard/emails/idempotency-keys
describe('sendEmail with an idempotency key', () => {
  /** What one send posted: its `Idempotency-Key` header and its body. */
  const sent = (fetchMock: jest.SpyInstance, call = 0) => {
    const init = fetchMock.mock.calls[call]?.[1] as RequestInit;
    return { key: (init.headers as Record<string, string>)['Idempotency-Key'], body: init.body as string };
  };
  const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');
  const ok = () => jest.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response('{}', { status: 200 }));

  it('sends no Idempotency-Key header without a key', async () => {
    const fetchMock = ok();
    await sendEmail(message);
    expect(sent(fetchMock).key).toBeUndefined();
  });

  // Resend holds back a retry only when its body is the same: another body
  // under a key it has seen is a 409 `invalid_idempotent_request`.
  it('sends the key followed by the digest of the exact body it posts', async () => {
    const fetchMock = ok();
    await sendEmail({ ...message, idempotencyKey: 'scheduled-email/e1' });
    const { key, body } = sent(fetchMock);
    expect(key).toBe(`scheduled-email/e1/${sha256(body)}`);
  });

  it('sends the same header for every retry of the same email', async () => {
    const fetchMock = ok();
    await sendEmail({ ...message, idempotencyKey: 'scheduled-email/e1' });
    await sendEmail({ ...message, idempotencyKey: 'scheduled-email/e1' });
    expect(sent(fetchMock, 1).key).toBe(sent(fetchMock, 0).key);
  });

  // A retry builds the email again; a fixed AUTH_EMAIL_FROM changes every
  // email. Under the same header Resend would refuse the retry.
  it.each([
    ['the body', { html: '<p>Hi, with a new link</p>' }],
    ['the plain text', { text: 'Your code: 24681357' }],
    ['the sender', { from: 'Example <noreply@example.com>' }],
    ['the recipient', { to: 'other@example.com' }],
  ])('sends another header when %s changed between tries', async (_what, change) => {
    const fetchMock = ok();
    await sendEmail({ ...message, idempotencyKey: 'stripe-event/evt_1/payment-failed' });
    await sendEmail({ ...message, ...change, idempotencyKey: 'stripe-event/evt_1/payment-failed' });
    expect(sent(fetchMock, 1).key).not.toBe(sent(fetchMock, 0).key);
    expect(sent(fetchMock, 1).key.startsWith('stripe-event/evt_1/payment-failed/')).toBe(true);
  });

  it('keeps the header within the 256 characters Resend takes', async () => {
    const fetchMock = ok();
    await sendEmail({ ...message, idempotencyKey: 'k'.repeat(MAX_IDEMPOTENCY_KEY_LENGTH) });
    expect(sent(fetchMock).key).toHaveLength(256);
  });

  // No address, name or code may ride in a key: one with an `@` is refused,
  // and the refusal does not quote it.
  it.each([
    ['an address', 'welcome/ada@example.com'],
    ['nothing', ''],
    ['a space', 'welcome u1'],
    ['too many characters', 'k'.repeat(MAX_IDEMPOTENCY_KEY_LENGTH + 1)],
  ])('refuses a key holding %s, before sending', async (_what, idempotencyKey) => {
    const fetchMock = jest.spyOn(globalThis, 'fetch');
    const refusal = await sendEmail({ ...message, idempotencyKey }).catch((error: unknown) => error);
    expect(refusal).toBeInstanceOf(Error);
    expect((refusal as Error).message).toMatch(/^sendEmail: an idempotency key is 1 to 191 characters/);
    if (idempotencyKey) expect((refusal as Error).message).not.toContain(idempotencyKey);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('local development (EMAIL_LOG_ONLY)', () => {
  const saved = { log: process.env.EMAIL_LOG_ONLY, url: process.env.CONVEX_CLOUD_URL };
  afterEach(() => {
    for (const [name, value] of [['EMAIL_LOG_ONLY', saved.log], ['CONVEX_CLOUD_URL', saved.url]] as const) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });

  it('tells a local deployment by its own address', () => {
    expect(isLocalDeployment('http://127.0.0.1:3210')).toBe(true);
    expect(isLocalDeployment('http://localhost:3210')).toBe(true);
    expect(isLocalDeployment('http://[::1]:3210')).toBe(true);
    expect(isLocalDeployment('https://db.example.com')).toBe(false);
    expect(isLocalDeployment('not a url')).toBe(false);
    expect(isLocalDeployment('')).toBe(false);
  });

  it('logs the message as text on a local deployment, and sends nothing', async () => {
    process.env.EMAIL_LOG_ONLY = 'true';
    process.env.CONVEX_CLOUD_URL = 'http://127.0.0.1:3210';
    const fetchMock = jest.spyOn(globalThis, 'fetch');
    const log = jest.spyOn(console, 'log').mockImplementation(() => undefined);
    await sendEmail({ ...message, html: '<style>p{}</style><p>Your code:&nbsp;<b>24681357</b></p>' });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalledWith('[email] not sent (EMAIL_LOG_ONLY), to ada@example.com: Reset\nYour code: 24681357');
  });

  it('logs the plain-text part when there is one', async () => {
    process.env.EMAIL_LOG_ONLY = 'true';
    process.env.CONVEX_CLOUD_URL = 'http://localhost:3210';
    const log = jest.spyOn(console, 'log').mockImplementation(() => undefined);
    await sendEmail({ ...message, text: 'Your code: 24681357' });
    expect(log).toHaveBeenCalledWith('[email] not sent (EMAIL_LOG_ONLY), to ada@example.com: Reset\nYour code: 24681357');
  });

  it('still refuses a bad idempotency key, as a real send would', async () => {
    process.env.EMAIL_LOG_ONLY = 'true';
    process.env.CONVEX_CLOUD_URL = 'http://127.0.0.1:3210';
    const log = jest.spyOn(console, 'log').mockImplementation(() => undefined);
    await expect(sendEmail({ ...message, idempotencyKey: 'ada@example.com' })).rejects.toThrow('an idempotency key is');
    expect(log).not.toHaveBeenCalled();
  });

  it('sends as usual anywhere else, whatever the variable says', async () => {
    process.env.EMAIL_LOG_ONLY = 'true';
    process.env.CONVEX_CLOUD_URL = 'https://db.example.com';
    const fetchMock = jest.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{}', { status: 200 }));
    await sendEmail(message);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe('the E2E email catcher (E2E_EMAIL_SINK_URL)', () => {
  const names = ['E2E_EMAIL_SINK_URL', 'SEED_ALLOWED', 'CONVEX_CLOUD_URL'] as const;
  const saved = Object.fromEntries(names.map((name) => [name, process.env[name]]));
  afterEach(() => {
    for (const name of names) {
      if (saved[name] === undefined) delete process.env[name];
      else process.env[name] = saved[name];
    }
  });
  const set = (sink: string | undefined, allowed: string | undefined, url: string | undefined) => {
    for (const [name, value] of [['E2E_EMAIL_SINK_URL', sink], ['SEED_ALLOWED', allowed], ['CONVEX_CLOUD_URL', url]] as const) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  };

  it('posts to the catcher on a local deployment that allows seeding', async () => {
    set('http://127.0.0.1:3299/', 'true', 'http://127.0.0.1:3210');
    expect(emailApiUrl()).toBe('http://127.0.0.1:3299');
    const fetchMock = jest.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{}', { status: 200 }));
    await sendEmail(message);
    expect(fetchMock.mock.calls[0]?.[0]).toBe('http://127.0.0.1:3299/emails');
  });

  // A variable copied onto a real deployment must not reroute its mail.
  it('posts to Resend otherwise', () => {
    set('http://127.0.0.1:3299', undefined, 'http://127.0.0.1:3210');
    expect(emailApiUrl()).toBe('https://api.resend.com');
    set('http://127.0.0.1:3299', 'true', 'https://db.example.com');
    expect(emailApiUrl()).toBe('https://api.resend.com');
    set(undefined, 'true', 'http://127.0.0.1:3210');
    expect(emailApiUrl()).toBe('https://api.resend.com');
  });
});
