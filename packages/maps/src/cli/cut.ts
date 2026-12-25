import { spawnSync } from 'node:child_process';
import { mkdirSync, renameSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { padBbox, type Bbox } from '../geo.js';
import { HANDOVER_ZOOM } from '../style.js';
import { bboxOfGeoJson, formatBbox, parseBbox } from './area.js';
import { megabytes, numberOption, UsageError } from './usage.js';

export const usage = `monkilabs-basemap cut <folder> (--bbox <west,south,east,north> | --area <geojson>) [options]

Writes <folder>/basemap.pmtiles, cut from Protomaps' newest daily build. Only
the tiles asked for are downloaded. Needs the pmtiles tool, one file from
https://github.com/protomaps/go-pmtiles/releases, on the PATH or in PMTILES.

  --pad-km <n>     reach this much past the area on every side (default 5)
  --max-zoom <n>   the deepest zoom (default 15, the build's own)
  --far-km <n>     cut two files instead of one: basemap.pmtiles from zoom ${HANDOVER_ZOOM},
                   and basemap-far.pmtiles below it, reaching this much past the area
  --build <name>   a build by name, such as 20270115.pmtiles, instead of the newest
  --source <path>  another archive to cut from: a file or an address`;

const BUILDS = 'https://build-metadata.protomaps.dev/builds.json';
const PLANET = 'https://build.protomaps.com';

export interface Cut {
  file: string;
  bbox: Bbox;
  minZoom: number;
  maxZoom: number;
}

/** The files one area needs: one with every zoom, or a near and a far one that meet at the style's handover. */
export function planCuts(area: Bbox, { padKm = 5, farKm, maxZoom = 15 }: { padKm?: number; farKm?: number; maxZoom?: number }): Cut[] {
  const near = { file: 'basemap.pmtiles', bbox: padBbox(area, padKm), minZoom: farKm === undefined ? 0 : HANDOVER_ZOOM, maxZoom };
  if (farKm === undefined) return [near];
  if (maxZoom < HANDOVER_ZOOM) throw new UsageError(`--far-km needs --max-zoom ${HANDOVER_ZOOM} or more: the near file starts there`);
  return [near, { file: 'basemap-far.pmtiles', bbox: padBbox(area, farKm), minZoom: 0, maxZoom: HANDOVER_ZOOM - 1 }];
}

/** The newest build, or the one named; Protomaps keeps a week of them and a few older ones. */
export async function resolveBuild(name: string | undefined, load: typeof fetch = fetch): Promise<string> {
  const response = await load(BUILDS);
  if (!response.ok) throw new Error(`${BUILDS} answered ${response.status}`);
  // Oldest first.
  const builds = ((await response.json()) as Array<{ key: string }>).map(({ key }) => key);
  const build = name ?? builds.at(-1);
  if (!build || !builds.includes(build)) throw new UsageError(`Protomaps has no build ${build}; the newest are ${builds.slice(-5).join(', ')}`);
  return build;
}

export async function run(args: string[]): Promise<void> {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      bbox: { type: 'string' },
      area: { type: 'string' },
      'pad-km': { type: 'string' },
      'far-km': { type: 'string' },
      'max-zoom': { type: 'string' },
      build: { type: 'string' },
      source: { type: 'string' },
    },
  });
  const [folder, ...rest] = positionals;
  if (!folder || rest.length > 0) throw new UsageError(`cut takes one folder\n\n${usage}`);
  if ((values.bbox === undefined) === (values.area === undefined)) throw new UsageError(`cut takes --bbox or --area\n\n${usage}`);
  if (values.build && values.source) throw new UsageError('--build and --source name two different archives');

  const area = values.bbox !== undefined ? parseBbox(values.bbox) : bboxOfGeoJson(values.area ?? '');
  const cuts = planCuts(area, {
    padKm: numberOption('pad-km', values['pad-km']),
    farKm: numberOption('far-km', values['far-km']),
    maxZoom: numberOption('max-zoom', values['max-zoom']),
  });
  const tool = process.env.PMTILES || 'pmtiles';
  if (spawnSync(tool, ['version'], { stdio: 'ignore' }).error) {
    throw new Error(`the pmtiles tool is not here (${tool}): install it from https://github.com/protomaps/go-pmtiles/releases, or set PMTILES to its path`);
  }

  // Every file of an area comes from one build, so that they meet without a seam.
  const source = values.source ?? `${PLANET}/${await resolveBuild(values.build)}`;
  console.log(`from ${source}`);
  mkdirSync(folder, { recursive: true });
  // Under another name until every file is whole: a cut that stops halfway is not taken for a basemap, and no new file is left beside an old one.
  const partOf = (file: string): string => join(folder, `${file}.part`);
  try {
    for (const { file, bbox, minZoom, maxZoom } of cuts) {
      console.log(`${file}: zoom ${minZoom}-${maxZoom}, ${formatBbox(bbox)}`);
      const { status } = spawnSync(tool, ['extract', source, partOf(file), `--bbox=${formatBbox(bbox)}`, `--minzoom=${minZoom}`, `--maxzoom=${maxZoom}`], { stdio: 'inherit' });
      if (status !== 0) throw new Error(`pmtiles could not cut ${file}`);
    }
    for (const { file } of cuts) {
      const path = join(folder, file);
      renameSync(partOf(file), path);
      console.log(`${path}: ${megabytes(statSync(path).size)}`);
    }
  } finally {
    for (const { file } of cuts) rmSync(partOf(file), { force: true });
  }
}
