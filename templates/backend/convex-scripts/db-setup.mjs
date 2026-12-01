#!/usr/bin/env node
/**
 * Sets up a local Convex backend for development, with no prompt:
 *
 *   npm run db:setup                              # the backend, its keys and settings
 *   npm run db:setup -- --admin you@example.com   # and an admin who can sign in
 *
 * 1. Picks a local deployment that needs no Convex account, unless the
 *    checkout already names one. It refuses to touch a cloud or self-hosted
 *    one.
 * 2. Pushes the functions, which starts the backend and writes its address
 *    to .env.local (`npx convex dev --once`), unless `npx convex dev` is
 *    already running it.
 *
 *    Where .env.local is built from .env.d/ (`npm run env:sync`), the
 *    deployment goes in .env.d/app-runtime.env and the backend's address in
 *    .env.d/app-frontend.env, so the next sync keeps them.
 * 3. Sets what sign-in needs, unless already set: the session-signing keys
 *    (JWT_PRIVATE_KEY, JWKS) and SITE_URL. The keys travel through stdin,
 *    never on a command line.
 * 4. Writes email to the function log instead of sending it
 *    (EMAIL_LOG_ONLY, packages/email/src/resend.ts), so the sign-up codes
 *    show up where `npx convex dev` prints its logs. Lets seeding run
 *    (SEED_ALLOWED, convex/seed.ts).
 * 5. With --admin, makes that email a verified admin and prints its
 *    password, once.
 *
 * Running it again changes nothing that is already set.
 */
import { spawnSync } from 'node:child_process';
import { generateKeyPairSync } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

const ENV_FILE = '.env.local';

/** The variables an env file sets: `NAME=value` lines, comments and blanks skipped. */
export function parseEnv(text) {
  const vars = new Map();
  for (const line of text.split(/\r?\n/)) {
    const match = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/.exec(line);
    if (!match) continue;
    vars.set(match[1], match[2].replace(/^(['"])(.*)\1$/, '$2'));
  }
  return vars;
}

/**
 * Why this checkout's deployment is not one to set up here, or null. Only a
 * local deployment is: a cloud or self-hosted one has real users, and keys or
 * a log-only mailer set on it would be a change to production.
 */
export function deploymentProblem(env) {
  for (const name of ['CONVEX_SELF_HOSTED_URL', 'CONVEX_DEPLOY_KEY']) {
    if (env.get(name)) return `${name} is set, so this checkout talks to a real deployment. db:setup only sets up a local one.`;
  }
  const deployment = env.get('CONVEX_DEPLOYMENT');
  if (deployment && !/^(anonymous|local):/.test(deployment)) {
    return `CONVEX_DEPLOYMENT is ${deployment}, a cloud deployment. db:setup only sets up a local one.`;
  }
  return null;
}

/** The local deployment's name for a package: `anonymous:anonymous-<name>`, as `convex dev` itself names it. */
export function localDeploymentFor(packageName) {
  const name = String(packageName ?? 'app')
    .replace(/^@[^/]+\//, '')
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return `anonymous:anonymous-${name || 'app'}`;
}

/** Session-signing keys in the form @convex-dev/auth's own setup writes them (RS256). */
export function signingKeys() {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  return {
    // One line: the PEM's newlines become spaces, which the library undoes.
    JWT_PRIVATE_KEY: pem.trimEnd().replace(/\n/g, ' '),
    JWKS: JSON.stringify({ keys: [{ use: 'sig', ...publicKey.export({ format: 'jwk' }) }] }),
  };
}

/** The names `npx convex env list` prints, whether it shows values or only names. */
export function envNames(listing) {
  return new Set(
    listing
      .split(/\r?\n/)
      .map((line) => /^([A-Za-z_][A-Za-z0-9_]*)(=|$)/.exec(line.trim())?.[1])
      .filter(Boolean),
  );
}

function fail(message) {
  console.error(`db:setup: ${message}`);
  process.exit(1);
}

const readEnvFile = (file) => (existsSync(file) ? parseEnv(readFileSync(file, 'utf8')) : new Map());

/** Sets `NAME=value` in an env file: the line replaced if there is one, appended if not. */
export function withEnvLine(text, name, value) {
  const line = `${name}=${value}`;
  const pattern = new RegExp(`^\\s*(?:export\\s+)?${name}\\s*=.*$`, 'm');
  if (pattern.test(text)) return text.replace(pattern, () => line);
  return `${text}${text === '' || text.endsWith('\n') ? '' : '\n'}${line}\n`;
}

const setEnvLine = (file, name, value) => writeFileSync(file, withEnvLine(existsSync(file) ? readFileSync(file, 'utf8') : '', name, value));

const GENERATED = '# AUTO-GENERATED from .env.d';

/** Whether a Convex backend answers at `url` within a second. */
export async function answers(url) {
  try {
    const response = await fetch(new URL('/version', url), { signal: AbortSignal.timeout(1000) });
    return response.ok;
  } catch {
    return false;
  }
}

async function main() {
  const { values } = parseArgs({
    options: {
      admin: { type: 'string' },
      'site-url': { type: 'string', default: 'http://localhost:4200' },
      help: { type: 'boolean', short: 'h', default: false },
    },
  });
  if (values.help) {
    console.log('Usage: npm run db:setup [-- --admin you@example.com] [--site-url http://localhost:4200]');
    return;
  }

  // The golden path builds .env.local from .env.d/ (scripts/sync-env-local.sh);
  // a hand-kept .env.local is the other way, and gets the values directly.
  const scoped = existsSync('.env.d') && existsSync('scripts/sync-env-local.sh');
  if (scoped && existsSync(ENV_FILE) && !readFileSync(ENV_FILE, 'utf8').startsWith(GENERATED)) {
    fail(`${ENV_FILE} was not built from .env.d/. Move its values into .env.d/*.env (see .env.d/README.md), then run this again.`);
  }
  const sync = () => {
    const result = spawnSync('bash', ['scripts/sync-env-local.sh'], { stdio: ['ignore', 'ignore', 'inherit'] });
    if (result.status !== 0) fail('`npm run env:sync` failed.');
  };
  const RUNTIME = '.env.d/app-runtime.env';
  const FRONTEND = '.env.d/app-frontend.env';

  const env = new Map(readEnvFile(ENV_FILE));
  if (scoped) for (const file of [RUNTIME, FRONTEND]) for (const [name, value] of readEnvFile(file)) env.set(name, value);
  for (const [name, value] of Object.entries(process.env)) if (value) env.set(name, value);
  const problem = deploymentProblem(env);
  if (problem) fail(problem);

  const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
  if (!env.get('CONVEX_DEPLOYMENT')) {
    setEnvLine(scoped ? RUNTIME : ENV_FILE, 'CONVEX_DEPLOYMENT', localDeploymentFor(pkg.name));
    if (scoped) sync();
  }

  // A local backend refuses to start under any time zone but UTC.
  const childEnv = { ...process.env };
  delete childEnv.TZ;
  const convex = (args, { input, capture = false } = {}) => {
    const result = spawnSync('npx', ['convex', ...args], {
      env: childEnv,
      input,
      encoding: 'utf8',
      stdio: [input === undefined ? 'inherit' : 'pipe', capture ? 'pipe' : 'inherit', 'inherit'],
      shell: process.platform === 'win32',
    });
    if (result.status !== 0) fail(`\`npx convex ${args.slice(0, 2).join(' ')}\` failed (exit ${result.status ?? result.signal}).`);
    return result.stdout ?? '';
  };

  // `convex dev` in another terminal holds the backend and keeps its
  // functions pushed: a second one would be refused, and is not needed.
  const known = readEnvFile(ENV_FILE).get('NEXT_PUBLIC_CONVEX_URL');
  if (known && (await answers(known))) {
    console.log(`db:setup: the local backend at ${known} is already running.`);
  } else {
    console.log('db:setup: pushing the functions to the local backend…');
    convex(['dev', '--once', '--tail-logs', 'disable']);
  }

  // `convex dev` wrote the backend's address into .env.local; keep it where the next sync reads it.
  const url = readEnvFile(ENV_FILE).get('NEXT_PUBLIC_CONVEX_URL');
  if (scoped) {
    const written = readEnvFile(ENV_FILE);
    for (const name of ['NEXT_PUBLIC_CONVEX_URL', 'NEXT_PUBLIC_CONVEX_SITE_URL']) {
      if (written.get(name)) setEnvLine(FRONTEND, name, written.get(name));
    }
    // The mobile app reads the same address under Vite's prefix (.env.local.example).
    if (url && existsSync('apps/mobile')) setEnvLine(FRONTEND, 'VITE_CONVEX_URL', url);
    sync();
  }

  const set = envNames(convex(['env', 'list'], { capture: true }));
  const setIfMissing = (name, value) => {
    if (set.has(name)) return;
    // Through stdin: a value on the command line shows in the process list.
    convex(['env', 'set', name], { input: value });
    set.add(name);
  };
  if (!set.has('JWT_PRIVATE_KEY') || !set.has('JWKS')) {
    const keys = signingKeys();
    for (const name of ['JWT_PRIVATE_KEY', 'JWKS']) {
      set.delete(name);
      setIfMissing(name, keys[name]);
    }
  }
  setIfMissing('SITE_URL', values['site-url']);
  setIfMissing('EMAIL_LOG_ONLY', 'true');
  // A placeholder: the senders need some key to try, and log-only sends nothing.
  setIfMissing('AUTH_RESEND_KEY', 'log-only');
  setIfMissing('SEED_ALLOWED', 'true');

  let admin = '';
  if (values.admin) {
    const out = convex(['run', 'seed:user', JSON.stringify({ email: values.admin.trim(), role: 'admin' })], { capture: true });
    const { created, password } = JSON.parse(out);
    admin = created
      ? `Admin: ${values.admin} — password ${password} (shown once; change it in the app)`
      : `Admin: ${values.admin} already had an account; it is an admin now, its password unchanged.`;
  }

  const nx = existsSync('nx.json');
  console.log(
    [
      '',
      `db:setup: the local backend is ready${url ? ` at ${url}` : ''}.`,
      ...(admin ? [admin] : []),
      'Email is not sent: each message, sign-up codes included, is in the log `npx convex dev` prints.',
      'To send real email, set AUTH_RESEND_KEY and remove EMAIL_LOG_ONLY (`npx convex env remove EMAIL_LOG_ONLY`).',
      '',
      'Next, each in its own terminal:',
      `  ${nx ? 'npx nx run convex:dev' : 'npx convex dev'}`,
      `  ${pkg.scripts?.dev ? 'npm run dev' : 'npx nx serve web'}`,
    ].join('\n'),
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error('db:setup:', error);
    process.exit(1);
  });
}
