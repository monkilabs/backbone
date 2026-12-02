import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { execFile } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Runs the shell bodies of the deploy gates the CI templates ship, the way a
 * composite's `shell: bash` runs them, against inputs that model real
 * misconfigurations. A text assertion can say a check exists; only running it
 * says it refuses what it should and lets through what it should.
 */
const TEMPLATES = resolve(dirname(fileURLToPath(import.meta.url)), '../../templates');

/** The `run: |` body of the step named `stepName`, dedented. */
function stepScript(rel: string, stepName: string): string {
  const lines = readFileSync(join(TEMPLATES, rel), 'utf8').split('\n');
  const start = lines.findIndex((l) => l.trim() === `- name: ${stepName}`);
  if (start === -1) throw new Error(`${rel}: no step named '${stepName}'`);
  const runAt = lines.findIndex((l, i) => i > start && /^\s+run: \|\s*$/.test(l));
  const indent = lines[runAt].length - lines[runAt].trimStart().length;
  const body: string[] = [];
  for (const line of lines.slice(runAt + 1)) {
    if (line.trim() !== '' && line.length - line.trimStart().length <= indent) break;
    body.push(line);
  }
  const pad = Math.min(...body.filter((l) => l.trim()).map((l) => l.length - l.trimStart().length));
  return body.map((l) => l.slice(pad)).join('\n');
}

interface Run {
  code: number;
  out: string;
}

let scratch: string;
beforeAll(() => {
  scratch = mkdtempSync(join(tmpdir(), 'ci-step-'));
});
afterAll(() => {
  rmSync(scratch, { recursive: true, force: true });
});

/** Runs a script as GitHub runs a composite's `shell: bash` step. */
function runBash(script: string, env: Record<string, string>): Promise<Run> {
  const file = join(scratch, `step-${Math.random().toString(36).slice(2)}.sh`);
  writeFileSync(file, script);
  return new Promise((done) => {
    execFile(
      'bash',
      ['--noprofile', '--norc', '-eo', 'pipefail', file],
      { env: { PATH: process.env['PATH'] ?? '', ...env } },
      (err, stdout, stderr) => {
        const code = err ? (typeof err.code === 'number' ? err.code : 1) : 0;
        done({ code, out: `${stdout}${stderr}` });
      },
    );
  });
}

describe('deploy-convex: the credentials belong to this plane', () => {
  const script = stepScript('ci/actions/deploy-convex/action.yml', 'Check the credentials belong to this plane');
  // The image is normally built against the backend the functions deploy to,
  // so a case that does not name the image's URL uses the deploy URL.
  const check = (env: Record<string, string>) =>
    runBash(script, { IMAGE_URL: env['CONVEX_SELF_HOSTED_URL'] ?? '', ...env });
  const SECRET = 'c2VjcmV0LXZhbHVl';

  it('accepts the staging key for the staging backend', async () => {
    const r = await check({
      PLANE: 'staging',
      CONVEX_SELF_HOSTED_URL: 'https://db-staging.example.com',
      CONVEX_SELF_HOSTED_ADMIN_KEY: `example-staging|${SECRET}`,
    });
    expect(r.code, r.out).toBe(0);
    expect(r.out).not.toContain(SECRET);
  });

  it('accepts the production key for the production backend', async () => {
    const r = await check({
      PLANE: 'production',
      CONVEX_SELF_HOSTED_URL: 'https://db.example.com/',
      CONVEX_SELF_HOSTED_ADMIN_KEY: `example-prod|${SECRET}`,
    });
    expect(r.code, r.out).toBe(0);
  });

  // A repo-level admin key reaches every environment.
  it("refuses production's key on the staging backend, naming only the instance", async () => {
    const r = await check({
      PLANE: 'staging',
      CONVEX_SELF_HOSTED_URL: 'https://db-staging.example.com',
      CONVEX_SELF_HOSTED_ADMIN_KEY: `example-prod|${SECRET}`,
    });
    expect(r.code).toBe(1);
    expect(r.out).toContain("instance 'example-prod'");
    expect(r.out).toContain("expects 'example-staging'");
    expect(r.out).not.toContain(SECRET);
  });

  // Both values inherited from repo level: they agree with each other, and
  // the staging deploy would push staging's code to production.
  it('refuses a staging deploy whose URL and key both belong to production', async () => {
    const r = await check({
      PLANE: 'staging',
      CONVEX_SELF_HOSTED_URL: 'https://db.example.com',
      CONVEX_SELF_HOSTED_ADMIN_KEY: `example-prod|${SECRET}`,
    });
    expect(r.code).toBe(1);
    expect(r.out).toContain('which is the production backend');
  });

  it('never prints a key that is not in instance|secret form', async () => {
    const r = await check({
      PLANE: 'production',
      CONVEX_SELF_HOSTED_URL: 'https://db.example.com',
      CONVEX_SELF_HOSTED_ADMIN_KEY: SECRET,
    });
    expect(r.code).toBe(1);
    expect(r.out).not.toContain(SECRET);
  });

  it('refuses a plane with no Convex credentials instead of skipping the deploy', async () => {
    const r = await check({ PLANE: 'staging', IMAGE_URL: 'https://db-staging.example.com' });
    expect(r.code).toBe(1);
    expect(r.out).toContain('No Convex credentials');
  });

  it('refuses half a self-hosted pair', async () => {
    const r = await check({ PLANE: 'staging', CONVEX_SELF_HOSTED_URL: 'https://db-staging.example.com' });
    expect(r.code).toBe(1);
  });

  it('accepts a Convex Cloud deploy key alone, and refuses it beside a self-hosted pair', async () => {
    const alone = await check({
      PLANE: 'production',
      IMAGE_URL: 'https://happy-otter-123.convex.cloud',
      CONVEX_DEPLOY_KEY: `prod:happy-otter-123|${SECRET}`,
    });
    expect(alone.code, alone.out).toBe(0);
    const both = await check({
      PLANE: 'production',
      IMAGE_URL: 'https://db.example.com',
      CONVEX_DEPLOY_KEY: `prod:happy-otter-123|${SECRET}`,
      CONVEX_SELF_HOSTED_URL: 'https://db.example.com',
      CONVEX_SELF_HOSTED_ADMIN_KEY: `example-prod|${SECRET}`,
    });
    expect(both.code).toBe(1);
    expect(both.out).toContain('exactly one auth style');
  });

  it('needs CONVEX_INSTANCE_NAME for a backend outside the db.<zone> naming, and then compares with it', async () => {
    const base = { PLANE: 'production', CONVEX_SELF_HOSTED_URL: 'https://convex.internal.example.com' };
    const derived = await check({ ...base, CONVEX_SELF_HOSTED_ADMIN_KEY: `backend|${SECRET}` });
    expect(derived.code).toBe(1);
    expect(derived.out).toContain('CONVEX_INSTANCE_NAME');
    expect(
      (await check({ ...base, INSTANCE_NAME: 'backend', CONVEX_SELF_HOSTED_ADMIN_KEY: `backend|${SECRET}` })).code,
    ).toBe(0);
    expect(
      (await check({ ...base, INSTANCE_NAME: 'backend', CONVEX_SELF_HOSTED_ADMIN_KEY: `other|${SECRET}` })).code,
    ).toBe(1);
  });

  it('refuses an unknown plane name', async () => {
    const r = await check({ PLANE: 'prod', CONVEX_DEPLOY_KEY: 'x' });
    expect(r.code).toBe(1);
  });

  // A repo-level Cloud deploy key reaches every environment just as an admin
  // key does; the deployment it names must be the one the image talks to.
  it("refuses a Convex Cloud key for another deployment than the image's, naming only the deployment", async () => {
    const r = await check({
      PLANE: 'staging',
      IMAGE_URL: 'https://quiet-fox-456.convex.cloud',
      CONVEX_DEPLOY_KEY: `prod:happy-otter-123|${SECRET}`,
    });
    expect(r.code).toBe(1);
    expect(r.out).toContain("deployment 'happy-otter-123'");
    expect(r.out).not.toContain(SECRET);
  });

  it('reads the deployment name from a regional Convex Cloud URL', async () => {
    const r = await check({
      PLANE: 'production',
      IMAGE_URL: 'https://happy-otter-123.eu-west-1.convex.cloud/',
      CONVEX_DEPLOY_KEY: `prod:happy-otter-123|${SECRET}`,
    });
    expect(r.code, r.out).toBe(0);
  });

  // Convex's own parser: these name no single deployment.
  it.each([
    ['a preview deploy key', `preview:team:project|${SECRET}`],
    ['a project key', `project:team:project|${SECRET}`],
    ['a legacy key without a prefix', `${SECRET}|${SECRET}`],
    ['a key without a secret half', `prod:happy-otter-123`],
  ])('refuses %s without printing it', async (_, key) => {
    const r = await check({ PLANE: 'production', IMAGE_URL: 'https://happy-otter-123.convex.cloud', CONVEX_DEPLOY_KEY: key });
    expect(r.code).toBe(1);
    expect(r.out).not.toContain(SECRET);
  });

  it('needs CONVEX_INSTANCE_NAME for a Cloud deployment behind a custom domain, and then compares with it', async () => {
    const base = { PLANE: 'production', IMAGE_URL: 'https://api.example.com', CONVEX_DEPLOY_KEY: `prod:happy-otter-123|${SECRET}` };
    const bare = await check(base);
    expect(bare.code).toBe(1);
    expect(bare.out).toContain('CONVEX_INSTANCE_NAME');
    expect((await check({ ...base, INSTANCE_NAME: 'happy-otter-123' })).code).toBe(0);
    expect((await check({ ...base, INSTANCE_NAME: 'quiet-fox-456' })).code).toBe(1);
  });

  // The image is already pushed and is what the flip ships.
  it('refuses when the image talks to another backend than the functions deploy to', async () => {
    const r = await check({
      PLANE: 'staging',
      IMAGE_URL: 'https://db.example.com',
      CONVEX_SELF_HOSTED_URL: 'https://db-staging.example.com',
      CONVEX_SELF_HOSTED_ADMIN_KEY: `example-staging|${SECRET}`,
    });
    expect(r.code).toBe(1);
    expect(r.out).toContain('image talks to db.example.com');
  });

  it('refuses an empty image URL', async () => {
    const r = await check({
      PLANE: 'staging',
      IMAGE_URL: '',
      CONVEX_SELF_HOSTED_URL: 'https://db-staging.example.com',
      CONVEX_SELF_HOSTED_ADMIN_KEY: `example-staging|${SECRET}`,
    });
    expect(r.code).toBe(1);
  });

  // The override replaces the derived instance name, not the plane rule.
  it('still applies the plane rule to a db.<zone> URL when CONVEX_INSTANCE_NAME is set', async () => {
    const r = await check({
      PLANE: 'staging',
      CONVEX_SELF_HOSTED_URL: 'https://db.example.com',
      CONVEX_SELF_HOSTED_ADMIN_KEY: `custom-name|${SECRET}`,
      INSTANCE_NAME: 'custom-name',
    });
    expect(r.code).toBe(1);
    expect(r.out).toContain('which is the production backend');
    const own = await check({
      PLANE: 'staging',
      CONVEX_SELF_HOSTED_URL: 'https://db-staging.example.com',
      CONVEX_SELF_HOSTED_ADMIN_KEY: `custom-name|${SECRET}`,
      INSTANCE_NAME: 'custom-name',
    });
    expect(own.code, own.out).toBe(0);
  });
});

describe('smoke-check: the plane actually serves', () => {
  const script = stepScript('ci/actions/smoke-check/action.yml', 'Smoke check — the deploy actually serves');
  let server: Server;
  let base: string;
  let convexStatus = 'success';

  beforeAll(async () => {
    server = createServer((req, res) => {
      if (req.url === '/api/query' && req.method === 'POST') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ status: convexStatus, value: null }));
      } else if (req.url === '/') {
        res.writeHead(307, { Location: '/en' });
        res.end();
      } else if (req.url === '/en') {
        res.writeHead(200).end('ok');
      } else if (req.url === '/broken') {
        res.writeHead(500).end('boom');
      } else if (req.url === '/bounce') {
        // Off the site for one hop, then back: the final URL is on the site.
        res.writeHead(302, { Location: `http://localhost:${(server.address() as AddressInfo).port}/back` });
        res.end();
      } else if (req.url === '/back') {
        res.writeHead(302, { Location: `${base}/en` });
        res.end();
      } else if (req.url === '/loop') {
        res.writeHead(302, { Location: '/loop' });
        res.end();
      } else if (req.url === '/elsewhere') {
        // A login page on another host answers 200 too.
        res.writeHead(302, { Location: `http://localhost:${(server.address() as AddressInfo).port}/en` });
        res.end();
      } else if (req.url === '/userinfo') {
        // The site's host:port as userinfo: curl requests localhost, as user
        // '127.0.0.1' with the port as password.
        const port = (server.address() as AddressInfo).port;
        res.writeHead(302, { Location: `http://127.0.0.1:${port}@localhost:${port}/en` });
        res.end();
      } else if (req.url === '/shouted') {
        res.writeHead(302, { Location: `http://LOCALHOST:${(server.address() as AddressInfo).port}/en` });
        res.end();
      } else {
        res.writeHead(404).end();
      }
    });
    await new Promise<void>((ready) => server.listen(0, '127.0.0.1', ready));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => {
    server.close();
  });

  const smoke = (env: Record<string, string>) =>
    runBash(script, { SMOKE_ATTEMPTS: '2', SMOKE_INTERVAL: '0', PROBE_PATH: '/', ...env });

  it('passes when the site answers 2xx after a same-host redirect', async () => {
    const r = await smoke({ SITE_URL: base });
    expect(r.code, r.out).toBe(0);
    expect(r.out).toContain('smoke check passed');
  });

  it('fails when the site answers 5xx', async () => {
    const r = await smoke({ SITE_URL: base, PROBE_PATH: '/broken' });
    expect(r.code).toBe(1);
    expect(r.out).toContain('did not answer 2xx');
  });

  it('fails when the site redirects off its own host', async () => {
    const r = await smoke({ SITE_URL: base, PROBE_PATH: '/elsewhere' });
    expect(r.code).toBe(1);
    // Refused for the host, before the other host is ever requested.
    expect(r.out).toMatch(/-> http:\/\/localhost:\d+\/en \(off-host, not followed\)/);
  });

  // `curl -L` checked only the final URL, so this chain passed.
  it('fails when a redirect leaves the site, even if the chain comes back to it', async () => {
    const r = await smoke({ SITE_URL: base, PROBE_PATH: '/bounce' });
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/-> http:\/\/localhost:\d+\/back \(off-host, not followed\)/);
  });

  // The authority's userinfo comes before the host, so the host is what
  // follows the last '@', not what precedes the first ':'.
  it('fails when a redirect names the site only as userinfo before another host', async () => {
    const r = await smoke({ SITE_URL: base, PROBE_PATH: '/userinfo' });
    expect(r.code, r.out).toBe(1);
    expect(r.out).toMatch(/@localhost:\d+\/en \(off-host, not followed\)/);
  });

  // Hosts are case-insensitive (RFC 3986 3.2.2), and curl reports a
  // Location's host as the server spelled it.
  it('follows a redirect to its own host spelled in another case', async () => {
    const port = (server.address() as AddressInfo).port;
    const r = await smoke({ SITE_URL: `http://localhost:${port}`, PROBE_PATH: '/shouted' });
    expect(r.code, r.out).toBe(0);
    expect(r.out).toContain(`ok   web http://localhost:${port}/shouted: 200 from http://LOCALHOST:${port}/en`);
  });

  it('reads the host the way curl requests it', async () => {
    const fn = script.split('\n').find((l) => l.startsWith('host_of() {'));
    expect(fn, 'smoke-check defines host_of on one line').toBeDefined();
    const cases: [string, string][] = [
      ['https://site.example', 'site.example'],
      ['https://Site.Example:8443/en', 'site.example'],
      ['https://site.example:443@evil.example/', 'evil.example'],
      ['https://user:pw@evil.example:8443/x', 'evil.example'],
      // curl adds the '/' before a bare query or fragment; the cut should not
      // depend on it.
      ['https://evil.example?@site.example/', 'evil.example'],
      ['https://evil.example#@site.example/', 'evil.example'],
    ];
    for (const [input, host] of cases) {
      const r = await runBash(`${fn}\nhost_of "$IN"`, { IN: input });
      expect(r.code, r.out).toBe(0);
      expect(r.out, input).toBe(host);
    }
  });

  it('fails on a redirect loop on the site itself', async () => {
    const r = await smoke({ SITE_URL: base, PROBE_PATH: '/loop' });
    expect(r.code).toBe(1);
    expect(r.out).toContain('more than 5 redirects');
  });

  it('fails when nothing listens, after retrying', async () => {
    const r = await smoke({ SITE_URL: 'http://127.0.0.1:9' });
    expect(r.code).toBe(1);
    expect(r.out).toContain('after 2 attempts');
  });

  it('runs the Convex query and requires a success status', async () => {
    convexStatus = 'success';
    const ok = await smoke({ SITE_URL: base, CONVEX_URL: base, CONVEX_QUERY: 'userSettings:getSettings' });
    expect(ok.code, ok.out).toBe(0);
    expect(ok.out).toContain('ok   convex userSettings:getSettings');

    convexStatus = 'error';
    const bad = await smoke({ SITE_URL: base, CONVEX_URL: base, CONVEX_QUERY: 'userSettings:getSettings' });
    expect(bad.code).toBe(1);
    expect(bad.out).toContain('never succeeded');
  });

  it('refuses a Convex URL without a query, and an empty site URL', async () => {
    expect((await smoke({ SITE_URL: base, CONVEX_URL: base })).code).toBe(1);
    expect((await smoke({ SITE_URL: '' })).code).toBe(1);
  });
});

describe('deploy-dokku: the release survives a quiet SSH session and the pull race', () => {
  const script = stepScript('ci/actions/deploy-dokku/action.yml', 'Deploy by digest');
  const RACE =
    'Failed to pull image\nfailed commit on ref "layer-sha256:abc": commit failed: rename /ingest/abc/data /blobs/sha256/abc: no such file or directory';

  /**
   * A fake `ssh` that answers each call from a scripted list of
   * `exit-code|output`, and a fake `sleep` that only records, so the retry
   * waits cost nothing.
   */
  async function deploy(answers: string[]) {
    const dir = mkdtempSync(join(scratch, 'dokku-'));
    const bin = join(dir, 'bin');
    mkdirSync(bin);
    mkdirSync(join(dir, 'dokku-ssh'));
    writeFileSync(join(dir, 'answers'), answers.join('\n') + '\n');
    writeFileSync(
      join(bin, 'ssh'),
      [
        '#!/usr/bin/env bash',
        `n=$(( $(cat "${dir}/calls" 2>/dev/null || echo 0) + 1 )); echo "$n" > "${dir}/calls"`,
        `echo "$*" >> "${dir}/argv"`,
        `line=$(sed -n "\${n}p" "${dir}/answers")`,
        'printf "%b\\n" "${line#*|}"',
        'exit "${line%%|*}"',
        '',
      ].join('\n'),
    );
    writeFileSync(join(bin, 'sleep'), `#!/usr/bin/env bash\necho "$1" >> "${dir}/sleeps"\n`);
    chmodSync(join(bin, 'ssh'), 0o755);
    chmodSync(join(bin, 'sleep'), 0o755);
    const r = await runBash(script, {
      PATH: `${bin}:${process.env['PATH'] ?? ''}`,
      RUNNER_TEMP: dir,
      IMAGE: 'ghcr.io/owner/repo@sha256:0123',
      APP: 'myapp-web',
      HOST: 'app-node.example.com',
      ACCESS_ID: '',
      ACCESS_SECRET: '',
    });
    const read = (f: string) => (existsSync(join(dir, f)) ? readFileSync(join(dir, f), 'utf8') : '');
    return {
      ...r,
      calls: Number(read('calls') || 0),
      sleeps: read('sleeps').trim().split('\n').filter(Boolean),
      config: read('dokku-ssh/config'),
    };
  }

  // cloudflared and Cloudflare Access drop a connection that looks idle, and
  // git:from-image is quiet for minutes while dokku releases.
  it('keeps the SSH channel alive from inside the session', async () => {
    const r = await deploy(['0|deployed']);
    expect(r.code, r.out).toBe(0);
    expect(r.config).toContain('  ServerAliveInterval 15\n');
    expect(r.config).toContain('  ServerAliveCountMax 8\n');
  });

  it('retries the concurrent-pull race, then deploys', async () => {
    const r = await deploy([`1|${RACE.replace(/\n/g, '\\n')}`, '0|deployed']);
    expect(r.code, r.out).toBe(0);
    expect(r.calls).toBe(2);
    expect(r.sleeps).toEqual(['20']);
    expect(r.out).toContain('collided with another release');
  });

  // Another release's `docker image prune` deletes every in-flight pull's lease
  // on the containerd image store.
  it('retries a pull whose lease another release pruned, then deploys', async () => {
    const r = await deploy(['1|Failed to pull image\\nlease does not exist: not found', '0|deployed']);
    expect(r.code, r.out).toBe(0);
    expect(r.calls).toBe(2);
    expect(r.sleeps).toEqual(['20']);
    expect(r.out).toContain('collided with another release');
  });

  it('gives up on a lost lease after three attempts, without a rebuild', async () => {
    const lost = '1|Failed to pull image\\nlease does not exist: not found';
    const r = await deploy([lost, lost, lost]);
    expect(r.code).toBe(1);
    expect(r.calls).toBe(3);
    expect(r.sleeps).toEqual(['20', '40']);
    expect(r.out).toContain('Refusing to ps:rebuild');
  });

  it('gives up on the race after three attempts', async () => {
    const race = `1|${RACE.replace(/\n/g, '\\n')}`;
    const r = await deploy([race, race, race]);
    expect(r.code).not.toBe(0);
    expect(r.calls).toBe(3);
    expect(r.sleeps).toEqual(['20', '40']);
  });

  // A pull the node is not allowed to make must fail at once, and must not
  // fall back to redeploying whatever is already committed.
  it('fails an unauthorized pull at once, without a retry or a rebuild', async () => {
    const r = await deploy(['1|Failed to pull image\\nunauthorized: authentication required']);
    expect(r.code).toBe(1);
    expect(r.calls).toBe(1);
    expect(r.sleeps).toEqual([]);
    expect(r.out).toContain('Refusing to ps:rebuild');
  });
});

describe('build-web-image: the layer-cache ref', () => {
  const script = stepScript('ci/actions/build-web-image/action.yml', 'Derive the layer-cache ref');

  async function derive(scope: string) {
    const output = join(mkdtempSync(join(scratch, 'cache-')), 'GITHUB_OUTPUT');
    writeFileSync(output, '');
    const r = await runBash(script, {
      PLATFORM: 'linux/amd64',
      IMAGE_REPO: 'ghcr.io/owner/repo',
      SCOPE: scope,
      GITHUB_OUTPUT: output,
    });
    return { ...r, output: readFileSync(output, 'utf8') };
  }

  it('gives staging one ref of its own, with the platform slugged for a tag', async () => {
    const r = await derive('staging');
    expect(r.code, r.out).toBe(0);
    expect(r.output).toContain('ref=ghcr.io/owner/repo:buildcache-staging-linux-amd64\n');
    expect(r.output).toContain(
      'from<<CACHE_FROM\ntype=registry,ref=ghcr.io/owner/repo:buildcache-staging-linux-amd64\nCACHE_FROM\n',
    );
  });

  // Every layer up to the NEXT_PUBLIC_* args, `npm ci` included, is the same
  // on both planes.
  it("lets production write its own ref and also read staging's", async () => {
    const r = await derive('production');
    expect(r.code, r.out).toBe(0);
    expect(r.output).toContain('ref=ghcr.io/owner/repo:buildcache-production-linux-amd64\n');
    expect(r.output).toContain(
      'from<<CACHE_FROM\ntype=registry,ref=ghcr.io/owner/repo:buildcache-production-linux-amd64\ntype=registry,ref=ghcr.io/owner/repo:buildcache-staging-linux-amd64\nCACHE_FROM\n',
    );
  });
});

describe('setup-ci: the base fetch', () => {
  const script = stepScript('ci/actions/setup-ci/action.yml', 'Fetch base branch');

  /** A remote with `main` and a `feature` branch, and a fresh shallow clone of it. */
  async function cloneOfRemote() {
    const dir = mkdtempSync(join(scratch, 'git-'));
    const git = (args: string[], cwd: string) =>
      new Promise<void>((done, fail) =>
        execFile(
          'git',
          ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'init.defaultBranch=main', ...args],
          { cwd },
          (err) => (err ? fail(err) : done()),
        ),
      );
    const origin = join(dir, 'origin');
    mkdirSync(origin);
    await git(['init', '-q'], origin);
    writeFileSync(join(origin, 'f'), '1');
    await git(['add', 'f'], origin);
    await git(['commit', '-qm', 'one'], origin);
    await git(['checkout', '-qb', 'feature'], origin);
    writeFileSync(join(origin, 'f'), '2');
    await git(['commit', '-qam', 'two'], origin);
    await git(['clone', '-q', '--depth=1', '--branch', 'feature', `file://${origin}`, 'work'], dir);
    // A clone starts with origin/<branch> tracking refs; drop them so the step
    // is what creates them, as on a runner's single-ref checkout.
    await git(['update-ref', '-d', 'refs/remotes/origin/feature'], join(dir, 'work'));
    return { dir, work: join(dir, 'work') };
  }

  /**
   * GitHub substitutes `${{ inputs.* }}` into the script text before bash
   * reads it, which is what makes an inline expression injectable. Emulate
   * that, and pass the same value through the environment as the step's
   * `env:` would.
   */
  const fetch = (work: string, base: string) =>
    runBash(`cd "${work}"\n${script.replace(/\$\{\{\s*inputs\.base-ref\s*\}\}/g, base)}`, {
      BASE_REF: base,
      HOME: work,
    });

  it('fetches main too when the PR is stacked on another branch', async () => {
    const { work } = await cloneOfRemote();
    const r = await fetch(work, 'feature');
    expect(r.code, r.out).toBe(0);
    for (const ref of ['refs/remotes/origin/feature', 'refs/remotes/origin/main']) {
      const found = await runBash(`cd "${work}"\ngit rev-parse --verify --quiet ${ref}`, {});
      expect(found.code, `${ref} was not fetched`).toBe(0);
    }
  });

  // The ref reaches git as one argument, never as shell text.
  it('treats a hostile base ref as a ref name, not as shell', async () => {
    const { dir, work } = await cloneOfRemote();
    const r = await fetch(work, `main;touch ${join(dir, 'pwned')};#`);
    expect(r.code).not.toBe(0);
    expect(existsSync(join(dir, 'pwned'))).toBe(false);
  });
});

describe('coverage-baseline: the ratchet commit reaches main only from main', () => {
  const script = stepScript('ci/workflows/coverage-baseline.yml', 'Commit ratcheted baseline');

  const git = (args: string[], cwd: string) =>
    new Promise<string>((done, fail) =>
      execFile(
        'git',
        ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'init.defaultBranch=main', ...args],
        { cwd },
        (err, stdout) => (err ? fail(err) : done(stdout.trim())),
      ),
    );

  /** A bare remote whose main holds a baseline, and a clone of it. */
  async function repo() {
    const dir = mkdtempSync(join(scratch, 'ratchet-'));
    const seed = join(dir, 'seed');
    mkdirSync(seed);
    await git(['init', '-q'], seed);
    writeFileSync(join(seed, 'coverage-baseline.json'), '{"web":{"lines":50}}\n');
    await git(['add', '.'], seed);
    await git(['commit', '-qm', 'baseline'], seed);
    await git(['clone', '-q', '--bare', seed, join(dir, 'origin.git')], dir);
    const remote = `file://${join(dir, 'origin.git')}`;
    await git(['clone', '-q', remote, 'work'], dir);
    const work = join(dir, 'work');
    const remoteMain = () => git(['--git-dir', join(dir, 'origin.git'), 'rev-parse', 'main'], dir);
    return { dir, work, remote, remoteMain };
  }

  const ratchet = (work: string, ref: string, sha: string) =>
    runBash(`cd "${work}"\n${script}`, { GITHUB_REF: ref, GITHUB_SHA: sha, HOME: work });

  it('commits and pushes a raised baseline from a run on main', async () => {
    const { work, remoteMain } = await repo();
    const sha = await git(['rev-parse', 'HEAD'], work);
    writeFileSync(join(work, 'coverage-baseline.json'), '{"web":{"lines":60}}\n');
    const r = await ratchet(work, 'refs/heads/main', sha);
    expect(r.code, r.out).toBe(0);
    expect(await remoteMain()).toBe(await git(['rev-parse', 'HEAD'], work));
    expect(await git(['log', '-1', '--format=%s'], work)).toBe('chore: ratchet coverage baseline');
  });

  // A dispatch from a branch: the branch's own commits would land on main
  // with the baseline, unreviewed.
  it('refuses to push from any other ref, and main stays where it was', async () => {
    const { work, remoteMain } = await repo();
    const before = await remoteMain();
    await git(['checkout', '-qb', 'feature'], work);
    writeFileSync(join(work, 'unreviewed.ts'), 'export const x = 1;\n');
    await git(['add', 'unreviewed.ts'], work);
    await git(['commit', '-qm', 'unreviewed change'], work);
    const sha = await git(['rev-parse', 'HEAD'], work);
    writeFileSync(join(work, 'coverage-baseline.json'), '{"web":{"lines":60}}\n');
    const r = await ratchet(work, 'refs/heads/feature', sha);
    expect(r.code).toBe(1);
    expect(r.out).toContain('Refusing to push a baseline from refs/heads/feature');
    expect(await remoteMain()).toBe(before);
  });

  // A run whose checkout is not the commit it was started for.
  it('refuses when HEAD is not the run commit, even on main', async () => {
    const { work, remoteMain } = await repo();
    const before = await remoteMain();
    writeFileSync(join(work, 'coverage-baseline.json'), '{"web":{"lines":60}}\n');
    const r = await ratchet(work, 'refs/heads/main', '0'.repeat(40));
    expect(r.code).toBe(1);
    expect(await remoteMain()).toBe(before);
  });

  it('skips, without pushing, when main moved while the suite ran', async () => {
    const { dir, work, remote, remoteMain } = await repo();
    const sha = await git(['rev-parse', 'HEAD'], work);
    await git(['clone', '-q', remote, 'other'], dir);
    writeFileSync(join(dir, 'other', 'next.ts'), 'export const y = 2;\n');
    await git(['add', 'next.ts'], join(dir, 'other'));
    await git(['commit', '-qm', 'a newer merge'], join(dir, 'other'));
    await git(['push', '-q', 'origin', 'HEAD:main'], join(dir, 'other'));
    const moved = await remoteMain();
    writeFileSync(join(work, 'coverage-baseline.json'), '{"web":{"lines":60}}\n');
    const r = await ratchet(work, 'refs/heads/main', sha);
    expect(r.code, r.out).toBe(0);
    expect(r.out).toContain('main moved past');
    expect(await remoteMain()).toBe(moved);
  });
});
