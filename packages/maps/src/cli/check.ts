import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { parseArgs } from 'node:util';
import { bytesToHeader, TileType, type Header } from 'pmtiles';
import type { Bbox } from '../geo.js';
import { formatBbox, parseBbox } from './area.js';
import { megabytes, numberOption, UsageError } from './usage.js';

export const usage = `monkilabs-basemap check <url> [options]

Reads an extract at its public address the way the app does, and fails when the
app could not: it has to answer range requests with a whole PMTiles archive of
vector tiles, and be cacheable. Exits 1 and says every reason.

  --origin <url>        an app's origin, such as https://example.com; again for
                        each one. It must be allowed to read the file and its ETag
  --bbox <w,s,e,n>      the area the extract has to cover
  --min-zoom <n>        the zoom it has to start at or before
  --max-zoom <n>        the zoom it has to reach
  --max-mb <n>          the largest it may be
  --file <path>         the file that was uploaded: the bucket must serve that one`;

export interface Expected {
  origins?: readonly string[];
  bbox?: Bbox;
  minZoom?: number;
  maxZoom?: number;
  maxBytes?: number;
  /** The MD5 of the file that was uploaded, which is its ETag in R2. */
  md5?: string;
}

export interface Report {
  /** Undefined when what came is not an archive. */
  header?: Header;
  bytes?: number;
  failures: string[];
}

const HEADER_BYTES = 127;
/** What Cloudflare's edge says of a file it caches; `DYNAMIC` and `BYPASS` are files it does not. */
const CACHED = ['HIT', 'MISS', 'EXPIRED', 'REVALIDATED', 'STALE', 'UPDATING'];

/** How long the archive is by its own header: it is these parts and nothing else. */
function archiveBytes(header: Header): number {
  return Math.max(
    header.rootDirectoryOffset + header.rootDirectoryLength,
    header.jsonMetadataOffset + header.jsonMetadataLength,
    header.leafDirectoryOffset + (header.leafDirectoryLength ?? 0),
    header.tileDataOffset + (header.tileDataLength ?? 0),
  );
}

function headerOf(bytes: ArrayBuffer): Header | undefined {
  const magic = new TextDecoder().decode(bytes.slice(0, 7));
  return magic === 'PMTiles' && bytes.byteLength >= HEADER_BYTES ? bytesToHeader(bytes.slice(0, HEADER_BYTES)) : undefined;
}

const covers = (header: Header, { west, south, east, north }: Bbox): boolean =>
  header.minLon <= west && header.minLat <= south && header.maxLon >= east && header.maxLat >= north;

export async function checkExtract(url: string, expected: Expected = {}, load: typeof fetch = fetch): Promise<Report> {
  const failures: string[] = [];
  const range = { range: `bytes=0-${HEADER_BYTES - 1}` };

  const response = await load(url, { headers: range });
  if (response.status !== 206) {
    // Whatever came may be the whole file, or an error page: neither is worth reading on.
    await response.body?.cancel();
    return { failures: [response.status === 200 ? 'does not serve byte ranges: a range request got the whole file' : `a range request got ${response.status}, not 206`] };
  }
  const header = headerOf(await response.arrayBuffer());
  if (!header) return { failures: ['is not a PMTiles archive of version 3'] };

  const total = Number(response.headers.get('content-range')?.split('/')[1]);
  const bytes = Number.isFinite(total) ? total : undefined;
  if (header.specVersion !== 3) failures.push(`is a PMTiles archive of version ${header.specVersion}, not 3`);
  if (header.tileType !== TileType.Mvt) failures.push('holds pictures, not vector tiles');
  if (bytes === undefined) failures.push('Content-Range does not say how long the file is');
  else if (bytes !== archiveBytes(header)) failures.push(`is ${bytes} bytes, and its header says ${archiveBytes(header)}: the upload is not whole`);

  const { origins = [], bbox, minZoom, maxZoom, maxBytes, md5 } = expected;
  if (bbox && !covers(header, bbox)) failures.push(`covers ${formatBbox(areaOf(header))}, not all of ${formatBbox(bbox)}`);
  if (minZoom !== undefined && header.minZoom > minZoom) failures.push(`starts at zoom ${header.minZoom}, not ${minZoom}`);
  if (maxZoom !== undefined && header.maxZoom < maxZoom) failures.push(`stops at zoom ${header.maxZoom}, not ${maxZoom}`);
  if (maxBytes !== undefined && bytes !== undefined && bytes > maxBytes) failures.push(`is ${megabytes(bytes)}, over ${megabytes(maxBytes)}`);

  const cache = response.headers.get('cache-control') ?? '';
  if (!/\bpublic\b/.test(cache) || !/\bmax-age=[1-9]/.test(cache)) failures.push(`Cache-Control is "${cache}", not public with a max-age`);
  const edge = response.headers.get('cf-cache-status');
  if (edge && !CACHED.includes(edge)) failures.push(`Cloudflare does not cache it (cf-cache-status ${edge}): the host needs a cache rule`);

  for (const origin of origins) failures.push(...(await corsFailures(url, origin, load)));

  if (md5 !== undefined) {
    // An address the edge has never seen, so that the bucket answers and not a copy of the file before.
    const fresh = new URL(url);
    fresh.searchParams.set('uploaded', `${md5}-${Date.now()}`);
    const answer = await load(fresh, { headers: range });
    await answer.body?.cancel();
    const etag = answer.headers.get('etag')?.replace(/^W\/|"/g, '');
    if (etag !== md5) failures.push(`the bucket serves another file (ETag ${etag}, the uploaded one is ${md5})`);
  }
  return { header, bytes, failures };
}

/** Why a page of `origin` could not read the file, or not notice that it was replaced. */
async function corsFailures(url: string, origin: string, load: typeof fetch): Promise<string[]> {
  const failures: string[] = [];
  const allows = (response: Response) => [origin, '*'].includes(response.headers.get('access-control-allow-origin') ?? '');

  const get = await load(url, { headers: { origin, range: `bytes=0-${HEADER_BYTES - 1}` } });
  await get.body?.cancel();
  if (!allows(get)) failures.push(`${origin} may not read it (CORS)`);
  // Without the ETag a map that is open when the file is replaced reads the new file's tiles at the old one's offsets.
  if (!/\betag\b|\*/i.test(get.headers.get('access-control-expose-headers') ?? '')) failures.push(`${origin} may not see its ETag (CORS)`);

  const preflight = await load(url, {
    method: 'OPTIONS',
    headers: { origin, 'access-control-request-method': 'GET', 'access-control-request-headers': 'range' },
  });
  await preflight.body?.cancel();
  if (!allows(preflight) || !/range|\*/i.test(preflight.headers.get('access-control-allow-headers') ?? '')) {
    failures.push(`${origin} may not ask for a range (CORS preflight)`);
  }
  return failures;
}

const areaOf = (header: Header): Bbox => ({ west: header.minLon, south: header.minLat, east: header.maxLon, north: header.maxLat });

async function md5Of(file: string): Promise<string> {
  const hash = createHash('md5');
  for await (const chunk of createReadStream(file)) hash.update(chunk as Buffer);
  return hash.digest('hex');
}

export async function run(args: string[]): Promise<void> {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      origin: { type: 'string', multiple: true },
      bbox: { type: 'string' },
      'min-zoom': { type: 'string' },
      'max-zoom': { type: 'string' },
      'max-mb': { type: 'string' },
      file: { type: 'string' },
    },
  });
  const [url, ...rest] = positionals;
  if (!url || rest.length > 0 || !URL.canParse(url)) throw new UsageError(`check takes one address\n\n${usage}`);
  const maxMb = numberOption('max-mb', values['max-mb']);

  const { header, bytes, failures } = await checkExtract(url, {
    origins: values.origin,
    bbox: values.bbox === undefined ? undefined : parseBbox(values.bbox),
    minZoom: numberOption('min-zoom', values['min-zoom']),
    maxZoom: numberOption('max-zoom', values['max-zoom']),
    maxBytes: maxMb === undefined ? undefined : maxMb * 1e6,
    md5: values.file === undefined ? undefined : await md5Of(values.file),
  });
  if (header) console.log(`${url}\n  zoom ${header.minZoom}-${header.maxZoom}, ${formatBbox(areaOf(header))}, ${bytes === undefined ? 'size unknown' : megabytes(bytes)}`);
  if (failures.length > 0) throw new Error(`${url}\n${failures.map((failure) => `  - ${failure}`).join('\n')}`);
  console.log('  ok');
}
