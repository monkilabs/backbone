export interface TilesUrlOptions {
  /**
   * The public address of the tiles host. Empty or undefined, which is
   * development, leaves the path on the app's own host.
   */
  tilesUrl?: string;
  /**
   * The folder the app serves its own copies from, left out of the address on
   * the tiles host. Default `/`.
   */
  localPrefix?: string;
}

/**
 * Where the browser reads a basemap file from.
 *
 * An extract is tens of megabytes, so it is not in git and not in the image a
 * CI builds: development reads it from the app's public folder, a deployed app
 * from a bucket. The config names one path, and this maps it.
 *
 *   resolveTilesUrl('/areas/north/basemap.pmtiles', { tilesUrl, localPrefix: '/areas/' })
 *   // no tilesUrl: /areas/north/basemap.pmtiles
 *   // else:        https://tiles.example.com/north/basemap.pmtiles
 *
 * A full address, or a path outside `localPrefix`, is already where it should
 * be read, and stays as it is.
 */
export function resolveTilesUrl(path: string, { tilesUrl, localPrefix = '/' }: TilesUrlOptions = {}): string {
  if (!tilesUrl || path.startsWith('//') || !path.startsWith(localPrefix)) return path;
  return `${tilesUrl.replace(/\/+$/, '')}/${path.slice(localPrefix.length).replace(/^\/+/, '')}`;
}
