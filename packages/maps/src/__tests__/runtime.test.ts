import { TileType } from 'pmtiles';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

beforeEach(() => void vi.resetModules());
afterEach(() => vi.restoreAllMocks());

describe('registerMapRuntime', () => {
  // Fresh modules each time: it registers once for the page. The stand-in is a new one too, so its state comes with them.
  const load = async () => ({ ...(await import('../runtime.js')), ...(await import('../test/index.js')) });

  it("names MapLibre's worker and reads pmtiles:// over HTTP", async () => {
    const { registerMapRuntime, fake } = await load();
    registerMapRuntime();
    expect(fake.workerUrl).toMatch(/maplibre-gl\/dist\/maplibre-gl-worker\.mjs/);
    expect(fake.protocols['pmtiles']).toBeTypeOf('function');
  });

  it("takes the app's own worker address and protocol", async () => {
    const { registerMapRuntime, fake } = await load();
    const protocol = async () => ({ data: new ArrayBuffer(0) });
    registerMapRuntime({ workerUrl: '/worker.mjs', protocol });
    expect(fake.workerUrl).toBe('/worker.mjs');
    expect(fake.protocols['pmtiles']).toBe(protocol);
  });

  it('keeps the first options, and says so when others come later', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { registerMapRuntime, fake } = await load();
    registerMapRuntime({ workerUrl: '/worker.mjs' });
    registerMapRuntime();
    registerMapRuntime({ workerUrl: '/worker.mjs' });
    expect(warn).not.toHaveBeenCalled();
    registerMapRuntime({ workerUrl: '/other.mjs' });
    expect(warn).toHaveBeenCalledOnce();
    expect(fake.workerUrl).toBe('/worker.mjs');
  });
});

describe('httpProtocol', () => {
  const url = 'https://tiles.example.com/north/basemap.pmtiles';
  const request = { url: `pmtiles://${url}`, type: 'json' } as const;

  /** An empty archive of vector tiles: a header, and a root directory of no entries. */
  function archive(): Uint8Array<ArrayBuffer> {
    const bytes = new Uint8Array(127 + 1);
    const view = new DataView(bytes.buffer);
    bytes.set(new TextEncoder().encode('PMTiles'));
    view.setUint8(7, 3);
    view.setUint32(8, 127, true);
    view.setUint32(16, 1, true);
    view.setUint8(97, 1);
    view.setUint8(98, 1);
    view.setUint8(99, TileType.Mvt);
    return bytes;
  }
  const answer = () => new Response(archive(), { status: 206, headers: { 'content-range': 'bytes 0-127/128', etag: '"a"' } });

  it('reads a file again after a request for its header failed', async () => {
    const { httpProtocol } = await import('../runtime.js');
    const fetcher = vi.spyOn(globalThis, 'fetch').mockRejectedValueOnce(new TypeError('Failed to fetch'));
    fetcher.mockImplementation(async () => answer());
    const protocol = httpProtocol();
    await expect(protocol(request, new AbortController())).rejects.toThrow('Failed to fetch');
    const { data } = await protocol(request, new AbortController());
    expect(data).toMatchObject({ tiles: [`${request.url}/{z}/{x}/{y}`] });
  });

  it('keeps what it has read of a file when a request is only given up', async () => {
    const { httpProtocol } = await import('../runtime.js');
    const fetcher = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => answer());
    const protocol = httpProtocol();
    await protocol(request, new AbortController());
    const asked = fetcher.mock.calls.length;
    const given = new AbortController();
    given.abort();
    await protocol({ url: `${request.url}/20/0/0`, type: 'arrayBuffer' }, given).catch(() => {});
    await protocol(request, new AbortController());
    expect(fetcher.mock.calls.length).toBe(asked);
  });
});
