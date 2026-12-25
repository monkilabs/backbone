import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// The packed tarball in an app whose path has a space: what it holds, that each
// entry loads as an app loads it, and what a bundler takes from it.

const PACKAGE = fileURLToPath(new URL('../..', import.meta.url));
const INSTALLED = 'node_modules/@monkilabs/maps';
// Without what an npm script around this suite sets.
const ENV = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(npm_|NODE_OPTIONS$|VITEST)/i.test(name)));

let app: string;

function run(command: string, args: string[], cwd = app) {
  const { error, status, stdout, stderr } = spawnSync(command, args, { cwd, encoding: 'utf8', env: ENV });
  if (error) throw error;
  return { code: status, out: stdout, err: stderr };
}
function ok(command: string, args: string[], cwd = app): string {
  const { code, out, err } = run(command, args, cwd);
  if (code !== 0) throw new Error(`${command} ${args.join(' ')} exited ${code}\n${out}\n${err}`);
  return out;
}

/** Puts one of the package's own dependencies in the app. */
function link(name: string): void {
  const at = path.join(app, 'node_modules', name);
  mkdirSync(path.dirname(at), { recursive: true });
  symlinkSync(path.join(PACKAGE, 'node_modules', name), at, 'dir');
}

beforeAll(() => {
  app = path.join(realpathSync(mkdtempSync(path.join(tmpdir(), 'maps-'))), 'an app');
  mkdirSync(path.join(app, INSTALLED), { recursive: true });
  ok('npm', ['run', 'build'], PACKAGE);
  const [{ filename }] = JSON.parse(ok('npm', ['pack', '--json', '--ignore-scripts', '--pack-destination', app], PACKAGE));
  ok('tar', ['-xzf', filename, '-C', INSTALLED, '--strip-components=1']);
  for (const name of ['@protomaps/basemaps', 'supercluster', 'maplibre-gl', 'pmtiles']) link(name);
  // As the runner of an app would: the library has no CommonJS, and in a test it is the stand-in.
  writeFileSync(
    path.join(app, 'stand-in.cjs'),
    `const { Module } = require('node:module');
     const resolve = Module._resolveFilename;
     Module._resolveFilename = (name, ...rest) => resolve(name === 'maplibre-gl' ? '@monkilabs/maps/test' : name, ...rest);`,
  );
});
afterAll(() => rmSync(path.dirname(app), { recursive: true, force: true }));

const files = () => readdirSync(path.join(app, INSTALLED), { recursive: true, encoding: 'utf8' }).filter((name) => path.extname(name));
const source = (name: string) => readFileSync(path.join(app, INSTALLED, name), 'utf8');

describe('the packed tarball', () => {
  it('has what it runs on, and not its own tests', () => {
    expect(files()).toEqual(expect.arrayContaining(['README.md', 'package.json', 'dist/index.js', 'dist/index.d.ts', 'dist/styles.css', 'dist/cli/main.js', 'dist/cjs/index.js']));
    expect(files().filter((name) => name.includes('__tests__') || name.startsWith('src'))).toEqual([]);
  });

  it('imports nothing of Next.js', () => {
    const next = files().filter((name) => /\.js$/.test(name) && /(from|import|require)\s*\(?\s*['"]next(\/|['"])/.test(source(name)));
    expect(next).toEqual([]);
  });

  // Their licences ask for it wherever the code goes. esbuild names each file it takes in, and that is what is read here, not the build's own list.
  it('has the notice of every package whose code is in it', () => {
    const inside = new Set(files().flatMap((name) => [...source(name).matchAll(/^\s*\/\/ (?:\S*\/)?node_modules\/((?:@[^/\s]+\/)?[^/\s]+)\//gm)].map((match) => match[1] ?? '')));
    expect([...inside]).toEqual(expect.arrayContaining(['kdbush', 'supercluster']));
    const notices = source('dist/THIRD-PARTY-NOTICES.txt');
    for (const name of inside) {
      expect(notices).toContain(`\n${name} ${JSON.parse(readFileSync(path.join(PACKAGE, 'node_modules', name, 'package.json'), 'utf8')).version}\n`);
      expect(notices).toContain(readFileSync(path.join(PACKAGE, 'node_modules', name, 'LICENSE'), 'utf8').trim());
    }
  });

  it('has no fonts, icons or pictures, which would need theirs', () => {
    expect([...new Set(files().map((name) => path.extname(name)))].sort()).toEqual(['.css', '.js', '.json', '.md', '.ts', '.txt']);
  });
});

// Before React is installed.
describe('the core', () => {
  it('loads without React, as an ES module and as CommonJS', () => {
    expect(() => ok('node', ['-e', "require.resolve('react')"])).toThrow('MODULE_NOT_FOUND');
    const names = 'Object.keys(maps).sort().join()';
    const esm = ok('node', ['--input-type=module', '-e', `import * as maps from '@monkilabs/maps'; console.log(${names})`]).trim();
    const cjs = ok('node', ['-r', './stand-in.cjs', '-e', `const maps = require('@monkilabs/maps'); console.log(${names})`]).trim();
    expect(esm.split(',')).toEqual(expect.arrayContaining(['basemapStyle', 'constrainToBbox', 'registerMapRuntime', 'resolveTilesUrl', 'toFeatureCollection']));
    expect(cjs).toBe(esm);
  });

  it("brings none of React into a bundle, and none of the tests' stand-in", async () => {
    const inputs = await bundled("export * from '@monkilabs/maps';");
    expect(inputs.some((name) => name.endsWith('dist/style.js'))).toBe(true);
    expect(inputs.filter((name) => /node_modules\/react|dist\/(react|test|cjs|cli)\//.test(name))).toEqual([]);
  });
});

describe('the React part', () => {
  beforeAll(() => ['react', 'react-dom'].forEach(link));

  it('loads as an ES module and as CommonJS, on a server too', () => {
    const element = `renderToString(createElement(PoiMap, { pois: [], label: 'Map', basemap: { tilesUrl: '/a.pmtiles', assetsUrl: '/map', theme: 'light', maxZoom: 18, bbox: { west: 10, south: 50, east: 11, north: 51 } } }))`;
    const esm = ok('node', [
      '--input-type=module',
      '-e',
      `import { PoiMap } from '@monkilabs/maps/react'; import { createElement } from 'react'; import { renderToString } from 'react-dom/server'; console.log(${element})`,
    ]);
    const cjs = ok('node', [
      '-r',
      './stand-in.cjs',
      '-e',
      `const { PoiMap } = require('@monkilabs/maps/react'); const { createElement } = require('react'); const { renderToString } = require('react-dom/server'); console.log(${element})`,
    ]);
    expect(esm).toContain('Skip the map');
    expect(cjs).toBe(esm);
  });

  it('is client code, by its first line', () => {
    for (const name of ['poi-map', 'use-maplibre']) expect(source(`dist/react/${name}.js`)).toMatch(/^['"]use client['"];/);
  });

  it("brings none of the tests' stand-in into a bundle", async () => {
    const inputs = await bundled("export * from '@monkilabs/maps/react';");
    expect(inputs.some((name) => name.endsWith('dist/react/poi-map.js'))).toBe(true);
    expect(inputs.filter((name) => /dist\/(test|cjs|cli)\//.test(name))).toEqual([]);
  });

  it('registers the runtime once for both entries in CommonJS', () => {
    const script = `const { registerMapRuntime } = require('@monkilabs/maps'); const { fake } = require('@monkilabs/maps/test');
      registerMapRuntime({ workerUrl: '/worker.mjs' }); require('@monkilabs/maps/react'); console.log(fake.workerUrl);`;
    expect(ok('node', ['-r', './stand-in.cjs', '-e', script]).trim()).toBe('/worker.mjs');
  });
});

describe('its types', () => {
  beforeAll(() => ['@types/react', '@types/react-dom', '@types/geojson', 'csstype'].forEach(link));

  // Every entry, and every way TypeScript has of finding one.
  it.each([
    ['node10', 'commonjs'],
    ['node10', 'esnext'],
    ['nodenext', 'nodenext'],
    ['bundler', 'esnext'],
  ])('are found with moduleResolution %s, module %s', (moduleResolution, module) => {
    const probe = path.join(app, `probe-${moduleResolution}-${module}.ts`);
    writeFileSync(
      probe,
      `import { basemapStyle, type MapPoi } from '@monkilabs/maps';
       import { PoiMap, useMapLibre } from '@monkilabs/maps/react';
       import { fake } from '@monkilabs/maps/test';
       const poi: MapPoi = { id: 'a', name: 'A', lat: 50, lng: 10 };
       // Of the types, not of \`any\`: each of these is an error only when they were found.
       // @ts-expect-error
       basemapStyle(1);
       // @ts-expect-error
       useMapLibre(1);
       // @ts-expect-error
       fake.webgl = 1;
       export { poi, PoiMap };`,
    );
    const tsc = path.join(PACKAGE, 'node_modules/typescript/bin/tsc');
    const { out } = run('node', [tsc, '--noEmit', '--strict', '--skipLibCheck', '--jsx', 'react-jsx', '--target', 'es2022', '--moduleResolution', moduleResolution, '--module', module, probe]);
    expect(out).toBe('');
  });
});

describe('monkilabs-basemap', () => {
  const cli = (...args: string[]) => run('node', [path.join(INSTALLED, 'dist/cli/main.js'), ...args]);

  it('explains itself and every command', () => {
    expect(cli('--help')).toMatchObject({ code: 0, out: expect.stringContaining('monkilabs-basemap <command>') });
    for (const command of ['cut', 'assets', 'upload', 'check']) {
      expect(cli(command, '--help')).toMatchObject({ code: 0, out: expect.stringContaining(`monkilabs-basemap ${command} <`) });
    }
  });

  it('exits 2 for what it does not understand, and 1 for what went wrong', () => {
    expect(cli('paint')).toMatchObject({ code: 2, err: expect.stringContaining('no command "paint"') });
    expect(cli('check', 'https://example.com/a.pmtiles', '--colour')).toMatchObject({ code: 2, err: expect.stringContaining("Unknown option '--colour'") });
    // A port that fetch refuses, so that nothing leaves this machine.
    expect(cli('check', 'http://127.0.0.1:9/a.pmtiles')).toMatchObject({ code: 1, err: expect.stringContaining('fetch failed: bad port') });
  });
});

/** The files esbuild takes into a bundle of this entry. */
async function bundled(contents: string): Promise<string[]> {
  const { metafile } = await build({ stdin: { contents, resolveDir: app }, bundle: true, format: 'esm', write: false, metafile: true, logLevel: 'silent' });
  return Object.keys(metafile.inputs);
}
