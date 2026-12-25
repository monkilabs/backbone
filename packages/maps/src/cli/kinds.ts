import { openAsBlob } from 'node:fs';
import { extname } from 'node:path';
import { archiveBytes, HEADER_BYTES, headerOf } from './archive.js';

/** A kind of file a map is made of: what it is served as, and what is wrong with one that only has the name. */
interface Kind {
  type: string;
  wrong: (file: Blob) => Promise<string | undefined>;
}

const text = async (file: Blob): Promise<string | undefined> => {
  const content = (await file.text()).trimStart();
  if (content === '') return 'is empty';
  return /^<(!doctype|html)/i.test(content) ? 'is a web page' : undefined;
};

const json = async (file: Blob): Promise<string | undefined> => {
  try {
    JSON.parse(await file.text());
    return undefined;
  } catch {
    return 'is not JSON';
  }
};

const startsWith = async (file: Blob, bytes: readonly number[]): Promise<boolean> => {
  const start = new Uint8Array(await file.slice(0, bytes.length).arrayBuffer());
  return bytes.every((byte, i) => start[i] === byte);
};

const KINDS: Record<string, Kind> = {
  '.pmtiles': {
    type: 'application/octet-stream',
    wrong: async (file) => {
      const header = headerOf(await file.slice(0, HEADER_BYTES).arrayBuffer());
      if (!header) return 'is not a PMTiles archive of version 3';
      return file.size === archiveBytes(header) ? undefined : `is ${file.size} bytes, and its header says ${archiveBytes(header)}: it is not whole`;
    },
  },
  '.json': { type: 'application/json', wrong: json },
  '.geojson': { type: 'application/geo+json', wrong: json },
  '.pbf': {
    type: 'application/x-protobuf',
    // Field 1, the font; how long it is; and in it field 1 again, its name.
    wrong: async (file) => {
      const start = new Uint8Array(await file.slice(0, 7).arrayBuffer());
      const inside = start.findIndex((byte, i) => i > 0 && byte < 0x80) + 1;
      return start[0] === 0x0a && inside > 1 && start[inside] === 0x0a ? undefined : 'is not a font';
    },
  },
  '.png': {
    type: 'image/png',
    wrong: async (file) => ((await startsWith(file, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) ? undefined : 'is not a PNG picture'),
  },
  '.md': { type: 'text/markdown; charset=utf-8', wrong: text },
  '.txt': { type: 'text/plain; charset=utf-8', wrong: text },
};

export const typeOf = (path: string): string => KINDS[extname(path)]?.type ?? 'application/octet-stream';

/** Why a file is not what its name says, such as an error page saved as an archive. */
export async function wrongWith(path: string): Promise<string | undefined> {
  const kind = KINDS[extname(path)];
  if (!kind) return `is of a kind this command does not know: it takes ${Object.keys(KINDS).join(', ')}`;
  return kind.wrong(await openAsBlob(path));
}
