import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { afterAll, beforeAll, expect, it } from 'vitest';

// The packed tarball, installed into an app, and loaded the ways an app loads it.

const PACKAGE = fileURLToPath(new URL('../..', import.meta.url));
const TSC = path.join(PACKAGE, 'node_modules', 'typescript', 'bin', 'tsc');
const NAMES = [
  ...['button', 'code', 'defineBrand', 'divider', 'email', 'facts', 'heading', 'html', 'image', 'inlineText', 'lines', 'link', 'list', 'note'],
  ...['paragraph', 'previewPage', 'quote', 'rich', 'strong', 'subheading', 'unsubscribeHeaders'],
];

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
  temp = realpathSync(mkdtempSync(path.join(tmpdir(), 'email-kit ')));
  app = path.join(temp, 'an app');
  mkdirSync(app);
  run('npm', ['run', 'build'], PACKAGE);
  run('npm', ['pack', '--ignore-scripts', '--pack-destination', temp], PACKAGE);
  writeFileSync(path.join(app, 'package.json'), '{ "name": "app", "private": true }');
  const tarball = readdirSync(temp).find((name) => name.endsWith('.tgz'))!;
  run('npm', ['install', '--no-audit', '--no-fund', '--offline', path.join(temp, tarball)]);
  installed = path.join(app, 'node_modules', '@monkilabs', 'email-kit');
}, 120_000);

afterAll(() => {
  if (temp) rmSync(temp, { recursive: true, force: true });
});

it('ships compiled code, its types, the README and the licence, and depends on nothing', () => {
  const files = readdirSync(installed, { recursive: true, encoding: 'utf8' }).filter((file) => path.extname(file) !== '' || file === 'LICENSE');
  expect(files.filter((file) => !/^dist\/[a-z]+(\.d\.ts|\.js)$/.test(file)).sort()).toEqual(['LICENSE', 'README.md', 'package.json']);
  expect(readdirSync(path.join(app, 'node_modules')).filter((name) => !name.startsWith('.'))).toEqual(['@monkilabs']);
});

it('loads with require, as Jest loads it in a CommonJS app', () => {
  expect(node('app.cjs', `console.log(JSON.stringify(Object.keys(require('@monkilabs/email-kit')).sort()));`)).toEqual(NAMES);
});

it('loads with import, by name', () => {
  expect(
    node(
      'app.mjs',
      `import { ${NAMES.join(', ')} } from '@monkilabs/email-kit';
       console.log(JSON.stringify([String(html\`<p>\${'<'}</p>\`), email({ brand: defineBrand({ name: 'Example' }), lang: 'en', subject: 'Hi', parts: [paragraph('Hi.')] }).text]));`,
    ),
  ).toEqual(['<p>&lt;</p>', 'Hi.\n']);
});

it.each([
  ['a bundler', { module: 'esnext', moduleResolution: 'bundler' }, 'consumer.ts'],
  ['Node ESM', { module: 'nodenext', moduleResolution: 'nodenext' }, 'consumer.mts'],
  ['CommonJS and the resolution without `exports`', { module: 'commonjs', moduleResolution: 'node10' }, 'consumer.ts'],
])('has types for %s', (_what, options, file) => {
  writeFileSync(
    path.join(app, file),
    `import { type Brand, defineBrand, type Email, email, type EmailOptions, html, paragraph, type Part, strong } from '@monkilabs/email-kit';
     const base: Pick<EmailOptions, 'brand' | 'lang' | 'subject'> = { brand: defineBrand({ name: 'Example' }), lang: 'en', subject: 'Hi' };
     // @ts-expect-error -- a brand is one that was checked
     export const unchecked: Brand = { name: 'Example' };
     // @ts-expect-error -- a date is no text
     export const date: Part = paragraph(new Date(0));
     // @ts-expect-error -- nor is true, which false && 'x' can never be
     export const yes: Part = paragraph(true);
     export const welcome = (name: string, extra?: Part): Email => email({ ...base, parts: [paragraph(['Hi ', strong(name)]), extra] });
     // @ts-expect-error -- a part cannot be without its plain version
     export const card: Part = { html: () => html\`<p>Hi</p>\` };
     // @ts-expect-error -- a string is not markup
     export const raw: Part = { html: () => '<p>Hi</p>', text: 'Hi' };
     // @ts-expect-error -- the language of the words cannot be forgotten
     void email({ brand: base.brand, subject: 'Hi', parts: [] });
     // @ts-expect-error -- nor can the answer to whether one click is enough
     void email({ ...base, parts: [], unsubscribe: { label: 'Unsubscribe', url: 'https://example.com' } });\n`,
  );
  const compilerOptions = { ...options, target: 'es2022', lib: ['es2022'], strict: true, noEmit: true, types: [], skipLibCheck: false };
  writeFileSync(path.join(app, 'tsconfig.json'), JSON.stringify({ compilerOptions, files: [file] }));
  run(process.execPath, [TSC, '-p', '.']);
});

it('does what the README says, by the README\'s own code', () => {
  const blocks = [...readFileSync(path.join(PACKAGE, 'README.md'), 'utf8').matchAll(/```ts\n(.*?)```/gs)].map(([, code]) => code!);
  const [first, own, unsubscribe, preview, ...more] = blocks as [string, string, string, string, ...string[]];
  expect(more).toEqual([]);
  writeFileSync(path.join(app, 'first.mts'), first);
  writeFileSync(path.join(app, 'own.mts'), own);
  writeFileSync(path.join(app, 'news.mts'), unsubscribe);
  // Its only Node module, for which this app has no types.
  writeFileSync(path.join(app, 'node.d.ts'), `declare module 'node:fs' { export function writeFileSync(file: string, text: string): void }`);
  writeFileSync(path.join(app, 'preview.mts'), `import { verificationEmail } from './first.mjs';\n${preview}`);
  writeFileSync(
    path.join(app, 'readme.mts'),
    `import { defineBrand, email } from '@monkilabs/email-kit';
     import { verificationEmail } from './first.mjs';
     import { news } from './news.mjs';
     import { offer } from './own.mjs';
     import './preview.mjs';
     declare const console: { log(line: string): void };
     const { html, text } = email({ brand: defineBrand({ name: 'Example' }), lang: 'en', subject: 'Offer', parts: [offer('<Lamp>', '€9', 'https://example.com/lamp')] });
     console.log(JSON.stringify([verificationEmail("O'Brien", '123456'), news('https://example.com/u?t=1').headers, html, text]));`,
  );
  const compilerOptions = { module: 'nodenext', target: 'es2022', lib: ['es2022'], strict: true, noUncheckedIndexedAccess: true, types: [] };
  writeFileSync(path.join(app, 'tsconfig.json'), JSON.stringify({ compilerOptions, files: ['node.d.ts', 'readme.mts'] }));
  run(process.execPath, [TSC, '-p', '.']);
  const [verification, headers, offer, offerText] = JSON.parse(run(process.execPath, ['readme.mjs']));
  expect(verification.html).toContain('>Welcome, O&#x27;Brien</h2>');
  expect(verification.text).toBe(
    [
      "Your code: 123456\n\nWelcome, O'Brien\n\nConfirm your address to start.\n\nConfirm: https://example.com/verify?code=123456",
      'Or enter this code:\n\nYour code: 123456\n\nSettings: https://example.com/settings\nExample Ltd\nMain Street 1, 110 00 Prague\n',
    ].join('\n\n'),
  );
  expect(headers).toEqual({ 'List-Unsubscribe': '<https://example.com/u?t=1>', 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' });
  expect(offer).toContain('<a href="https://example.com/lamp" style="color: inherit;">&lt;Lamp&gt;</a>');
  expect(offerText).toBe('<Lamp>, €9: https://example.com/lamp\n');
  expect(readFileSync(path.join(app, 'emails.html'), 'utf8')).toContain('<h2>verification</h2>');
});

it('needs the language alone, as in Convex or a browser', () => {
  // An empty realm: no Node module, no `process`, no `URL`, no `Buffer`.
  const context = vm.createContext({});
  const load = (file: string): Record<string, unknown> => {
    const module = { exports: {} as Record<string, unknown> };
    const require = (id: string) => {
      if (!id.startsWith('./')) throw new Error(`${file} needs ${id}`);
      return load(path.join(path.dirname(file), id));
    };
    vm.runInContext(`(function (exports, require, module) {${readFileSync(file, 'utf8')}\n})`, context)(module.exports, require, module);
    return module.exports;
  };
  const kit = load(path.join(installed, 'dist', 'index.js')) as unknown as typeof import('../index.js');
  const mailed = kit.email({
    brand: kit.defineBrand({ name: 'Example' }),
    lang: 'en',
    subject: 'Hi',
    parts: [kit.paragraph(kit.rich('Hi <strong>{name}</strong>', { name: 'Eva' })), kit.button('Open', 'https://example.com')],
    unsubscribe: { label: 'Unsubscribe', url: 'https://example.com/u', oneClick: true },
  });
  expect(mailed.text).toBe('Hi Eva\n\nOpen: https://example.com\n\nUnsubscribe: https://example.com/u\n');
  expect(kit.previewPage({ hi: mailed })).toContain('<h2>hi</h2>');
});
