import { loadTolgeeContext, redactToken, tolgeeRequest, USER_AGENT } from '../client';
import { FakeTolgee, jsonResponse, trapExit } from './fake-tolgee';

describe('redactToken', () => {
  // Plainly not a key: a value in the shape of a real one fails the repository's own secret scan.
  const TOKEN = 'tgpak_not-a-real-key';
  const originalToken = process.env.TOLGEE_API_KEY;

  beforeEach(() => {
    delete process.env.TOLGEE_API_KEY;
  });

  afterAll(() => {
    if (originalToken !== undefined) process.env.TOLGEE_API_KEY = originalToken;
    else delete process.env.TOLGEE_API_KEY;
  });

  it('returns the input unchanged when no token is set', () => {
    expect(redactToken(`oops ${TOKEN} leaked`)).toBe(`oops ${TOKEN} leaked`);
  });

  it('redacts TOLGEE_API_KEY when present in the input', () => {
    process.env.TOLGEE_API_KEY = TOKEN;
    expect(redactToken(`X-API-Key: ${TOKEN}`)).toBe('X-API-Key: [REDACTED]');
  });

  it('redacts every occurrence in a multi-line string', () => {
    process.env.TOLGEE_API_KEY = TOKEN;
    const stack = `Error: boom\n    at fetch (${TOKEN})\n    at run (${TOKEN}/another)`;
    const out = redactToken(stack);
    expect(out).not.toContain(TOKEN);
    expect((out.match(/\[REDACTED\]/g) ?? []).length).toBe(2);
  });

  it('does not affect inputs that do not contain the token', () => {
    process.env.TOLGEE_API_KEY = TOKEN;
    expect(redactToken('no secrets here')).toBe('no secrets here');
  });
});

describe('loadTolgeeContext', () => {
  const VARS = ['TOLGEE_URL', 'TOLGEE_API_KEY', 'TOLGEE_PROJECT_ID'] as const;
  const saved = Object.fromEntries(VARS.map((v) => [v, process.env[v]]));
  let exit: jest.SpyInstance;
  let error: jest.SpyInstance;

  beforeEach(() => {
    for (const v of VARS) delete process.env[v];
    exit = trapExit();
    error = jest.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  afterEach(() => {
    exit.mockRestore();
    error.mockRestore();
  });

  afterAll(() => {
    for (const v of VARS) {
      if (saved[v] === undefined) delete process.env[v];
      else process.env[v] = saved[v];
    }
  });

  it('reads the three variables and strips trailing slashes from the URL', () => {
    process.env.TOLGEE_URL = 'https://tolgee.example.test//';
    process.env.TOLGEE_API_KEY = 'tgpak_x';
    process.env.TOLGEE_PROJECT_ID = '12';
    expect(loadTolgeeContext()).toEqual({ apiUrl: 'https://tolgee.example.test', apiKey: 'tgpak_x', projectId: 12 });
  });

  // There is no default server: a run without TOLGEE_URL stops before it
  // sends the key anywhere.
  it('names every missing variable, treating empty as missing, and exits', () => {
    process.env.TOLGEE_API_KEY = '';
    expect(() => loadTolgeeContext()).toThrow('process.exit(1)');
    expect(error.mock.calls[0][0]).toContain('TOLGEE_URL, TOLGEE_API_KEY, TOLGEE_PROJECT_ID');
  });

  it('exits when only the URL is missing', () => {
    process.env.TOLGEE_API_KEY = 'tgpak_x';
    process.env.TOLGEE_PROJECT_ID = '12';
    expect(() => loadTolgeeContext()).toThrow('process.exit(1)');
    expect(error.mock.calls[0][0]).toMatch(/: TOLGEE_URL\b/);
  });

  it.each(['tolgee.example.test', 'ftp://tolgee.example.test'])('refuses the URL %p', (url) => {
    process.env.TOLGEE_URL = url;
    process.env.TOLGEE_API_KEY = 'tgpak_x';
    process.env.TOLGEE_PROJECT_ID = '12';
    expect(() => loadTolgeeContext()).toThrow('process.exit(1)');
    expect(error.mock.calls[0][0]).toContain('TOLGEE_URL');
  });

  // The key goes in a header on every request: plain http would send it
  // across the network readable.
  it.each(['http://tolgee.example.test', 'http://192.0.2.10:8080', 'http://localhost.example.test'])(
    'refuses plain http to %p, naming the variable but neither the key nor the host',
    (url) => {
      process.env.TOLGEE_URL = url;
      process.env.TOLGEE_API_KEY = 'tgpak_x';
      process.env.TOLGEE_PROJECT_ID = '12';
      expect(() => loadTolgeeContext()).toThrow('process.exit(1)');
      const message = error.mock.calls[0][0] as string;
      expect(message).toContain('TOLGEE_URL must be an https URL');
      expect(message).not.toContain('tgpak_x');
      expect(message).not.toContain(new URL(url).hostname);
    },
  );

  it.each([
    ['http://localhost:8080', 'http://localhost:8080'],
    ['http://127.0.0.1:8085/', 'http://127.0.0.1:8085'],
    ['http://[::1]:8080', 'http://[::1]:8080'],
  ])('accepts plain http to a server on this machine, %p', (url, apiUrl) => {
    process.env.TOLGEE_URL = url;
    process.env.TOLGEE_API_KEY = 'tgpak_x';
    process.env.TOLGEE_PROJECT_ID = '12';
    expect(loadTolgeeContext()).toEqual({ apiUrl, apiKey: 'tgpak_x', projectId: 12 });
  });

  it.each(['0', '-3', 'abc', '12abc', '1.5', '1e3', ' 12'])('refuses project id %p', (id) => {
    process.env.TOLGEE_URL = 'https://tolgee.example.test';
    process.env.TOLGEE_API_KEY = 'tgpak_x';
    process.env.TOLGEE_PROJECT_ID = id;
    expect(() => loadTolgeeContext()).toThrow('process.exit(1)');
    expect(error.mock.calls[0][0]).toContain(`must be a positive integer (got: ${id})`);
  });
});

describe('tolgeeRequest', () => {
  const tolgee = new FakeTolgee();
  const ctx = { apiUrl: tolgee.apiUrl, apiKey: 'tgpak_x', projectId: 7 };

  beforeEach(() => tolgee.install());
  afterEach(() => {
    tolgee.restore();
    tolgee.requests.length = 0;
  });

  it('authenticates with the key and its own User-Agent, and returns parsed JSON', async () => {
    tolgee.on('GET', '/v2/projects/7/languages', () => jsonResponse({ ok: true }));
    await expect(tolgeeRequest(ctx, '/v2/projects/7/languages')).resolves.toEqual({ ok: true });
    expect(tolgee.requests[0].headers).toEqual({
      'X-API-Key': 'tgpak_x',
      'User-Agent': USER_AGENT,
      Accept: 'application/json',
    });
  });

  it('builds the query string, repeating array values and dropping undefined ones', async () => {
    tolgee.on('GET', '/q', () => jsonResponse({}));
    await tolgeeRequest(ctx, '/q', { query: { languages: ['cs', 'de'], size: 5, skip: undefined, flag: true } });
    const q = tolgee.requests[0].query;
    expect(q.getAll('languages')).toEqual(['cs', 'de']);
    expect(q.get('size')).toBe('5');
    expect(q.get('flag')).toBe('true');
    expect(q.has('skip')).toBe(false);
  });

  it('adds no "?" when every query value is undefined', async () => {
    tolgee.on('GET', '/plain', () => jsonResponse({}));
    await tolgeeRequest(ctx, '/plain', { query: { skip: undefined } });
    expect([...tolgee.requests[0].query.keys()]).toEqual([]);
  });

  it('sends a JSON body with its content type', async () => {
    tolgee.on('DELETE', '/keys', () => new Response(null, { status: 204 }));
    await expect(tolgeeRequest(ctx, '/keys', { method: 'DELETE', body: { ids: [1, 2] } })).resolves.toBeUndefined();
    expect(tolgee.requests[0].json).toEqual({ ids: [1, 2] });
    expect(tolgee.requests[0].headers['Content-Type']).toBe('application/json');
  });

  it('leaves the content type to fetch for a multipart body', async () => {
    tolgee.on('POST', '/import', () => jsonResponse({}));
    const form = new FormData();
    form.append('a', 'b');
    await tolgeeRequest(ctx, '/import', { method: 'POST', multipart: form });
    expect(tolgee.requests[0].form).toBe(form);
    expect(tolgee.requests[0].headers['Content-Type']).toBeUndefined();
  });

  it('returns raw bytes for a non-JSON response such as the export zip', async () => {
    tolgee.on('POST', '/export', () => new Response(new Uint8Array([80, 75]), { headers: { 'content-type': 'application/zip' } }));
    const bytes = await tolgeeRequest<ArrayBuffer>(ctx, '/export', { method: 'POST', body: {} });
    expect(Array.from(new Uint8Array(bytes))).toEqual([80, 75]);
  });

  it('throws with the method, path, status and body on an error response', async () => {
    tolgee.on('GET', '/nope', () => new Response('{"code":"forbidden"}', { status: 403 }));
    await expect(tolgeeRequest(ctx, '/nope')).rejects.toThrow('Tolgee API GET /nope -> HTTP 403: {"code":"forbidden"}');
  });

  it('cuts a long error body to 1 KB', async () => {
    tolgee.on('GET', '/big', () => new Response('x'.repeat(5000), { status: 500 }));
    const err = await tolgeeRequest(ctx, '/big').catch((e: Error) => e);
    expect(String(err)).toContain(`${'x'.repeat(1024)}…`);
    expect(String(err)).not.toContain('x'.repeat(1025));
  });
});
