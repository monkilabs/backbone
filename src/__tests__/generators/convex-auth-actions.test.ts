import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from 'vitest';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import ts from 'typescript';
import { generateConvex } from '../../cli/generators/convex.js';

/*
 * Runs the auth-actions.ts that non-preset Convex scaffolds get (the preset's
 * copy is tested in the generated app). The file is generated from the real
 * templates, compiled with TypeScript and run with Convex faked at its imports.
 */

const OPTIONS = {
  projectName: 'my-project',
  framework: 'nextjs' as const,
  backend: 'convex' as const,
  cms: 'none' as const,
  testing: 'playwright' as const,
  deployment: 'none' as const,
  monorepo: 'turborepo' as const,
  mobile: 'none' as const,
  packages: { uiLib: true, emailLib: true, llmLib: false },
  payments: 'none' as const,
  observability: 'none' as const,
};

/** convex/values' ConvexError: an Error carrying `data` that survives redaction. */
class FakeConvexError<T> extends Error {
  constructor(readonly data: T) {
    super(typeof data === 'string' ? data : JSON.stringify(data));
  }
}

type AuthResult = { error: string | null; signingIn?: boolean };
type Auth = Record<'signIn' | 'signUp' | 'resendSignUpCode' | 'verifyEmail' | 'resetPassword' | 'confirmPasswordReset' | 'signOut', (...args: string[]) => Promise<AuthResult>>;

let outDir: string;
let compiled: string;

beforeAll(async () => {
  outDir = await mkdtemp(join(tmpdir(), 'backbone-auth-actions-'));
  await writeFile(join(outDir, 'package.json'), JSON.stringify({ name: 'app', dependencies: {} }));
  await generateConvex('my-project', outDir, OPTIONS);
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
  const signIn = vi.fn();
  const signOut = vi.fn();
  const storeLocale = vi.fn().mockResolvedValue(null);
  const modules: Record<string, unknown> = {
    '@convex-dev/auth/react': { useAuthActions: () => ({ signIn, signOut }) },
    'convex/react': { useMutation: () => storeLocale },
    'convex/values': { ConvexError: FakeConvexError },
    '../../../../convex/_generated/api': { api: { emailLocale: { storeLocale: 'emailLocale:storeLocale' } } },
  };
  const requireModule = (id: string) => {
    if (!(id in modules)) throw new Error(`auth-actions.ts imports ${id}, which this test does not provide`);
    return modules[id];
  };
  const module = { exports: {} as { useAuth?: () => Auth } };
  new Function('require', 'module', 'exports', compiled)(requireModule, module, module.exports);
  return { auth: module.exports.useAuth!(), signIn, signOut, storeLocale };
}

const invalidCredentials = () => new FakeConvexError({ code: 'InvalidCredentials' });
const productionError = () => new Error('[CONVEX A(auth:signIn)] [Request ID: 5f3a] Server Error\n  Called by client');
const devError = (reason: string) =>
  new Error(`[CONVEX A(auth:signIn)] [Request ID: 5f3a] Server Error\nUncaught Error: ${reason}\n    at handler (../convex/auth.ts:8:3)`);

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe('the standalone useAuth', () => {
  it('answers a reset for an email with an account and one without it the same way', async () => {
    const known = load();
    known.signIn.mockResolvedValue({ signingIn: false });
    const unknown = load();
    unknown.signIn.mockRejectedValue(invalidCredentials());

    await expect(known.auth.resetPassword('ada@example.com')).resolves.toEqual({ error: null });
    await expect(unknown.auth.resetPassword('nobody@example.com')).resolves.toEqual({ error: null });
  });

  it('does the same against a dev deployment without the server translation', async () => {
    const { auth, signIn } = load();
    signIn.mockRejectedValue(devError('InvalidAccountId'));

    await expect(auth.resetPassword('nobody@example.com')).resolves.toEqual({ error: null });
  });

  it('reports a reset that failed with a plain message, and logs the real error', async () => {
    const { auth, signIn } = load();
    const error = productionError();
    signIn.mockRejectedValue(error);

    await expect(auth.resetPassword('ada@example.com')).resolves.toEqual({ error: 'Password reset failed. Please try again.' });
    expect(console.error).toHaveBeenCalledWith('[auth] resetPassword failed:', error);
  });

  it.each([
    ['the server translation', invalidCredentials()],
    ['a dev deployment, for an unknown email', devError('InvalidAccountId')],
    ['a dev deployment, for a wrong password', devError('InvalidSecret')],
    ['a dev deployment, for a locked account', devError('TooManyFailedAttempts')],
  ])('signs in with one message for wrong credentials, from %s', async (_case, error) => {
    const { auth, signIn } = load();
    signIn.mockRejectedValue(error);

    await expect(auth.signIn('ada@example.com', 'wrong-password')).resolves.toEqual({
      error: 'Invalid email or password. After several failed attempts, wait a while before trying again.',
      signingIn: false,
    });
  });

  it.each([
    ['signIn', (auth: Auth) => auth.signIn('ada@example.com', 'hunter2hunter2'), 'Sign in failed. Please try again.'],
    ['signUp', (auth: Auth) => auth.signUp('ada@example.com', 'hunter2hunter2', 'Ada', 'Lovelace'), 'Sign up failed. Please try again.'],
    ['verifyEmail', (auth: Auth) => auth.verifyEmail('ada@example.com', '123456'), 'Verification failed. Check the code and try again.'],
    ['confirmPasswordReset', (auth: Auth) => auth.confirmPasswordReset('ada@example.com', '123456', 'hunter2hunter2'), 'Password reset failed. Check the code and try again.'],
  ])('%s never passes the server text to the page', async (_flow, act, message) => {
    const { auth, signIn } = load();
    signIn.mockRejectedValue(devError('TypeError: Cannot read properties of undefined (reading "_id")'));

    const result = await act(auth);

    expect(result.error).toBe(message);
  });

  it.each([
    ['verifyEmail', (auth: Auth) => auth.verifyEmail('ada@example.com', '123456')],
    ['confirmPasswordReset', (auth: Auth) => auth.confirmPasswordReset('ada@example.com', '123456', 'hunter2hunter2')],
  ])('%s says the code is wrong or expired, without logging it as a failure', async (_flow, act) => {
    const { auth, signIn } = load();
    signIn.mockRejectedValue(new FakeConvexError({ code: 'InvalidCode' }));

    expect((await act(auth)).error).toBe('That code is wrong or has expired. Check it, or start again to get a new one.');
    expect(console.error).not.toHaveBeenCalled();
  });

  it.each([
    ['the server refuses an existing address', new FakeConvexError({ code: 'AccountExists' })],
    ['a dev deployment reports a racing sign-up', devError('Account ada@example.com already exists')],
  ])('tells a sign-up that the account already exists when %s', async (_case, error) => {
    const { auth, signIn } = load();
    signIn.mockRejectedValue(error);

    await expect(auth.signUp('ada@example.com', 'hunter2hunter2', 'Ada', 'Lovelace')).resolves.toEqual({
      error: 'An account with this email already exists. Sign in to finish, or reset your password.',
    });
  });

  it('signs straight out again if a sign-up signed an existing account in', async () => {
    const { auth, signIn, signOut } = load();
    signIn.mockResolvedValue({ signingIn: true });

    await expect(auth.signUp('ada@example.com', 'hunter2hunter2', 'Ada', 'Lovelace')).resolves.toEqual({
      error: 'An account with this email already exists. Sign in to finish, or reset your password.',
    });
    expect(signOut).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['signIn', (auth: Auth) => auth.signIn('ada@example.com', 'hunter2hunter2')],
    ['signUp', (auth: Auth) => auth.signUp('ada@example.com', 'hunter2hunter2', 'Ada', 'Lovelace')],
  ])('%s says to wait when the address has had too many codes', async (_flow, act) => {
    const { auth, signIn } = load();
    signIn.mockRejectedValue(new FakeConvexError({ code: 'RateLimited' }));

    expect((await act(auth)).error).toBe('Too many attempts. Please try again later.');
  });

  it.each([true, false])('says whether setting a new password signed the account in (%s)', async (signingIn) => {
    const { auth, signIn } = load();
    signIn.mockResolvedValue({ signingIn });

    await expect(auth.confirmPasswordReset('ada@example.com', '123456', 'new-password-1')).resolves.toEqual({ error: null, signingIn });
    expect(signIn).toHaveBeenCalledWith('password', {
      email: 'ada@example.com',
      code: '123456',
      newPassword: 'new-password-1',
      flow: 'reset-verification',
    });
  });

  // Convex's sign-up already says when an address is taken, so the sign-up
  // step's new code may come from signing in again, as it always has.
  it("sends the sign-up step's new code by signing in again with the password", async () => {
    const { auth, signIn } = load();
    signIn.mockResolvedValue({ signingIn: false });

    await expect(auth.resendSignUpCode('ada@example.com', 'hunter2hunter2')).resolves.toEqual({ error: null, signingIn: false });
    expect(signIn).toHaveBeenCalledWith('password', { email: 'ada@example.com', password: 'hunter2hunter2', flow: 'signIn' });
  });

  it('stores the locale before each email flow and passes a sign-in through', async () => {
    const { auth, signIn, storeLocale } = load();
    signIn.mockResolvedValue({ signingIn: true });

    await expect(auth.signIn('ada@example.com', 'hunter2hunter2')).resolves.toEqual({ error: null, signingIn: true });
    expect(storeLocale).toHaveBeenCalledWith({ email: 'ada@example.com', locale: 'en' });
    expect(signIn).toHaveBeenCalledWith('password', { email: 'ada@example.com', password: 'hunter2hunter2', flow: 'signIn' });
  });
});
