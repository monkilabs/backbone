#!/usr/bin/env node
/**
 * Sets up a local Convex backend for development, with no prompt:
 *
 *   npm run db:setup                              # the backend, its keys and settings
 *   npm run db:setup -- --admin you@example.com   # and an admin who can sign in
 *
 * 1. Uses the checkout's local deployment, or makes one that needs no Convex
 *    account. It refuses a cloud or self-hosted one, which has real users,
 *    named anywhere the Convex CLI or the env sync reads: .env, .env.local,
 *    .env.d/*.env or the environment. The CLI it runs gets that deployment
 *    pinned and every deployment credential emptied.
 * 2. Pushes the functions, which starts the backend and writes its name and
 *    address to .env.local (`npx convex dev --once`), unless `npx convex dev`
 *    is already running it. The CLI names a new deployment itself, so the
 *    name is read back from .env.local, never guessed.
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
import { existsSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

const ENV_FILE = '.env.local';
const RUNTIME = '.env.d/app-runtime.env';
const FRONTEND = '.env.d/app-frontend.env';
const GENERATED = '# AUTO-GENERATED from .env.d';

/**
 * The variables an env file sets, one line each, read as dotenv (which the
 * Convex CLI uses) reads them: `NAME=value` or `NAME: value`, quotes and
 * comments dropped. A value split over lines can be read differently; the CLI
 * calls are pinned below either way, so no line read here decides where they go.
 */
export function parseEnv(text) {
  const vars = new Map();
  for (const line of text.split(/\r\n?|\n/)) {
    const match = /^\s*(?:export\s+)?([\w.-]+)(?:\s*=\s*|:\s+)(.*?)\s*$/.exec(line);
    if (!match) continue;
    const quoted = /^(['"`])(.*?)\1/.exec(match[2]);
    vars.set(match[1], quoted ? quoted[2] : match[2].replace(/#.*$/, '').trim());
  }
  return vars;
}

/**
 * What points the Convex CLI at a self-hosted or cloud deployment instead of
 * a local one. CONVEX_DEPLOY_CONFIG, with the VERCEL_OIDC_TOKEN that
 * `vercel env pull` writes, makes the CLI mint a deploy key for the deployment
 * it names (convex 1.51.2, cli/lib/deploymentSelection.js, readOrMintDeployKey).
 */
const REAL_DEPLOYMENT_NAMES = ['CONVEX_SELF_HOSTED_URL', 'CONVEX_SELF_HOSTED_ADMIN_KEY', 'CONVEX_DEPLOY_KEY', 'CONVEX_DEPLOYMENT_TOKEN', 'CONVEX_DEPLOY_CONFIG'];
/**
 * Emptied for every CLI call as well, though not refused: VERCEL_OIDC_TOKEN,
 * which `vercel env pull` writes for every Vercel project, and the variables
 * that mark a hosting provider's build (convex 1.51.2, cli/lib/envvars.js,
 * getBuildEnvironment), VERCEL among them, which the same pull writes. In a
 * build, `convex dev` with no deployment named stops and asks for a cloud
 * deploy key. CONVEX_OVERRIDE_ACCESS_TOKEN is left alone: it is a Convex
 * login, which a `local:` deployment needs, and it reaches no deployment on
 * its own.
 */
const CLI_EMPTIED_NAMES = [...REAL_DEPLOYMENT_NAMES, 'VERCEL_OIDC_TOKEN', 'VERCEL', 'NETLIFY', 'CF_PAGES', 'WORKERS_CI'];

/**
 * Why these variables name a deployment that is not one to set up here, or
 * null. Only a local deployment is: a cloud or self-hosted one has real users,
 * and keys or a log-only mailer set on it would be a change to production.
 */
export function deploymentProblem(env) {
  for (const name of REAL_DEPLOYMENT_NAMES) {
    if (env.get(name)) return `${name} is set, so this checkout talks to a real deployment. db:setup only sets up a local one.`;
  }
  const deployment = env.get('CONVEX_DEPLOYMENT');
  // The CLI's own test (convex 1.51.1, cli/lib/deployment.js): a deployment is
  // local when its type is `local` or its name starts with `anonymous-`.
  if (deployment && !isLocalDeploymentName(deployment)) {
    // A deploy key pasted here is `prod:name|secret`: only the name is shown.
    const shown = deployment.split('|')[0];
    if (/^(?:dev|prod|preview):/.test(deployment)) return `CONVEX_DEPLOYMENT is ${shown}, a cloud deployment. db:setup only sets up a local one.`;
    return `CONVEX_DEPLOYMENT is ${shown}, which is not a deployment name db:setup recognises. It only sets up a local one: anonymous:anonymous-<name> or local:<name>.`;
  }
  return null;
}

/** Whether a CONVEX_DEPLOYMENT value names a deployment the CLI runs on this machine. */
export function isLocalDeploymentName(deployment) {
  return /^(?:anonymous:anonymous-|local:)[^:]+$/.test(deployment);
}

/** Whether `url` is served from this machine, as a local backend is. */
export function isLoopback(url) {
  try {
    return ['127.0.0.1', 'localhost', '[::1]'].includes(new URL(url).hostname);
  } catch {
    return false;
  }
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

const linePattern = (name) => new RegExp(`^[ \\t]*(?:export[ \\t]+)?${name}(?:[ \\t]*=|:[ \\t]).*$`, 'm');

/** Sets `NAME=value` in an env file's text: the line replaced if there is one, appended if not. */
export function withEnvLine(text, name, value) {
  const line = `${name}=${value}`;
  if (linePattern(name).test(text)) return text.replace(linePattern(name), () => line);
  return `${text}${text === '' || text.endsWith('\n') ? '' : '\n'}${line}\n`;
}

/** The env file's text without the lines that set any of `names`. */
export function withoutEnvLines(text, names) {
  return names.reduce((rest, name) => rest.replace(new RegExp(`${linePattern(name).source}\\n?`, 'gm'), ''), text);
}

/**
 * The prefixes `convex dev` writes the backend's address under, one per
 * framework it detects from package.json (convex 1.51.1, cli/lib/envvars.js):
 * the web app's first, so it wins where .env.local has more than one.
 */
const URL_PREFIXES = ['NEXT_PUBLIC_', 'VITE_', '', 'PUBLIC_', 'REACT_APP_', 'EXPO_PUBLIC_'];
/** Every name `convex dev` may write the address under: it picks one .env.local already has. */
const CLI_URL_NAMES = URL_PREFIXES.flatMap((prefix) => [`${prefix}CONVEX_URL`, `${prefix}CONVEX_SITE_URL`]);

/**
 * The backend's address of one kind (`CONVEX_URL` for the client,
 * `CONVEX_SITE_URL` for HTTP actions) and the name it is under: the name
 * the web app reads if it is set, or else the one `convex dev` wrote.
 */
export function addressIn(vars, kind) {
  for (const prefix of URL_PREFIXES) {
    const value = vars.get(`${prefix}${kind}`);
    if (value) return [`${prefix}${kind}`, value];
  }
  return [undefined, undefined];
}

/**
 * How to start the backend's watcher: an account-free deployment in agent
 * mode, so the CLI never asks to link it to an account, and without a time
 * zone, which the local backend refuses; any other through the workspace.
 */
export function watchCommand(deployment, nx) {
  if (/^anonymous:/.test(deployment ?? '')) return 'env -u TZ CONVEX_AGENT_MODE=anonymous npx convex dev';
  // A `local:` deployment runs the same local backend, which refuses any time zone but UTC.
  return `env -u TZ ${nx ? 'npx nx run convex:dev' : 'npx convex dev'}`;
}

/** Whether a Convex backend answers at `url` within a second. */
export async function answers(url) {
  try {
    const response = await fetch(new URL('/version', url), { signal: AbortSignal.timeout(1000) });
    return response.ok;
  } catch {
    return false;
  }
}

function fail(message) {
  console.error(`db:setup: ${message}`);
  process.exit(1);
}

const readEnvFile = (file) => (existsSync(file) ? parseEnv(readFileSync(file, 'utf8')) : new Map());
// A new file gets the mode the sync gives .env.local: .env.d holds keys.
const setEnvLine = (file, name, value) => writeFileSync(file, withEnvLine(existsSync(file) ? readFileSync(file, 'utf8') : '', name, value), { mode: 0o600 });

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

  // Every place a deployment can come from: .env and .env.local, which the
  // Convex CLI reads; each .env.d file, which the sync puts in .env.local; and
  // the environment. A real deployment named in any of them is refused.
  const dotEnv = readEnvFile('.env');
  const envLocal = readEnvFile(ENV_FILE);
  const sources = [
    ['.env', dotEnv],
    [ENV_FILE, envLocal],
  ];
  /** Each .env.d variable the sync puts in .env.local, with the file that holds it. */
  const inEnvD = new Map();
  for (const file of existsSync('.env.d') ? readdirSync('.env.d').filter((name) => name.endsWith('.env')).sort() : []) {
    const vars = readEnvFile(`.env.d/${file}`);
    sources.push([`.env.d/${file}`, vars]);
    if (scoped) for (const [name, value] of vars) inEnvD.set(name, { file: `.env.d/${file}`, value });
  }
  sources.push(['the environment', new Map(Object.entries(process.env).filter(([, value]) => value))]);
  for (const [where, vars] of sources) {
    const problem = deploymentProblem(vars);
    if (problem) fail(`${where}: ${problem}`);
  }
  const fileFor = (name) => (scoped ? (inEnvD.get(name)?.file ?? (name === 'CONVEX_DEPLOYMENT' ? RUNTIME : FRONTEND)) : ENV_FILE);

  // The CLI's own order: the environment, then .env.local (built from .env.d), then .env.
  const named = [process.env.CONVEX_DEPLOYMENT, inEnvD.get('CONVEX_DEPLOYMENT')?.value, envLocal.get('CONVEX_DEPLOYMENT'), dotEnv.get('CONVEX_DEPLOYMENT')].find(Boolean);
  if (scoped) {
    // What only .env.local holds would be lost at the sync: `convex dev` writes
    // the deployment and its address there, and a backend it runs is found by that address.
    const onlyInEnvLocal = [
      ['CONVEX_DEPLOYMENT', envLocal.get('CONVEX_DEPLOYMENT')],
      ['NEXT_PUBLIC_CONVEX_URL', addressIn(envLocal, 'CONVEX_URL')[1]],
      ['NEXT_PUBLIC_CONVEX_SITE_URL', addressIn(envLocal, 'CONVEX_SITE_URL')[1]],
    ];
    for (const [name, value] of onlyInEnvLocal) {
      if (!value || inEnvD.get(name)?.value) continue;
      setEnvLine(fileFor(name), name, value);
      inEnvD.set(name, { file: fileFor(name), value });
    }
    sync();
  }

  // A local backend refuses to start under any time zone but UTC.
  const childEnv = { ...process.env };
  delete childEnv.TZ;
  // The CLI fills only variables that are unset, and reads an empty one as
  // none (convex 1.51.1: loadProjectEnvironmentVariables, getEnv). So it takes
  // exactly the deployment checked above, or none, and no deployment
  // credentials, nor what mints one or marks a build, from a line the parse
  // above did not read.
  for (const name of CLI_EMPTIED_NAMES) childEnv[name] = '';
  childEnv.CONVEX_DEPLOYMENT = named ?? '';
  // Turned off, anonymous mode gives way to the CLI's project picker, which can make a cloud deployment.
  childEnv.CONVEX_ALLOW_ANONYMOUS = 'true';
  // Agent mode: no prompt. Without it, someone signed in to Convex is asked to
  // link an anonymous deployment to their account, and yes leads to the picker.
  const agentMode = (deployment) => {
    if (!deployment || deployment.startsWith('anonymous:')) childEnv.CONVEX_AGENT_MODE = 'anonymous';
    else delete childEnv.CONVEX_AGENT_MODE;
  };
  agentMode(named);

  const convex = (args, { input, capture = false, onFailure } = {}) => {
    const result = spawnSync('npx', ['convex', ...args], {
      env: childEnv,
      input,
      encoding: 'utf8',
      stdio: [input === undefined ? 'inherit' : 'pipe', capture ? 'pipe' : 'inherit', 'inherit'],
      shell: process.platform === 'win32',
    });
    if (result.status !== 0) {
      onFailure?.();
      fail(`\`npx convex ${args.slice(0, 2).join(' ')}\` failed (exit ${result.status ?? result.signal}).`);
    }
    return result.stdout ?? '';
  };

  // `convex dev` in another terminal holds the backend and keeps its
  // functions pushed: a second one would be refused, and is not needed.
  const [, known] = addressIn(readEnvFile(ENV_FILE), 'CONVEX_URL');
  /** The address lines a hand-kept .env.local had before the push: it has no copy in .env.d. */
  let taken = [];
  if (named && known && isLoopback(known) && (await answers(known))) {
    console.log(`db:setup: the local backend at ${known} is already running.`);
  } else {
    console.log('db:setup: pushing the functions to the local backend…');
    // A hand-kept .env.local, word for word, to put back if the push fails.
    const handKept = !scoped && existsSync(ENV_FILE) ? readFileSync(ENV_FILE, 'utf8') : undefined;
    // The CLI writes the backend's address only where .env.local names none,
    // leaves every one alone when it finds two names for it (the web's and the
    // mobile app's), and writes under a name .env.local already has. Taken
    // out here, they come back from the backend it starts.
    if (existsSync(ENV_FILE)) {
      if (!scoped) taken = CLI_URL_NAMES.filter((name) => envLocal.has(name));
      writeFileSync(ENV_FILE, withoutEnvLines(readFileSync(ENV_FILE, 'utf8'), CLI_URL_NAMES));
    }
    // With no deployment named, anonymous mode makes a local one. The CLI
    // picks its name (after the folder, or `anonymous-agent` in agent mode),
    // so it is read back, never guessed.
    // No terminal on stdin, so the CLI never asks: a backend upgrade goes ahead, and a login it would need fails.
    convex(['dev', '--once', '--tail-logs', 'disable'], {
      input: '',
      // The CLI writes .env.local before it pushes (convex 1.51.2: configure,
      // then runPush), so a push that fails on a type or schema error leaves
      // its local address under the names taken out above. A hand-kept file
      // gets its own text back, with only the local deployment the CLI made,
      // so the next run uses that one.
      onFailure: () => {
        if (handKept === undefined) return;
        const made = readEnvFile(ENV_FILE).get('CONVEX_DEPLOYMENT');
        writeFileSync(ENV_FILE, !named && made && isLocalDeploymentName(made) ? withEnvLine(handKept, 'CONVEX_DEPLOYMENT', made) : handKept);
      },
    });
  }

  // `convex dev` wrote the deployment and its address into .env.local; keep them where the next sync reads them.
  const written = readEnvFile(ENV_FILE);
  const deployment = named ?? written.get('CONVEX_DEPLOYMENT');
  if (!deployment) fail('`npx convex dev` named no deployment in .env.local.');
  const writtenProblem = deploymentProblem(new Map([['CONVEX_DEPLOYMENT', deployment]]));
  if (writtenProblem) fail(`\`npx convex dev\` chose a deployment: ${writtenProblem}`);
  childEnv.CONVEX_DEPLOYMENT = deployment;
  agentMode(deployment);
  if (!named) setEnvLine(fileFor('CONVEX_DEPLOYMENT'), 'CONVEX_DEPLOYMENT', deployment);
  const [urlName, url] = addressIn(written, 'CONVEX_URL');
  const [siteUrlName, siteUrl] = addressIn(written, 'CONVEX_SITE_URL');
  for (const [name, value] of [[urlName ?? 'NEXT_PUBLIC_CONVEX_URL', url], [siteUrlName ?? 'NEXT_PUBLIC_CONVEX_SITE_URL', siteUrl]]) {
    if (!value || !isLoopback(value)) fail(`\`npx convex dev\` left no local ${name} in ${ENV_FILE}${value ? ` (it holds ${value})` : ''}.`);
  }
  const keep = (name, value) => {
    const before = scoped ? inEnvD.get(name)?.value : envLocal.get(name);
    // Said as the line is rewritten, not in the summary: a later step that
    // fails would exit with the old address shown nowhere.
    if (before && before !== value) console.log(`db:setup: ${name} in ${fileFor(name)} was ${before}; it is ${value} now.`);
    setEnvLine(fileFor(name), name, value);
  };
  if (scoped) {
    keep('NEXT_PUBLIC_CONVEX_URL', url);
    keep('NEXT_PUBLIC_CONVEX_SITE_URL', siteUrl);
    // The mobile app reads the same address under Vite's prefix (.env.local.example).
    if (existsSync('apps/mobile')) keep('VITE_CONVEX_URL', url);
    sync();
  } else {
    // Each name a hand-kept .env.local had for the address points at the local backend now.
    for (const name of taken) keep(name, name.endsWith('_SITE_URL') ? siteUrl : url);
  }

  const set = envNames(convex(['env', 'list', '--names-only'], { capture: true }));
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
  if (set.has('SITE_URL') && process.argv.some((arg) => arg === '--site-url' || arg.startsWith('--site-url='))) {
    console.log('db:setup: SITE_URL was already set and is unchanged; `npx convex env set SITE_URL <url>` changes it.');
  }
  setIfMissing('SITE_URL', values['site-url']);
  // Missing only: set to false, it stays false, and email goes out for real.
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

  const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
  console.log(
    [
      '',
      `db:setup: the local backend is ready at ${url}.`,
      ...(admin ? [admin] : []),
      'Email is not sent: each message, sign-up codes included, is in the log `npx convex dev` prints.',
      'To send real email, set AUTH_RESEND_KEY, then `npx convex env set EMAIL_LOG_ONLY false`.',
      '',
      'Next, each in its own terminal:',
      `  ${watchCommand(deployment, existsSync('nx.json'))}`,
      `  ${pkg.scripts?.dev ? 'npm run dev' : 'npx nx serve web'}`,
    ].join('\n'),
  );
}

// Real paths: Node gives the module its real path, and argv[1] may go through
// a symlink. When the module is imported, argv[1] need not be a path at all.
if (process.argv[1] && existsSync(process.argv[1]) && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  main().catch((error) => {
    console.error('db:setup:', error);
    process.exit(1);
  });
}
