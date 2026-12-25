// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import type { Map as MlMap, StyleSpecification } from 'maplibre-gl';
import { StrictMode, useEffect, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useMapLibre, type MapLibre, type UseMapLibreOptions } from '../react/use-maplibre.js';
import { fake, resetMapLibre } from '../test/index.js';

const styleOf = (name: string): StyleSpecification => ({ version: 8, name, sources: {}, layers: [] });
const day = styleOf('day');
const night = styleOf('night');
const bbox = { west: 10, south: 50, east: 10.2, north: 50.1 };

let seen: MapLibre;
/** What the app's own effects are given, one entry for each commit. */
let commits: Array<{ style?: string; ready: boolean }> = [];
function Host(props: Omit<UseMapLibreOptions, 'container'> & { elementKey?: string }) {
  const [container, setContainer] = useState<HTMLDivElement | null>(null);
  seen = useMapLibre({ ...props, container });
  const { ready } = seen;
  useEffect(() => void commits.push({ style: props.style?.name, ready }));
  return <div key={props.elementKey} ref={setContainer} />;
}
const settle = () => act(async () => {});
const theMap = () => {
  const [map, ...others] = fake.maps;
  if (!map || others.length > 0) throw new Error(`${fake.maps.length} maps`);
  return map;
};

beforeEach(() => {
  resetMapLibre();
  commits = [];
});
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

  it('gives the map as soon as it has its style, however long the layers or the tiles take', async () => {
    fake.tiles = false;
    let finish = (): void => {};
    render(<Host style={day} install={() => new Promise((done) => (finish = done))} />);
    await settle();
    expect(seen).toEqual({ map: theMap(), ready: false, error: null });
    await act(async () => finish());
    expect(seen).toEqual({ map: theMap(), ready: true, error: null });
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
    expect(map.getStyle()?.layers).toMatchObject([{ id: 'own' }]);
  });

  it('is not ready for the effects of the commit that brings a new style, which find the layers gone', async () => {
    const { rerender } = render(<Host style={day} install={() => {}} />);
    await settle();
    for (const style of [night, day]) {
      commits = [];
      rerender(<Host style={style} install={() => new Promise((done) => setTimeout(done, 5))} />);
      expect(commits[0]).toEqual({ style: style.name, ready: false });
      await act(() => new Promise((done) => setTimeout(done, 20)));
      expect(commits.at(-1)).toEqual({ style: style.name, ready: true });
      expect(commits.filter(({ ready }) => ready)).toHaveLength(1);
    }
  });

  describe('with an install that waits for something', () => {
    /** Loads an icon, then adds the layers in the colour the theme had when it was called. */
    function slow() {
      const calls: Array<{ colour: string; restyled: boolean; loaded: () => void; failed: (error: Error) => void }> = [];
      const install = (colour: string) => async (map: MlMap, restyled: boolean) => {
        await new Promise<void>((loaded, failed) => calls.push({ colour, restyled, loaded, failed }));
        if (map.getSource('own')) throw new Error('Source "own" already exists.');
        map.addSource('own', { type: 'geojson', data: '/own.json' });
        map.addLayer({ id: `own in ${colour}`, type: 'circle', source: 'own' });
      };
      return { calls, install };
    }
    const layers = () => theMap().getStyle()?.layers.map(({ id }) => id);

    it('ends with the layers of the last style, however many came while it waited', async () => {
      const log = vi.spyOn(console, 'error').mockImplementation(() => {});
      const { calls, install } = slow();
      const { rerender } = render(<Host style={day} install={install('day')} />);
      await settle();
      rerender(<Host style={night} install={install('night')} />);
      await settle();
      rerender(<Host style={styleOf('dusk')} install={install('dusk')} />);
      await settle();
      // One at a time, and none for a style that is already gone.
      expect(calls).toMatchObject([{ colour: 'day', restyled: false }]);
      await act(async () => calls[0]?.loaded());
      expect(seen.ready).toBe(false);
      expect(calls.slice(1)).toMatchObject([{ colour: 'dusk', restyled: true }]);
      expect(layers()).toEqual([]);
      await act(async () => calls[1]?.loaded());
      expect(layers()).toEqual(['own in dusk']);
      expect(seen).toEqual({ map: theMap(), ready: true, error: null });
      expect(log).not.toHaveBeenCalled();
    });

    it('does not count one that fails for a style that is gone', async () => {
      const log = vi.spyOn(console, 'error').mockImplementation(() => {});
      const { calls, install } = slow();
      const { rerender } = render(<Host style={day} install={install('day')} />);
      await settle();
      rerender(<Host style={night} install={install('night')} />);
      await settle();
      await act(async () => calls[0]?.failed(new Error('no such icon')));
      await act(async () => calls[1]?.loaded());
      expect(layers()).toEqual(['own in night']);
      expect(log).not.toHaveBeenCalled();
    });

    it('still adds them when the style that comes while it waits is the same one again', async () => {
      const { calls, install } = slow();
      const { rerender } = render(<Host style={day} install={install('day')} />);
      await settle();
      rerender(<Host style={night} install={install('night')} />);
      await settle();
      rerender(<Host style={styleOf('night')} install={install('night')} />);
      await settle();
      await act(async () => calls[0]?.loaded());
      expect(seen.ready).toBe(false);
      await act(async () => calls[1]?.loaded());
      expect(calls).toHaveLength(2);
      expect(layers()).toEqual(['own in night']);
      expect(seen.ready).toBe(true);
    });

    it('leaves a style alone that MapLibre is still building, and is not ready before that has its layers', async () => {
      const { calls, install } = slow();
      const dusk = styleOf('dusk');
      const { rerender } = render(<Host style={dusk} install={install('dusk')} />);
      await settle();
      await act(async () => calls[0]?.loaded());
      rerender(<Host style={day} install={install('day')} />);
      await settle();
      rerender(<Host style={night} install={install('night')} />);
      await settle();
      // It cannot always change what differs. Then it starts over, and has no style meanwhile.
      const map = theMap();
      const setStyle = vi.spyOn(map, 'setStyle').mockReturnValue(map);
      const getStyle = vi.spyOn(map, 'getStyle').mockReturnValue(undefined);
      rerender(<Host style={dusk} install={install('dusk')} />);
      await settle();
      await act(async () => calls[1]?.loaded());
      expect(setStyle.mock.calls).toEqual([[dusk]]);
      expect(calls).toHaveLength(2);
      expect(seen.ready).toBe(false);
      setStyle.mockRestore();
      getStyle.mockRestore();
      map.setStyle(dusk);
      await settle();
      await act(async () => calls[2]?.loaded());
      expect(layers()).toEqual(['own in dusk']);
      expect(seen.ready).toBe(true);
    });

    it('is not ready in a style it had before, while MapLibre builds that again', async () => {
      const { rerender } = render(<Host style={day} />);
      await settle();
      const map = theMap();
      vi.spyOn(map, 'setStyle').mockReturnValue(map);
      vi.spyOn(map, 'getStyle').mockReturnValue(undefined);
      rerender(<Host style={night} />);
      rerender(<Host style={day} />);
      await settle();
      expect(seen).toEqual({ map, ready: false, error: null });
    });

    it('leaves a map alone that is gone by then', async () => {
      const log = vi.spyOn(console, 'error').mockImplementation(() => {});
      const { calls, install } = slow();
      const { rerender } = render(<Host style={day} install={install('day')} elementKey="a" />);
      await settle();
      rerender(<Host style={day} install={install('day')} elementKey="b" />);
      await settle();
      await act(async () => calls[0]?.failed(new Error('the map is gone')));
      expect(seen.ready).toBe(false);
      await act(async () => calls[1]?.loaded());
      expect(calls.map(({ restyled }) => restyled)).toEqual([false, false]);
      expect(layers()).toEqual(['own in day']);
      expect(seen).toEqual({ map: theMap(), ready: true, error: null });
      expect(log).not.toHaveBeenCalled();
    });
  });

  it('restyles while the tiles of the style before are still on their way', async () => {
    fake.tiles = false;
    const install = vi.fn();
    const { rerender } = render(<Host style={day} install={install} />);
    await settle();
    rerender(<Host style={night} install={install} />);
    await settle();
    expect(install).toHaveBeenCalledTimes(2);
    expect(seen.ready).toBe(true);
  });

  it('is ready again when MapLibre keeps the style it has: the new one is the same, or refused', async () => {
    const [install, onError] = [vi.fn(), vi.fn()];
    const { rerender } = render(<Host style={day} install={install} onError={onError} />);
    await settle();
    rerender(<Host style={styleOf('day')} install={install} onError={onError} />);
    await settle();
    expect(seen).toEqual({ map: theMap(), ready: true, error: null });
    fake.style = false;
    rerender(<Host style={night} install={install} onError={onError} />);
    await settle();
    expect(seen).toEqual({ map: theMap(), ready: true, error: null });
    expect(onError).toHaveBeenCalledOnce();
    // What it put on the map is still there, also when MapLibre restores it.
    act(() => void theMap().fire('style.load'));
    await settle();
    expect(install).toHaveBeenCalledOnce();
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

  it('is not ready before the layers are on the style that stayed', async () => {
    const install = () => new Promise<void>(() => {});
    const { rerender } = render(<Host style={day} install={install} />);
    rerender(<Host style={night} install={install} />);
    await settle();
    expect(seen).toEqual({ map: theMap(), ready: false, error: null });
  });

  it('does not put the layers on again when MapLibre restores the style it had, layers and all', async () => {
    const install = vi.fn();
    render(<Host style={day} install={install} />);
    await settle();
    act(() => void theMap().fire('style.load'));
    await settle();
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

  it.each([
    ['the device has no WebGL', () => (fake.webgl = false), 'WebGL'],
    ["the worker's file is missing", () => (fake.worker = false), 'Worker failed to load'],
    ["the worker's file is missing and the tiles hang", () => Object.assign(fake, { worker: false, tiles: false }), 'Worker failed to load'],
    ['MapLibre refuses the style', () => (fake.style = false), 'missing required property'],
  ])('says why there is no map when %s, and leaves nothing behind to tab to', async (_, arrange, message) => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    arrange();
    const stopReconnect = vi.fn();
    const { container, unmount } = render(<Host style={day} onReconnect={() => stopReconnect} />);
    await settle();
    expect(seen).toEqual({ map: null, ready: false, error: expect.objectContaining({ message: expect.stringContaining(message) }) });
    expect(container.querySelector('canvas')).toBeNull();
    expect(fake.maps).toEqual([]);
    unmount();
    expect(stopReconnect.mock.calls.length).toBe(fake.webgl ? 1 : 0);
  });

  it('keeps a map that has loaded when its worker fails later', async () => {
    const onError = vi.fn();
    render(<Host style={day} onError={onError} />);
    await settle();
    act(() => void theMap().fire('error', { error: new Error('Worker failed to load. Check that the worker URL is correct.') }));
    await settle();
    expect(onError).toHaveBeenCalledOnce();
    expect(seen).toEqual({ map: theMap(), ready: true, error: null });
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

  it('tells the app of an error, such as a tile that never came, and keeps the map', async () => {
    fake.tiles = false;
    const onError = vi.fn();
    render(<Host style={day} onError={onError} />);
    await settle();
    act(() => void theMap().fire('error', { error: new Error('Failed to fetch') }));
    await settle();
    expect(onError).toHaveBeenCalledWith(expect.objectContaining({ error: expect.any(Error) }));
    expect(seen).toEqual({ map: theMap(), ready: true, error: null });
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
