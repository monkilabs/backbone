// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import type { MapPoi } from '../poi.js';
import { PoiMap, type PoiMapProps } from '../react/poi-map.js';
import type { BasemapConfig } from '../style.js';
import { fake, FakeMap, resetMapLibre } from '../test/index.js';

const basemap: BasemapConfig = {
  tilesUrl: '/basemap.pmtiles',
  assetsUrl: '/map',
  theme: 'light',
  bbox: { west: 10, south: 50, east: 10.2, north: 50.1 },
  maxZoom: 18,
};
const bakery: MapPoi = { id: 'bakery', name: 'Bakery', lat: 50.08, lng: 10.02, href: '/bakery', category: 'shop', state: 'open' };
const library: MapPoi = { id: 'library', name: 'Library', lat: 50.05, lng: 10.18 };
// Two floors of one house.
const dentist: MapPoi = { id: 'dentist', name: 'Dentist', lat: 50.02, lng: 10.05 };
const lawyer: MapPoi = { id: 'lawyer', name: 'Lawyer', lat: 50.02, lng: 10.05 };
const pois = [bakery, library, dentist, lawyer];

const settle = () => act(async () => {});
async function show(props: Partial<PoiMapProps<MapPoi>> = {}) {
  const all: PoiMapProps<MapPoi> = { pois, basemap, label: 'Map of the town', ...props };
  const view = render(<PoiMap {...all} />);
  await settle();
  return { ...view, again: (next: Partial<PoiMapProps<MapPoi>>) => view.rerender(<PoiMap {...all} {...next} />) };
}
const theMap = () => {
  const [map, ...others] = fake.maps;
  if (!map || others.length > 0) throw new Error(`${fake.maps.length} maps`);
  return map;
};
const marker = (name: string) => screen.getByRole('button', { name });
/** What a reader does with the keyboard: a button that has focus is clicked by Enter. */
const press = (element: HTMLElement) => {
  act(() => element.focus());
  fireEvent.click(element);
};
const dialog = () => screen.queryByRole('dialog');

beforeEach(() => resetMapLibre());
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('what is on the map', () => {
  it('names the map and gives every marker a name', async () => {
    await show();
    expect(screen.getByRole('region', { name: 'Map of the town' })).toBeTruthy();
    const names = [...document.querySelectorAll('.mk-map__marker')].map((element) => element.getAttribute('aria-label'));
    expect(names).toEqual(['Bakery', 'Library', '2 places']);
  });

  it("tells the app's styles what kind of place a marker is", async () => {
    await show();
    expect(marker('Bakery').dataset).toMatchObject({ category: 'shop', state: 'open' });
  });

  it('keeps out of the page what is out of view', async () => {
    await show({ view: { center: library, zoom: 16 } });
    expect(screen.queryByRole('button', { name: 'Bakery' })).toBeNull();
    expect(marker('Library')).toBeTruthy();
  });

  it('shows new places without another map', async () => {
    const { again } = await show();
    const map = theMap();
    again({ pois: [library] });
    expect(screen.queryByRole('button', { name: 'Bakery' })).toBeNull();
    again({ pois: [{ ...library, name: 'Town library' }] });
    expect(marker('Town library')).toBeTruthy();
    expect(theMap()).toBe(map);
  });

  it('credits the basemap, with links', async () => {
    await show();
    expect(screen.getByRole('link', { name: 'OpenStreetMap' }).getAttribute('href')).toBe('https://www.openstreetmap.org/copyright');
    // @ts-expect-error -- MapLibre's control would show it, and this map has none: the type must not take what nobody would see.
    const credited: BasemapConfig = { ...basemap, attribution: 'Our own words' };
    expect(credited).toBeTruthy();
  });

  it.each(['tiles that hang', 'an icon of the app that hangs'])('shows the places over %s', async (what) => {
    fake.tiles = false;
    await show({ install: what.startsWith('an icon') ? () => new Promise(() => {}) : undefined });
    press(marker('Bakery'));
    expect(screen.getByRole('dialog', { name: 'Bakery' })).toBeTruthy();
    expect(document.querySelector('.mk-map')?.getAttribute('aria-busy')).toBe('false');
  });

  it.each(['webgl', 'worker', 'style'] as const)("says so in the app's words when there is no map for want of %s, and shows what the app has instead", async (missing) => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    fake[missing] = false;
    const { container, again } = await show({ messages: { unavailable: 'No map here' }, fallback: <a href="/places">All places</a> });
    expect(screen.getByRole('status').textContent).toBe('No map here');
    expect(screen.getByRole('status').closest('.mk-map__unavailable')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'All places' })).toBeTruthy();
    expect(container.querySelector('.mk-map')?.getAttribute('aria-busy')).toBe('false');
    expect(container.querySelector('.mk-map__marker, .mk-map__zoom, .mk-map__credit, canvas')).toBeNull();
    again({ messages: undefined, fallback: undefined });
    expect(screen.queryByRole('link', { name: 'All places' })).toBeNull();
    expect(screen.getByRole('status').textContent).toBe('The map could not be loaded.');
  });

  it('says so in a region that a screen reader already knows', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { container, again } = await show();
    const region = screen.getByRole('status');
    // Over the map it would take the reader's clicks.
    expect(region.textContent).toBe('');
    expect(container.querySelector('.mk-map__unavailable')).toBeNull();
    fake.webgl = false;
    again({ basemap: { ...basemap, maxZoom: 17 } });
    await settle();
    expect(screen.getByRole('status')).toBe(region);
    expect(region.textContent).toBe('The map could not be loaded.');
    fake.webgl = true;
    again({});
    await settle();
    expect(screen.getByRole('status')).toBe(region);
    expect(region.textContent).toBe('');
  });

  it('is busy, and shows no fallback, while there may still be a map', () => {
    render(<PoiMap pois={pois} basemap={basemap} label="Map" fallback={<a href="/places">All places</a>} />);
    expect(document.querySelector('.mk-map')?.getAttribute('aria-busy')).toBe('true');
    expect(screen.queryByRole('link', { name: 'All places' })).toBeNull();
  });

  it("speaks the reader's language", async () => {
    await show({ messages: { zoomIn: 'Näher', zoomOut: 'Weiter weg', skip: 'Karte überspringen', places: (count) => `${count} Orte` } });
    for (const name of ['Näher', 'Weiter weg', 'Karte überspringen', '2 Orte']) expect(marker(name)).toBeTruthy();
  });
});

describe("a place's popup", () => {
  it('opens as a dialog that takes the keyboard, and gives it back when it closes', async () => {
    await show();
    expect(marker('Bakery').getAttribute('aria-expanded')).toBe('false');
    press(marker('Bakery'));
    expect(marker('Bakery').getAttribute('aria-expanded')).toBe('true');
    const popup = screen.getByRole('dialog', { name: 'Bakery' });
    expect(document.activeElement).toBe(popup);
    expect(within(popup).getByRole('link', { name: 'Bakery' }).getAttribute('href')).toBe('/bakery');

    press(within(popup).getByRole('button', { name: 'Close' }));
    expect(dialog()).toBeNull();
    expect(document.activeElement).toBe(marker('Bakery'));
  });

  it('closes on Escape, which goes no further, and only when there is something to close', async () => {
    const outer = vi.fn();
    render(
      <div onKeyDown={outer}>
        <PoiMap pois={pois} basemap={basemap} label="Map" />
      </div>,
    );
    await settle();
    press(marker('Library'));
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    expect(dialog()).toBeNull();
    expect(document.activeElement).toBe(marker('Library'));
    expect(outer).not.toHaveBeenCalled();
    fireEvent.keyDown(marker('Library'), { key: 'Escape' });
    expect(outer).toHaveBeenCalledOnce();
  });

  it('closes on a click on the map, but not on one inside it or on a marker', async () => {
    const onSelect = vi.fn();
    await show({ onSelect });
    press(marker('Bakery'));
    fireEvent.click(screen.getByRole('dialog', { name: 'Bakery' }));
    expect(dialog()).not.toBeNull();
    fireEvent.click(marker('Library'));
    expect(screen.getByRole('dialog', { name: 'Library' })).toBeTruthy();
    fireEvent.click(theMap().getCanvas());
    expect(dialog()).toBeNull();
    expect(onSelect.mock.calls).toEqual([[bakery], [library], [null]]);
  });

  it("holds what the app renders, which can close it", async () => {
    await show({
      renderPopup: (poi, close) => (
        <button type="button" onClick={close}>
          Done with {poi.name}
        </button>
      ),
    });
    press(marker('Bakery'));
    fireEvent.click(screen.getByRole('button', { name: 'Done with Bakery' }));
    expect(dialog()).toBeNull();
  });

  it('stays away when the app wants none, and the marker says so', async () => {
    const onSelect = vi.fn();
    await show({ renderPopup: null, onSelect });
    expect(marker('Bakery').getAttribute('aria-haspopup')).toBeNull();
    press(marker('Bakery'));
    expect(onSelect).toHaveBeenCalledWith(bakery);
    expect(dialog()).toBeNull();
    expect(marker('Bakery').getAttribute('aria-pressed')).toBe('true');
    expect(document.activeElement).toBe(marker('Bakery'));
  });

  describe('beside the zoom buttons and above the credit', () => {
    const buttons = { left: 748, width: 42 };
    const credit = { top: 580 };
    beforeEach(() => {
      credit.top = 580;
      const isButtons = (element: HTMLElement) => element.classList.contains('mk-map__zoom');
      vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(function (this: HTMLElement) {
        return isButtons(this) ? buttons.width : 280;
      });
      vi.spyOn(HTMLElement.prototype, 'offsetTop', 'get').mockImplementation(function (this: HTMLElement) {
        return this.classList.contains('mk-map__credit') ? credit.top : 0;
      });
      vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(200);
      vi.spyOn(HTMLElement.prototype, 'offsetLeft', 'get').mockImplementation(function (this: HTMLElement) {
        return isButtons(this) ? buttons.left : 0;
      });
    });
    /** Its left and top edge. */
    const popupAt = () => (dialog()?.style.transform.match(/-?[\d.]+/g) ?? []).map(Number);
    const library16 = { view: { center: library, zoom: 16 } };

    it('opens whole, and moves the map for that', async () => {
      await show(library16);
      const map = theMap();
      // The library stands near the left edge, then near the right one.
      act(() => void map.panBy([380, 0]));
      const panBy = vi.spyOn(map, 'panBy');
      press(marker('Library'));
      expect(panBy).toHaveBeenCalledOnce();
      expect(map.project([library.lng, library.lat]).x).toBeCloseTo(8 + 140, 0);
      fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
      act(() => void map.panBy([-630, 0]));
      press(marker('Library'));
      expect(map.project([library.lng, library.lat]).x).toBeCloseTo(buttons.left - 8 - 140, 0);
    });

    it('is never under them, and never cut off, while the map moves', async () => {
      await show(library16);
      press(marker('Library'));
      for (const by of [[-900, 0], [0, 700], [1800, 0], [0, -1400]] as const) {
        act(() => void theMap().panBy([...by]));
        const [x = NaN, y = NaN] = popupAt();
        expect(x).toBeGreaterThanOrEqual(8);
        expect(x + 280).toBeLessThanOrEqual(buttons.left - 8);
        expect(y).toBeGreaterThanOrEqual(8);
        expect(y + 200).toBeLessThanOrEqual(credit.top - 8);
      }
    });

    it('leaves the credit in sight, also when that wraps to two lines, and is no taller than the room above it', async () => {
      await show(library16);
      press(marker('Library'));
      const map = theMap();
      const roomFor = () => dialog()?.style.getPropertyValue('--_room');
      act(() => void map.panBy([0, -700]));
      expect(popupAt()[1]).toBe(580 - 8 - 200);
      expect(roomFor()).toBe('564px');
      // A narrower map: the library moves it to its new size, and says so like any move.
      credit.top = 564;
      act(() => void map.panBy([0, 0]));
      expect(popupAt()[1]).toBe(564 - 8 - 200);
      expect(roomFor()).toBe('548px');
    });

    it('goes to the other side of its marker once the map is at rest, when it would cover it', async () => {
      await show(library16);
      press(marker('Library'));
      const map = theMap();
      const markerTop = () => map.project([library.lng, library.lat]).y - 44;
      expect(popupAt()[1]).toBeCloseTo(markerTop() - 8 - 200, 0);
      act(() => void map.panBy([0, 200]));
      expect(popupAt()[1]).toBeCloseTo(markerTop() + 44 + 8, 0);
    });
  });
});

describe('selection from outside', () => {
  it("shows the app's choice, and leaves the keyboard where it is", async () => {
    const { again } = await show({ selectedId: null });
    again({ selectedId: 'library' });
    expect(screen.getByRole('dialog', { name: 'Library' })).toBeTruthy();
    expect(document.activeElement).toBe(document.body);
  });

  it('asks the app, and opens nothing until the app has chosen', async () => {
    const onSelect = vi.fn();
    await show({ selectedId: null, onSelect });
    press(marker('Bakery'));
    expect(onSelect).toHaveBeenCalledWith(bakery);
    expect(dialog()).toBeNull();
  });

  it('tells the app when the popup closes', async () => {
    function App() {
      const [id, setId] = useState<string | null>('library');
      return <PoiMap pois={pois} basemap={basemap} label="Map" selectedId={id} onSelect={(poi) => setId(poi?.id ?? null)} />;
    }
    render(<App />);
    await settle();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(dialog()).toBeNull();
  });

  it('shows nothing for a place that is not there', async () => {
    await show({ selectedId: 'gone' });
    expect(dialog()).toBeNull();
  });
});

describe('an open popup, when the app changes what is there', () => {
  const others = pois.filter((poi) => poi !== bakery);
  const theMapItself = () => screen.getByRole('region', { name: 'Map of the town' });

  it('closes with its place, gives the keyboard to the map, and stays closed when the place is back', async () => {
    const onSelect = vi.fn();
    const { again } = await show({ onSelect });
    press(marker('Bakery'));
    act(() => screen.getByRole('link', { name: 'Bakery' }).focus());
    again({ onSelect, pois: others });
    expect(dialog()).toBeNull();
    expect(document.activeElement).toBe(theMapItself());
    expect(onSelect.mock.calls).toEqual([[bakery], [null]]);
    again({ onSelect, pois });
    expect(marker('Bakery').getAttribute('aria-expanded')).toBe('false');
    expect(dialog()).toBeNull();
  });

  it('stays closed for an app that keeps the selection too', async () => {
    let change = (_: MapPoi[]): void => {};
    function App() {
      const [id, setId] = useState<string | null>('bakery');
      const [there, setThere] = useState<MapPoi[]>([]);
      change = setThere;
      return <PoiMap pois={there} basemap={basemap} label="Map" selectedId={id} onSelect={(poi) => setId(poi?.id ?? null)} />;
    }
    render(<App />);
    await settle();
    // Chosen before the places have come, which is not the same as gone.
    act(() => change(pois));
    expect(screen.getByRole('dialog', { name: 'Bakery' })).toBeTruthy();
    act(() => change(others));
    act(() => change(pois));
    expect(dialog()).toBeNull();
  });

  it('leaves the keyboard alone when it is somewhere else', async () => {
    const { again } = await show();
    press(marker('Bakery'));
    act(() => marker('Zoom in').focus());
    again({ pois: others });
    expect(dialog()).toBeNull();
    expect(document.activeElement).toBe(marker('Zoom in'));
  });

  it('keeps a list with what is left of it, and the keyboard in it, and closes it with the last', async () => {
    const { again } = await show();
    press(marker('2 places'));
    act(() => screen.getByRole('button', { name: 'Dentist' }).focus());
    again({ pois: [bakery, library, lawyer] });
    const list = screen.getByRole('dialog');
    expect(within(list).queryByRole('button', { name: 'Dentist' })).toBeNull();
    expect(document.activeElement).toBe(list);
    again({ pois: [bakery, library] });
    expect(dialog()).toBeNull();
    expect(document.activeElement).toBe(theMapItself());
    again({ pois });
    expect(dialog()).toBeNull();
  });

  it('gives the keyboard to what is left on its spot', async () => {
    const { again } = await show();
    press(marker('2 places'));
    press(screen.getByRole('button', { name: 'Lawyer' }));
    again({ pois: [bakery, library, dentist] });
    expect(dialog()).toBeNull();
    expect(document.activeElement).toBe(marker('Dentist'));
  });

  it('does not call back a keyboard that has left the popup', async () => {
    const { again } = await show();
    press(marker('Bakery'));
    act(() => (document.activeElement as HTMLElement).blur());
    again({ pois: [...pois] });
    expect(document.activeElement).toBe(document.body);
  });

  it('is still selected when the app only stops showing popups', async () => {
    const onSelect = vi.fn();
    const { again } = await show({ onSelect });
    press(marker('Bakery'));
    again({ onSelect, renderPopup: null });
    expect(dialog()).toBeNull();
    expect(marker('Bakery').getAttribute('aria-pressed')).toBe('true');
    expect(onSelect).toHaveBeenCalledOnce();
  });

  it('hands the keyboard to its marker when it is the app that closes it', async () => {
    const { again } = await show({ selectedId: 'bakery' });
    act(() => screen.getByRole('link', { name: 'Bakery' }).focus());
    again({ selectedId: null });
    expect(dialog()).toBeNull();
    expect(document.activeElement).toBe(marker('Bakery'));
  });
});

describe('a cluster', () => {
  const near = [bakery, { ...library, lat: 50.081, lng: 10.021 }];

  it('zooms in until it comes apart, and the keyboard goes on to the first place in it', async () => {
    await show({ pois: near, view: { fit: [] } });
    const before = theMap().getZoom();
    press(marker('2 places'));
    expect(theMap().getZoom()).toBeGreaterThan(before);
    expect(document.activeElement).toBe(marker('Library'));
  });

  it('that no zoom takes apart lists its places, and each opens its popup', async () => {
    await show();
    press(marker('2 places'));
    const list = screen.getByRole('dialog', { name: '2 places' });
    expect(document.activeElement).toBe(list);
    expect(within(list).getAllByRole('button').map((element) => element.textContent)).toEqual(['', 'Dentist', 'Lawyer']);

    press(within(list).getByRole('button', { name: 'Lawyer' }));
    const popup = screen.getByRole('dialog', { name: 'Lawyer' });
    expect(document.activeElement).toBe(popup);
    fireEvent.keyDown(popup, { key: 'Escape' });
    expect(dialog()).toBeNull();
    // The marker that holds it.
    expect(document.activeElement).toBe(marker('2 places'));
  });

  it('leaves the keyboard in the popup opened from its list, also when the map moves for it', async () => {
    await show();
    press(marker('2 places'));
    const moving = vi.spyOn(theMap(), 'isMoving').mockReturnValue(true);
    press(screen.getByRole('button', { name: 'Lawyer' }));
    moving.mockReturnValue(false);
    act(() => void theMap().fire('moveend'));
    expect(document.activeElement).toBe(screen.getByRole('dialog', { name: 'Lawyer' }));
  });

  it('takes over from the list of another, and the keyboard goes into it', async () => {
    const shops = [{ ...library, id: 'a', name: 'A' }, { ...library, id: 'b', name: 'B' }, { ...library, id: 'c', name: 'C' }];
    await show({ pois: [dentist, lawyer, ...shops] });
    press(marker('2 places'));
    press(marker('3 places'));
    expect(document.activeElement).toBe(screen.getByRole('dialog', { name: '3 places' }));
  });

  it('takes the keyboard along when a marker joins it', async () => {
    await show({ pois: near, view: { center: bakery, zoom: 17 } });
    act(() => marker('Bakery').focus());
    act(() => void theMap().jumpTo({ zoom: 12 }));
    expect(document.activeElement).toBe(marker('2 places'));
  });

  it('does not call the keyboard back when it has left the map before the zoom is over', async () => {
    await show({ pois: near, view: { fit: [] } });
    const field = document.body.appendChild(document.createElement('input'));
    const moving = vi.spyOn(theMap(), 'isMoving').mockReturnValue(true);
    press(marker('2 places'));
    act(() => field.focus());
    moving.mockReturnValue(false);
    act(() => void theMap().fire('moveend'));
    expect(marker('Library')).toBeTruthy();
    expect(document.activeElement).toBe(field);
    field.remove();
  });
});

describe('the camera', () => {
  it('opens on every place, and moves again only for a new viewKey', async () => {
    const { again } = await show({ viewKey: 'all' });
    const map = theMap();
    const opened = map.getZoom();
    again({ viewKey: 'all', view: { center: library, zoom: 16 } });
    expect(map.getZoom()).toBe(opened);
    again({ viewKey: 'library', view: { center: library, zoom: 16 } });
    expect(map.getZoom()).toBe(16);
    expect(map.getCenter().lng).toBeCloseTo(10.18);
    expect(theMap()).toBe(map);
  });

  it('does not lose a view asked for while the map was loading', async () => {
    const { rerender } = render(<PoiMap pois={pois} basemap={basemap} label="Map" viewKey="all" />);
    rerender(<PoiMap pois={pois} basemap={basemap} label="Map" viewKey="library" view={{ center: library, zoom: 16 }} />);
    await settle();
    expect(theMap().getZoom()).toBe(16);
  });

  it('stays where the reader took it while it was loading', async () => {
    render(<PoiMap pois={pois} basemap={basemap} label="Map" viewKey="all" />);
    act(() => void theMap().jumpTo({ center: [library.lng, library.lat], zoom: 15 }));
    await settle();
    expect(theMap().getZoom()).toBe(15);
  });

  it('says what is on screen, and how many places, once for each change', async () => {
    const onBoundsChange = vi.fn();
    const { again } = await show({ onBoundsChange, view: { center: library, zoom: 15 } });
    expect(onBoundsChange).toHaveBeenCalledOnce();
    const [bounds, count] = onBoundsChange.mock.calls[0] ?? [];
    expect(bounds.west).toBeLessThan(10.18);
    expect(bounds.north).toBeGreaterThan(50.05);
    expect(count).toBe(1);

    again({ onBoundsChange });
    act(() => void theMap().fire('moveend'));
    expect(onBoundsChange).toHaveBeenCalledOnce();
    again({ onBoundsChange, pois: [bakery] });
    expect(onBoundsChange).toHaveBeenLastCalledWith(bounds, 0);
    act(() => void theMap().zoomOut());
    expect(onBoundsChange).toHaveBeenCalledTimes(3);
  });

  it('has zoom buttons that say when they are at the end, and keep the keyboard there', async () => {
    await show({ basemap: { ...basemap, maxZoom: 13 }, view: { center: library, zoom: 12 } });
    const closer = marker('Zoom in');
    const furtherOut = marker('Zoom out');
    press(closer);
    expect(theMap().getZoom()).toBe(13);
    expect(closer.getAttribute('aria-disabled')).toBe('true');
    expect(document.activeElement).toBe(closer);
    for (let i = 0; i < 6; i += 1) press(furtherOut);
    expect(furtherOut.getAttribute('aria-disabled')).toBe('true');
    expect(closer.getAttribute('aria-disabled')).toBe('false');
  });

  it('can be skipped with one key', async () => {
    const { container } = await show();
    const stops = [...container.querySelectorAll<HTMLElement>('button, a, [tabindex="0"]')];
    expect(stops[0]).toBe(marker('Skip the map'));
    press(marker('Skip the map'));
    const focused = document.activeElement as HTMLElement;
    for (const stop of stops) expect(stop.compareDocumentPosition(focused) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});

describe('the theme', () => {
  it('changes in place, with the popup still open', async () => {
    const { again } = await show();
    const map = theMap();
    press(marker('Bakery'));
    again({ basemap: { ...basemap, theme: 'dark' } });
    await settle();
    expect(theMap()).toBe(map);
    expect(document.querySelector('.mk-map')?.getAttribute('data-theme')).toBe('dark');
    expect(screen.getByRole('dialog', { name: 'Bakery' })).toBeTruthy();
  });

  it('builds another map for another area', async () => {
    const { again } = await show();
    const map = theMap();
    again({ basemap: { ...basemap, bbox: { ...basemap.bbox, east: 10.4 } } });
    await settle();
    expect(theMap()).not.toBe(map);
    expect(marker('Bakery')).toBeTruthy();
  });

  describe('for another area, with the keyboard on the map', () => {
    const wider = { basemap: { ...basemap, bbox: { ...basemap.bbox, east: 10.4 } } };
    const root = () => document.querySelector<HTMLElement>('.mk-map');
    const canvas = () => screen.getByRole('region', { name: 'Map of the town' });
    const outside = () => {
      const button = document.body.appendChild(document.createElement('button'));
      onTestFinished(() => button.remove());
      return button;
    };

    it.each([
      ['Bakery', 'Bakery'],
      // The marker itself is another one, of the new map's own clusters.
      ['2 places', '2 places'],
    ])('goes from the marker "%s" to the one of the same place, and stays in the map until that is there', async (from, to) => {
      const { again } = await show();
      const old = marker(from);
      act(() => old.focus());
      again(wider);
      expect(document.activeElement).toBe(root());
      await settle();
      expect(old.isConnected).toBe(false);
      expect(document.activeElement).toBe(marker(to));
    });

    it('goes to the cluster that holds the place now, or to the map when none in view does', async () => {
      const { again } = await show({ view: { center: dentist, zoom: 16 } });
      act(() => marker('2 places').focus());
      again({ ...wider, pois: [bakery, library, dentist] });
      await settle();
      expect(document.activeElement).toBe(marker('Dentist'));
      again({ pois: [bakery, library], view: { center: library, zoom: 16 } });
      await settle();
      expect(document.activeElement).toBe(canvas());
    });

    it.each([
      ['the map', canvas],
      ['a zoom button', () => screen.getByRole('button', { name: 'Zoom in' })],
    ])('goes from %s to the new map', async (_, from) => {
      const { again } = await show();
      const old = from();
      act(() => old.focus());
      again(wider);
      await settle();
      expect(old.isConnected).toBe(false);
      expect(document.activeElement).toBe(canvas());
    });

    it('goes back into the popup it was in, also one that the app had opened', async () => {
      const { again } = await show({ selectedId: 'bakery' });
      act(() => dialog()?.focus());
      again({ ...wider, selectedId: 'bakery' });
      expect(document.activeElement).toBe(root());
      // The new map moves to have room for it, and is still moving as the keyboard goes in.
      const moving = vi.spyOn(theMap(), 'isMoving').mockReturnValue(true);
      await settle();
      moving.mockReturnValue(false);
      act(() => void theMap().fire('moveend'));
      expect(document.activeElement).toBe(dialog());
    });

    it('goes from a marker to its like when a popup is open too', async () => {
      const { again } = await show();
      press(marker('Bakery'));
      act(() => marker('Library').focus());
      again(wider);
      await settle();
      expect(dialog()).toBeTruthy();
      expect(document.activeElement).toBe(marker('Library'));
    });

    it('stays where it is when it is somewhere else, whatever the reader had opened', async () => {
      const { again } = await show();
      const button = outside();
      press(marker('Bakery'));
      act(() => button.focus());
      again(wider);
      await settle();
      expect(dialog()).toBeTruthy();
      expect(document.activeElement).toBe(button);
    });

    it.each(['Bakery', 'dialog'])('is not called back when it leaves before the new map is there (%s)', async (from) => {
      const { again } = await show();
      const button = outside();
      if (from === 'dialog') press(marker('Bakery'));
      else act(() => marker(from).focus());
      again(wider);
      act(() => button.focus());
      await settle();
      expect(marker('Bakery')).toBeTruthy();
      expect(document.activeElement).toBe(button);
    });

    it('keeps its place too when the new map has its style before React has taken the parts of the old one away', async () => {
      const { again } = await show();
      const old = theMap();
      const on = FakeMap.prototype.on;
      vi.spyOn(FakeMap.prototype, 'on').mockImplementation(function (this: FakeMap, type, listener) {
        const subscription = on.call(this, type, listener);
        if (type === 'style.load') this.fire(type);
        return subscription;
      });
      const zoomButton = screen.getByRole('button', { name: 'Zoom in' });
      act(() => marker('Bakery').focus());
      again(wider);
      await settle();
      expect(theMap()).not.toBe(old);
      expect(zoomButton.isConnected).toBe(true);
      expect(theMap().getCanvasContainer().contains(marker('Bakery'))).toBe(true);
      expect(document.activeElement).toBe(marker('Bakery'));
      press(marker('Bakery'));
      again({});
      await settle();
      expect(document.activeElement).toBe(dialog());
    });

    it('is still in the map when there is no new one', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      const { again } = await show({ fallback: <a href="/places">All places</a> });
      act(() => marker('Bakery').focus());
      fake.webgl = false;
      again({ ...wider, fallback: <a href="/places">All places</a> });
      await settle();
      expect(document.activeElement).toBe(root());
      expect(root()?.contains(screen.getByRole('link', { name: 'All places' }))).toBe(true);
    });
  });
});
