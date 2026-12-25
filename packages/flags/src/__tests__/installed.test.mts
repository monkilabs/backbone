import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import type { RequestListener } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { closeFlagServers, flagServer, json, silentFlagServer } from './flag-server.mjs';
import { HOSTILE, leaked, NOBODY } from './hostile.mjs';

// The packed tarball, installed into an app, and used the ways an app uses it.

const PACKAGE = fileURLToPath(new URL('../..', import.meta.url));
const NEXT = path.join(PACKAGE, 'node_modules/next/dist/bin/next');
const TSC = path.join(PACKAGE, 'node_modules/typescript/bin/tsc');
/** What a server component may load, and what is for the browser. */
const SERVER_NAMES = ['UNLEASH_DEFINITIONS_TIMEOUT_MS', 'createGetDefinitions'];
const FRONTEND = 'https://flags.example.com/api/frontend';

let app: string;
const installed = (file: string) => path.join(app, 'node_modules/@monkilabs/flags', file);

// Without what this suite, or an npm script or a git hook around it, sets.
const ENV = Object.fromEntries(
  Object.entries(process.env).filter(([name]) => !/^(npm_|GIT_|VITEST|NODE_ENV$|NODE_OPTIONS$|GITHUB_ACTIONS$|(NEXT_PUBLIC_)?UNLEASH_)/i.test(name)),
);

interface Ended {
  code: number;
  out: string;
  err: string;
}
/** Not spawnSync: the flag server the command asks is in this process. */
function run(command: string, args: string[], { cwd = app, env = {} }: { cwd?: string; env?: Record<string, string> } = {}): Promise<Ended> {
  return new Promise((resolve, reject) => {
    execFile(command, args, { cwd, env: { ...ENV, ...env } }, (error, out, err) => {
      if (error && typeof error.code !== 'number') reject(error);
      else resolve({ code: Number(error?.code ?? 0), out, err });
    });
  });
}
async function ok(...args: Parameters<typeof run>): Promise<string> {
  const { code, out, err } = await run(...args);
  if (code !== 0) throw new Error(`${args[0]} ${args[1].join(' ')} exited ${code}\n${out}\n${err}`);
  return out;
}

beforeAll(async () => {
  // Inside the package, so that the app finds Next.js and React in the
  // package's node_modules. Turbopack follows no link out of its root.
  app = mkdtempSync(path.join(PACKAGE, '.installed-'));
  cpSync(fileURLToPath(new URL('app', import.meta.url)), app, { recursive: true });
  await ok('npm', ['run', 'build'], { cwd: PACKAGE });
  await ok('npm', ['pack', '--ignore-scripts', '--pack-destination', app], { cwd: PACKAGE });
  const tarball = readdirSync(app).find((name) => name.endsWith('.tgz'))!;
  // Its peers are further up, where npm does not look.
  await ok('npm', ['install', '--offline', '--legacy-peer-deps', '--no-audit', '--no-fund', `./${tarball}`]);
});

afterEach(closeFlagServers);
afterAll(() => {
  if (app) rmSync(app, { recursive: true, force: true });
});

describe('the packed tarball', () => {
  it('ships compiled code, its types, the README and the licence, and brings no dependency along', () => {
    const files = readdirSync(installed(''), { recursive: true, encoding: 'utf8' }).filter((file) => path.extname(file) !== '' || file === 'LICENSE');
    expect(files.filter((file) => !/^dist\/[a-z]+(\.d\.ts|\.js)$/.test(file)).sort()).toEqual(['LICENSE', 'README.md', 'package.json']);
    expect(readdirSync(path.join(app, 'node_modules')).filter((name) => !name.startsWith('.'))).toEqual(['@monkilabs']);
  });

  it("marks the provider's file, and no other, as client code", () => {
    const code = readdirSync(installed('dist')).filter((file) => file.endsWith('.js'));
    expect(code.filter((file) => /['"]use client['"]/.test(readFileSync(installed(`dist/${file}`), 'utf8')))).toEqual(['client.js']);
    // It counts only as the first statement.
    expect(readFileSync(installed('dist/client.js'), 'utf8')).toMatch(/^['"]use client['"];/);
    expect(readFileSync(installed('dist/index.js'), 'utf8')).not.toContain('./client');
  });

  it('loads with require, as Jest loads it in a CommonJS app', async () => {
    const script = `const names = (entry) => Object.keys(require('@monkilabs/flags' + entry)).sort();
      console.log(JSON.stringify([names(''), names('/client'), names('/sync')]));`;
    expect(JSON.parse(await ok(process.execPath, ['-e', script]))).toEqual([SERVER_NAMES, ['UnleashProvider'], ['UnleashSyncError', 'syncUnleashFlags']]);
  });

  it('loads with import, by name', async () => {
    const script = `import { ${SERVER_NAMES.join(', ')} } from '@monkilabs/flags';
      import { UnleashProvider } from '@monkilabs/flags/client';
      import { syncUnleashFlags, UnleashSyncError } from '@monkilabs/flags/sync';
      const ask = createGetDefinitions({ loadSnapshot: () => import('./snapshot.mjs') });
      console.log(JSON.stringify([await ask(), typeof UnleashProvider, typeof syncUnleashFlags, typeof UnleashSyncError]));`;
    writeFileSync(path.join(app, 'snapshot.mjs'), 'export default { version: 2, features: [] };');
    expect(JSON.parse(await ok(process.execPath, ['--input-type=module', '-e', script]))).toEqual([
      { version: 2, features: [] },
      'function',
      'function',
      'function',
    ]);
  });

  it.each([
    ['a bundler', { module: 'esnext', moduleResolution: 'bundler' }, 'consumer.ts'],
    ['Node ESM', { module: 'nodenext', moduleResolution: 'nodenext' }, 'consumer.mts'],
    ['CommonJS and the resolution without `exports`', { module: 'commonjs', moduleResolution: 'node10' }, 'consumer.ts'],
  ])('has types for %s', async (_what, options, file) => {
    writeFileSync(
      path.join(app, file),
      `import { createGetDefinitions } from '@monkilabs/flags';
       import { UnleashProvider } from '@monkilabs/flags/client';
       import { syncUnleashFlags } from '@monkilabs/flags/sync';
       import { evaluateFlags } from '@unleash/nextjs';
       import { createElement } from 'react';
       const ask = createGetDefinitions({ loadSnapshot: async () => null });
       export async function page() {
         const definitions = await ask({ fetchOptions: { next: { revalidate: 30 } } });
         // @ts-expect-error -- null when there is no snapshot either
         void definitions.features;
         const { toggles } = evaluateFlags(definitions ?? { version: 2, features: [] });
         return createElement(UnleashProvider, { bootstrapToggles: toggles, children: null });
       }
       // @ts-expect-error -- the snapshot cannot be forgotten
       void createGetDefinitions({});
       // @ts-expect-error -- toggles, not definitions
       void createElement(UnleashProvider, { bootstrapToggles: { version: 2, features: [] }, children: null });
       export const count: Promise<number> = syncUnleashFlags({ file: 'a.json', url: undefined, token: undefined }).then((done) => done.features);\n`,
    );
    // The libraries' own types do not pass a full check.
    const compilerOptions = { ...options, target: 'es2022', lib: ['es2022', 'dom'], strict: true, noEmit: true, types: [], skipLibCheck: true };
    writeFileSync(path.join(app, 'tsconfig.consumer.json'), JSON.stringify({ compilerOptions, files: [file] }));
    await ok(process.execPath, [TSC, '-p', 'tsconfig.consumer.json']);
  });
});

describe('sync-unleash-flags', () => {
  const FILE = 'made for it/snapshot.json';
  const sync = (url: string, env: Record<string, string> = {}, args = [FILE]) =>
    run(path.join(app, 'node_modules/.bin/sync-unleash-flags'), args, {
      env: { UNLEASH_SERVER_API_URL: url, UNLEASH_SERVER_API_TOKEN: 'a-token', ...env },
    });

  it('writes the snapshot to the file it is given, seen from where it runs', async () => {
    const { url, requests } = await flagServer(json({ features: [{ name: 'a' }], segments: [{ id: 1 }] }));
    expect(await sync(url)).toEqual({ code: 0, out: 'Wrote 1 feature definition(s) and 1 segment(s).\n', err: '' });
    expect(JSON.parse(readFileSync(path.join(app, FILE), 'utf8'))).toEqual({ version: 2, features: [{ name: 'a' }], segments: [{ id: 1 }] });
    await sync(url, { UNLEASH_APP_NAME: 'an-app-build' });
    expect(requests.map(({ headers }) => headers['unleash-appname'])).toEqual(['bootstrap-sync', 'an-app-build']);
  });

  it('exits 1 and says why, once more for the summary page of a GitHub Actions run', async () => {
    const { url } = await flagServer(json({ message: 'a detail' }, 503));
    const reason = 'the Unleash API responded 503; check the flag server, the fault is on its side';
    const plain = { code: 1, out: '', err: `Unleash flag sync failed: ${reason}\n` };
    expect(await sync(url)).toEqual(plain);
    expect(await sync(url, { GITHUB_ACTIONS: 'true' })).toEqual({
      ...plain,
      out: `::warning title=Unleash flag sync failed::${reason}. This build has no new flag snapshot.\n`,
    });
  });

  it('makes an error of a rejected token, which only a person can replace', async () => {
    const { url } = await flagServer(json({ message: 'a detail' }, 401));
    const { code, out } = await sync(url, { GITHUB_ACTIONS: 'true' });
    expect(code).toBe(1);
    expect(out).toMatch(/^::error title=Unleash token rejected::the Unleash API responded 401, the token was refused\. .+\n$/);
  });

  it('writes a snapshot without a feature, and warns that the token may be the wrong one', async () => {
    const { url } = await flagServer(json({ features: [] }));
    const warning = expect.stringMatching(/^The flag server has no features for this token\. .+ environment\.\n$/);
    const plain = { code: 0, out: 'Wrote 0 feature definition(s).\n', err: warning };
    expect(await sync(url)).toEqual(plain);
    expect(JSON.parse(readFileSync(path.join(app, FILE), 'utf8'))).toEqual({ version: 2, features: [] });
    const { code, out, err } = await sync(url, { GITHUB_ACTIONS: 'true' });
    expect({ code, err }).toEqual({ code: 0, err: warning });
    expect(out).toBe(`${plain.out}::warning title=The Unleash flag snapshot is empty::${err}`);
  });

  it('leaves the old snapshot whole when there is no room for the new one', async () => {
    const { url } = await flagServer(json({ features: Array.from({ length: 2_000 }, (_, at) => ({ name: `flag-${at}`, enabled: true })) }));
    const dir = path.join(app, 'no room');
    const file = path.join(dir, 'snapshot.json');
    mkdirSync(dir);
    writeFileSync(file, 'from the last build');
    // A file may have 8 blocks, a few KB. The answer has some 100.
    const command = `ulimit -f 8; exec '${path.join(app, 'node_modules/.bin/sync-unleash-flags')}' '${file}'`;
    const ended = await run('/bin/sh', ['-c', command], { env: { UNLEASH_SERVER_API_URL: url, UNLEASH_SERVER_API_TOKEN: 'a-token' } });
    expect(ended).toEqual({ code: 1, out: '', err: expect.stringMatching(/^Unleash flag sync failed: the snapshot could not be written, EFBIG; /) });
    expect(readFileSync(file, 'utf8')).toBe('from the last build');
    expect(readdirSync(dir)).toEqual(['snapshot.json']);
  });

  it.each(HOSTILE)('writes nothing secret about %s', async (_what, make) => {
    const { token, url, secrets } = await make();
    const { code, out, err } = await sync(url, { UNLEASH_SERVER_API_TOKEN: token, GITHUB_ACTIONS: 'true' });
    expect(code).toBe(1);
    expect(err).toMatch(/^Unleash flag sync failed: .+\n$/);
    expect(out).toMatch(/^::(error|warning) title=.+::.+\n$/);
    expect(leaked(out + err, secrets)).toEqual([]);
  });

  it.each([[[]], [['one.json', 'two.json']], [['--file', 'one.json']]])('exits 2 and explains itself for %j', async (args) => {
    const { code, out, err } = await sync(NOBODY, {}, args);
    expect([code, out]).toEqual([2, '']);
    expect(err).toContain('Usage: sync-unleash-flags <file>');
  });

  it('does not repeat an argument it cannot use, since that can be a misplaced token', async () => {
    const secret = 'PASSWORD1-and-more';
    for (const args of [[`--${secret}`], [`--token=${secret}`], ['one.json', secret]]) {
      const { code, out, err } = await sync(NOBODY, {}, args);
      expect(code).toBe(2);
      expect(leaked(out + err, [secret])).toEqual([]);
    }
  });

  it('explains itself when asked', async () => {
    expect(await sync('', {}, ['--help'])).toMatchObject({ code: 0, out: expect.stringContaining('Usage: sync-unleash-flags <file>'), err: '' });
  });
});

describe('a Next.js app', () => {
  const definitions = (name: string) => ({ version: 2, features: [{ name, enabled: true, strategies: [] }] });
  const ANSWER = json(definitions('on-the-server'));

  /** `next start`, asking the flag server at this address. */
  async function start(flags: string): Promise<{ url: string; log: () => string; process: ChildProcess }> {
    const server = spawn(process.execPath, ['--import', './exit-with-parent.mjs', NEXT, 'start', '--port', '0', '--hostname', '127.0.0.1'], {
      cwd: app,
      env: { ...ENV, NEXT_TELEMETRY_DISABLED: '1', UNLEASH_SERVER_API_URL: flags, UNLEASH_SERVER_API_TOKEN: 'a-token' },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let log = '';
    const url = await new Promise<string>((resolve, reject) => {
      const read = (chunk: Buffer) => {
        log += chunk;
        const [address] = /http:\/\/127\.0\.0\.1:\d+/.exec(log) ?? [];
        if (address && log.includes('Ready in')) resolve(address);
      };
      server.stdout.on('data', read);
      server.stderr.on('data', read);
      server.on('error', reject);
      server.on('exit', (code) => reject(new Error(`next start exited ${code}\n${log}`)));
    });
    return { url, log: () => log, process: server };
  }

  /** Ends its input, as the end of this process would, and waits until it is gone. */
  async function stop({ process: server }: { process: ChildProcess }): Promise<void> {
    if (server.exitCode !== null || server.signalCode !== null) return;
    const exited = new Promise((resolve) => server.once('exit', resolve));
    const force = setTimeout(() => server.kill('SIGKILL'), 10_000);
    server.stdin!.end();
    await exited;
    clearTimeout(force);
  }

  const flagsOn = (page: string) => [...page.matchAll(/<b>([\w-]+) is on<\/b>/g)].map(([, name]) => name);
  async function visit(url: string): Promise<{ status: number; on: (string | undefined)[]; ms: number }> {
    const started = performance.now();
    const response = await fetch(url);
    const page = await response.text();
    return { status: response.status, on: flagsOn(page), ms: performance.now() - started };
  }

  const running: { process: ChildProcess }[] = [];
  beforeAll(async () => {
    const { url } = await flagServer(json(definitions('in-the-snapshot')));
    const env = { UNLEASH_SERVER_API_URL: url, UNLEASH_SERVER_API_TOKEN: 'a-token' };
    await ok(path.join(app, 'node_modules/.bin/sync-unleash-flags'), ['lib/unleash-snapshot.json'], { env });
    await ok(process.execPath, [NEXT, 'build'], { env: { NEXT_TELEMETRY_DISABLED: '1', NEXT_PUBLIC_UNLEASH_FRONTEND_API_URL: FRONTEND } });
  });
  afterEach(async () => {
    await Promise.all(running.splice(0).map(stop));
  });

  it('shows the live flags, and those of the build when the flag server hangs', async () => {
    let answer: RequestListener = ANSWER;
    const server = await flagServer((request, response) => answer(request, response));
    const web = await start(server.url);
    running.push(web);
    expect(await visit(web.url)).toMatchObject({ status: 200, on: ['on-the-server'] });

    answer = () => {};
    const { status, on, ms } = await visit(web.url);
    expect({ status, on }).toEqual({ status: 200, on: ['in-the-snapshot'] });
    // 3 seconds, and room for a busy machine. fetch by itself waits for 5 minutes.
    expect(ms).toBeLessThan(15_000);
    expect(server.requests).toHaveLength(2);
    expect(web.log()).toContain('[unleash] live API unavailable (TimeoutError: ');
  });

  it('shows the flags of the build when the flag server takes the connection and never says a word', async () => {
    const server = await silentFlagServer();
    const web = await start(server.url);
    running.push(web);
    const { status, on, ms } = await visit(web.url);
    expect({ status, on }).toEqual({ status: 200, on: ['in-the-snapshot'] });
    expect(ms).toBeLessThan(15_000);

    // The app this suite starts ends with it, whatever ended it.
    await stop(web);
    expect(web.process.signalCode).toBeNull();
    await expect(fetch(web.url)).rejects.toThrow('fetch failed');
  });

  it('shows a cached answer that is too old at once, and does not leave the request for a new one open', async () => {
    let answer: RequestListener = ANSWER;
    const web = await start((await flagServer((request, response) => answer(request, response))).url);
    running.push(web);
    const cached = `${web.url}/cached`;
    expect(await visit(cached)).toMatchObject({ status: 200, on: ['on-the-server'] });

    /** Visits once the answer is too old. The flag server hangs: `ended` is for the request behind the page. */
    const visitLate = async () => {
      await new Promise((resolve) => setTimeout(resolve, 1_500));
      let asks = 0;
      const ended = new Promise<void>((resolve) => {
        answer = (_request, response) => {
          asks += 1;
          response.on('close', resolve);
        };
      });
      const { ms, ...page } = await visit(cached);
      expect(page).toEqual({ status: 200, on: ['on-the-server'] });
      expect(ms).toBeLessThan(2_500);
      await expect.poll(() => asks).toBe(1);
      return { ended, asked: performance.now() };
    };
    // Next.js takes the signal off this request. fetch by itself waits for 5 minutes.
    const first = await visitLate();
    await first.ended;
    // 8 seconds, and room for a busy machine.
    expect(performance.now() - first.asked).toBeLessThan(20_000);

    // Nor does it hold up the end of the server, which waits for such requests.
    const second = await visitLate();
    const exited = new Promise((resolve) => web.process.once('exit', resolve));
    web.process.kill('SIGTERM');
    await exited;
    expect(performance.now() - second.asked).toBeLessThan(20_000);
  });

  it('renews a cached answer from a flag server that takes longer than a page waits', async () => {
    let answer: RequestListener = ANSWER;
    const web = await start((await flagServer((request, response) => answer(request, response))).url);
    running.push(web);
    const cached = `${web.url}/cached`;
    expect(await visit(cached)).toMatchObject({ status: 200, on: ['on-the-server'] });

    const next = json(definitions('changed-since'));
    answer = (request, response) => void setTimeout(() => next(request, response), 4_500);
    await expect.poll(async () => (await visit(cached)).on, { timeout: 30_000, interval: 500 }).toEqual(['changed-since']);
  });

  it("sends the browser the provider with the build's address, and nothing of the server's half", () => {
    const chunks = path.join(app, '.next/static');
    const files = readdirSync(chunks, { recursive: true, encoding: 'utf8' }).filter((file) => file.endsWith('.js'));
    const script = files.map((file) => readFileSync(path.join(chunks, file), 'utf8')).join('\n');
    expect(script).toContain(FRONTEND);
    // Left as it is, the name would be undefined there, and the first render would lose its flags.
    expect(script).not.toContain('NEXT_PUBLIC_UNLEASH_FRONTEND_API_URL');
    expect(script).not.toContain('live API unavailable');
  });
});
