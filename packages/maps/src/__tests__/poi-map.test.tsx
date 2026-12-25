// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MapPoi } from '../poi.js';
import { PoiMap, type PoiMapProps } from '../react/poi-map.js';
import type { BasemapConfig } from '../style.js';
import { fake, resetMapLibre } from '../test/index.js';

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
  });

  it('says so where the device cannot draw a map', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    fake.webgl = false;
    await show({ messages: { unavailable: 'No map here' } });
    expect(screen.getByRole('status').textContent).toBe('No map here');
    expect(document.querySelector('.mk-map')?.getAttribute('aria-busy')).toBe('false');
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

  it('is brought into view whole', async () => {
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(280);
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(200);
    await show({ view: { center: { lat: 50.05, lng: 10.18 }, zoom: 15 } });
    const map = theMap();
    // The library stands near the left edge.
    act(() => void map.panBy([380, 0]));
    const panBy = vi.spyOn(map, 'panBy');
    press(marker('Library'));
    expect(panBy).toHaveBeenCalledOnce();
    expect(map.project([library.lng, library.lat]).x).toBeCloseTo(8 + 140, 0);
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
});
