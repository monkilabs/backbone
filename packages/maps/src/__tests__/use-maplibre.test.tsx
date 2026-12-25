// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import type { StyleSpecification } from 'maplibre-gl';
import { StrictMode, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useMapLibre, type MapLibre, type UseMapLibreOptions } from '../react/use-maplibre.js';
import { fake, resetMapLibre } from '../test/index.js';

const styleOf = (name: string): StyleSpecification => ({ version: 8, name, sources: {}, layers: [] });
const day = styleOf('day');
const night = styleOf('night');
const bbox = { west: 10, south: 50, east: 10.2, north: 50.1 };

let seen: MapLibre;
function Host(props: Omit<UseMapLibreOptions, 'container'> & { elementKey?: string }) {
  const [container, setContainer] = useState<HTMLDivElement | null>(null);
  seen = useMapLibre({ ...props, container });
  return <div key={props.elementKey} ref={setContainer} />;
}
const settle = () => act(async () => {});
const theMap = () => {
  const [map, ...others] = fake.maps;
  if (!map || others.length > 0) throw new Error(`${fake.maps.length} maps`);
  return map;
};

beforeEach(() => resetMapLibre());
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('useMapLibre', () => {
  it('builds one map, puts the layers on it, and then says it is ready', async () => {
    const install = vi.fn();
    render(<Host style={day} install={install} options={{ zoom: 13 }} />);
    expect(seen).toEqual({ map: null, ready: false, error: null });
    await settle();
    const map = theMap();
    expect(seen).toEqual({ map, ready: true, error: null });
    expect(map.options).toMatchObject({ style: day, zoom: 13, dragRotate: false });
    expect(install.mock.calls).toEqual([[map, false]]);
  });

  it('leaves one map in development, where React mounts everything twice', async () => {
    render(<Host style={day} />, { wrapper: StrictMode });
    await settle();
    expect(seen).toEqual({ map: theMap(), ready: true, error: null });
  });

  it('waits for a style', async () => {
    const { rerender } = render(<Host style={null} />);
    await settle();
    expect(fake.maps).toEqual([]);
    rerender(<Host style={day} />);
    await settle();
    expect(seen.map).toBe(theMap());
  });

  it('restyles the same map, and puts the layers on it again', async () => {
    const install = vi.fn<NonNullable<UseMapLibreOptions['install']>>((map) => void map.addLayer({ id: 'own', type: 'background' }));
    const { rerender } = render(<Host style={day} install={install} />);
    await settle();
    const map = theMap();
    rerender(<Host style={night} install={install} />);
    expect(seen).toMatchObject({ map, ready: false });
    await settle();
    expect(theMap()).toBe(map);
    expect(seen).toMatchObject({ map, ready: true });
    expect(install.mock.calls.map(([, restyled]) => restyled)).toEqual([false, true]);
    expect(map.getStyle().layers).toMatchObject([{ id: 'own' }]);
  });

  it('ends up in the last style asked for while it was still loading or changing', async () => {
    const install = vi.fn();
    const { rerender } = render(<Host style={day} install={install} />);
    rerender(<Host style={night} install={install} />);
    const setStyle = vi.spyOn(theMap(), 'setStyle');
    rerender(<Host style={styleOf('dusk')} install={install} />);
    await settle();
    expect(setStyle).toHaveBeenLastCalledWith(expect.objectContaining({ name: 'dusk' }));
    expect(seen.ready).toBe(true);
    // Once for the style that stayed, not for the ones it passed through.
    expect(install).toHaveBeenCalledOnce();
  });

  it('takes the map down with its element, and builds another for a new one', async () => {
    const { rerender, unmount } = render(<Host style={day} elementKey="a" />);
    await settle();
    const first = theMap();
    const remove = vi.spyOn(first, 'remove');
    rerender(<Host style={day} elementKey="b" />);
    await settle();
    expect(remove).toHaveBeenCalledOnce();
    expect(theMap()).not.toBe(first);
    expect(seen.map).toBe(theMap());
    unmount();
    expect(fake.maps).toEqual([]);
  });

  it('is ready without the layers when they fail, and says why in the console', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    render(<Host style={day} install={() => Promise.reject(new Error('no such icon'))} />);
    await settle();
    expect(seen.ready).toBe(true);
    expect(log).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ message: 'no such icon' }));
  });

  it('says so on a device that cannot draw a map, and leaves nothing behind to tab to', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    fake.webgl = false;
    const { container } = render(<Host style={day} />);
    await settle();
    expect(seen).toMatchObject({ map: null, ready: false, error: expect.objectContaining({ message: expect.stringContaining('WebGL') }) });
    expect(container.querySelector('canvas')).toBeNull();
  });

  it('keeps the camera on the area, north up unless told otherwise', async () => {
    const { unmount } = render(<Host style={day} bbox={bbox} options={{ center: [40, 40], zoom: 1 }} />);
    await settle();
    expect(theMap().getCenter().lng).toBeCloseTo(10.1, 1);
    expect(theMap().getZoom()).toBeGreaterThan(9);
    expect(theMap().turns).toBe(false);
    unmount();
    render(<Host style={day} northUp={false} />);
    await settle();
    expect(theMap().turns).toBe(true);
    expect(theMap().options).not.toHaveProperty('dragRotate');
  });

  it('tells the app of an error, and draws a frame so that a map without a basemap still loads', async () => {
    const onError = vi.fn();
    render(<Host style={day} onError={onError} />);
    const map = theMap();
    const repaint = vi.spyOn(map, 'triggerRepaint');
    map.fire('error', { error: new Error('Failed to fetch') });
    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ error: expect.any(Error) }));
    expect(repaint).toHaveBeenCalledOnce();
  });
});

describe('when the connection is back', () => {
  const style: StyleSpecification = {
    version: 8,
    sources: {
      read: { type: 'vector', url: 'pmtiles://https://tiles.example.com/read.pmtiles' },
      failed: { type: 'vector', url: 'pmtiles://https://tiles.example.com/failed.pmtiles' },
      own: { type: 'geojson', data: { type: 'FeatureCollection', features: [] } },
    },
    layers: [],
  };

  it('reads the basemap again: its tiles, or the whole file when its header never came', async () => {
    render(<Host style={style} />);
    await settle();
    const map = theMap();
    const setUrl = vi.fn();
    Object.assign(map.getSource('read') ?? {}, { tiles: ['pmtiles://…'] });
    Object.assign(map.getSource('failed') ?? {}, { setUrl });
    const refresh = vi.spyOn(map, 'refreshTiles');
    act(() => void window.dispatchEvent(new Event('online')));
    expect(refresh.mock.calls).toEqual([['read']]);
    expect(setUrl.mock.calls).toEqual([['pmtiles://https://tiles.example.com/failed.pmtiles']]);
  });

  it("listens to the app's own signal instead, until the map is gone", async () => {
    const stop = vi.fn();
    let reload = (): void => {};
    const { unmount } = render(
      <Host
        style={{ ...style, sources: { read: { type: 'vector', url: 'pmtiles:///read.pmtiles' } } }}
        onReconnect={(again) => {
          reload = again;
          return stop;
        }}
      />,
    );
    await settle();
    const map = theMap();
    Object.assign(map.getSource('read') ?? {}, { tiles: ['pmtiles://…'] });
    const refresh = vi.spyOn(map, 'refreshTiles');
    window.dispatchEvent(new Event('online'));
    expect(refresh).not.toHaveBeenCalled();
    reload();
    expect(refresh).toHaveBeenCalledOnce();
    unmount();
    expect(stop).toHaveBeenCalledOnce();
  });
});
