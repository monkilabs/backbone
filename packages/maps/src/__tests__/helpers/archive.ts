import { TileType } from 'pmtiles';

export const town = { west: 10, south: 50, east: 10.2, north: 50.1 };

/** A PMTiles archive's header, and as many bytes after it as the header says. */
export function archive({ tileType = TileType.Mvt as number, version = 3 } = {}): Buffer {
  const bytes = Buffer.alloc(127 + 73);
  bytes.write('PMTiles', 'latin1');
  bytes.writeUInt8(version, 7);
  const parts = [[127, 10], [137, 10], [147, 0], [147, 53]] as const;
  parts.forEach(([offset, length], i) => {
    bytes.writeUInt32LE(offset, 8 + 16 * i);
    bytes.writeUInt32LE(length, 16 + 16 * i);
  });
  bytes.writeUInt8(1, 97);
  bytes.writeUInt8(2, 98);
  bytes.writeUInt8(tileType, 99);
  bytes.writeUInt8(0, 100);
  bytes.writeUInt8(15, 101);
  [town.west - 0.1, town.south - 0.1, town.east + 0.1, town.north + 0.1].forEach((degrees, i) => bytes.writeInt32LE(Math.round(degrees * 1e7), 102 + 4 * i));
  return bytes;
}
