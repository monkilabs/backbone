/** @jest-environment node */
import { DEFAULT_SEND_TIMEOUT_MS, emailApiUrl, isLocalDeployment, sendEmail } from '../resend';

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
