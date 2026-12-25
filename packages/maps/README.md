# @monkilabs/maps

One map for web apps, with nothing third-party behind it: [MapLibre GL](https://maplibre.org)
drawing your own [Protomaps](https://protomaps.com) extract of OpenStreetMap, by
day and by night. An extract is one file in a bucket. There is no tile server, no
map account and no key.

| Import | What it is |
|--------|------------|
| `@monkilabs/maps` | The style, the camera's limits, the tiles address, places as GeoJSON. No React |
| `@monkilabs/maps/react` | `<PoiMap>`, a map of places with clusters and popups; `useMapLibre`, a map to draw your own layers on; `<MapAttribution>` |
| `@monkilabs/maps/styles.css` | What the React part looks like, MapLibre's own styles included |
| `@monkilabs/maps/test` | A stand-in for `maplibre-gl` in tests without WebGL |
| `monkilabs-basemap` | The command that cuts, uploads and checks the extract |

```bash
npm install @monkilabs/maps maplibre-gl pmtiles
```

`maplibre-gl` 6.19 or newer and `pmtiles` 4.5 or newer are yours to choose, as are
`react` and `react-dom` 19 for the React part. The command needs Node.js 22.5.

## A map of places

```tsx
'use client';

import type { BasemapConfig, MapPoi } from '@monkilabs/maps';
import { PoiMap } from '@monkilabs/maps/react';

const basemap: BasemapConfig = {
  tilesUrl: 'https://tiles.example.com/north/basemap.pmtiles',
  assetsUrl: '/map',
  theme: 'light',
  bbox: { west: 10, south: 50, east: 10.2, north: 50.1 },
  maxZoom: 18,
};

export function Cafes({ cafes }: { cafes: MapPoi[] }) {
  return <PoiMap pois={cafes} basemap={basemap} label="Map of cafés" className="h-96" />;
}
```

Import the styles once, in the root layout: `import '@monkilabs/maps/styles.css';`.
The map fills its parent, at least 240 px high; a class of your own on it wins.

A place is `{ id, lat, lng, name, category?, state?, href? }`, and may have more
fields, which `renderPopup` gets back. Positions and rectangles have named fields
everywhere, because every library has its own order for a pair.

| Prop | |
|------|--|
| `pois` | The places. Keep the array's identity while nothing changed |
| `basemap` | What to draw them on. Keep its identity too: a new one restyles the map in place, a new `bbox` or `maxZoom` builds another |
| `label` | What a screen reader calls the map |
| `view` | What it opens on: `{ fit: points }` or `{ center, zoom }`. Default: every place |
| `viewKey` | A new value moves the map to `view` again. New places alone do not: the reader may have moved it |
| `selectedId`, `onSelect` | Whose popup is open. Without `selectedId` the map keeps track itself |
| `renderPopup` | What a popup says, `(poi, close) => …`. Default: the name, linked to `href`. `null`: no popups |
| `onBoundsChange` | `(bounds, visibleCount) => …`, once the map is at rest |
| `messages` | The words on its controls, and the sentence shown when there is no map. Default: English |
| `fallback` | What to show under that sentence, such as the places as links |
| `mapOptions` | More of MapLibre's options, such as `scrollZoom: false` |
| `install` | Adds your own layers under the markers |

Clusters come apart as the map zooms in. Places at one address never do, so that
cluster opens a list of them. Only the markers in view are in the page: with
10,000 places on a 1280 px screen that was 48, and on a laptop the map moved as
smoothly as with 40.

The places are there as soon as the style is, before the first tile. A tile, a font or
an icon that is slow, or never comes, does not hold them back.

A popup stays whole, beside the zoom buttons and above the credit. It moves with the
map, but stops at the map's edges, at the column of the buttons and at the credit, so
its close button, theirs and the credit's links can always be reached.

Restyle it with custom properties, on the map or anywhere round it:
`--mk-map-marker`, `--mk-map-marker-ink`, `--mk-map-surface`, `--mk-map-ink`,
`--mk-map-line`, `--mk-map-popup-width`. A marker carries its place's `category` and
`state`:

```css
.mk-map__marker[data-category='bar'] { --mk-map-marker: #166534; }
```

### With a keyboard or a screen reader

- Every marker is a button named after its place, a cluster one named "12 places".
  Tab goes through them from north to south.
- Enter opens the popup, a dialog named after the place, and moves focus into it.
  Escape or its close button closes it, and focus returns to the marker.
- When the place of an open popup leaves `pois`, the popup closes, `onSelect` gets
  `null`, and focus goes to what is left on that spot or to the map. The popup stays
  closed when the place is back.
- Enter on a cluster zooms in, and focus goes on to a marker it came apart into. A
  marker that joins a cluster hands its focus over in the same way.
- A new `bbox` or `maxZoom` builds another map. Focus goes back into the popup it was
  in, to the marker that holds the same place, or to the new map, and to none of them
  when it was elsewhere in the page.
- The first stop is a button that skips the map. Arrow keys pan the map, `+` and
  `-` zoom it.
- Markers and the zoom buttons are 40 px or more to tap. A drag, a pinch or a wheel
  that starts on a marker moves the map and opens nothing.
- There is no map without WebGL 2, when the worker's file is missing, or when MapLibre
  refuses the style. Then `messages.unavailable` stands in its place, in a
  `role="status"` that is on the page, empty, from the start, with your `fallback`
  under it. Give one, or keep the list of places on the page.

## Your own layers

`useMapLibre` builds the map in your element, restyles it in place when `style`
changes, and puts your layers back afterwards.

```tsx
const [container, setContainer] = useState<HTMLDivElement | null>(null);
const style = useMemo(() => basemapStyle({ ...basemap, theme }), [theme]);
const { map, ready, error } = useMapLibre({
  container,
  style,
  bbox: basemap.bbox,
  options: { center: [10.1, 50.05], zoom: 13, attributionControl: false },
  install: (map) => {
    map.addSource('stops', { type: 'geojson', data: toFeatureCollection(stops) });
    map.addLayer({ id: 'stops', type: 'circle', source: 'stops' });
  },
});

return <div className="map"><div ref={setContainer} /><MapAttribution /></div>;
```

- `map` is there as soon as it has its style, whether or not its tiles have come.
  `ready` says that `install` is done with the `style` you pass now: it is false from
  the render that brings a new one until your layers are on that. `error` says why
  there is no map: no WebGL 2, no worker, or a style MapLibre refused.
- `install` may wait for something, such as an icon. When the style changes meanwhile,
  it is called again once it has ended, and only the last call's layers stay. An icon
  stays on the map through a change of style: add it only if `!map.hasImage(id)`.
- `options`, `bbox` and `northUp` are read as the map is built. To change one, give
  the element a new `key`.
- The map stays north up and flat; `northUp: false` lets it turn and tilt.
- OpenStreetMap's licence asks for the credit wherever the map is. Keep
  `<MapAttribution>` or MapLibre's own control.

## The style

`basemapStyle()` returns a MapLibre style, with Protomaps' neutral light and dark
palettes. `colors` lays your own over them, by the names `@protomaps/basemaps` uses:

```ts
basemapStyle({ ...basemap, colors: { light: { earth: '#f6f3ec', water: '#d3dde4' }, dark: { earth: '#171d1b' } } });
```

- `lang` is the language of the labels.
- `omitLayers` names layers to leave out. By default those are the icon of every
  shop, which looks like one of your markers, and house numbers.
- `farTilesUrl` is a second extract, for the zooms below 13 (see `cut` below).
- `attribution` is the credit in MapLibre's own control, for a map that shows that one.
  `<PoiMap>` does not, so its `basemap` takes none.

`resolveTilesUrl('/areas/north/basemap.pmtiles', { tilesUrl, localPrefix: '/areas/' })`
is the path itself without a `tilesUrl`, for development, and
`<tilesUrl>/north/basemap.pmtiles` with one.

## MapLibre's worker, and bundlers

MapLibre 6 ships its worker as a separate file, and a bundler moves it: every map then
fails with "Worker failed to load". This package names the file in a way Next.js copies
into the build, also from inside `node_modules`. There is nothing to configure, and
nothing to add to `transpilePackages`. Tried with production builds of Next.js 16.5,
with Turbopack and with webpack, in Chromium and WebKit.

With a bundler that does not serve the file, name it yourself, before the first map.
Not tried here; for Vite that would be:

```ts
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';

registerMapRuntime({ workerUrl });
```

`registerMapRuntime({ protocol })` puts something of your own behind `pmtiles://`, such
as a reader that keeps the basemap on the device. `useMapLibre`'s `onReconnect` then
says when to read it again.

## Content-Security-Policy

```
worker-src 'self';
connect-src 'self' https://tiles.example.com;
```

- `worker-src 'self'`: the worker is a file of your app. No `blob:`.
- `connect-src`: the tiles host, and the host of `assetsUrl` if that is another one.
  The icons are fetched too, so they need nothing in `img-src`.
- `img-src data:` only if you show MapLibre's own controls, whose icons are in its
  stylesheet. `<PoiMap>` shows none.
- No inline styles and no `'unsafe-eval'`.

This was run under `default-src 'none'` with `style-src 'self'` and `img-src 'self'`,
without a violation. Nothing is requested from a third party.

## The basemap

```bash
npx monkilabs-basemap cut public/areas/north --bbox 10,50,10.2,50.1 --far-km 50
npx monkilabs-basemap assets public/map
npx monkilabs-basemap upload public/areas/north/basemap.pmtiles north/basemap.pmtiles
npx monkilabs-basemap check https://tiles.example.com/north/basemap.pmtiles --origin https://example.com
```

- **`cut`** takes an area out of Protomaps' newest daily build and downloads only its
  tiles. It needs the [`pmtiles`](https://github.com/protomaps/go-pmtiles/releases) tool.
  The middle of a large city, 15 × 13 km, is about 45 MB. One file has to choose
  between detail and reach, so `--far-km` cuts a second one, wider and only for the
  zooms below 13: pass it as `farTilesUrl`. The files are replaced together: when one
  cannot be cut, both stay as they were.
- **`assets`** downloads the fonts and icons, 1 MB, with their licences. Keep them in
  git and serve them yourself. `--ranges` adds alphabets. Labels in Devanagari need a
  font this does not get.
- **`upload`** puts a file or a folder in an R2 bucket. It looks at every file first and
  uploads none when one is not what its name says: an error page saved as
  `basemap.pmtiles`, half an archive, a `.part` left by a cut that was stopped. It reads
  `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY` and `R2_BUCKET` from the
  environment.
- **`check`** reads an extract at its public address, as the app does. It fails when the
  host sends no ranges, the upload is not whole, the area or the zooms fall short, the
  file is too large or not cacheable, or an app may not read it and its ETag (CORS).
  With `--file` it also fails when the bucket still serves an older file.

Leave `*.pmtiles` out of git. `--help` after a command lists its options. It exits 0
when all is well, 1 when something is wrong and 2 when it does not understand you.

The bucket needs a CORS rule: `GET` and `HEAD` from the app's origin, the header
`range` allowed, `ETag` exposed. Without the ETag a map that is open while the file
is replaced reads the new file at the old one's offsets.

## Tests

A test in jsdom has no WebGL. Put the stand-in where `maplibre-gl` would be:

```js
// jest.config.js
moduleNameMapper: { '^maplibre-gl$': '@monkilabs/maps/test' }

// vitest.config.ts
resolve: { alias: [{ find: /^maplibre-gl$/, replacement: '@monkilabs/maps/test' }] },
test: { server: { deps: { inline: ['@monkilabs/maps'] } } }
```

Vitest needs the second line, or the alias does not reach the package's own imports.

It draws nothing, but its camera is real arithmetic: points project where the real map
puts them, bounds fit, limits hold. So `<PoiMap>` renders its markers, and a test finds
them by role and name.

```ts
import { fake, resetMapLibre } from '@monkilabs/maps/test';

beforeEach(resetMapLibre);
fake.maps[0].getZoom();   // the map the component made
fake.webgl = false;       // a device that cannot draw one
fake.tiles = false;       // a tile that never comes: no `load`, no `idle`
```

`fake.worker` and `fake.style` are the other two ways to have no map.

Map code imports `maplibre-gl`, which is ES modules only. For Jest this package has a
CommonJS build beside the ES one; `require` finds it by itself. The code of other
packages in that build has its licences in `dist/THIRD-PARTY-NOTICES.txt`. TypeScript
finds the types with `moduleResolution: node` as well.

## Move an app to it

### From your own MapLibre code

For an app that already draws a Protomaps extract with a hook and layers of its own.

1. Install the package. Keep `maplibre-gl` and `pmtiles`; drop your own
   `@protomaps/basemaps` when nothing else imports it.
2. Style module: keep the colours, as `Record<'light' | 'dark', BasemapColors>`, and
   return `basemapStyle({ tilesUrl, farTilesUrl, assetsUrl: '/map', theme, colors, lang })`.
   Delete the flavour merging, the handover between two extracts and the list of left-out
   layers. Pass `attribution` if yours must stay word for word.
3. Tiles address: delete it for `resolveTilesUrl(path, { tilesUrl: process.env.NEXT_PUBLIC_TILES_URL, localPrefix })`.
4. Delete the gestures module, and the camera limits: `useMapLibre` does both, the second
   with `bbox`. What else those files hold stays.
5. Map hook: `registerMapRuntime({ protocol })` at the top of the module if you read
   `pmtiles://` your own way, then `useMapLibre({ container, style, bbox, options, install, onError, onReconnect })`.
   The function that adds your layers is `install`; its second argument says whether the
   map had them before. What uses them waits for `ready`: `map` is there before they are.
   Hold the theme in state and build `style` from it with `useMemo`.
   Delete the worker and protocol set-up, the effects that build, restyle and remove the
   map, and the reload after a lost connection. Give the map's element
   `key={area.id}` if the area can change.
6. Scripts: delete those that cut, upload, check and fetch fonts for the four commands
   above, and change the workflow step that runs them. It needs the four `R2_`
   variables.
7. Keep offline storage, your layers, and the styles that place MapLibre's credit.
   Keep your Jest mapping of `maplibre-gl` too: the package takes whatever it names.

What a user can notice: your layers are there before the first tile, not after the last.
The default credit links to OpenStreetMap's copyright page. A change of theme while the
map is still loading is applied, not dropped.

### From Leaflet

For an app with `react-leaflet`, clusters and popups over a public tile server.

1. Cut the area your places are in, upload it, and set up the bucket's CORS. Run
   `assets` once and commit the folder.
2. Install the package and import `@monkilabs/maps/styles.css` in the root layout.
3. Keep the component the pages import, with its props and its `next/dynamic` with
   `ssr: false`: the map's code then loads only where there is a map. Change what is
   inside it to `<PoiMap>`:

   ```tsx
   const pois = useMemo(() => places.filter(isPinnable).map(toPoi), [places]);
   <PoiMap
     pois={pois}
     basemap={basemap}
     label={t('map')}
     className={className}
     view={all.length > 0 || !center ? { fit: all } : { center }}
     viewKey={`${center?.lat},${center?.lng},${all.length}`}
     onBoundsChange={onBoundsChange}
     renderPopup={({ place }) => <PlaceCard place={place} />}
   />
   ```

   `toPoi` returns `{ id, name, lat, lng, place }`. `viewKey` moves the map for a new
   search and leaves it alone for a filter.
4. A map of one place is one `poi` with `view={{ center, zoom: 16 }}` and
   `mapOptions={{ scrollZoom: false }}`.
5. Delete the marker, bounds and icon components with their tests, and the Leaflet
   styles. Uninstall `leaflet`, `react-leaflet`, `react-leaflet-cluster` and
   `@types/leaflet`, and take them out of Jest's `transformIgnorePatterns`. Add the
   `maplibre-gl` line from *Tests*.
6. CSP: add the tiles host to `connect-src` if it is not covered, and drop the tile
   server from `img-src`.

What a user can notice: vector tiles with a day and a night, places at one address in a
list rather than fanned out, and focus that moves into a popup and back.
`onBoundsChange` fires for every new area on screen, not only when the count changes.

## Releasing

Raise the version in the pull request that changes what the package ships
(`npm version patch --no-git-tag-version`); the merge to `main` publishes it. It is
versioned apart from `@monkilabs/backbone`, which lives in the same repository.

## Development

```bash
cd packages/maps
npm ci
npm run typecheck && npm test
```

The tests run on the stand-in for MapLibre. One of them checks that the stand-in has no
method the real library lacks; another builds and packs the package, installs the tarball
in a path with a space, and loads every entry from there. No test draws a map: after a
change to the style, the worker or the React part, look at one in a browser, on a narrow
screen too, and once with a tiles host that does not answer.
