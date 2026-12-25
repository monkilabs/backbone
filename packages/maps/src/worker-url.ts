/**
 * The address of MapLibre's worker, as the bundler serves it.
 *
 * MapLibre 6 ships the worker as a file of its own and looks for it beside its
 * own module, which a bundler moves: every map then fails with "Worker failed
 * to load". Named like this, it is an asset of this module. Next.js copies it
 * into the build and puts its address here, also from inside node_modules, with
 * Turbopack and with webpack. The expression has to stay literally this:
 * bundlers read it, they do not run it.
 */
export function bundledWorkerUrl(): string {
  return new URL('maplibre-gl/dist/maplibre-gl-worker.mjs', import.meta.url).href;
}
