import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// The packed tarball, installed into an app, and loaded the ways an app loads it.

const PACKAGE = fileURLToPath(new URL('../..', import.meta.url));
const TSC = path.join(PACKAGE, 'node_modules', 'typescript', 'bin', 'tsc');

let temp: string;
let app: string;
let installed: string;

function run(command: string, args: string[], cwd = app): string {
  // Without what an npm script or a git hook around this suite sets.
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(npm_|GIT_|NODE_OPTIONS$)/i.test(name)));
  const r = spawnSync(command, args, { cwd, encoding: 'utf8', env });
  if (r.error) throw r.error;
  if (r.status !== 0) throw new Error(`${command} ${args.join(' ')} exited ${r.status}\n${r.stdout}\n${r.stderr}`);
  return r.stdout;
}

function node(file: string, source: string): unknown {
  writeFileSync(path.join(app, file), source);
  return JSON.parse(run(process.execPath, [file]));
}

beforeAll(() => {
  temp = realpathSync(mkdtempSync(path.join(tmpdir(), 'throwaway email ')));
  app = path.join(temp, 'an app');
  mkdirSync(app);
  run('npm', ['run', 'build'], PACKAGE);
  run('npm', ['pack', '--ignore-scripts', '--pack-destination', temp], PACKAGE);
  writeFileSync(path.join(app, 'package.json'), '{ "name": "app", "private": true }');
  const tarball = readdirSync(temp).find((name) => name.endsWith('.tgz'))!;
  run('npm', ['install', '--no-audit', '--no-fund', '--offline', path.join(temp, tarball)]);
  installed = path.join(app, 'node_modules', '@monkilabs', 'throwaway-email');
}, 120_000);

afterAll(() => {
  if (temp) rmSync(temp, { recursive: true, force: true });
});

const EVERYTHING = [
  'THROWAWAY_EMAIL_DOMAINS',
  'THROWAWAY_MAIL_HOSTS',
  'checkMailServers',
  'checkSignUpEmail',
  'emailDomain',
  'isReservedForTesting',
  'isThrowawayDomain',
];
const LIST = ['THROWAWAY_EMAIL_DOMAINS', 'emailDomain', 'isThrowawayDomain'];
const DNS = ['THROWAWAY_MAIL_HOSTS', 'checkMailServers', 'emailDomain', 'isReservedForTesting'];

it('ships compiled code, its types, the README and the licence, and depends on nothing', () => {
  const files = readdirSync(installed, { recursive: true, encoding: 'utf8' }).filter((file) => path.extname(file) !== '' || file === 'LICENSE');
  expect(files.filter((file) => !/^dist\/[a-z]+(\.d\.ts|\.js)$/.test(file)).sort()).toEqual(['LICENSE', 'README.md', 'package.json']);
  expect(readdirSync(path.join(app, 'node_modules')).filter((name) => !name.startsWith('.'))).toEqual(['@monkilabs']);
  expect(readFileSync(path.join(installed, 'dist', 'domains.js'), 'utf8')).toContain('CC0 1.0');
});

it('loads with require, as Jest loads it in a CommonJS app', () => {
  expect(
    node(
      'app.cjs',
      `const names = (id) => Object.keys(require('@monkilabs/throwaway-email' + id)).sort();
       const { isThrowawayDomain } = require('@monkilabs/throwaway-email/list');
       console.log(JSON.stringify([names(''), names('/list'), names('/dns'), isThrowawayDomain('x.mailinator.com')]));`,
    ),
  ).toEqual([EVERYTHING, LIST, DNS, true]);
});

it('loads with import, by name', () => {
  expect(
    node(
      'app.mjs',
      `import { ${EVERYTHING.join(', ')} } from '@monkilabs/throwaway-email';
       import { ${LIST.map((name) => `${name} as list_${name}`).join(', ')} } from '@monkilabs/throwaway-email/list';
       import { ${DNS.map((name) => `${name} as dns_${name}`).join(', ')} } from '@monkilabs/throwaway-email/dns';
       console.log(JSON.stringify([await checkSignUpEmail('a@mailinator.com'), checkMailServers === dns_checkMailServers]));`,
    ),
  ).toEqual(['throwaway', true]);
});

it.each([
  ['a bundler', { module: 'esnext', moduleResolution: 'bundler' }, 'consumer.ts'],
  ['Node ESM', { module: 'nodenext', moduleResolution: 'nodenext' }, 'consumer.mts'],
  ['CommonJS and the resolution without `exports`', { module: 'commonjs', moduleResolution: 'node10' }, 'consumer.ts'],
])('has types for %s', (_what, options, file) => {
  writeFileSync(
    path.join(app, file),
    `import { checkSignUpEmail, type EmailVerdict } from '@monkilabs/throwaway-email';
     import { isThrowawayDomain } from '@monkilabs/throwaway-email/list';
     import { checkMailServers, type CheckOptions } from '@monkilabs/throwaway-email/dns';
     const options: CheckOptions = { warn: (message, { domain, error }) => console.log(message, domain.length, error.length), fetch };
     export const verdict: Promise<EmailVerdict> = checkSignUpEmail('a@b.cz', options);
     export const dns: Promise<EmailVerdict> = checkMailServers('a@b.cz');
     export const listed: boolean = isThrowawayDomain('b.cz');
     // @ts-expect-error -- an address is a string
     void checkSignUpEmail(42);\n`,
  );
  const compilerOptions = { ...options, target: 'es2022', lib: ['es2022', 'dom'], strict: true, noEmit: true, types: [], skipLibCheck: false };
  writeFileSync(path.join(app, 'tsconfig.json'), JSON.stringify({ compilerOptions, files: [file] }));
  run(process.execPath, [TSC, '-p', '.']);
});

describe('a runtime with Web APIs alone, such as Convex or an edge function', () => {
  /** Loads the installed files into an empty realm: no Node module, no `process`, no `Buffer`. */
  function load(entry: string, globals: Record<string, unknown>) {
    const context = vm.createContext(globals);
    const loaded = new Map<string, { exports: Record<string, unknown> }>();
    const load = (file: string): Record<string, unknown> => {
      const known = loaded.get(file);
      if (known) return known.exports;
      const module = { exports: {} as Record<string, unknown> };
      loaded.set(file, module);
      const require = (id: string) => {
        if (!id.startsWith('./')) throw new Error(`${file} needs ${id}`);
        return load(path.join(path.dirname(file), id));
      };
      vm.runInContext(`(function (exports, require, module) {${readFileSync(file, 'utf8')}\n})`, context)(module.exports, require, module);
      return module.exports;
    };
    return { exports: load(path.join(installed, 'dist', entry)), files: [...loaded.keys()].map((file) => path.basename(file)) };
  }

  it('is enough for the whole check', async () => {
    const asked: string[] = [];
    const fetch = async (url: string) => {
      asked.push(url);
      return Response.json({ Status: 0, Answer: [{ type: 15, data: '10 in.mail.tm.' }] });
    };
    const { exports } = load('index.js', { fetch, AbortSignal, console });
    const check = exports['checkSignUpEmail'] as (email: string) => Promise<string>;
    await expect(check('a@mailinator.com')).resolves.toBe('throwaway');
    await expect(check('a@brandnew-xyz.com')).resolves.toBe('throwaway');
    expect(asked).toEqual(['https://cloudflare-dns.com/dns-query?name=brandnew-xyz.com&type=MX']);
  });

  it('gives the list check no network, and the DNS check no list', () => {
    const list = load('list.js', {});
    expect((list.exports['isThrowawayDomain'] as (domain: string) => boolean)('mailinator.com')).toBe(true);
    expect(load('dns.js', {}).files).not.toContain('domains.js');
  });
});
