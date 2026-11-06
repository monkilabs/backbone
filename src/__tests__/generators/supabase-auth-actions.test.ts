import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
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

    expect(Object.keys(useAuth).sort()).toEqual(['resetPassword', 'signIn', 'signOut', 'signUp', 'verifyEmail']);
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
