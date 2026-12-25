import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { emailSink, startEmailSink, stripeFake } from '../index.js';

// The packed tarball, installed into an app: loaded the ways an app loads it, and
// its command run as a script runs it.

const PACKAGE = fileURLToPath(new URL('../..', import.meta.url));
const TSC = path.join(PACKAGE, 'node_modules', 'typescript', 'bin', 'tsc');
// Without what an npm script or a git hook around this suite sets.
const ENV = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(npm_|GIT_|NODE_OPTIONS$)/i.test(name)));

let temp: string;
let app: string;
let installed: string;
let command: string;
const started = new Set<string>();

function run(program: string, args: string[], cwd = app): string {
  const r = spawnSync(program, args, { cwd, encoding: 'utf8', env: ENV });
  if (r.error) throw r.error;
  if (r.status !== 0) throw new Error(`${program} ${args.join(' ')} exited ${r.status}\n${r.stdout}\n${r.stderr}`);
  return r.stdout;
}

function node(file: string, source: string): unknown {
  writeFileSync(path.join(app, file), source);
  return JSON.parse(run(process.execPath, [file]));
}

/** `npx e2e-kit …`, with what a script sees of it. */
function kit(...args: string[]): { code: number | null; out: string; err: string } {
  // A misuse that starts a stand-in after all would go on for ever.
  const r = spawnSync(command, args, { cwd: app, encoding: 'utf8', env: { ...ENV, TMPDIR: temp }, timeout: 40_000 });
  const out = r.stdout.trim();
  if (args.includes('--detach') && r.status === 0) started.add(out);
  return { code: r.status, out, err: r.stderr };
}

const answers = (url: string) => fetch(`${url}/__e2e/ready`).then((response) => response.ok, () => false);

beforeAll(() => {
  temp = realpathSync(mkdtempSync(path.join(tmpdir(), 'e2e-kit ')));
  app = path.join(temp, 'an app');
  mkdirSync(app);
  run('npm', ['run', 'build'], PACKAGE);
  run('npm', ['pack', '--ignore-scripts', '--pack-destination', temp], PACKAGE);
  writeFileSync(path.join(app, 'package.json'), '{ "name": "app", "private": true }');
  const tarball = readdirSync(temp).find((name) => name.endsWith('.tgz'))!;
  run('npm', ['install', '--no-audit', '--no-fund', '--offline', path.join(temp, tarball)]);
  installed = path.join(app, 'node_modules', '@monkilabs', 'e2e-kit');
  command = path.join(app, 'node_modules', '.bin', 'e2e-kit');
}, 120_000);

afterAll(async () => {
  // Whatever a failed test left running.
  for (const url of started) await fetch(`${url}/__e2e/stop`, { method: 'POST' }).catch(() => undefined);
  if (temp) rmSync(temp, { recursive: true, force: true });
});

it('ships compiled code, its types, the README and the licence, and depends on nothing', () => {
  const files = readdirSync(installed, { recursive: true, encoding: 'utf8' }).filter((file) => path.extname(file) !== '' || file === 'LICENSE');
  expect(files.filter((file) => !/^dist\/([a-z]+\/)?[a-z-]+(\.d\.ts|\.js)$/.test(file)).sort()).toEqual(['LICENSE', 'README.md', 'package.json']);
  expect(readdirSync(path.join(app, 'node_modules')).filter((name) => !name.startsWith('.'))).toEqual(['@monkilabs']);
  // The types stand alone as well: Stripe's SDK is only this package's own.
  for (const file of files.filter((name) => name.endsWith('.d.ts'))) {
    expect(readFileSync(path.join(installed, file), 'utf8'), file).not.toMatch(/from '(?!\.\.?\/|node:)/);
  }
});

const NAMES = [
  'codeIn',
  'emailSink',
  'flagDefinitions',
  'freshEmail',
  'linkIn',
  'revenueCatFake',
  'revenueCatWebhook',
  'startEmailSink',
  'startPlainHttp',
  'startRevenueCatFake',
  'startStripeFake',
  'startUnleashFake',
  'stripeFake',
  'stripeSignature',
  'stripeWebhook',
  'successUrl',
  'unleashFake',
  'visibleText',
];

it('loads with require', () => {
  expect(node('app.cjs', `console.log(JSON.stringify(Object.keys(require('@monkilabs/e2e-kit')).sort()));`)).toEqual(NAMES);
});

it('loads with import, by name', () => {
  expect(
    node(
      'app.mjs',
      `import { ${NAMES.join(', ')} } from '@monkilabs/e2e-kit';
       const fake = await startUnleashFake({ flags: { sale: true } });
       await unleashFake(fake.url).set({ sale: false });
       const { features } = await (await fetch(fake.url + '/api/client/features', { headers: { authorization: 'x' } })).json();
       await fake.close();
       console.log(JSON.stringify(features.map((flag) => [flag.name, flag.enabled])));`,
    ),
  ).toEqual([['sale', false]]);
});

it.each([
  ['a bundler', { module: 'esnext', moduleResolution: 'bundler' }, 'consumer.ts'],
  ['Node ESM', { module: 'nodenext', moduleResolution: 'nodenext' }, 'consumer.mts'],
  ['CommonJS and the resolution without `exports`', { module: 'commonjs', moduleResolution: 'node10' }, 'consumer.ts'],
])('has types for %s', (_what, options, file) => {
  writeFileSync(
    path.join(app, file),
    `import { codeIn, emailSink, revenueCatFake, startStripeFake, stripeFake, stripeWebhook, type SentEmail, type StripeSubscription } from '@monkilabs/e2e-kit';
     export async function buy(page: { url(): string; waitForURL(url: (url: URL) => boolean, options?: { timeout?: number }): Promise<void> }): Promise<StripeSubscription> {
       const email: SentEmail = await emailSink(process.env['MAIL']).waitFor('eva@example.com', { subject: /code/ });
       codeIn(email, 6);
       const stripe = stripeFake(process.env['STRIPE']);
       const session = await stripe.pay((await stripe.checkoutOn(page)).id);
       await stripeWebhook({ url: process.env['HOOK'], secret: process.env['SECRET'] }).send('checkout.session.completed', session);
       return (await stripe.renew(session.subscription!, { paid: false })).subscription;
     }
     void revenueCatFake('').sell('u', { productId: 'p', price: { amount: 1, currency: 'EUR' } });
     // @ts-expect-error -- there is no such state
     void stripeFake('').end('sub_1', 'paused');
     // @ts-expect-error -- it cannot sell without prices
     void startStripeFake({ port: 1 });\n`,
  );
  const compilerOptions = { ...options, target: 'es2022', lib: ['es2022', 'dom'], strict: true, noEmit: true, types: ['node'], typeRoots: [path.join(PACKAGE, 'node_modules', '@types')], skipLibCheck: false };
  writeFileSync(path.join(app, 'tsconfig.json'), JSON.stringify({ compilerOptions, files: [file] }));
  run(process.execPath, [TSC, '-p', '.']);
});

describe('the command', () => {
  it('starts each stand-in in the background, ready to use, and stops it', async () => {
    writeFileSync(path.join(app, 'prices.json'), JSON.stringify([{ lookupKey: 'basic', amounts: { eur: 900 }, interval: 'month' }]));
    const mail = kit('email', '--key', 're_mine', '--detach');
    const stripe = kit('stripe', '--prices', 'prices.json', '--detach', '--log', 'stripe.log');
    const store = kit('revenuecat', '--detach');
    const flags = kit('unleash', '--on', 'a', '--on', 'b', '--off', 'c', '--detach');
    for (const { code, out, err } of [mail, stripe, store, flags]) {
      expect(code, err).toBe(0);
      expect(out).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
      expect(await answers(out)).toBe(true);
    }
    const send = (key: string) =>
      fetch(`${mail.out}/emails`, {
        method: 'POST',
        headers: { authorization: `Bearer ${key}` },
        body: JSON.stringify({ from: 'a@example.com', to: 'b@example.com', subject: 'Hi', text: 'Hi' }),
      });
    expect((await send('re_other')).status).toBe(401);
    expect((await send('re_mine')).status).toBe(200);
    expect((await emailSink(mail.out).waitFor('b@example.com')).subject).toBe('Hi');
    const { features } = (await (await fetch(`${flags.out}/api/client/features`, { headers: { authorization: 'x' } })).json()) as { features: { name: string; enabled: boolean }[] };
    expect(features.map((flag) => [flag.name, flag.enabled])).toEqual([['a', true], ['b', true], ['c', false]]);
    await expect(stripeFake(stripe.out).pay('cs_nope')).rejects.toThrow('No such checkout.session');
    expect(readFileSync(path.join(app, 'stripe.log'), 'utf8')).toContain("[e2e-kit stripe] POST /__e2e/checkout-sessions/cs_nope/pay 404: id: No such checkout.session: 'cs_nope'");

    // The log that nobody asked for is gone already.
    expect(readdirSync(temp).filter((name) => name.startsWith('e2e-kit'))).toEqual([]);
    const all = [mail.out, stripe.out, store.out, flags.out];
    expect(kit('stop', ...all)).toMatchObject({ code: 0 });
    for (const url of all) expect(await answers(url), url).toBe(false);
  });

  it('stops the others when one address is wrong, and says which was', async () => {
    const [first, second] = [kit('email', '--detach').out, kit('revenuecat', '--detach').out];
    const { code, err } = kit('stop', 'nonsense', first, '', 'http://127.0.0.1:9', second);
    expect(code).toBe(1);
    expect(err).toContain('"nonsense" is no address');
    expect(err).toContain('no stand-in of e2e-kit answers on http://127.0.0.1:9');
    for (const url of [first, second]) expect(await answers(url), url).toBe(false);
    // Those of a script whose first stand-in did not start.
    expect(kit('stop', '', '')).toMatchObject({ code: 0, err: '' });
  });

  it('leaves no log behind when it does not start', () => {
    expect(kit('unleash', '--detach').code).toBe(1);
    expect(readdirSync(temp).filter((name) => name.startsWith('e2e-kit'))).toEqual([]);
  });

  describe('in the script of the README', () => {
    const readme = readFileSync(path.join(PACKAGE, 'README.md'), 'utf8');
    const start = /## Start them[\s\S]*?```bash\n([\s\S]*?)```/.exec(readme)![1]!;
    /** The script with free ports, and then what the tests would be. */
    const script = async (tests: string) => {
      const ports: string[] = [];
      let written = start;
      for (const [, port] of start.matchAll(/--port (\d+)/g)) {
        const free = await startEmailSink();
        await free.close();
        ports.push(String(free.port));
        written = written.replace(port!, String(free.port));
      }
      const r = spawnSync('bash', ['-c', `${written}\n${tests}`], { cwd: app, encoding: 'utf8', env: { ...ENV, TMPDIR: temp }, timeout: 60_000 });
      const left = await Promise.all(ports.map((port) => answers(`http://127.0.0.1:${port}`)));
      return { code: r.status, out: r.stdout, err: r.stderr, ports, left };
    };

    it('starts them all, and stops them after the tests', async () => {
      mkdirSync(path.join(app, 'e2e'), { recursive: true });
      writeFileSync(path.join(app, 'e2e', 'prices.json'), JSON.stringify([{ lookupKey: 'basic', amounts: { eur: 900 }, interval: 'month' }]));
      const { code, out, err, ports, left } = await script('echo "$MAIL $STRIPE $FLAGS"');
      expect(code, err).toBe(0);
      expect(out.trim()).toBe(ports.map((port) => `http://127.0.0.1:${port}`).join(' '));
      expect(left).toEqual([false, false, false]);
    }, 60_000);

    it('ends before the tests when one does not start, and stops the others', async () => {
      rmSync(path.join(app, 'e2e'), { recursive: true, force: true });
      const { code, out, err, left } = await script('echo the tests');
      expect(code).toBe(1);
      expect(out).toBe('');
      expect(err).toContain('--prices e2e/prices.json: ENOENT');
      expect(left).toEqual([false, false, false]);
    }, 60_000);
  });

  it('fails when the port is taken, and leaves alone what is there', async () => {
    const first = kit('email', '--detach');
    const second = kit('email', '--port', new URL(first.out).port, '--detach');
    expect(second).toMatchObject({ code: 1, out: '' });
    expect(second.err).toContain('email did not start: it ended with 1');
    expect(second.err).toContain('something else already listens there');
    expect(await answers(first.out)).toBe(true);
    kit('stop', first.out);
  });

  it('stops nothing but a stand-in on this machine', async () => {
    expect(kit('stop', 'https://example.com').err).toContain('must be on this machine');
    expect(kit('stop', 'http://127.0.0.1:9')).toMatchObject({ code: 1, err: expect.stringContaining('no stand-in of e2e-kit answers') });
    // One that a test runs in its own process has no business being stopped from outside.
    const own = await startEmailSink();
    const child = spawn(command, ['stop', own.url], { env: ENV, stdio: 'ignore' });
    await new Promise((resolve) => setTimeout(resolve, 1000));
    expect(await answers(own.url)).toBe(true);
    child.kill();
    await own.close();
  });

  it('stands before an app in the foreground, until it is killed', async () => {
    const target = await startEmailSink();
    const child = spawn(command, ['plain-http', '--target', String(target.port)], { env: ENV });
    const line = await new Promise<string>((resolve) => child.stdout.once('data', (chunk: Buffer) => resolve(chunk.toString())));
    const url = /^e2e-kit plain-http on (http:\/\/127\.0\.0\.1:\d+)\n$/.exec(line)![1]!;
    expect(await answers(url)).toBe(true);
    child.kill();
    await new Promise((resolve) => child.once('exit', resolve));
    expect(await answers(url)).toBe(false);
    await target.close();
  });

  it.each([
    [[], 'Usage: e2e-kit'],
    [['mail'], 'there is no mail'],
    [['constructor'], 'there is no constructor'],
    [['stop'], 'stop needs an address'],
    [['email', '--prices', 'x'], "Unknown option '--prices'"],
    [['email', '--port', '80a'], '--port 80a is not a port'],
    [['email', '--port', '70000'], '--port 70000 is not a port'],
    [['stripe'], 'stripe needs --prices <file>'],
    [['stripe', '--prices', 'nowhere.json'], '--prices nowhere.json: ENOENT'],
    [['unleash'], 'unleash needs a flag'],
    [['plain-http'], 'plain-http needs --target'],
    [['plain-http', '--target', '1', '--detach'], 'plain-http cannot be stopped by its address'],
  ])('explains itself: e2e-kit %j', (args, message) => {
    const { code, out, err } = kit(...args);
    expect(code).toBe(2);
    expect(out + err).toContain(message);
  });

  it('has help', () => {
    expect(kit('--help')).toMatchObject({ code: 0, out: expect.stringContaining('It listens on 127.0.0.1 only.') });
  });
});
