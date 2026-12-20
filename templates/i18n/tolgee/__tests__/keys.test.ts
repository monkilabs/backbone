import {
  flattenKeys,
  isTranslation,
  sortDeep,
  unflattenKeys,
  keyParityReport,
  mergePulledLocale,
  pushDiffSummary,
} from '../keys';

describe('keys utilities', () => {
  describe('flattenKeys', () => {
    it('flattens a nested object to dot-paths', () => {
      const flat = flattenKeys({ a: { b: 1, c: { d: 'x' } }, e: 2 });
      expect([...flat.entries()].sort()).toEqual([
        ['a.b', 1],
        ['a.c.d', 'x'],
        ['e', 2],
      ]);
    });

    it('treats arrays as leaf values (does not recurse into them)', () => {
      const flat = flattenKeys({ list: [1, 2, 3] });
      expect(flat.size).toBe(1);
      expect(flat.get('list')).toEqual([1, 2, 3]);
    });

    it('handles an empty object', () => {
      expect(flattenKeys({}).size).toBe(0);
    });

    it('preserves null leaf values (does not recurse into null)', () => {
      const flat = flattenKeys({ a: null, b: { c: null } });
      expect(flat.get('a')).toBe(null);
      expect(flat.get('b.c')).toBe(null);
      expect(flat.size).toBe(2);
    });

    it('keeps ICU plural strings as a single leaf (next-intl format)', () => {
      // Plurals in en.json look like:
      //   "{count, plural, one {# day} other {# days}}"
      // These must flatten as a single string leaf, not be parsed as nested.
      const flat = flattenKeys({
        listenedDaysAgo: 'Listened {days, plural, one {# day} other {# days}} ago',
      });
      expect(flat.size).toBe(1);
      expect(flat.get('listenedDaysAgo')).toMatch(/plural, one/);
    });
  });

  describe('unflattenKeys', () => {
    it('round-trips flattenKeys output', () => {
      const original = { a: { b: 'x', c: { d: 'y' } }, e: 'z' };
      const flat = flattenKeys(original);
      expect(unflattenKeys(flat)).toEqual(original);
    });

    it('handles a single-segment key (top-level leaf)', () => {
      const flat = new Map<string, unknown>([['answer', 42]]);
      expect(unflattenKeys(flat)).toEqual({ answer: 42 });
    });

    it('preserves null leaf values', () => {
      const flat = new Map<string, unknown>([['a.b', null], ['c', null]]);
      expect(unflattenKeys(flat)).toEqual({ a: { b: null }, c: null });
    });

    it('throws on a path that needs to be both a leaf and a parent', () => {
      const flat = new Map<string, unknown>([
        ['a', 'leaf-value'],
        ['a.b', 'nested-value'],
      ]);
      expect(() => unflattenKeys(flat)).toThrow(/Key collision while unflattening/);
    });
  });

  describe('sortDeep', () => {
    it('sorts top-level keys alphabetically', () => {
      const out = sortDeep({ b: 2, a: 1, c: 3 });
      expect(Object.keys(out)).toEqual(['a', 'b', 'c']);
    });

    it('sorts nested keys recursively', () => {
      const out = sortDeep({ a: { z: 1, b: 2 }, c: 3 });
      expect(Object.keys(out)).toEqual(['a', 'c']);
      expect(Object.keys((out as { a: Record<string, unknown> }).a)).toEqual(['b', 'z']);
    });

    it('preserves non-object leaf values', () => {
      expect(sortDeep({ a: 'foo', b: 1, c: null, d: false })).toEqual({
        a: 'foo',
        b: 1,
        c: null,
        d: false,
      });
    });
  });

  describe('keyParityReport', () => {
    it('reports full key coverage when target has every key, with translation coverage based on value differences', () => {
      const report = keyParityReport(
        'fr',
        { a: 'foo', b: { c: 'bar' } },
        { a: 'foo-fr', b: { c: 'bar-fr' } },
      );
      expect(report.keyCoverage).toBe(1);
      expect(report.translationCoverage).toBe(1);
      expect(report.untranslatedKeys).toBe(0);
      expect(report.missingKeys).toEqual([]);
      expect(report.extraKeys).toEqual([]);
      expect(report.presentKeys).toBe(2);
      expect(report.totalReferenceKeys).toBe(2);
    });

    it('reports missing keys + reduced key coverage', () => {
      const report = keyParityReport(
        'es',
        { a: 'foo', b: { c: 'bar', d: 'baz' } },
        { a: 'foo-es' },
      );
      expect(report.missingKeys).toEqual(['b.c', 'b.d']);
      expect(report.keyCoverage).toBeCloseTo(1 / 3);
    });

    it('reports extra keys (target has keys absent from reference)', () => {
      const report = keyParityReport(
        'de',
        { a: 'foo' },
        { a: 'foo-de', b: 'bonus' },
      );
      expect(report.extraKeys).toEqual(['b']);
      expect(report.keyCoverage).toBe(1);
    });

    it('handles an empty reference (1.0 coverage)', () => {
      const report = keyParityReport('hr', {}, { a: 'extra' });
      expect(report.keyCoverage).toBe(1);
      expect(report.translationCoverage).toBe(1);
      expect(report.totalReferenceKeys).toBe(0);
    });

    it('sorts missing and extra keys alphabetically', () => {
      const report = keyParityReport(
        'pl',
        { z: 1, a: 1, m: 1 },
        { extraB: 1, extraA: 1 },
      );
      expect(report.missingKeys).toEqual(['a', 'm', 'z']);
      expect(report.extraKeys).toEqual(['extraA', 'extraB']);
    });

    describe('translationCoverage', () => {
      it('counts a key as untranslated when target value === reference value (English fallback)', () => {
        // Pull.ts fills untranslated keys with the English source string so
        // runtime always has a complete file. Without the value-equality gate
        // we'd report 100% translation coverage for an entirely untranslated
        // locale and miss it.
        const report = keyParityReport(
          'cs',
          { a: 'Hello', b: 'World' },
          { a: 'Hello', b: 'Ahoj svět' },
        );
        expect(report.keyCoverage).toBe(1);
        expect(report.translationCoverage).toBeCloseTo(0.5);
        expect(report.untranslatedKeys).toBe(1);
      });

      it('reports 0 translation coverage when every key is the English fallback', () => {
        const report = keyParityReport(
          'ru',
          { a: 'Hello', b: { c: 'World' } },
          { a: 'Hello', b: { c: 'World' } },
        );
        expect(report.keyCoverage).toBe(1);
        expect(report.translationCoverage).toBe(0);
        expect(report.untranslatedKeys).toBe(2);
      });

      it('does not count missing keys as untranslated (missing != fallback)', () => {
        const report = keyParityReport(
          'sk',
          { a: 'A', b: 'B', c: 'C' },
          { a: 'A-sk' },
        );
        expect(report.untranslatedKeys).toBe(0);
        expect(report.translationCoverage).toBeCloseTo(1 / 3);
      });
    });
  });

  describe('pushDiffSummary', () => {
    it('detects added keys', () => {
      const diff = pushDiffSummary({ a: 1 }, { a: 1, b: 2 });
      expect(diff.added).toEqual(['b']);
      expect(diff.removed).toEqual([]);
      expect(diff.modified).toEqual([]);
      expect(diff.unchanged).toBe(1);
    });

    it('detects removed keys', () => {
      const diff = pushDiffSummary({ a: 1, b: 2 }, { a: 1 });
      expect(diff.added).toEqual([]);
      expect(diff.removed).toEqual(['b']);
      expect(diff.modified).toEqual([]);
      expect(diff.unchanged).toBe(1);
    });

    it('detects modified keys', () => {
      const diff = pushDiffSummary({ a: 1, b: 2 }, { a: 1, b: 999 });
      expect(diff.added).toEqual([]);
      expect(diff.removed).toEqual([]);
      expect(diff.modified).toEqual(['b']);
      expect(diff.unchanged).toBe(1);
    });

    it('handles a mix of added/removed/modified/unchanged at nested paths', () => {
      const oldData = { a: { b: 'x', c: 'y' }, d: 'keep' };
      const newData = { a: { b: 'x', c: 'changed' }, e: 'new' };
      const diff = pushDiffSummary(oldData, newData);
      expect(diff.added).toEqual(['e']);
      expect(diff.removed).toEqual(['d']);
      expect(diff.modified).toEqual(['a.c']);
      expect(diff.unchanged).toBe(1);
    });

    it('returns all-zero diff for identical inputs', () => {
      const data = { a: 1, b: { c: 'x' } };
      const diff = pushDiffSummary(data, { a: 1, b: { c: 'x' } });
      expect(diff.added).toEqual([]);
      expect(diff.removed).toEqual([]);
      expect(diff.modified).toEqual([]);
      expect(diff.unchanged).toBe(2);
    });

    it('uses deep equality on array leaves (regression: reference equality would always mark modified)', () => {
      const diff = pushDiffSummary({ list: [1, 2, 3] }, { list: [1, 2, 3] });
      expect(diff.modified).toEqual([]);
      expect(diff.unchanged).toBe(1);
    });

    it('detects an array leaf changing content (deep equality)', () => {
      const diff = pushDiffSummary({ list: [1, 2, 3] }, { list: [1, 2, 4] });
      expect(diff.modified).toEqual(['list']);
    });

    it('detects a value-type change (string → null)', () => {
      const diff = pushDiffSummary({ a: 'x' }, { a: null });
      expect(diff.modified).toEqual(['a']);
    });

    it('treats null === null as unchanged', () => {
      const diff = pushDiffSummary({ a: null }, { a: null });
      expect(diff.unchanged).toBe(1);
      expect(diff.modified).toEqual([]);
    });
  });

  describe('isTranslation', () => {
    it('is true only for a present value that differs from the English', () => {
      expect(isTranslation('Začít', 'Start')).toBe(true);
      expect(isTranslation('Start', 'Start')).toBe(false);
      expect(isTranslation('', 'Start')).toBe(false);
      expect(isTranslation(null, 'Start')).toBe(false);
      expect(isTranslation(undefined, 'Start')).toBe(false);
    });
  });

  describe('mergePulledLocale', () => {
    const english = { app: { title: 'Stories', cap: 'Up to {max}' }, home: { cta: 'Start' } };

    it("takes Tolgee's translation, even where the repo has a different one", () => {
      const { data, keptFromRepo } = mergePulledLocale(
        english,
        { app: { title: 'Příběhy', cap: 'Až {max}' }, home: { cta: 'Začít' } },
        { app: { title: 'Pohádky', cap: 'Až {max}' }, home: { cta: 'Start' } },
      );
      expect(data).toEqual({ app: { title: 'Příběhy', cap: 'Až {max}' }, home: { cta: 'Začít' } });
      expect(keptFromRepo).toEqual([]);
    });

    it('keeps a repo translation where Tolgee has none, and names the key', () => {
      const { data, keptFromRepo } = mergePulledLocale(
        english,
        { app: { title: 'Příběhy' } },
        { app: { title: 'Příběhy', cap: 'Až {max} — uzamčeno po spuštění.' }, home: { cta: 'Začít' } },
      );
      expect(data).toEqual({
        app: { title: 'Příběhy', cap: 'Až {max} — uzamčeno po spuštění.' },
        home: { cta: 'Začít' },
      });
      expect(keptFromRepo).toEqual(['app.cap', 'home.cta']);
    });

    it('keeps a repo translation where Tolgee only has the English, or an empty value', () => {
      const { data, keptFromRepo } = mergePulledLocale(
        english,
        { app: { title: 'Stories', cap: '' }, home: { cta: null } },
        { app: { title: 'Příběhy', cap: 'Až {max}' }, home: { cta: 'Začít' } },
      );
      expect(data).toEqual({ app: { title: 'Příběhy', cap: 'Až {max}' }, home: { cta: 'Začít' } });
      expect(keptFromRepo).toEqual(['app.cap', 'app.title', 'home.cta']);
    });

    it('falls back to English where neither side has a translation', () => {
      const { data, keptFromRepo } = mergePulledLocale(
        english,
        { app: { title: 'Příběhy' } },
        { app: { title: 'Příběhy', cap: 'Up to {max}' } },
      );
      expect(data).toEqual({ app: { title: 'Příběhy', cap: 'Up to {max}' }, home: { cta: 'Start' } });
      expect(keptFromRepo).toEqual([]);
    });

    it('fills from English when the locale has no file in the repo yet', () => {
      const { data, keptFromRepo } = mergePulledLocale(english, { home: { cta: 'Začít' } }, null);
      expect(data).toEqual({ app: { title: 'Stories', cap: 'Up to {max}' }, home: { cta: 'Začít' } });
      expect(keptFromRepo).toEqual([]);
    });

    it('drops repo-only keys the source no longer has, but keeps extra keys from the pull for the parity report', () => {
      const { data } = mergePulledLocale(
        english,
        { home: { cta: 'Začít', extra: 'Navíc' } },
        { retired: { key: 'Staré' } },
      );
      expect(data).toEqual({
        app: { title: 'Stories', cap: 'Up to {max}' },
        home: { cta: 'Začít', extra: 'Navíc' },
      });
    });

    describe('with Tolgee translations flagged outdated', () => {
      const hints = { hint: '~{minutes} min', cta: 'Start', title: 'Stories' };

      it("keeps the repo's value over an outdated Tolgee translation, and lists the key apart", () => {
        const { data, keptFromRepo, keptOverOutdated } = mergePulledLocale(
          hints,
          { hint: '~4 min', cta: 'Začněte hned', title: 'Příběhy' },
          { hint: '~{minutes} min', cta: 'Začít', title: 'Pohádky' },
          new Set(['hint', 'cta']),
        );
        expect(data).toEqual({ hint: '~{minutes} min', cta: 'Začít', title: 'Příběhy' });
        expect(keptOverOutdated).toEqual(['cta', 'hint']);
        expect(keptFromRepo).toEqual([]);
      });

      it('falls back to English, not the outdated translation, where the repo has no value', () => {
        const { data, keptOverOutdated } = mergePulledLocale(
          hints,
          { hint: '~4 min' },
          null,
          new Set(['hint']),
        );
        expect(data).toEqual({ hint: '~{minutes} min', cta: 'Start', title: 'Stories' });
        expect(keptOverOutdated).toEqual(['hint']);
      });

      it('does not list an outdated key whose Tolgee value is what the repo already has', () => {
        const { data, keptOverOutdated } = mergePulledLocale(
          hints,
          { cta: 'Začít' },
          { cta: 'Začít' },
          new Set(['cta']),
        );
        expect(data).toMatchObject({ cta: 'Začít' });
        expect(keptOverOutdated).toEqual([]);
      });

      it('still takes a current Tolgee translation', () => {
        const { data, keptOverOutdated } = mergePulledLocale(
          hints,
          { cta: 'Začněte' },
          { cta: 'Začít' },
          new Set(['hint']),
        );
        expect(data).toMatchObject({ cta: 'Začněte' });
        expect(keptOverOutdated).toEqual([]);
      });
    });
  });
});
