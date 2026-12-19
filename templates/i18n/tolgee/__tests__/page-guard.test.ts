import { assertFullPage, PAGE_SIZE, type TolgeeTranslationsResponse } from '../page-guard';

/** Build a response with `count` keys and an optional reported total. */
function resp(count: number, totalElements?: number): TolgeeTranslationsResponse {
  return {
    _embedded: {
      keys: Array.from({ length: count }, (_, i) => ({
        keyId: i,
        keyName: `key.${i}`,
        keyNamespace: 'web',
        translations: { en: { id: i, text: `value ${i}` } },
      })),
    },
    ...(totalElements === undefined ? {} : { page: { totalElements } }),
  };
}

describe('assertFullPage', () => {
  it('accepts a complete page', () => {
    expect(() => assertFullPage(resp(984, 984), 'web')).not.toThrow();
  });

  // A namespace smaller than PAGE_SIZE, served by a host that caps pages
  // lower: the 200 unfetched keys would otherwise be diffed as "removed" and
  // DELETED from Tolgee.
  it('rejects a page the server truncated below the requested size', () => {
    expect(() => assertFullPage(resp(1000, 1200), 'web')).toThrow(
      /reports 1200 keys .* only 1000 .* 200 unfetched key\(s\)/,
    );
  });

  it('rejects a namespace that has outgrown one page', () => {
    expect(() => assertFullPage(resp(PAGE_SIZE, 2500), 'web')).toThrow(/Refusing to continue/);
  });

  it('names the namespace so the operator knows which push failed', () => {
    expect(() => assertFullPage(resp(1, 2), 'email')).toThrow(/namespace "email"/);
  });

  // Nothing to compare against; failing closed here would block every push.
  it('accepts a response with no page metadata', () => {
    expect(() => assertFullPage(resp(10), 'web')).not.toThrow();
  });

  it('accepts a genuinely empty namespace, with or without an embedded block', () => {
    expect(() => assertFullPage({ _embedded: {}, page: { totalElements: 0 } }, 'email')).not.toThrow();
    expect(() => assertFullPage({ page: { totalElements: 0 } }, 'email')).not.toThrow();
    expect(() => assertFullPage({}, 'email')).not.toThrow();
  });
});
