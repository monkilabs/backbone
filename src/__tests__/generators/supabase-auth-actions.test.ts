import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { access, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import ts from 'typescript';
import * as realSupabase from '@supabase/supabase-js';
import { generateSupabase } from '../../cli/generators/supabase.js';
import { TEMPLATE_VERSIONS } from '../../cli/versions.js';

/*
 * The Next.js auth pages in templates/apps/web are written against the Convex
 * useAuth: signIn says whether a session opened, and sign-in and sign-up both
 * confirm a code with verifyEmail. The Supabase scaffold's useAuth once had
 * neither, so its web app didn't compile. This generates it from the real
 * templates, compiles it, and runs it with the Supabase client faked.
 */

const OPTIONS = {
  projectName: 'app',
  framework: 'nextjs' as const,
  backend: 'supabase' as const,
  cms: 'none' as const,
  testing: 'playwright' as const,
  deployment: 'none' as const,
  monorepo: 'nx' as const,
  mobile: 'none' as const,
  packages: { uiLib: true, emailLib: false, llmLib: false },
  payments: 'none' as const,
  observability: 'none' as const,
};

let outDir: string;
let compiled: string;

beforeAll(async () => {
  outDir = await mkdtemp(join(tmpdir(), 'backbone-supabase-auth-'));
  await writeFile(join(outDir, 'package.json'), JSON.stringify({ name: 'app', dependencies: {} }));
  await generateSupabase('app', outDir, OPTIONS);
  const source = await readFile(join(outDir, 'apps', 'web', 'src', 'lib', 'auth-actions.ts'), 'utf8');
  const result = ts.transpileModule(source, {
    reportDiagnostics: true,
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  expect(result.diagnostics ?? []).toEqual([]);
  compiled = result.outputText;
});

afterAll(async () => {
  await rm(outDir, { recursive: true, force: true });
});

const MESSAGES = {
  invalidCredentials: 'Invalid email or password. After several failed attempts, wait a while before trying again.',
  invalidCode: 'That code is wrong or has expired. Check it, or start again to get a new one.',
  rateLimited: 'Too many attempts. Please try again later.',
  resetFailed: 'Password reset failed. Please try again.',
  signInFailed: 'Sign in failed. Please try again.',
  signUpFailed: 'Sign up failed. Please try again.',
};

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** A refusal as supabase-js reports one Supabase's API sent. */
const apiError = (message: string, code?: string, status = 400) => ({ name: 'AuthApiError', message, status, ...(code ? { code } : {}) });
/** What supabase-js reports for a request that never reached Supabase. */
const unreachable = () => ({ name: 'AuthRetryableFetchError', message: 'Failed to fetch', status: 0 });

function load(supabase: unknown = undefined) {
  const auth = {
    signInWithPassword: vi.fn(),
    signUp: vi.fn(),
    verifyOtp: vi.fn(),
    resetPasswordForEmail: vi.fn(),
    updateUser: vi.fn(),
    resend: vi.fn(),
    signOut: vi.fn(),
  };
  const modules: Record<string, unknown> = { '@supabase/supabase-js': supabase ?? { createClient: () => ({ auth }) } };
  const requireModule = (id: string) => {
    if (!(id in modules)) throw new Error(`auth-actions.ts imports ${id}, which this test does not provide`);
    return modules[id];
  };
  const module = { exports: {} as { useAuth?: () => Record<string, (...args: string[]) => Promise<Record<string, unknown>>> } };
  const env = { NEXT_PUBLIC_SUPABASE_URL: 'https://project.supabase.co', NEXT_PUBLIC_SUPABASE_ANON_KEY: 'anon-key' };
  new Function('require', 'module', 'exports', 'process', compiled)(requireModule, module, module.exports, { env });
  return { useAuth: module.exports.useAuth!(), auth };
}

describe('the Supabase useAuth', () => {
  it('offers everything the shared auth pages call', () => {
    const { useAuth } = load();

    expect(Object.keys(useAuth).sort()).toEqual(['confirmPasswordReset', 'resendSignUpCode', 'resetPassword', 'signIn', 'signOut', 'signUp', 'verifyEmail']);
  });

  it('reports a sign-in that opened a session, so the page goes home', async () => {
    const { useAuth, auth } = load();
    auth.signInWithPassword.mockResolvedValue({ data: { session: { access_token: 't' } }, error: null });

    await expect(useAuth.signIn!('ada@example.com', 'hunter2hunter2')).resolves.toEqual({ error: null, signingIn: true });
  });

  it.each([
    ['its error code', apiError('Invalid login credentials', 'invalid_credentials')],
    ['the message, from a server that sends no code', apiError('Invalid login credentials')],
  ])("puts Supabase's refusal of the password into the page's words, recognised by %s", async (_case, refusal) => {
    const { useAuth, auth } = load();
    auth.signInWithPassword.mockResolvedValue({ data: { session: null }, error: refusal });

    await expect(useAuth.signIn!('ada@example.com', 'wrong')).resolves.toEqual({ error: MESSAGES.invalidCredentials, signingIn: false });
    expect(console.error).not.toHaveBeenCalled();
  });

  // Supabase's text can say whether an account exists, and is English
  // whatever the page's language: none of it reaches the page.
  it.each([
    ['signIn', (a: Record<string, (...args: string[]) => Promise<Record<string, unknown>>>) => a.signIn!('ada@example.com', 'x'), 'signInWithPassword', MESSAGES.signInFailed],
    ['signUp', (a: Record<string, (...args: string[]) => Promise<Record<string, unknown>>>) => a.signUp!('ada@example.com', 'x', 'A', 'L'), 'signUp', MESSAGES.signUpFailed],
  ])('%s shows a plain message for an unexpected refusal, and logs the real one', async (_flow, act, method, message) => {
    const { useAuth, auth } = load();
    const refusal = apiError('Database error saving new user', 'unexpected_failure', 500);
    auth[method as keyof typeof auth].mockResolvedValue({ data: { session: null, user: null }, error: refusal });

    expect((await act(useAuth)).error).toBe(message);
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining(_flow), refusal);
  });

  it("confirms the sign-up code with Supabase's email OTP", async () => {
    const { useAuth, auth } = load();
    auth.verifyOtp.mockResolvedValue({ data: {}, error: null });

    await expect(useAuth.verifyEmail!('ada@example.com', '123456')).resolves.toEqual({ error: null });
    expect(auth.verifyOtp).toHaveBeenCalledWith({ email: 'ada@example.com', token: '123456', type: 'email' });
  });

  it('reports a wrong or expired code', async () => {
    const { useAuth, auth } = load();
    auth.verifyOtp.mockResolvedValue({ data: {}, error: apiError('Token has expired or is invalid', 'otp_expired', 403) });

    await expect(useAuth.verifyEmail!('ada@example.com', '000000')).resolves.toEqual({ error: MESSAGES.invalidCode });
  });
});

/*
 * Supabase only says "Email not confirmed" once the password matched: an
 * unknown address and a wrong password both get "Invalid login credentials"
 * (supabase/auth, internal/api/token.go, ResourceOwnerPasswordGrant). So
 * sending a fresh code then tells nobody but the account's owner anything.
 */
describe('signing up and in before the address is confirmed', () => {
  it('reports a sign-up that opened a session, so the page goes into the app', async () => {
    // What Supabase does with "Confirm email" off, as on the CLI's default local stack.
    const { useAuth, auth } = load();
    auth.signUp.mockResolvedValue({ data: { user: { id: 'u1' }, session: { access_token: 't' } }, error: null });

    await expect(useAuth.signUp!('ada@example.com', 'hunter2hunter2', 'Ada', 'Lovelace')).resolves.toEqual({
      error: null,
      signingIn: true,
    });
  });

  it('reports a sign-up that waits for its emailed code', async () => {
    const { useAuth, auth } = load();
    auth.signUp.mockResolvedValue({ data: { user: { id: 'u1' }, session: null }, error: null });

    await expect(useAuth.signUp!('ada@example.com', 'hunter2hunter2', 'Ada', 'Lovelace')).resolves.toEqual({
      error: null,
      signingIn: false,
    });
  });

  it.each([
    ['its error code', { message: 'Email not confirmed', code: 'email_not_confirmed' }],
    ['the message, from a server that sends no code', { message: 'Email not confirmed' }],
  ])('sends an unconfirmed address a fresh code on sign-in and asks for it, recognised by %s', async (_case, refusal) => {
    const { useAuth, auth } = load();
    auth.signInWithPassword.mockResolvedValue({ data: { session: null, user: null }, error: refusal });
    auth.resend.mockResolvedValue({ data: {}, error: null });

    await expect(useAuth.signIn!('ada@example.com', 'hunter2hunter2')).resolves.toEqual({ error: null, signingIn: false });
    expect(auth.resend).toHaveBeenCalledWith({ type: 'signup', email: 'ada@example.com' });
  });

  it('says why no fresh code went out', async () => {
    const { useAuth, auth } = load();
    auth.signInWithPassword.mockResolvedValue({ data: { session: null, user: null }, error: { message: 'Email not confirmed', code: 'email_not_confirmed' } });
    auth.resend.mockResolvedValue({ data: {}, error: apiError('For security purposes, you can only request this after 42 seconds.', 'over_email_send_rate_limit', 429) });

    // The password was just proven, so the owner may hear why: in the page's words.
    await expect(useAuth.signIn!('ada@example.com', 'hunter2hunter2')).resolves.toEqual({ error: MESSAGES.rateLimited, signingIn: false });
  });

  it('answers an unknown address or a wrong password as before, without sending anything', async () => {
    const { useAuth, auth } = load();
    auth.signInWithPassword.mockResolvedValue({ data: { session: null, user: null }, error: apiError('Invalid login credentials', 'invalid_credentials') });

    await expect(useAuth.signIn!('nobody@example.com', 'hunter2hunter2')).resolves.toEqual({
      error: MESSAGES.invalidCredentials,
      signingIn: false,
    });
    expect(auth.resend).not.toHaveBeenCalled();
  });
});

/*
 * For an address that already has a confirmed account, Supabase's sign-up
 * answers as for a new one: a user, no session, no email (supabase/auth
 * internal/api/signup.go). The code step's "Send a new code" must keep that
 * disguise, so it asks resend, which answers both alike, and never signs in.
 */
describe("the sign-up step's new code", () => {
  it('asks Supabase to resend the sign-up code, without signing in', async () => {
    const { useAuth, auth } = load();
    auth.resend.mockResolvedValue({ data: {}, error: null });

    await expect(useAuth.resendSignUpCode!('ada@example.com', 'hunter2hunter2')).resolves.toEqual({ error: null, signingIn: false });
    expect(auth.resend).toHaveBeenCalledWith({ type: 'signup', email: 'ada@example.com' });
    expect(auth.signInWithPassword).not.toHaveBeenCalled();
  });

  it("answers a refusal, which only an address that gets email can earn, like a sent code", async () => {
    const { useAuth, auth } = load();
    auth.resend.mockResolvedValue({ data: {}, error: apiError('For security purposes, you can only request this after 42 seconds.', 'over_email_send_rate_limit', 429) });

    await expect(useAuth.resendSignUpCode!('ada@example.com', 'hunter2hunter2')).resolves.toEqual({ error: null, signingIn: false });
    expect(console.error).toHaveBeenCalled();
  });

  it('reports a request that never reached Supabase', async () => {
    const { useAuth, auth } = load();
    auth.resend.mockResolvedValue({ data: {}, error: unreachable() });

    await expect(useAuth.resendSignUpCode!('ada@example.com', 'hunter2hunter2')).resolves.toEqual({ error: MESSAGES.signUpFailed, signingIn: false });
  });
});

describe('resetting a password', () => {
  it('answers a repeated request for an address with an account like one for an address without', async () => {
    // Within max_frequency Supabase refuses a second reset email for an
    // existing account, and answers an unknown address with success
    // (supabase/auth internal/api/recover.go and mail.go). Passed through,
    // the refusal would say which addresses have accounts.
    const known = load();
    known.auth.resetPasswordForEmail.mockResolvedValue({
      data: null,
      error: { message: 'For security purposes, you can only request this after 42 seconds.', code: 'over_email_send_rate_limit', status: 429 },
    });
    const unknown = load();
    unknown.auth.resetPasswordForEmail.mockResolvedValue({ data: {}, error: null });

    await expect(known.useAuth.resetPassword!('ada@example.com')).resolves.toEqual({ error: null });
    await expect(unknown.useAuth.resetPassword!('nobody@example.com')).resolves.toEqual({ error: null });
  });

  // Supabase answers an unknown address 200 and refuses these only for an
  // existing account (recover.go, mail.go): a failed send, an address the
  // project's default SMTP won't mail. Passed on, they would show who has one.
  it.each([
    ['a failed send', apiError('Error sending recovery email', 'unexpected_failure', 500)],
    ["an address the project's SMTP won't mail", apiError('Email address not authorized', 'email_address_not_authorized', 400)],
  ])('answers %s for an account like a sent email, and logs it', async (_case, refusal) => {
    const known = load();
    known.auth.resetPasswordForEmail.mockResolvedValue({ data: null, error: refusal });
    const unknown = load();
    unknown.auth.resetPasswordForEmail.mockResolvedValue({ data: {}, error: null });

    await expect(known.useAuth.resetPassword!('ada@example.com')).resolves.toEqual({ error: null });
    await expect(unknown.useAuth.resetPassword!('nobody@example.com')).resolves.toEqual({ error: null });
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining('resetPassword'), refusal);
  });

  it('reports a reset request that never reached Supabase, the same for every address', async () => {
    const { useAuth, auth } = load();
    auth.resetPasswordForEmail.mockResolvedValue({ data: null, error: unreachable() });

    await expect(useAuth.resetPassword!('ada@example.com')).resolves.toEqual({ error: MESSAGES.resetFailed });
  });

  it('checks the code from the reset email, then sets the new password', async () => {
    const { useAuth, auth } = load();
    auth.verifyOtp.mockResolvedValue({ data: { session: { access_token: 't' } }, error: null });
    auth.updateUser.mockResolvedValue({ data: { user: {} }, error: null });

    await expect(useAuth.confirmPasswordReset!('ada@example.com', '123456', 'new-password-1')).resolves.toEqual({
      error: null,
      signingIn: true,
    });
    expect(auth.verifyOtp).toHaveBeenCalledWith({ email: 'ada@example.com', token: '123456', type: 'recovery' });
    expect(auth.updateUser).toHaveBeenCalledWith({ password: 'new-password-1' });
  });

  it('changes nothing for a wrong or expired code', async () => {
    const { useAuth, auth } = load();
    auth.verifyOtp.mockResolvedValue({ data: { session: null }, error: apiError('Token has expired or is invalid', 'otp_expired', 403) });

    await expect(useAuth.confirmPasswordReset!('ada@example.com', '000000', 'new-password-1')).resolves.toEqual({
      error: MESSAGES.invalidCode,
      signingIn: false,
    });
    expect(auth.updateUser).not.toHaveBeenCalled();
  });

  // The code is spent by then, and opened a session that could still set a
  // password: it is closed, and the page says a new code is needed.
  it.each([
    ['too weak', apiError('Password should be at least 6 characters.', 'weak_password', 422), 'Choose a stronger password.'],
    ['the current one', apiError('New password should be different from the old password.', 'same_password', 422), 'Choose a password different from your current one.'],
  ])('signs out of a reset whose new password Supabase refuses as %s', async (_case, refusal, reason) => {
    const { useAuth, auth } = load();
    auth.verifyOtp.mockResolvedValue({ data: { session: { access_token: 't' } }, error: null });
    auth.updateUser.mockResolvedValue({ data: { user: null }, error: refusal });
    auth.signOut.mockResolvedValue({ error: null });

    await expect(useAuth.confirmPasswordReset!('ada@example.com', '123456', 'short')).resolves.toEqual({
      error: `${reason} Your code has been used: wait a minute, then start again to get a new one.`,
      signingIn: false,
    });
    // This session only: the user's other devices stay signed in.
    expect(auth.signOut).toHaveBeenCalledWith({ scope: 'local' });
  });
});

/** `[section]` → key → raw value, for the flat parts of config.toml these tests read. */
function readToml(text: string): Record<string, Record<string, string>> {
  const sections: Record<string, Record<string, string>> = {};
  let current = '';
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const header = line.match(/^\[([^\]]+)\]$/);
    if (header) {
      current = header[1]!;
      sections[current] ??= {};
      continue;
    }
    const pair = line.match(/^([\w-]+)\s*=\s*(.+)$/);
    if (pair) (sections[current] ??= {})[pair[1]!] = pair[2]!;
  }
  return sections;
}

/*
 * The local stack (supabase start) mails what config.toml says. The CLI's
 * default templates carry only a link, so the code steps had nothing to take.
 */
describe('the local Supabase config', () => {
  async function template(name: string) {
    const config = readToml(await readFile(join(outDir, 'supabase', 'config.toml'), 'utf8'));
    const section = config[`auth.email.template.${name}`];
    expect(section, `[auth.email.template.${name}]`).toBeDefined();
    // content_path is relative to the project folder, the one holding supabase/.
    const path = JSON.parse(section!['content_path']!) as string;
    await expect(access(join(outDir, path))).resolves.toBeUndefined();
    return readFile(join(outDir, path), 'utf8');
  }

  it('asks a new account to confirm its address with an emailed code', async () => {
    const config = readToml(await readFile(join(outDir, 'supabase', 'config.toml'), 'utf8'));

    expect(config['auth.email']?.['enable_confirmations']).toBe('true');
    expect(await template('confirmation')).toContain('{{ .Token }}');
  });

  it('mails the reset code the forgot-password page asks for', async () => {
    expect(await template('recovery')).toContain('{{ .Token }}');
  });
});

/*
 * The real supabase-js, against a stand-in for Supabase Auth at the fetch
 * boundary. How the library reports an error decides whether the page tells
 * accounts apart: since auth-js 2.110 a 5xx comes as AuthRetryableFetchError
 * with its status, which a stand-in for the library's errors would not show.
 */
describe('on the real supabase-js', () => {
  type Route = (init: RequestInit) => Response | Promise<Response>;

  /** A JSON answer as Supabase Auth gives one, with the API version header that makes supabase-js read `code`. */
  const answer = (status: number, body: unknown) =>
    new Response(status === 204 ? null : JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json', 'x-supabase-api-version': '2024-01-01' },
    });
  const refusal = (status: number, code: string, message: string) => answer(status, { code, message });
  /** A gateway timing out while Supabase sends the email: no JSON body. */
  const gatewayTimeout = () => new Response('upstream request timeout', { status: 504, statusText: 'Gateway Timeout' });
  const noNetwork = (): Response => {
    throw new TypeError('fetch failed');
  };
  const session = (email: string) =>
    answer(200, {
      access_token: 'access-token',
      token_type: 'bearer',
      expires_in: 3600,
      expires_at: Math.floor(Date.now() / 1000) + 3600,
      refresh_token: 'refresh-token',
      user: { id: 'user-1', aud: 'authenticated', email, app_metadata: {}, user_metadata: {}, created_at: '2026-01-01T00:00:00Z' },
    });

  /** Routes `METHOD /path?query` (under /auth/v1) to an answer, and records every request. */
  function supabaseAuth(routes: Record<string, Route>) {
    const requests: string[] = [];
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init: RequestInit = {}) => {
      const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
      const request = `${init.method ?? 'GET'} ${url.pathname.replace(/^\/auth\/v1/, '')}${url.search}`;
      requests.push(request);
      const route = routes[request];
      return route ? route(init) : answer(404, { code: 'not_found', message: `no route for ${request}` });
    });
    return { requests, ...load(realSupabase).useAuth };
  }

  it.each([
    ['a failed send (500)', () => refusal(500, 'unexpected_failure', 'Error sending recovery email')],
    ['a gateway timeout during the send (504)', gatewayTimeout],
    ['the rate limit (429)', () => refusal(429, 'over_email_send_rate_limit', 'For security purposes, you can only request this after 42 seconds.')],
    ["an address the project's SMTP won't mail (400)", () => refusal(400, 'email_address_not_authorized', 'Email address not authorized')],
  ])('answers a reset that Supabase refuses for an account with %s like one for an unknown address', async (_case, refuse) => {
    const known = supabaseAuth({ 'POST /recover': refuse });
    const forKnown = await known.resetPassword!('ada@example.com');
    const unknown = supabaseAuth({ 'POST /recover': () => answer(200, {}) });
    const forUnknown = await unknown.resetPassword!('nobody@example.com');

    expect(forKnown).toEqual({ error: null });
    expect(forKnown).toEqual(forUnknown);
  });

  it('reports a reset that never reached Supabase', async () => {
    const auth = supabaseAuth({ 'POST /recover': noNetwork });

    await expect(auth.resetPassword!('ada@example.com')).resolves.toEqual({ error: MESSAGES.resetFailed });
  });

  it.each([
    ['a failed send (500)', () => refusal(500, 'unexpected_failure', 'Error sending confirmation email')],
    ['the rate limit (429)', () => refusal(429, 'over_email_send_rate_limit', 'For security purposes, you can only request this after 42 seconds.')],
  ])("answers the sign-up step's new code the same for %s as for a sent one", async (_case, refuse) => {
    const refused = supabaseAuth({ 'POST /resend': refuse });
    const forRefused = await refused.resendSignUpCode!('ada@example.com', 'hunter2hunter2');
    const sent = supabaseAuth({ 'POST /resend': () => answer(200, {}) });

    expect(forRefused).toEqual({ error: null, signingIn: false });
    expect(forRefused).toEqual(await sent.resendSignUpCode!('ada@example.com', 'hunter2hunter2'));
    expect(refused.requests).toEqual(['POST /resend']);
  });

  it("reports a sign-up step's new code that never reached Supabase", async () => {
    const auth = supabaseAuth({ 'POST /resend': noNetwork });

    await expect(auth.resendSignUpCode!('ada@example.com', 'hunter2hunter2')).resolves.toEqual({ error: MESSAGES.signUpFailed, signingIn: false });
  });

  // Supabase refuses a banned account before it checks the password or the
  // code (token.go, verify.go): it must answer as a wrong one does.
  it.each([
    ['a wrong password', () => refusal(400, 'invalid_credentials', 'Invalid login credentials')],
    ['a banned account, whatever the password', () => refusal(400, 'user_banned', 'User is banned')],
  ])('signs in to %s with the one invalid-credentials message', async (_case, refuse) => {
    const auth = supabaseAuth({ 'POST /token?grant_type=password': refuse });

    await expect(auth.signIn!('ada@example.com', 'hunter2hunter2')).resolves.toEqual({ error: MESSAGES.invalidCredentials, signingIn: false });
  });

  it.each([
    ['a wrong or expired code', () => refusal(403, 'otp_expired', 'Token has expired or is invalid')],
    ['a banned account, whatever the code', () => refusal(403, 'user_banned', 'User is banned')],
  ])('answers %s at both code steps with the one invalid-code message', async (_case, refuse) => {
    const auth = supabaseAuth({ 'POST /verify': refuse });

    await expect(auth.verifyEmail!('ada@example.com', '123456')).resolves.toEqual({ error: MESSAGES.invalidCode });
    await expect(auth.confirmPasswordReset!('ada@example.com', '123456', 'new-password-1')).resolves.toEqual({
      error: MESSAGES.invalidCode,
      signingIn: false,
    });
  });

  it('ends only this reset session when Supabase refuses the new password, and says a new code is needed', async () => {
    const auth = supabaseAuth({
      'POST /verify': () => session('ada@example.com'),
      'PUT /user': () => answer(422, { code: 'weak_password', message: 'Password should be at least 6 characters.', weak_password: { reasons: ['length'] } }),
      'POST /logout?scope=local': () => answer(204, null),
    });

    await expect(auth.confirmPasswordReset!('ada@example.com', '123456', 'short')).resolves.toEqual({
      error: 'Choose a stronger password. Your code has been used: wait a minute, then start again to get a new one.',
      signingIn: false,
    });
    expect(auth.requests).toEqual(['POST /verify', 'PUT /user', 'POST /logout?scope=local']);
  });

  it('logs a reset session it could not end', async () => {
    const auth = supabaseAuth({
      'POST /verify': () => session('ada@example.com'),
      'PUT /user': () => refusal(422, 'same_password', 'New password should be different from the old password.'),
      'POST /logout?scope=local': () => refusal(500, 'unexpected_failure', 'Database error'),
    });

    await auth.confirmPasswordReset!('ada@example.com', '123456', 'same-password-1');

    expect(console.error).toHaveBeenCalledWith(expect.stringContaining('could not end the reset session'), expect.anything());
  });

  it('is the version generated apps install', () => {
    const backbone = JSON.parse(readFileSync(join(__dirname, '../../../package.json'), 'utf8')) as { devDependencies: Record<string, string> };
    const installed = JSON.parse(readFileSync(join(__dirname, '../../../node_modules/@supabase/supabase-js/package.json'), 'utf8')) as { version: string };

    expect(backbone.devDependencies['@supabase/supabase-js']).toBe(TEMPLATE_VERSIONS.supabaseJs);
    expect(installed.version).toBe(TEMPLATE_VERSIONS.supabaseJs.slice(1));
  });
});
