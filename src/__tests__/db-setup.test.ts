import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { execFile, spawnSync } from 'node:child_process';
import { createPrivateKey, createPublicKey, sign, verify } from 'node:crypto';
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  addressIn,
  answers,
  deploymentProblem,
  envNames,
  isLoopback,
  parseEnv,
  signingKeys,
  watchCommand,
  withEnvLine,
  withoutEnvLines,
} from '../../templates/backend/convex-scripts/db-setup.mjs';

// The generated app's `npm run db:setup`: its helpers, then the script run as
// a black box in a scratch checkout, with a fake `npx` on PATH standing in for
// the Convex CLI. A run against a real local backend is done by hand.

describe('parseEnv', () => {
  it('reads lines as dotenv does: = or a colon, quotes and comments dropped', () => {
    const env = parseEnv(
      [
        '# AUTO-GENERATED from .env.d/*.env',
        'CONVEX_DEPLOYMENT=anonymous:anonymous-shop',
        '',
        'export NEXT_PUBLIC_CONVEX_URL="http://127.0.0.1:3210"',
        "SITE='http://localhost:4200'",
        'CONVEX_SELF_HOSTED_URL: https://db.example.test # staging',
        "QUOTED='a # b'",
        'EMPTY=',
        'not a line',
        'TRAILING="anonymous:x" # "dev:y"',
      ].join('\n'),
    );
    expect([...env]).toEqual([
      ['CONVEX_DEPLOYMENT', 'anonymous:anonymous-shop'],
      ['NEXT_PUBLIC_CONVEX_URL', 'http://127.0.0.1:3210'],
      ['SITE', 'http://localhost:4200'],
      ['CONVEX_SELF_HOSTED_URL', 'https://db.example.test'],
      ['QUOTED', 'a # b'],
      ['EMPTY', ''],
      ['TRAILING', 'anonymous:x'],
    ]);
    // Old Mac line endings: one line each, as dotenv reads them.
    expect([...parseEnv('A=1\rCONVEX_DEPLOYMENT=dev:foo\r')]).toEqual([
      ['A', '1'],
      ['CONVEX_DEPLOYMENT', 'dev:foo'],
    ]);
  });
});

describe('deploymentProblem', () => {
  it('lets a local deployment, or none yet, through', () => {
    expect(deploymentProblem(new Map())).toBeNull();
    expect(deploymentProblem(new Map([['CONVEX_DEPLOYMENT', 'anonymous:anonymous-shop']]))).toBeNull();
    expect(deploymentProblem(new Map([['CONVEX_DEPLOYMENT', 'local:local-ada-shop']]))).toBeNull();
  });

  // Keys, a log-only mailer and seeding, set on a real deployment, would be a
  // change to what its users rely on.
  it.each([
    ['CONVEX_SELF_HOSTED_URL', 'https://db.example.com'],
    ['CONVEX_SELF_HOSTED_ADMIN_KEY', 'key'],
    ['CONVEX_DEPLOY_KEY', 'prod:x|y'],
    ['CONVEX_DEPLOYMENT_TOKEN', 'prod:x|y'],
    // With a VERCEL_OIDC_TOKEN, the CLI mints a deploy key for the deployment it names.
    ['CONVEX_DEPLOY_CONFIG', '{"format":"vercelOidc","tokenAlias":"convex-prod"}'],
  ])('refuses %s, which points the CLI at a real deployment', (name, value) => {
    expect(deploymentProblem(new Map([[name, value]]))).toContain(`${name} is set`);
  });

  // `vercel env pull` writes it for every Vercel project; on its own it reaches no deployment.
  it('lets VERCEL_OIDC_TOKEN alone through', () => {
    expect(deploymentProblem(new Map([['VERCEL_OIDC_TOKEN', 'oidc-token']]))).toBeNull();
  });

  it.each(['dev:happy-otter-123', 'prod:shop-123', 'preview:shop-branch', 'dev:anonymous-agent'])('refuses %s, a cloud deployment', (deployment) => {
    expect(deploymentProblem(new Map([['CONVEX_DEPLOYMENT', deployment]]))).toBe(
      `CONVEX_DEPLOYMENT is ${deployment}, a cloud deployment. db:setup only sets up a local one.`,
    );
  });

  it.each(['anonymous-shop', 'anonymous:happy-animal-123', 'anonymous:dev:happy-animal-123', 'anonymous:local-foo', 'local:'])(
    'refuses %s, which is not how the CLI names a local deployment, and says it does not know the name',
    (deployment) => {
      const problem = deploymentProblem(new Map([['CONVEX_DEPLOYMENT', deployment]]));
      expect(problem).toContain(`CONVEX_DEPLOYMENT is ${deployment}, which is not a deployment name db:setup recognises.`);
      expect(problem).not.toContain('cloud');
    },
  );

  it('shows a deploy key pasted into CONVEX_DEPLOYMENT by its name only, never its secret', () => {
    expect(deploymentProblem(new Map([['CONVEX_DEPLOYMENT', 'prod:shop-123|eyJsecret-part']]))).toBe(
      'CONVEX_DEPLOYMENT is prod:shop-123, a cloud deployment. db:setup only sets up a local one.',
    );
  });
});

describe('isLoopback', () => {
  it('is true only for this machine', () => {
    expect(isLoopback('http://127.0.0.1:3210')).toBe(true);
    expect(isLoopback('http://localhost:3210')).toBe(true);
    expect(isLoopback('http://[::1]:3210')).toBe(true);
    expect(isLoopback('https://db.example.test')).toBe(false);
    expect(isLoopback('not a url')).toBe(false);
  });
});

describe('addressIn', () => {
  it("reads the web app's name first, and else the one `convex dev` wrote for the framework it found", () => {
    const vars = new Map([
      ['CONVEX_URL', 'http://127.0.0.1:3210'],
      ['CONVEX_SITE_URL', 'http://127.0.0.1:3211'],
    ]);
    expect(addressIn(vars, 'CONVEX_URL')).toEqual(['CONVEX_URL', 'http://127.0.0.1:3210']);
    expect(addressIn(vars, 'CONVEX_SITE_URL')).toEqual(['CONVEX_SITE_URL', 'http://127.0.0.1:3211']);
    vars.set('NEXT_PUBLIC_CONVEX_URL', 'http://127.0.0.1:3220');
    expect(addressIn(vars, 'CONVEX_URL')).toEqual(['NEXT_PUBLIC_CONVEX_URL', 'http://127.0.0.1:3220']);
    // An empty line names no address.
    expect(addressIn(new Map([['NEXT_PUBLIC_CONVEX_URL', '']]), 'CONVEX_URL')).toEqual([undefined, undefined]);
  });
});

describe('signingKeys', () => {
  it('makes an RS256 pair in the form @convex-dev/auth reads', () => {
    const { JWT_PRIVATE_KEY, JWKS } = signingKeys();
    // One line, as the library's own setup writes it; it puts the newlines back.
    expect(JWT_PRIVATE_KEY).not.toContain('\n');
    expect(JWT_PRIVATE_KEY).toMatch(/^-----BEGIN PRIVATE KEY----- .+ -----END PRIVATE KEY-----$/);
    const jwks = JSON.parse(JWKS) as { keys: Array<Record<string, string>> };
    expect(jwks.keys).toHaveLength(1);
    expect(jwks.keys[0]).toMatchObject({ use: 'sig', kty: 'RSA', e: 'AQAB' });

    // The public key verifies what the private one signs. The library reads
    // the key with jose's importPKCS8, which drops the whitespace in the body.
    const body = JWT_PRIVATE_KEY.replace(/-----(BEGIN|END) PRIVATE KEY-----/g, '').replace(/\s+/g, '');
    const privateKey = createPrivateKey({ key: Buffer.from(body, 'base64'), format: 'der', type: 'pkcs8' });
    const publicKey = createPublicKey({ key: jwks.keys[0], format: 'jwk' });
    const signature = sign('sha256', Buffer.from('token'), privateKey);
    expect(verify('sha256', Buffer.from('token'), publicKey, signature)).toBe(true);
  });
});

describe('envNames', () => {
  it('reads the names whether the listing shows values or only names', () => {
    expect([...envNames('JWKS={"keys":[]}\nSITE_URL=http://localhost:4200\n')]).toEqual(['JWKS', 'SITE_URL']);
    expect([...envNames('JWKS\nSITE_URL\nListed names only because an AI agent appears to be running this command.\n')]).toEqual([
      'JWKS',
      'SITE_URL',
    ]);
  });
});

describe('withEnvLine', () => {
  it('replaces the line that sets a name, in either syntax, or appends one', () => {
    expect(withEnvLine('A=1\nB=2\n', 'A', '3')).toBe('A=3\nB=2\n');
    expect(withEnvLine('A=1\n\nB: 2\n', 'B', '3')).toBe('A=1\n\nB=3\n');
    expect(withEnvLine('A=1', 'B', '2')).toBe('A=1\nB=2\n');
    expect(withEnvLine('', 'B', '2')).toBe('B=2\n');
    // A value is written as given, `$` and all.
    expect(withEnvLine('A=1\n', 'A', 'x$&y')).toBe('A=x$&y\n');
  });
});

describe('withoutEnvLines', () => {
  it('takes out the lines that set the names, and keeps the rest', () => {
    expect(withoutEnvLines('# head\nA=1\n\nURL=x\nB=2\nURL: y\n', ['URL'])).toBe('# head\nA=1\n\nB=2\n');
  });
});

describe('watchCommand', () => {
  it('runs every local deployment without a time zone: an account-free one in agent mode, a team one through the workspace', () => {
    expect(watchCommand('anonymous:anonymous-shop', true)).toBe('env -u TZ CONVEX_AGENT_MODE=anonymous npx convex dev');
    expect(watchCommand('anonymous:anonymous-shop', false)).toBe('env -u TZ CONVEX_AGENT_MODE=anonymous npx convex dev');
    expect(watchCommand('local:local-ada-shop', true)).toBe('env -u TZ npx nx run convex:dev');
    expect(watchCommand('local:local-ada-shop', false)).toBe('env -u TZ npx convex dev');
  });
});

describe('answers', () => {
  it('is true for a backend that answers /version, and false when nothing listens', async () => {
    const server = createServer((req, res) => {
      res.writeHead(req.url === '/version' ? 200 : 404).end('unknown');
    });
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    const { port } = server.address() as AddressInfo;
    try {
      expect(await answers(`http://127.0.0.1:${port}`)).toBe(true);
    } finally {
      await new Promise((done) => server.close(done));
    }
    expect(await answers(`http://127.0.0.1:${port}`)).toBe(false);
  });
});

const TEMPLATES = resolve(dirname(fileURLToPath(import.meta.url)), '../../templates');
const SCRIPT = join(TEMPLATES, 'backend/convex-scripts/db-setup.mjs');
const SYNC = join(TEMPLATES, 'nx/scripts/sync-env-local.sh');

/**
 * Emptied for every call (convex 1.51.2): what points the CLI at a real
 * deployment or mints a deploy key for one (cli/lib/deploymentSelection.js),
 * and what marks a hosting provider's build (cli/lib/envvars.js,
 * getBuildEnvironment).
 */
const EMPTIED_NAMES = [
  'CONVEX_SELF_HOSTED_URL',
  'CONVEX_SELF_HOSTED_ADMIN_KEY',
  'CONVEX_DEPLOY_KEY',
  'CONVEX_DEPLOYMENT_TOKEN',
  'CONVEX_DEPLOY_CONFIG',
  'VERCEL_OIDC_TOKEN',
  'VERCEL',
  'NETLIFY',
  'CF_PAGES',
  'WORKERS_CI',
];

// Records each call with the deployment and credentials it was given, and
// each call that carried a Convex login. Plays `convex dev --once` the way
// the real CLI does: it stops in a hosting provider's build with no
// deployment named, else writes .env.local, then pushes. Keeps the names
// `convex env set` was given.
const FAKE_NPX = `#!/usr/bin/env bash
echo "$* | TZ=\${TZ-unset} AGENT=\${CONVEX_AGENT_MODE-unset} ALLOW=\${CONVEX_ALLOW_ANONYMOUS-unset} DEPLOYMENT=\${CONVEX_DEPLOYMENT-unset} CREDS=[${EMPTIED_NAMES.map((name) => `\${${name}-unset}`).join('|')}]" >> "$FAKE_DIR/calls"
if [ -n "\${CONVEX_OVERRIDE_ACCESS_TOKEN-}" ]; then echo "$1 $2" >> "$FAKE_DIR/logins"; fi
# What the CLI sees for a variable: the environment's value when it is set,
# even empty, else the line in .env.local.
seen() {
  if [ -n "\${!1+set}" ]; then printf '%s' "\${!1}"; else sed -n "s/^$1=//p" .env.local 2>/dev/null | head -1; fi
}
case "$1 $2" in
  "convex dev")
    # What a prompt would read: an answer typed into db:setup must never reach the CLI.
    if read -r -t 2 answer; then echo "$answer" >> "$FAKE_DIR/dev-stdin"; fi
    if [ -z "$(seen CONVEX_DEPLOYMENT)" ] && [ -n "$(seen VERCEL)$(seen NETLIFY)$(seen CF_PAGES)$(seen WORKERS_CI)" ]; then
      echo 'Vercel build environment detected but no Convex deployment configuration found.' >&2
      exit 1
    fi
    # As the CLI does: a new deployment's name only when none is named, the
    # address only where .env.local has no name for it at all, under the
    # framework's prefix, and the site address under CONVEX_SITE_URL when
    # .env.local already has that name.
    if [ -z "\${CONVEX_DEPLOYMENT-}" ] && ! grep -q '^CONVEX_DEPLOYMENT=.' .env.local 2>/dev/null; then
      echo "CONVEX_DEPLOYMENT=\${FAKE_DEPLOYMENT:-anonymous:anonymous-agent}" >> .env.local
    fi
    if ! grep -qE '^[A-Z_]*CONVEX_URL=' .env.local 2>/dev/null; then
      prefix="\${FAKE_PREFIX-NEXT_PUBLIC_}"
      site="\${prefix}CONVEX_SITE_URL"
      if grep -qE '^CONVEX_SITE_URL=' .env.local 2>/dev/null; then site=CONVEX_SITE_URL; fi
      printf '%sCONVEX_URL=%s\\n%s=http://127.0.0.1:3211\\n' "$prefix" "\${FAKE_URL:-http://127.0.0.1:3210}" "$site" >> .env.local
    fi
    # The CLI writes .env.local before it pushes, so a failed push (a type or
    # schema error) leaves what it wrote.
    if [ -n "\${FAKE_DEV_FAILS-}" ]; then exit 3; fi ;;
  "convex env")
    if [ "$3" = list ]; then
      cat "$FAKE_DIR/env-names" 2>/dev/null || true
    else
      value="$(cat)"
      echo "$4" >> "$FAKE_DIR/env-names"
      printf '%s\\t%s\\n' "$4" "$value" >> "$FAKE_DIR/env-values"
    fi ;;
  "convex run")
    if [ -n "\${FAKE_RUN_FAILS-}" ]; then exit 4; fi
    case "$3" in
      seed:user) echo '{"created":true,"password":"the-password-shown-once"}' ;;
    esac ;;
esac
`;

/** Every name in EMPTIED_NAMES, set and empty. */
const EMPTIED = `CREDS=[${EMPTIED_NAMES.map(() => '').join('|')}]`;
/** What every call gets: no time zone, no prompt, anonymous mode on, and every deployment credential emptied. */
const PINNED = `TZ=unset AGENT=anonymous ALLOW=true DEPLOYMENT=anonymous:anonymous-agent ${EMPTIED}`;
/** The same before any deployment exists: pinned to none. */
const UNNAMED = `TZ=unset AGENT=anonymous ALLOW=true DEPLOYMENT= ${EMPTIED}`;
const GENERATED = '# AUTO-GENERATED from .env.d/*.env\n';
const RUNTIME = '.env.d/app-runtime.env';
const FRONTEND = '.env.d/app-frontend.env';

describe('npm run db:setup', () => {
  let dir: string;
  let fake: string;

  // A scaffolded Nx checkout: .env.local built from .env.d/, in a folder
  // named differently from the package, as `backbone shop` run elsewhere is.
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'db-setup-'));
    fake = join(dir, '.fake');
    mkdirSync(fake);
    writeFileSync(join(fake, 'npx'), FAKE_NPX);
    chmodSync(join(fake, 'npx'), 0o755);
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: '@acme/shop', scripts: {} }));
    writeFileSync(join(dir, 'nx.json'), '{}');
    mkdirSync(join(dir, '.env.d'));
    mkdirSync(join(dir, 'scripts'));
    copyFileSync(SYNC, join(dir, 'scripts', 'sync-env-local.sh'));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  /** Only PATH and what the test gives it reach the script: none of this shell's Convex variables. */
  const childEnv = (env: Record<string, string>) => ({ PATH: `${fake}:${process.env['PATH'] ?? ''}`, FAKE_DIR: fake, TZ: 'Europe/Prague', ...env });

  function setup(args: string[] = [], env: Record<string, string> = {}, input?: string) {
    const r = spawnSync(process.execPath, [SCRIPT, ...args], { cwd: dir, encoding: 'utf8', env: childEnv(env), input });
    return { code: r.status, out: r.stdout, err: r.stderr };
  }

  /** The same, without blocking this process: for a test that serves something the script calls. */
  function setupAsync(args: string[] = [], env: Record<string, string> = {}) {
    return new Promise<{ code: number; out: string; err: string }>((done) => {
      execFile(process.execPath, [SCRIPT, ...args], { cwd: dir, encoding: 'utf8', env: childEnv(env) }, (error, out, err) =>
        done({ code: error ? Number(error.code ?? 1) : 0, out, err }),
      );
    });
  }

  const write = (file: string, text: string) => writeFileSync(join(dir, file), text);
  const read = (file: string) => (existsSync(join(dir, file)) ? readFileSync(join(dir, file), 'utf8') : '');
  const calls = () => read('.fake/calls').split('\n').filter(Boolean);
  const setNames = () => read('.fake/env-values').split('\n').filter(Boolean).map((line) => line.split('\t')[0]);

  it.each([
    ['a self-hosted backend in another .env.d file', () => write('.env.d/ops.env', 'CONVEX_SELF_HOSTED_URL=https://db.example.test\n'), {}, '.env.d/ops.env: CONVEX_SELF_HOSTED_URL is set'],
    // The Convex CLI reads .env after .env.local.
    ['a self-hosted backend in .env', () => write('.env', 'CONVEX_SELF_HOSTED_URL=https://db.example.test\nCONVEX_SELF_HOSTED_ADMIN_KEY=key\n'), {}, '.env: CONVEX_SELF_HOSTED_URL is set'],
    ['an admin key in .env.local', () => write('.env.local', `${GENERATED}CONVEX_SELF_HOSTED_ADMIN_KEY=key\n`), {}, '.env.local: CONVEX_SELF_HOSTED_ADMIN_KEY is set'],
    ['a deploy key in the environment', () => undefined, { CONVEX_DEPLOY_KEY: 'prod:abc' }, 'the environment: CONVEX_DEPLOY_KEY is set'],
    ["the CLI's other name for a deploy key", () => undefined, { CONVEX_DEPLOYMENT_TOKEN: 'prod:abc' }, 'the environment: CONVEX_DEPLOYMENT_TOKEN is set'],
    [
      'the Vercel route to a minted deploy key',
      () => write('.env.d/vercel.env', 'VERCEL_OIDC_TOKEN=oidc-token\nCONVEX_DEPLOY_CONFIG={"format":"vercelOidc","tokenAlias":"convex-prod"}\n'),
      {},
      '.env.d/vercel.env: CONVEX_DEPLOY_CONFIG is set',
    ],
    ['a cloud deployment, written with a colon', () => write(RUNTIME, 'CONVEX_DEPLOYMENT: prod:shop-123\n'), {}, 'CONVEX_DEPLOYMENT is prod:shop-123, a cloud deployment'],
    ['a deployment name it does not know', () => undefined, { CONVEX_DEPLOYMENT: 'anonymous-shop' }, 'CONVEX_DEPLOYMENT is anonymous-shop, which is not a deployment name db:setup recognises'],
    ['a hand-kept .env.local where .env.d builds it', () => write('.env.local', 'CONVEX_DEPLOYMENT=anonymous:x\n'), {}, '.env.local was not built from .env.d/'],
  ])('refuses %s, before running anything', (_label, arrange, env, message) => {
    arrange();
    const { code, err } = setup([], env);
    expect(code).toBe(1);
    expect(err).toContain(message);
    expect(calls()).toEqual([]);
  });

  it('never prints the secret of a deploy key pasted into CONVEX_DEPLOYMENT', () => {
    write(RUNTIME, 'CONVEX_DEPLOYMENT=prod:shop-123|eyJsecret-part\n');
    const refused = setup();
    expect(refused.code).toBe(1);
    expect(refused.err).toContain('CONVEX_DEPLOYMENT is prod:shop-123, a cloud deployment');
    expect(`${refused.out}${refused.err}`).not.toContain('eyJsecret-part');

    // The same when the CLI is the one that wrote it.
    rmSync(join(dir, RUNTIME));
    const chosen = setup([], { FAKE_DEPLOYMENT: 'prod:shop-123|eyJsecret-part' });
    expect(chosen.code).toBe(1);
    expect(chosen.err).toContain('`npx convex dev` chose a deployment: CONVEX_DEPLOYMENT is prod:shop-123, a cloud deployment');
    expect(`${chosen.out}${chosen.err}`).not.toContain('eyJsecret-part');
  });

  it('empties what mints a deploy key, or marks a build, for every call, wherever it was set', () => {
    // Not refused: `vercel env pull` writes these for every Vercel project.
    write('.env.d/vercel.env', 'VERCEL="1"\nVERCEL_ENV="development"\nVERCEL_OIDC_TOKEN="oidc-token"\n');
    const { code, err } = setup([], { VERCEL_OIDC_TOKEN: 'oidc-token', NETLIFY: 'true', CF_PAGES: '1', WORKERS_CI: '1' });
    expect(err).toBe('');
    expect(code).toBe(0);
    const [dev, ...rest] = calls();
    expect(dev).toBe(`convex dev --once --tail-logs disable | ${UNNAMED}`);
    expect(rest.every((call) => call.endsWith(PINNED))).toBe(true);
    expect(read('.fake/calls')).not.toContain('oidc-token');
  });

  it('passes a Convex login through, which a `local:` deployment needs', () => {
    write('.env.local', `${GENERATED}CONVEX_DEPLOYMENT=local:local-ada-shop\n`);
    const { code } = setup([], { CONVEX_OVERRIDE_ACCESS_TOKEN: 'access-token' });
    expect(code).toBe(0);
    const logins = read('.fake/logins').split('\n').filter(Boolean);
    expect(logins.length).toBeGreaterThan(0);
    expect(logins).toHaveLength(calls().length);
  });

  it('shows the address it replaced in .env.d at once, so a later step that fails does not lose it', () => {
    write(FRONTEND, 'NEXT_PUBLIC_CONVEX_URL=https://my-team-backend.example.test\n');
    const { code, out, err } = setup(['--admin', 'ada@example.com'], { FAKE_RUN_FAILS: '1' });
    expect(code).toBe(1);
    expect(err).toContain('`npx convex run seed:user` failed (exit 4)');
    expect(out).toContain(`NEXT_PUBLIC_CONVEX_URL in ${FRONTEND} was https://my-team-backend.example.test; it is http://127.0.0.1:3210 now.`);
  });

  it('sets up a fresh checkout: a local deployment, the keys through stdin, log-only email and seeding', () => {
    mkdirSync(join(dir, 'apps', 'mobile'), { recursive: true });
    const { code, out, err } = setup();
    expect(err).toBe('');
    expect(code).toBe(0);

    // The deployment `convex dev` made, read back into .env.d so the next sync keeps it.
    expect(read(RUNTIME)).toBe('CONVEX_DEPLOYMENT=anonymous:anonymous-agent\n');
    expect(read(FRONTEND)).toBe(
      'NEXT_PUBLIC_CONVEX_URL=http://127.0.0.1:3210\nNEXT_PUBLIC_CONVEX_SITE_URL=http://127.0.0.1:3211\nVITE_CONVEX_URL=http://127.0.0.1:3210\n',
    );
    // .env.d holds keys: a file the script makes is as private as .env.local.
    expect(statSync(join(dir, RUNTIME)).mode & 0o777).toBe(0o600);
    expect(statSync(join(dir, FRONTEND)).mode & 0o777).toBe(0o600);
    expect(read('.env.local')).toMatch(/^# AUTO-GENERATED from \.env\.d/);

    const [dev, ...rest] = calls();
    // Pinned to no deployment, so the CLI reads none from a file; never a time zone (the backend refuses one).
    expect(dev).toBe(`convex dev --once --tail-logs disable | ${UNNAMED}`);
    // From then on, every call is pinned to the deployment it made.
    expect(rest.length).toBeGreaterThan(0);
    expect(rest.every((call) => call.endsWith(PINNED))).toBe(true);
    expect(rest[0]).toBe(`convex env list --names-only | ${PINNED}`);
    expect(setNames()).toEqual(['JWT_PRIVATE_KEY', 'JWKS', 'SITE_URL', 'EMAIL_LOG_ONLY', 'AUTH_RESEND_KEY', 'SEED_ALLOWED']);
    expect(read('.fake/env-values')).toContain('SEED_ALLOWED\ttrue');
    expect(read('.fake/env-values')).toContain('EMAIL_LOG_ONLY\ttrue');
    expect(read('.fake/env-values')).toContain('SITE_URL\thttp://localhost:4200');
    // Values travel through stdin: none is on a command line.
    expect(read('.fake/calls')).not.toMatch(/PRIVATE KEY|"keys"|localhost:4200|log-only/);

    expect(out).toContain('db:setup: the local backend is ready at http://127.0.0.1:3210.');
    expect(out).toContain('`npx convex env set EMAIL_LOG_ONLY false`');
    expect(out).toContain('  env -u TZ CONVEX_AGENT_MODE=anonymous npx convex dev\n');
    expect(out).not.toContain('Admin:');
  });

  it('gives `convex dev` no terminal, so a yes typed into db:setup never answers a prompt', () => {
    // A yes to "link it now?" leads to the project picker, which can make a cloud deployment.
    expect(setup([], {}, 'y\ny\n').code).toBe(0);
    expect(read('.fake/dev-stdin')).toBe('');
  });

  it('keeps the name the CLI gave the deployment, never one made from the package or the folder', () => {
    const { code } = setup([], { FAKE_DEPLOYMENT: 'anonymous:anonymous-elsewhere' });
    expect(code).toBe(0);
    expect(read(RUNTIME)).toBe('CONVEX_DEPLOYMENT=anonymous:anonymous-elsewhere\n');
    expect(read('.env.local')).toContain('CONVEX_DEPLOYMENT=anonymous:anonymous-elsewhere\n');
    expect(read('.env.local')).not.toContain('anonymous-shop');
  });

  it('changes nothing that is already set when run again', () => {
    expect(setup().code).toBe(0);
    const setBefore = setNames();
    const frontend = read(FRONTEND);

    const { code, out } = setup();
    expect(code).toBe(0);
    expect(setNames()).toEqual(setBefore);
    // The deployment is named now, and pinned.
    expect(calls().filter((call) => call.startsWith('convex dev')).at(-1)).toBe(`convex dev --once --tail-logs disable | ${PINNED}`);
    expect(read(RUNTIME)).toBe('CONVEX_DEPLOYMENT=anonymous:anonymous-agent\n');
    expect(read(FRONTEND)).toBe(frontend);
    expect(out).not.toContain(' was ');
  });

  it('writes no VITE_CONVEX_URL without a mobile app', () => {
    expect(setup().code).toBe(0);
    expect(read(FRONTEND)).not.toContain('VITE_CONVEX_URL');
  });

  it('fills an empty CONVEX_DEPLOYMENT line where it stands', () => {
    write(RUNTIME, 'CONVEX_DEPLOYMENT=\nOTHER=1\n');
    expect(setup().code).toBe(0);
    expect(read(RUNTIME)).toBe('CONVEX_DEPLOYMENT=anonymous:anonymous-agent\nOTHER=1\n');
  });

  it('points the apps at the local backend when .env.d pointed them elsewhere, and says so', () => {
    mkdirSync(join(dir, 'apps', 'mobile'), { recursive: true });
    write(FRONTEND, 'NEXT_PUBLIC_CONVEX_URL=https://db.example.test\nVITE_CONVEX_URL=https://db.example.test\n');
    const { code, out } = setup();
    expect(code).toBe(0);
    expect(read(FRONTEND)).toBe(
      'NEXT_PUBLIC_CONVEX_URL=http://127.0.0.1:3210\nVITE_CONVEX_URL=http://127.0.0.1:3210\nNEXT_PUBLIC_CONVEX_SITE_URL=http://127.0.0.1:3211\n',
    );
    expect(out).toContain(`NEXT_PUBLIC_CONVEX_URL in ${FRONTEND} was https://db.example.test; it is http://127.0.0.1:3210 now.`);
  });

  it('replaces a stale site address when .env.d also has the name CONVEX_SITE_URL', () => {
    // The CLI writes under a name .env.local already has.
    write(FRONTEND, 'CONVEX_SITE_URL=\nNEXT_PUBLIC_CONVEX_SITE_URL=https://old.example.test\n');
    const { code, out } = setup();
    expect(code).toBe(0);
    expect(read(FRONTEND)).toContain('NEXT_PUBLIC_CONVEX_SITE_URL=http://127.0.0.1:3211\n');
    expect(read(FRONTEND)).toContain('CONVEX_SITE_URL=\n');
    expect(out).toContain(`NEXT_PUBLIC_CONVEX_SITE_URL in ${FRONTEND} was https://old.example.test`);
  });

  it('reads the address under the name the CLI picked for the framework, and gives the apps theirs', () => {
    // A root package.json without `next`: the CLI writes CONVEX_URL.
    const { code, out } = setup([], { FAKE_PREFIX: '' });
    expect(code).toBe(0);
    expect(read(FRONTEND)).toBe('NEXT_PUBLIC_CONVEX_URL=http://127.0.0.1:3210\nNEXT_PUBLIC_CONVEX_SITE_URL=http://127.0.0.1:3211\n');
    expect(out).toContain('ready at http://127.0.0.1:3210.');
  });

  it('refuses a cloud deployment the CLI chose, before setting anything on it', () => {
    const { code, err } = setup([], { FAKE_DEPLOYMENT: 'dev:happy-cat-123' });
    expect(code).toBe(1);
    expect(err).toContain('`npx convex dev` chose a deployment: CONVEX_DEPLOYMENT is dev:happy-cat-123');
    expect(setNames()).toEqual([]);
    expect(read(RUNTIME)).toBe('');
  });

  it('refuses an address the CLI left that is not local', () => {
    const { code, err } = setup([], { FAKE_URL: 'https://db.example.test' });
    expect(code).toBe(1);
    expect(err).toContain('`npx convex dev` left no local NEXT_PUBLIC_CONVEX_URL in .env.local (it holds https://db.example.test)');
    expect(setNames()).toEqual([]);
  });

  it.each([
    ['only .env.local named', {}],
    // direnv exports .env.local (.envrc), so the environment holds the same name.
    ['.env.local named, and direnv exported', { CONVEX_DEPLOYMENT: 'local:local-ada-shop' }],
  ])("keeps the team's local deployment that %s, and starts it through Nx", (_label, env) => {
    write('.env.local', `${GENERATED}CONVEX_DEPLOYMENT=local:local-ada-shop\n`);
    const { code, out } = setup([], env);
    expect(code).toBe(0);
    expect(read(RUNTIME)).toBe('CONVEX_DEPLOYMENT=local:local-ada-shop\n');
    expect(calls()).toContain(`convex dev --once --tail-logs disable | TZ=unset AGENT=unset ALLOW=true DEPLOYMENT=local:local-ada-shop ${EMPTIED}`);
    expect(out).toContain('  env -u TZ npx nx run convex:dev\n');
  });

  it('keeps anonymous mode on when the shell turned it off, so the CLI never opens its project picker', () => {
    expect(setup([], { CONVEX_ALLOW_ANONYMOUS: 'false' }).code).toBe(0);
    expect(calls().every((call) => call.includes(' ALLOW=true '))).toBe(true);
  });

  it('finds the backend `convex dev` runs when only .env.local held its address', async () => {
    const server = createServer((request, response) => {
      response.writeHead(request.url === '/version' ? 200 : 404).end();
    });
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    const address = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    try {
      // Under the name the CLI picks without `next` in package.json.
      write('.env.local', `${GENERATED}CONVEX_DEPLOYMENT=anonymous:anonymous-shop\nCONVEX_URL=${address}\nCONVEX_SITE_URL=http://127.0.0.1:3211\n`);
      const { code, out } = await setupAsync();
      expect(code).toBe(0);
      expect(out).toContain(`the local backend at ${address} is already running`);
      expect(calls().some((call) => call.startsWith('convex dev'))).toBe(false);
      expect(read(FRONTEND)).toBe(`NEXT_PUBLIC_CONVEX_URL=${address}\nNEXT_PUBLIC_CONVEX_SITE_URL=http://127.0.0.1:3211\n`);
      expect(read(RUNTIME)).toBe('CONVEX_DEPLOYMENT=anonymous:anonymous-shop\n');
    } finally {
      await new Promise((done) => server.close(done));
    }
  });

  it('runs when started through a symlink', () => {
    symlinkSync(SCRIPT, join(dir, 'linked-db-setup.mjs'));
    const r = spawnSync(process.execPath, [join(dir, 'linked-db-setup.mjs'), '--help'], { encoding: 'utf8' });
    expect(r.stdout).toContain('Usage: npm run db:setup');
  });

  it('imports, without running, where argv[1] is not a path', () => {
    // `node -e <code> <arg>` gives the module that arg as argv[1].
    const code = `import(${JSON.stringify(pathToFileURL(SCRIPT).href)}).then((m) => console.log(typeof m.deploymentProblem))`;
    const r = spawnSync(process.execPath, ['--input-type=module', '-e', code, 'not-a-path'], { cwd: dir, encoding: 'utf8' });
    expect(r.stderr).toBe('');
    expect(r.status).toBe(0);
    expect(r.stdout).toBe('function\n');
    expect(calls()).toEqual([]);
  });

  it('says so when --site-url meets a SITE_URL already set', () => {
    expect(setup().code).toBe(0);
    const { code, out } = setup(['--site-url', 'http://localhost:4300']);
    expect(code).toBe(0);
    expect(setNames().filter((name) => name === 'SITE_URL')).toHaveLength(1);
    expect(out).toContain('SITE_URL was already set and is unchanged');
  });

  it('makes the --admin address an admin and prints its password once', () => {
    const { code, out } = setup(['--admin', ' ada@example.com ']);
    expect(code).toBe(0);
    expect(calls()).toContain(`convex run seed:user {"email":"ada@example.com","role":"admin"} | ${PINNED}`);
    expect(out).toContain('— password the-password-shown-once (shown once; change it in the app)');
  });

  describe('in a checkout that keeps .env.local by hand', () => {
    beforeEach(() => {
      for (const path of ['.env.d', 'scripts', 'nx.json']) rmSync(join(dir, path), { recursive: true });
    });

    it('lets the CLI write .env.local, and points each name it had for the address at the local backend', () => {
      write('.env.local', 'OTHER=1\nNEXT_PUBLIC_CONVEX_URL=https://old.example.test\n');
      const { code, out, err } = setup([], { FAKE_PREFIX: '' });
      expect(err).toBe('');
      expect(code).toBe(0);
      expect(parseEnv(read('.env.local'))).toEqual(
        new Map([
          ['OTHER', '1'],
          ['CONVEX_DEPLOYMENT', 'anonymous:anonymous-agent'],
          ['CONVEX_URL', 'http://127.0.0.1:3210'],
          ['CONVEX_SITE_URL', 'http://127.0.0.1:3211'],
          ['NEXT_PUBLIC_CONVEX_URL', 'http://127.0.0.1:3210'],
        ]),
      );
      expect(existsSync(join(dir, '.env.d'))).toBe(false);
      expect(out).toContain('NEXT_PUBLIC_CONVEX_URL in .env.local was https://old.example.test; it is http://127.0.0.1:3210 now.');
      expect(out).toContain('  env -u TZ CONVEX_AGENT_MODE=anonymous npx convex dev\n');
    });

    it('gets through a first run in a checkout `vercel env pull` wrote, which marks a Vercel build', () => {
      write('.env.local', 'VERCEL="1"\nVERCEL_ENV="development"\nVERCEL_OIDC_TOKEN="oidc-token"\n');
      const { code, err } = setup();
      expect(err).toBe('');
      expect(code).toBe(0);
      expect(calls()[0]).toBe(`convex dev --once --tail-logs disable | ${UNNAMED}`);
      expect(read('.env.local')).toContain('VERCEL="1"\n');
    });

    it('shows the address it replaced in .env.local at once, so a later step that fails does not lose it', () => {
      write('.env.local', 'NEXT_PUBLIC_CONVEX_URL=https://my-team-backend.example.test\n');
      const { code, out, err } = setup(['--admin', 'ada@example.com'], { FAKE_RUN_FAILS: '1' });
      expect(code).toBe(1);
      expect(err).toContain('`npx convex run seed:user` failed (exit 4)');
      expect(out).toContain('NEXT_PUBLIC_CONVEX_URL in .env.local was https://my-team-backend.example.test; it is http://127.0.0.1:3210 now.');
    });

    it('refuses the Vercel route to a minted deploy key, before running anything', () => {
      // What `vercel env pull` leaves, with a deploy config for production.
      write('.env.local', 'VERCEL_OIDC_TOKEN=oidc-token\nCONVEX_DEPLOY_CONFIG={"format":"vercelOidc","tokenAlias":"convex-prod"}\n');
      const { code, err } = setup();
      expect(code).toBe(1);
      expect(err).toContain('.env.local: CONVEX_DEPLOY_CONFIG is set');
      expect(calls()).toEqual([]);
    });

    // The CLI writes its local address under the names taken out before the
    // push, then fails on a type or schema error: the file comes back word for word.
    const HAND_KEPT = [
      '# my team backend',
      'export OTHER="x # y"',
      'NEXT_PUBLIC_CONVEX_URL=https://my-team-backend.example.test # shared',
      "CONVEX_SITE_URL='https://my-team-backend.example.site'",
      '',
    ].join('\n');

    it('puts a hand-kept .env.local back when the push fails, with only the deployment the CLI made', () => {
      write('.env.local', HAND_KEPT);
      const { code, err } = setup([], { FAKE_DEV_FAILS: '1' });
      expect(code).toBe(1);
      expect(err).toContain('`npx convex dev --once` failed (exit 3)');
      expect(read('.env.local')).toBe(`${HAND_KEPT}CONVEX_DEPLOYMENT=anonymous:anonymous-agent\n`);
    });

    it('puts a hand-kept .env.local back exactly when it already named its deployment', () => {
      const text = `${HAND_KEPT}CONVEX_DEPLOYMENT=local:local-ada-shop\n`;
      write('.env.local', text);
      expect(setup([], { FAKE_DEV_FAILS: '1' }).code).toBe(1);
      expect(read('.env.local')).toBe(text);
    });

    it('starts a team deployment with `npx convex dev` outside Nx, without a time zone', () => {
      write('.env.local', 'CONVEX_DEPLOYMENT=local:local-ada-shop\n');
      const { code, out } = setup();
      expect(code).toBe(0);
      expect(out).toContain('  env -u TZ npx convex dev\n');
    });
  });
});
