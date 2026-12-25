// Builds dist/: ES modules with their types (tsc), and beside them, in
// dist/cjs/, the same modules for a test runner that loads CommonJS.
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const root = fileURLToPath(new URL('..', import.meta.url));
const dist = join(root, 'dist');
const tsc = createRequire(import.meta.url).resolve('typescript/bin/tsc');

rmSync(dist, { recursive: true, force: true });
execFileSync(process.execPath, [tsc, '-p', 'tsconfig.build.json'], { cwd: root, stdio: 'inherit' });
cpSync(join(root, 'src/styles.css'), join(dist, 'styles.css'));

const modules = readdirSync(join(root, 'src'), { recursive: true })
  .filter((file) => /\.tsx?$/.test(file) && !/^(__tests__|cli)\b/.test(file))
  .map((file) => join('src', file));
await build({
  absWorkingDir: root,
  entryPoints: modules,
  outdir: 'dist/cjs',
  outbase: 'src',
  format: 'cjs',
  platform: 'node',
  target: 'es2022',
  jsx: 'automatic',
  bundle: true,
  // The apps' own copies. supercluster is not one: it has no CommonJS entry, so it goes in.
  external: ['maplibre-gl', 'pmtiles', '@protomaps/basemaps', 'react', 'react-dom', 'react/jsx-runtime'],
  plugins: [
    {
      // Every module stays a file, so that the entries share what they keep, such as whether the runtime is registered.
      name: 'keep-modules-apart',
      setup(esbuild) {
        esbuild.onResolve({ filter: /^\./ }, ({ path, importer }) =>
          importer.startsWith(join(root, 'src')) ? { path, external: true } : undefined,
        );
      },
    },
    {
      // CommonJS has no import.meta: the file's own address stands in.
      name: 'module-address',
      setup(esbuild) {
        esbuild.onLoad({ filter: /worker-url\.ts$/ }, ({ path }) => ({
          contents: readFileSync(path, 'utf8').replace('import.meta.url)', "require('node:url').pathToFileURL(__filename))"),
          loader: 'ts',
        }));
      },
    },
  ],
  logLevel: 'warning',
});

writeFileSync(join(dist, 'cjs/package.json'), '{ "type": "commonjs" }\n');
for (const file of readdirSync(dist, { recursive: true }).filter((file) => file.endsWith('.d.ts') && !/^(cjs|cli)\b/.test(file))) {
  const copy = join(dist, 'cjs', file);
  mkdirSync(dirname(copy), { recursive: true });
  cpSync(join(dist, file), copy);
}
console.log(`built ${relative(process.cwd(), dist) || dist}`);
