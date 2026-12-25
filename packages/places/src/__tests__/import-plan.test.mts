import { describe, expect, it } from 'vitest';
import { MAX_DROP, planImport, type Feed, type Place, type PlaceRecord, type PlaceValues } from '../index.js';

interface Cafe extends PlaceValues<'en'> {
  seats: number;
  website?: string | null;
  /** The English name, as rows had it before `names`. */
  nameEn?: string;
}

const FIELDS = ['name', 'names', 'website', 'lat', 'lng'] as const;
type Row = PlaceRecord<Cafe, (typeof FIELDS)[number], 'import' | 'guest'>;

const AT = 1_700_000_000_000;
const cafe = (name: string, over: Partial<Cafe> = {}): Cafe => ({ name, lat: 10, lng: 20, seats: 12, ...over });
const row = (place: string, over: Partial<Row> = {}): Row => ({ place, origin: 'import', source: cafe(place), ...over });
const feed = (places: Record<string, Cafe>, ...retired: string[]): Feed<Place<Cafe>> => ({
  places: Object.entries(places).map(([id, values]) => ({ ...values, id })),
  retired,
});
const plan = (f: Feed<Place<Cafe>>, rows: Row[], maxDrop?: number) => planImport(f, rows, { at: AT, fields: FIELDS, maxDrop });

describe('an import plan', () => {
  it('says what it would do, what to read and what stops it, as data', () => {
    const rows = [row('moved', { override: { lat: 10.1 } }), row('kept', { override: { retired: false } }), row('forgotten'), row('theirs', { origin: 'guest' })];
    const out = plan(feed({ moved: cafe('moved', { lat: 11 }), theirs: cafe('theirs'), fresh: cafe('fresh') }, 'kept'), rows);
    expect(out.add.map((p) => p.id)).toEqual(['fresh']);
    expect(out.change.map((p) => p.id)).toEqual(['moved']);
    expect(out.retire).toEqual(['kept']);
    expect(out.notes).toEqual([
      { kind: 'hidden', place: 'moved', name: 'moved', fields: ['lat'] },
      { kind: 'kept', place: 'kept', name: 'kept' },
      { kind: 'unlisted', place: 'forgotten', name: 'forgotten' },
    ]);
    expect(out.problems).toEqual([{ kind: 'taken', place: 'theirs', name: 'theirs' }]);
    // A place the import adds is the import's, whatever other origins the app has.
    expect(out.after.find((r) => r.place === 'fresh')).toEqual({ place: 'fresh', origin: 'import', source: cafe('fresh') });
    expect(out.inUse).toEqual({ before: 4, after: 5 });
  });

  it('refuses to retire more than its share at once', () => {
    const rows = [row('a'), row('b')];
    const left = feed({ a: cafe('a') }, 'b');
    expect(MAX_DROP).toBe(0.1);
    expect(plan(left, rows).problems).toEqual([{ kind: 'drop', dropped: 1, of: 2 }]);
    expect(plan(left, rows, 0.5).problems).toEqual([]);
  });

  it('counts a place an admin keeps as no drop, and one an admin retired as none either', () => {
    const rows = [row('kept', { override: { retired: false } }), row('out', { override: { retired: true } }), row('a')];
    const out = plan(feed({ a: cafe('a') }, 'kept', 'out'), rows);
    expect(out.inUse).toEqual({ before: 2, after: 2 });
    expect(out.problems).toEqual([]);
  });

  it('brings a place back with the correction it left with', () => {
    const override = { name: 'The Mill', lat: 10.1, lng: 20 };
    const [left] = plan(feed({}, 'mill'), [row('mill', { override })], 1).after;
    expect(left).toEqual(row('mill', { override, gone: AT }));
    const out = plan(feed({ mill: cafe('mill', { lat: 12, seats: 30 }) }), [left!]);
    expect(out).toMatchObject({ add: [], back: ['mill'], retire: [] });
    expect(out.after).toEqual([row('mill', { source: cafe('mill', { lat: 12, seats: 30 }), override })]);
  });

  it('leaves a field that was corrected to nothing at nothing, and says what it hides', () => {
    const rows = [row('mill', { source: cafe('mill', { website: 'https://feed.example' }), override: { website: null } })];
    const out = plan(feed({ mill: cafe('mill', { website: 'https://new.example' }) }), rows);
    expect(out.after[0]!.override).toEqual({ website: null });
    expect(out.notes).toEqual([{ kind: 'hidden', place: 'mill', name: 'mill', fields: ['website'] }]);
  });

  it('counts a row with null for a time it never left as in use', () => {
    const rows = [{ ...row('a'), gone: null } as unknown as Row, { ...row('b'), gone: null } as unknown as Row];
    const out = plan(feed({ a: cafe('a', { seats: 14 }) }, 'b'), rows, 1);
    expect(out).toMatchObject({ back: [], retire: ['b'], inUse: { before: 2, after: 1 } });
    expect(out.after).toEqual([row('a', { source: cafe('a', { seats: 14 }) }), row('b', { gone: AT })]);
  });

  it('reads a row in the shape it was written in, so a value that only changed its field is no change under a correction', () => {
    const old = row('mill', { source: cafe('mill', { nameEn: 'Mill' }), override: { names: { en: 'The Mill' } } });
    const now = feed({ mill: cafe('mill', { names: { en: 'Mill' } }) });
    const read = <R extends Pick<Row, 'source' | 'override'>>(r: R): R => {
      const { nameEn, ...source } = r.source;
      return { ...r, source: nameEn === undefined ? source : { ...source, names: { en: nameEn, ...source.names } } };
    };
    const hidden = (options: object) => planImport(now, [old], { at: AT, fields: FIELDS, ...options }).notes;
    expect(hidden({})).toEqual([{ kind: 'hidden', place: 'mill', name: 'mill', fields: ['names'] }]);
    expect(hidden({ read })).toEqual([]);
  });
});
