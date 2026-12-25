import { bytesToHeader, type Header } from 'pmtiles';

export const HEADER_BYTES = 127;
const VERSION = 3;

/** The header of a PMTiles archive, from its first bytes. Undefined for anything else, an archive of an older version too: MapLibre's reader takes only this one. */
export function headerOf(bytes: ArrayBuffer): Header | undefined {
  if (bytes.byteLength < HEADER_BYTES) return undefined;
  const magic = new TextDecoder().decode(bytes.slice(0, 7));
  return magic === 'PMTiles' && new DataView(bytes).getUint8(7) === VERSION ? bytesToHeader(bytes.slice(0, HEADER_BYTES)) : undefined;
}

/** How long the archive is by its own header: it is these parts and nothing else. */
export function archiveBytes(header: Header): number {
  return Math.max(
    header.rootDirectoryOffset + header.rootDirectoryLength,
    header.jsonMetadataOffset + header.jsonMetadataLength,
    header.leafDirectoryOffset + (header.leafDirectoryLength ?? 0),
    header.tileDataOffset + (header.tileDataLength ?? 0),
  );
}
