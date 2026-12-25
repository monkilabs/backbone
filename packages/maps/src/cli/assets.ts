import { mkdir, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { parseArgs } from 'node:util';
import { megabytes, UsageError } from './usage.js';

export const usage = `monkilabs-basemap assets <folder> [--ranges <a-b,…>]

Downloads the fonts and icons that basemapStyle() reads from its assetsUrl, with
their licences: fonts/ and sprites/, about 1 MB. Serve the folder yourself; keep
the files in git, or upload them beside the tiles.

  --ranges <a-b,…>  more blocks of 256 characters, for labels in other alphabets:
                    768-1023 is Greek, 1024-1279 Cyrillic. Latin is always there. A
                    character without its block is drawn in the reader's own font.
                    Devanagari needs a font of its own, which this does not get.`;

/*
 * Pinned: the icons have to be the ones @protomaps/basemaps names, and a file
 * from a branch could change under every app at once.
 */
const ASSETS = 'https://raw.githubusercontent.com/protomaps/basemaps-assets/028c18f713baecad011301ff7a69acc39bcc2ae7';
/** Where the icons come from; their licence asks for its notice. */
const ICONS = 'https://raw.githubusercontent.com/tangrams/icons/92510779634f4a006c61ea70e50cb8c52c765a81';

const LATIN = ['0-255', '256-511'];
/** Dashes and quotation marks, and Roman numerals. The road shields' font has no use for them. */
const SIGNS = ['8192-8447', '8448-8703'];
/** The fonts the style asks for. */
export const FONTS: Record<string, string[]> = {
  'Noto Sans Regular': [...LATIN, ...SIGNS],
  'Noto Sans Italic': [...LATIN, ...SIGNS],
  'Noto Sans Medium': LATIN,
};

/** Every file, as its path in the folder and its address. */
export function assetFiles(ranges: readonly string[] = []): Array<{ path: string; url: string }> {
  const fonts = Object.entries(FONTS).flatMap(([font, own]) =>
    [...new Set([...own, ...ranges])].map((range) => ({
      path: `fonts/${font}/${range}.pbf`,
      url: `${ASSETS}/fonts/${encodeURIComponent(font)}/${range}.pbf`,
    })),
  );
  const sprites = ['light', 'dark'].flatMap((theme) =>
    ['.json', '.png', '@2x.json', '@2x.png'].map((end) => ({ path: `sprites/v4/${theme}${end}`, url: `${ASSETS}/sprites/v4/${theme}${end}` })),
  );
  return [
    ...fonts,
    { path: 'fonts/OFL.txt', url: `${ASSETS}/fonts/OFL.txt` },
    ...sprites,
    { path: 'sprites/LICENSE.md', url: `${ICONS}/LICENSE.md` },
  ];
}

export function parseRanges(text: string): string[] {
  return text.split(',').map((range) => {
    const [first, last] = range.trim().split('-').map(Number);
    if (first === undefined || first % 256 !== 0 || last !== first + 255) {
      throw new UsageError(`--ranges takes blocks of 256 such as 1024-1279, not "${range}"`);
    }
    return `${first}-${last}`;
  });
}

export async function run(args: string[]): Promise<void> {
  const { values, positionals } = parseArgs({ args, allowPositionals: true, options: { ranges: { type: 'string' } } });
  const [folder, ...rest] = positionals;
  if (!folder || rest.length > 0) throw new UsageError(`assets takes one folder\n\n${usage}`);

  let total = 0;
  for (const { path, url } of assetFiles(values.ranges === undefined ? [] : parseRanges(values.ranges))) {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`${url} answered ${response.status}`);
    const bytes = new Uint8Array(await response.arrayBuffer());
    const file = join(folder, path);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(`${file}.part`, bytes);
    await rename(`${file}.part`, file);
    total += bytes.byteLength;
  }
  console.log(`${folder}: ${megabytes(total)}`);
}
