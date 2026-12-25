/**
 * A stand-in for `maplibre-gl` in a test that has no WebGL, such as one in
 * jsdom, where the real map cannot be made. The runner puts it in the place of
 * the library, for Jest:
 *
 *   moduleNameMapper: { '^maplibre-gl$': '@monkilabs/maps/test' }
 *
 * and for Vitest `resolve.alias`. It draws nothing and loads no tiles, but its
 * camera is real arithmetic: a point projects to where the real map puts it,
 * bounds fit, and a constraint holds. A move is over at once.
 *
 * For tests only. Nothing else in the package imports it.
 */
import { latOf, lngOf, mercatorX, mercatorY, TILE_SIZE } from '../geo.js';

type Listener = (event: Record<string, unknown>) => void;
type Constrain = (center: LngLat, zoom: number) => { center: LngLat; zoom: number };
type Position = LngLat | [number, number] | { lng: number; lat: number };
type Pixel = { x: number; y: number } | [number, number];

interface Move {
  center?: Position;
  zoom?: number;
}

export interface FakeMapOptions extends Move {
  container: HTMLElement;
  style?: FakeStyle;
  bounds?: [number, number, number, number];
  fitBoundsOptions?: { padding?: number; maxZoom?: number };
  minZoom?: number;
  maxZoom?: number;
  locale?: Record<string, string>;
  [option: string]: unknown;
}

interface FakeStyle {
  name?: string;
  sources?: Record<string, object>;
  layers?: Array<{ id: string }>;
}

/** What the tests set and read. `resetMapLibre` puts it back between them. */
export const fake = {
  /** Every map made and not removed, the oldest first. */
  maps: [] as FakeMap[],
  /** The size of a map whose element has none, as in jsdom. */
  size: { width: 800, height: 600 },
  /** False: a device that cannot draw the map, and making one throws. */
  webgl: true,
  /** False: the worker's file is missing, and a map says so in an `error` once it has its style. */
  worker: true,
  /** False: the library refuses the style, in an `error`, and the map never has one. */
  style: true,
  /** False: a tile, a font or an icon never comes, and a map fires neither `load` nor `idle`. */
  tiles: true,
  workerUrl: '',
  protocols: {} as Record<string, unknown>,
};

export function resetMapLibre(): void {
  Object.assign(fake, { maps: [], size: { width: 800, height: 600 }, webgl: true, worker: true, style: true, tiles: true, workerUrl: '', protocols: {} });
}

export const setWorkerUrl = (url: string): void => void (fake.workerUrl = url);
export const getWorkerUrl = (): string => fake.workerUrl;
export const addProtocol = (name: string, load: unknown): void => void (fake.protocols[name] = load);
export const removeProtocol = (name: string): void => void delete fake.protocols[name];

export class LngLat {
  constructor(
    public lng: number,
    public lat: number,
  ) {}
  static convert(at: Position): LngLat {
    return Array.isArray(at) ? new LngLat(at[0], at[1]) : new LngLat(at.lng, at.lat);
  }
  toArray(): [number, number] {
    return [this.lng, this.lat];
  }
}

export class LngLatBounds {
  constructor(
    private readonly southWest: LngLat,
    private readonly northEast: LngLat,
  ) {}
  getWest = (): number => this.southWest.lng;
  getSouth = (): number => this.southWest.lat;
  getEast = (): number => this.northEast.lng;
  getNorth = (): number => this.northEast.lat;
  contains(at: Position): boolean {
    const { lng, lat } = LngLat.convert(at);
    return lng >= this.getWest() && lng <= this.getEast() && lat >= this.getSouth() && lat <= this.getNorth();
  }
}

/** The library's own words for both. */
const WORKER_MISSING = 'Worker failed to load. Check that the worker URL is correct.';
const REFUSED = 'layers[0]: missing required property "type"';

const element = (className: string, parent: HTMLElement, tag = 'div'): HTMLElement => {
  const made = parent.ownerDocument.createElement(tag);
  made.className = className;
  parent.append(made);
  return made;
};

const xy = (at: Pixel): [number, number] => (Array.isArray(at) ? at : [at.x, at.y]);

class FakeMap {
  /** What the map was made with. */
  readonly options: FakeMapOptions;
  readonly touchZoomRotate = { disableRotation: (): void => void (this.turns = false) };
  readonly keyboard = { disableRotation: (): void => {} };
  /** Whether two fingers may turn the map. */
  turns = true;

  private readonly listeners: Array<{ type: string; listener: Listener; once: boolean }> = [];
  private readonly canvasContainer: HTMLElement;
  private readonly canvas: HTMLElement;
  private styleName: string | undefined;
  /** Whether it has a style yet. The first one is there a frame after the map is made. */
  private styled = false;
  private readonly sources: Record<string, object> = {};
  private layers: Array<{ id: string }> = [];
  private center = new LngLat(0, 0);
  private zoom = 0;
  private constrain: Constrain | null = null;

  constructor(options: FakeMapOptions) {
    this.options = options;
    const { container } = options;
    for (const [side, length] of [['clientWidth', fake.size.width], ['clientHeight', fake.size.height]] as const) {
      if (!container[side]) Object.defineProperty(container, side, { configurable: true, value: length });
    }
    container.classList.add('maplibregl-map');
    this.canvasContainer = element('maplibregl-canvas-container', container);
    this.canvas = element('maplibregl-canvas', this.canvasContainer, 'canvas');
    this.canvas.setAttribute('tabindex', '0');
    this.canvas.setAttribute('role', 'region');
    this.canvas.setAttribute('aria-label', options.locale?.['Map.Title'] ?? 'Map');
    // The library too finds out only now, and leaves what it has made.
    if (!fake.webgl) throw new Error('Failed to initialize WebGL');
    this.canvasContainer.addEventListener('click', (originalEvent) => this.fire('click', { originalEvent }));

    this.wear(options.style);
    if (options.bounds) this.fitBounds(options.bounds, options.fitBoundsOptions);
    else this.jumpTo({ center: options.center ?? [0, 0], zoom: options.zoom ?? 0 });
    fake.maps.push(this);
    queueMicrotask(() => this.start());
  }

  on(type: string, listener: Listener): { unsubscribe: () => void } {
    this.listeners.push({ type, listener, once: false });
    return { unsubscribe: () => this.off(type, listener) };
  }
  once(type: string, listener: Listener): this {
    this.listeners.push({ type, listener, once: true });
    return this;
  }
  off(type: string, listener: Listener): this {
    const at = this.listeners.findIndex((known) => known.type === type && known.listener === listener);
    if (at >= 0) this.listeners.splice(at, 1);
    return this;
  }
  /** Tells the listeners, as the library would. A removed map tells nobody. */
  fire(type: string, data: Record<string, unknown> = {}): this {
    for (const known of this.listeners.filter((entry) => entry.type === type)) {
      if (known.once) this.off(type, known.listener);
      known.listener({ type, target: this, ...data });
    }
    return this;
  }

  getContainer = (): HTMLElement => this.options.container;
  getCanvasContainer = (): HTMLElement => this.canvasContainer;
  getCanvas = (): HTMLElement => this.canvas;

  getCenter = (): LngLat => this.center;
  getZoom = (): number => this.zoom;
  getMinZoom = (): number => this.options.minZoom ?? 0;
  getMaxZoom = (): number => this.options.maxZoom ?? 22;
  isMoving = (): boolean => false;
  setTransformConstrain(constrain: Constrain | null): void {
    this.constrain = constrain;
    this.jumpTo({});
  }

  project(at: Position): { x: number; y: number } {
    const { lng, lat } = LngLat.convert(at);
    const world = TILE_SIZE * 2 ** this.zoom;
    const { clientWidth, clientHeight } = this.options.container;
    return {
      x: clientWidth / 2 + (mercatorX(lng) - mercatorX(this.center.lng)) * world,
      y: clientHeight / 2 + (mercatorY(lat) - mercatorY(this.center.lat)) * world,
    };
  }
  unproject(at: Pixel): LngLat {
    const [x, y] = xy(at);
    const world = TILE_SIZE * 2 ** this.zoom;
    const { clientWidth, clientHeight } = this.options.container;
    return new LngLat(
      lngOf(mercatorX(this.center.lng) + (x - clientWidth / 2) / world),
      latOf(mercatorY(this.center.lat) + (y - clientHeight / 2) / world),
    );
  }
  getBounds(): LngLatBounds {
    const { clientWidth, clientHeight } = this.options.container;
    return new LngLatBounds(this.unproject([0, clientHeight]), this.unproject([clientWidth, 0]));
  }

  jumpTo({ center = this.center, zoom = this.zoom }: Move): this {
    const asked = { center: LngLat.convert(center), zoom: Math.min(this.getMaxZoom(), Math.max(this.getMinZoom(), zoom)) };
    const held = this.constrain?.(asked.center, asked.zoom) ?? asked;
    this.center = held.center;
    this.zoom = held.zoom;
    for (const type of ['movestart', 'move', 'moveend']) this.fire(type);
    return this;
  }
  easeTo = (move: Move): this => this.jumpTo(move);
  flyTo = (move: Move): this => this.jumpTo(move);
  zoomIn = (): this => this.jumpTo({ zoom: this.zoom + 1 });
  zoomOut = (): this => this.jumpTo({ zoom: this.zoom - 1 });
  panBy(by: Pixel): this {
    const [x, y] = xy(by);
    const { clientWidth, clientHeight } = this.options.container;
    return this.jumpTo({ center: this.unproject([clientWidth / 2 + x, clientHeight / 2 + y]) });
  }
  fitBounds([west, south, east, north]: [number, number, number, number], { padding = 0, maxZoom = 22 }: { padding?: number; maxZoom?: number } = {}): this {
    const { clientWidth, clientHeight } = this.options.container;
    const [left, right, top, bottom] = [mercatorX(west), mercatorX(east), mercatorY(north), mercatorY(south)];
    const scale = Math.min((clientWidth - 2 * padding) / (right - left), (clientHeight - 2 * padding) / (bottom - top));
    return this.jumpTo({
      center: [lngOf((left + right) / 2), latOf((top + bottom) / 2)],
      zoom: Math.min(maxZoom, Math.log2(scale / TILE_SIZE)),
    });
  }

  setStyle(style: FakeStyle): this {
    if (!this.styled) {
      this.wear(style);
      return this;
    }
    if (!fake.style) return this.fire('error', { error: new Error(REFUSED) });
    // Only what differs is changed, at once, and nothing is said when nothing does.
    const [has, asked] = [{ name: this.styleName, ...this.getStyle() }, style].map(({ name, sources = {}, layers = [] }) => JSON.stringify([name, sources, layers]));
    if (has === asked) return this;
    this.wear(style);
    this.fire('style.load');
    if (fake.tiles) queueMicrotask(() => this.fire('idle'));
    return this;
  }
  /** Undefined before there is one, which the library's types do not say. */
  getStyle = (): { sources: Record<string, object>; layers: Array<{ id: string }> } | undefined =>
    this.styled ? { sources: { ...this.sources }, layers: [...this.layers] } : undefined;
  addSource(id: string, source: object): this {
    this.sources[id] = { ...source, setData: (data: unknown) => Object.assign(this.sources[id] ?? {}, { data }) };
    return this;
  }
  getSource = (id: string): object | undefined => this.sources[id];
  removeSource(id: string): this {
    delete this.sources[id];
    return this;
  }
  addLayer(layer: { id: string }, beforeId?: string): this {
    const at = this.layers.findIndex(({ id }) => id === beforeId);
    this.layers.splice(at < 0 ? this.layers.length : at, 0, layer);
    return this;
  }
  getLayer = (id: string): object | undefined => this.layers.find((layer) => layer.id === id);
  removeLayer(id: string): this {
    this.layers = this.layers.filter((layer) => layer.id !== id);
    return this;
  }
  refreshTiles = (): void => {};
  triggerRepaint = (): void => {};

  remove(): void {
    this.listeners.length = 0;
    this.options.container.replaceChildren();
    fake.maps = fake.maps.filter((map) => map !== this);
  }

  private start(): void {
    if (!fake.style) {
      this.fire('error', { error: new Error(REFUSED) });
      return;
    }
    this.styled = true;
    this.fire('style.load');
    if (!fake.worker) this.fire('error', { error: new Error(WORKER_MISSING) });
    else if (fake.tiles) this.fire('load');
  }

  /** A new style takes away every source and layer an app has added. */
  private wear(style: FakeStyle | undefined): void {
    this.styleName = style?.name;
    for (const id of Object.keys(this.sources)) delete this.sources[id];
    Object.assign(this.sources, style?.sources);
    this.layers = [...(style?.layers ?? [])];
  }
}

/** Under the library's own name too, which its importers ask for. */
export { FakeMap, FakeMap as Map };
