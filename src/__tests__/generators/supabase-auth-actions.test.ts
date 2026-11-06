import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { access, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import ts from 'typescript';
import { generateSupabase } from '../../cli/generators/supabase.js';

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

function load() {
  const auth = {
    signInWithPassword: vi.fn(),
    signUp: vi.fn(),
    verifyOtp: vi.fn(),
    resetPasswordForEmail: vi.fn(),
    updateUser: vi.fn(),
    resend: vi.fn(),
    signOut: vi.fn(),
  };
  const modules: Record<string, unknown> = { '@supabase/supabase-js': { createClient: () => ({ auth }) } };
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

    expect(Object.keys(useAuth).sort()).toEqual(['confirmPasswordReset', 'resetPassword', 'signIn', 'signOut', 'signUp', 'verifyEmail']);
  });

  it('reports a sign-in that opened a session, so the page goes home', async () => {
    const { useAuth, auth } = load();
    auth.signInWithPassword.mockResolvedValue({ data: { session: { access_token: 't' } }, error: null });

    await expect(useAuth.signIn!('ada@example.com', 'hunter2hunter2')).resolves.toEqual({ error: null, signingIn: true });
  });

  it("reports Supabase's refusal, and no session", async () => {
    const { useAuth, auth } = load();
    auth.signInWithPassword.mockResolvedValue({ data: { session: null }, error: { message: 'Invalid login credentials' } });

    await expect(useAuth.signIn!('ada@example.com', 'wrong')).resolves.toEqual({ error: 'Invalid login credentials', signingIn: false });
  });

  it("confirms the sign-up code with Supabase's email OTP", async () => {
    const { useAuth, auth } = load();
    auth.verifyOtp.mockResolvedValue({ data: {}, error: null });

    await expect(useAuth.verifyEmail!('ada@example.com', '123456')).resolves.toEqual({ error: null });
    expect(auth.verifyOtp).toHaveBeenCalledWith({ email: 'ada@example.com', token: '123456', type: 'email' });
  });

  it('reports a wrong or expired code', async () => {
    const { useAuth, auth } = load();
    auth.verifyOtp.mockResolvedValue({ data: {}, error: { message: 'Token has expired or is invalid' } });

    await expect(useAuth.verifyEmail!('ada@example.com', '000000')).resolves.toEqual({ error: 'Token has expired or is invalid' });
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
    auth.resend.mockResolvedValue({ data: {}, error: { message: 'For security purposes, you can only request this after 42 seconds.' } });

    await expect(useAuth.signIn!('ada@example.com', 'hunter2hunter2')).resolves.toEqual({
      error: 'For security purposes, you can only request this after 42 seconds.',
      signingIn: false,
    });
  });

  it('answers an unknown address or a wrong password as before, without sending anything', async () => {
    const { useAuth, auth } = load();
    auth.signInWithPassword.mockResolvedValue({ data: { session: null, user: null }, error: { message: 'Invalid login credentials', code: 'invalid_credentials' } });

    await expect(useAuth.signIn!('nobody@example.com', 'hunter2hunter2')).resolves.toEqual({
      error: 'Invalid login credentials',
      signingIn: false,
    });
    expect(auth.resend).not.toHaveBeenCalled();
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

  it('still reports a reset request that failed', async () => {
    const { useAuth, auth } = load();
    auth.resetPasswordForEmail.mockResolvedValue({ data: null, error: { message: 'Error sending recovery email', code: 'unexpected_failure', status: 500 } });

    await expect(useAuth.resetPassword!('ada@example.com')).resolves.toEqual({ error: 'Error sending recovery email' });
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
    auth.verifyOtp.mockResolvedValue({ data: { session: null }, error: { message: 'Token has expired or is invalid' } });

    await expect(useAuth.confirmPasswordReset!('ada@example.com', '000000', 'new-password-1')).resolves.toEqual({
      error: 'Token has expired or is invalid',
      signingIn: false,
    });
    expect(auth.updateUser).not.toHaveBeenCalled();
  });

  it("reports a new password Supabase refuses", async () => {
    const { useAuth, auth } = load();
    auth.verifyOtp.mockResolvedValue({ data: { session: { access_token: 't' } }, error: null });
    auth.updateUser.mockResolvedValue({ data: { user: null }, error: { message: 'Password should be at least 6 characters.' } });

    await expect(useAuth.confirmPasswordReset!('ada@example.com', '123456', 'short')).resolves.toEqual({
      error: 'Password should be at least 6 characters.',
      signingIn: false,
    });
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
