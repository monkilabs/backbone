import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { execFile } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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
  const check = (env: Record<string, string>) => runBash(script, env);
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
    const r = await check({ PLANE: 'staging' });
    expect(r.code).toBe(1);
    expect(r.out).toContain('No Convex credentials');
  });

  it('refuses half a self-hosted pair', async () => {
    const r = await check({ PLANE: 'staging', CONVEX_SELF_HOSTED_URL: 'https://db-staging.example.com' });
    expect(r.code).toBe(1);
  });

  it('accepts a Convex Cloud deploy key alone, and refuses it beside a self-hosted pair', async () => {
    expect((await check({ PLANE: 'production', CONVEX_DEPLOY_KEY: `prod:x|${SECRET}` })).code).toBe(0);
    const both = await check({
      PLANE: 'production',
      CONVEX_DEPLOY_KEY: `prod:x|${SECRET}`,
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
      } else if (req.url === '/elsewhere') {
        // A login page on another host answers 200 too.
        res.writeHead(302, { Location: `http://localhost:${(server.address() as AddressInfo).port}/en` });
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
    // Refused for the host, not because the other host was unreachable.
    expect(r.out).toMatch(/last: 200 http:\/\/localhost:\d+\/en/);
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
