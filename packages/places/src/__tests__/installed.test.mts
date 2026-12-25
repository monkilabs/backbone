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
  'IMPORTED',
  'MAX_DROP',
  'WEEKDAYS',
  'canLeave',
  'changeOf',
  'changesNothing',
  'hiddenChanges',
  'isPosition',
  'isRetired',
  'overrideOf',
  'placeOf',
  'planImport',
  'sourceHash',
  'upsertOf',
  'valuesOf',
  'wholePosition',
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
  temp = realpathSync(mkdtempSync(path.join(tmpdir(), 'places ')));
  app = path.join(temp, 'an app');
  mkdirSync(app);
  run('npm', ['run', 'build'], PACKAGE);
  run('npm', ['pack', '--ignore-scripts', '--pack-destination', temp], PACKAGE);
  writeFileSync(path.join(app, 'package.json'), '{ "name": "app", "private": true }');
  const tarball = readdirSync(temp).find((name) => name.endsWith('.tgz'))!;
  run('npm', ['install', '--no-audit', '--no-fund', '--offline', path.join(temp, tarball)]);
  installed = path.join(app, 'node_modules', '@monkilabs', 'places');
}, 120_000);

afterAll(() => {
  if (temp) rmSync(temp, { recursive: true, force: true });
});

it('ships compiled code, its types, the README and the licence, and depends on nothing', () => {
  const files = readdirSync(installed, { recursive: true, encoding: 'utf8' }).filter((file) => path.extname(file) !== '' || file === 'LICENSE');
  expect(files.filter((file) => !/^dist\/[a-z-]+(\.d\.ts|\.js)$/.test(file)).sort()).toEqual(['LICENSE', 'README.md', 'package.json']);
  expect(readdirSync(path.join(app, 'node_modules')).filter((name) => !name.startsWith('.'))).toEqual(['@monkilabs']);
});

it('loads with require, as Jest loads it in a CommonJS app', () => {
  expect(node('app.cjs', `console.log(JSON.stringify(Object.keys(require('@monkilabs/places')).sort()));`)).toEqual(NAMES);
});

it('loads with import, by name', () => {
  expect(
    node(
      'app.mjs',
      `import { ${NAMES.join(', ')} } from '@monkilabs/places';
       const source = { name: 'Old Mill', lat: 10, lng: 20 };
       const override = overrideOf({ source }, { name: 'The Mill', retired: false }, ['name']);
       console.log(JSON.stringify([placeOf({ place: 'mill', source, override }), upsertOf({ origin: IMPORTED, source }, source), WEEKDAYS.length]));`,
    ),
  ).toEqual([{ id: 'mill', name: 'The Mill', lat: 10, lng: 20 }, 'same', 7]);
});

it.each([
  ['a bundler', { module: 'esnext', moduleResolution: 'bundler' }, 'consumer.ts'],
  ['Node ESM', { module: 'nodenext', moduleResolution: 'nodenext' }, 'consumer.mts'],
  ['CommonJS and the resolution without `exports`', { module: 'commonjs', moduleResolution: 'node10' }, 'consumer.ts'],
])('has types for %s', (_what, options, file) => {
  writeFileSync(
    path.join(app, file),
    `import { overrideOf, placeOf, type OpeningHours, type Photo, type PlaceProposal, type PlaceRecord, type PlaceValues, type Position, type Same } from '@monkilabs/places';
     interface Venue extends PlaceValues<'en' | 'nl'> { photos: Photo[]; openingHours?: OpeningHours }
     const FIELDS = ['name', 'openingHours', 'lat', 'lng'] as const;
     type Row = PlaceRecord<Venue, (typeof FIELDS)[number], 'import' | 'guest'>;
     export const correct = (row: Row, wanted: Venue): Row => ({ ...row, override: overrideOf(row, { ...wanted, retired: false }, FIELDS) });
     export const firstPhoto = (row: Row): string | undefined => placeOf(row).photos[0]?.url;
     export const openOn = (row: Row): number | undefined => placeOf(row).openingHours?.days.friday?.length;
     export const alike: [Same<Row, Row>, Same<Omit<Row, 'gone'>, Row>] = [true, false];
     // An app adds its own fields to a proposal, and one that has no pin yet is said to have none.
     export interface Find extends PlaceProposal { photo: string }
     export const pin = (find: Find): Position => find;
     export const looked = (proposal: PlaceProposal<Partial<Position>>): number | undefined => proposal.lat;
     // @ts-expect-error -- such a proposal is not a position
     export const unknown = (proposal: PlaceProposal<Partial<Position>>): Position => proposal;
     // @ts-expect-error -- a photograph says whose it is, or that nobody knows
     export const photo: Photo = { id: 'a', url: 'https://photos.example/a.jpg' };
     // @ts-expect-error -- photographs are not among the fields this app corrects
     export const row: Row['override'] = { photos: [] };\n`,
  );
  const compilerOptions = { ...options, target: 'es2022', lib: ['es2022'], strict: true, noEmit: true, types: [], skipLibCheck: false };
  writeFileSync(path.join(app, 'tsconfig.json'), JSON.stringify({ compilerOptions, files: [file] }));
  run(process.execPath, [TSC, '-p', '.']);
});

it('does what the README says, by the README\'s own code', () => {
  const blocks = [...readFileSync(path.join(PACKAGE, 'README.md'), 'utf8').matchAll(/```ts\n(.*?)```/gs)].map(([, code]) => code!);
  const [record, plan, hours, same, documents, ...more] = blocks as [string, string, string, string, string, ...string[]];
  expect(more).toEqual([]);
  const answers = (file: string, source: string): unknown => {
    writeFileSync(path.join(app, `${file}.mts`), `declare const console: { log(line: string): void };\n${source}`);
    const compilerOptions = { module: 'nodenext', target: 'es2022', lib: ['es2022'], strict: true, noUncheckedIndexedAccess: true, types: [] };
    writeFileSync(path.join(app, 'tsconfig.json'), JSON.stringify({ compilerOptions, files: [`${file}.mts`] }));
    run(process.execPath, [TSC, '-p', '.']);
    return JSON.parse(run(process.execPath, [`${file}.mjs`]));
  };

  const read = { name: 'Cafe Alder', lat: 10.5, lng: 20.5, seats: 14, website: null };
  expect(
    answers(
      'record',
      `${record}
       const rows = [{ ...row, override }];
       const [places, retired] = [[{ ...row.source, id: 'cafe-1', seats: 13 }], ['cafe-2']];
       ${plan}
       ${hours}
       type Infer<T> = T;
       declare const storedPlace: { place: string; origin: string; source: Cafe; override?: { [F in Field]?: Cafe[F] } & { retired?: boolean }; gone?: number };
       ${same}
       console.log(JSON.stringify([override, placeOf({ ...row, override }), plan.notes, Object.keys(hours.days).length, alike]));`,
    ),
  ).toEqual([{ seats: 14, website: null }, { id: 'cafe-1', ...read }, [{ kind: 'hidden', place: 'cafe-1', name: 'Cafe Alder', fields: ['seats'] }], 5, true]);

  const slots = (open: string, close: string) => ({ slots: [{ open, close }] });
  const regular = [
    { day: 'monday', isClosed: true },
    { day: 'tuesday', is24Hours: true },
    { day: 'wednesday', ...slots('18:00', '00:00') },
    { day: 'friday', ...slots('18:00', '02:00') },
    // Neither says when it is open.
    { day: 'thursday', ...slots('00:00', '00:00') },
    { day: 'saturday', ...slots('10:00', '10:00') },
    { day: 'sunday', ...slots('08:00', '12:30 13:00') },
  ];
  // A query that names its fields answers null for one the document lacks.
  const sparse = [{ day: 'monday', slots: null }, { day: 'tuesday', ...slots('08:00', '24:00') }];
  const doc = { _id: 'v1', name: 'Old Mill', slug: { current: 'old-mill' }, location: { geopoint: { lat: 1, lng: 2 } }, openingHours: { regular }, images: [{ _key: 'a', url: 'a.jpg' }], hidden: true };
  expect(
    answers(
      'documents',
      `import type { Weekday } from '@monkilabs/places';
       interface VenueHours { regular?: { day: Weekday; isClosed?: boolean; is24Hours?: boolean; slots?: { open: string; close: string }[] | null }[] | null; timezone?: string; notes?: string }
       interface VenueDocument { _id: string; name: string; slug: { current: string }; location?: { geopoint?: { lat: number; lng: number } }; openingHours?: VenueHours; images?: { _key: string; url: string }[]; hidden?: boolean }
       ${documents}
       const doc = ${JSON.stringify(doc)} as VenueDocument;
       const hours = (regular: VenueHours['regular']) => recordOf({ ...doc, openingHours: { regular } })?.source?.openingHours;
       console.log(JSON.stringify([recordOf(doc), recordOf({ ...doc, location: {} }), hours(null), hours(${JSON.stringify(sparse)} as VenueHours['regular'])]));`,
    ),
  ).toEqual([
    {
      place: 'v1',
      origin: 'import',
      source: {
        name: 'Old Mill',
        slug: 'old-mill',
        lat: 1,
        lng: 2,
        openingHours: {
          days: {
            monday: [],
            tuesday: [{ open: '00:00', close: '24:00' }],
            wednesday: [{ open: '18:00', close: '24:00' }],
            friday: [{ open: '18:00', close: '02:00' }],
          },
        },
        photos: [{ id: 'a', url: 'a.jpg', credit: null }],
      },
      override: { retired: true },
    },
    null,
    { days: {} },
    { days: { tuesday: [{ open: '08:00', close: '24:00' }] } },
  ]);
});

it('needs the language alone, as in Convex, a browser or an edge function', () => {
  // An empty realm: no Node module, no `process`, no Web API.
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
  const planImport = load(path.join(installed, 'dist', 'index.js'))['planImport'] as (...args: unknown[]) => { change: unknown[]; after: unknown[] };
  const mill = { name: 'Old Mill', lat: 10, lng: 20 };
  const rows = [{ place: 'mill', origin: 'import', source: mill, override: { lat: 10.5 } }];
  const plan = planImport({ places: [{ ...mill, id: 'mill', lng: 21 }], retired: [] }, rows, { at: 1, fields: ['lat', 'lng'] });
  expect(JSON.parse(JSON.stringify(plan.after))).toEqual([{ place: 'mill', origin: 'import', source: { ...mill, lng: 21 }, override: { lat: 10.5, lng: 20 } }]);
});
