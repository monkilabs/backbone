import { addProtocol, setWorkerUrl, type AddProtocolAction } from 'maplibre-gl';
import { Protocol } from 'pmtiles';
import { bundledWorkerUrl } from './worker-url.js';

export interface MapRuntimeOptions {
  /**
   * Where the browser loads MapLibre's worker from. Needed only for a bundler
   * that does not serve the one this package names (see the README).
   */
  workerUrl?: string;
  /**
   * What reads `pmtiles://` addresses. Default: range requests over HTTP. An
   * app that keeps the basemap on the device passes its own.
   */
  protocol?: AddProtocolAction;
}

/**
 * `pmtiles://` over HTTP. pmtiles keeps a failed read of a file's header as
 * the answer for good, so one dropped request would leave the map blank until
 * the page is loaded again. Here a file that failed is read afresh next time.
 */
export function httpProtocol(): AddProtocolAction {
  const files = new Protocol();
  return async (request, abort) => {
    try {
      const { data, ...cache } = await files.tilev4(request, abort);
      if (typeof data !== 'object' || data === null) throw new Error(`Nothing at ${request.url}`);
      return { ...cache, data };
    } catch (error) {
      if (!abort.signal.aborted) files.tiles.delete(fileOf(request.url));
      throw error;
    }
  };
}

/** The file a request reads: the address itself for its header, without `/z/x/y` for a tile. */
const fileOf = (url: string): string => url.replace(/^pmtiles:\/\//, '').replace(/\/\d+\/\d+\/\d+$/, '');

let registered: MapRuntimeOptions | undefined;

/**
 * Tells MapLibre where its worker is and what reads `pmtiles://`. Both have to
 * be set before the first map, once for the page.
 *
 * `useMapLibre` and `<PoiMap>` do it with the defaults, so an app calls it only
 * to pass options, before anything draws a map: at the top of the module that
 * renders the first one.
 */
export function registerMapRuntime(options?: MapRuntimeOptions): void {
  if (registered) {
    const ignored = options && (options.workerUrl !== registered.workerUrl || options.protocol !== registered.protocol);
    if (ignored) console.warn('[maps] registerMapRuntime was called after a map was made or with other options before: these are ignored');
    return;
  }
  registered = options ?? {};
  setWorkerUrl(registered.workerUrl ?? bundledWorkerUrl());
  addProtocol('pmtiles', registered.protocol ?? httpProtocol());
}
