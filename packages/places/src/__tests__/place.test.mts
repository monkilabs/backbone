import { describe, expect, it } from 'vitest';
import {
  canLeave,
  changeOf,
  changesNothing,
  hiddenChanges,
  isPosition,
  isRetired,
  overrideOf,
  placeOf,
  sourceHash,
  upsertOf,
  valuesOf,
  wholePosition,
  type OpeningHours,
  type Photo,
  type PlaceRecord,
  type PlaceValues,
} from '../index.js';

// The contract on the places of an app that never was: cafés, with a quarter
// worked out from where they are.

interface Cafe extends PlaceValues {
  roast?: 'light' | 'dark';
  seats: number;
  quarter?: string;
  openingHours?: OpeningHours;
  photos?: Photo[];
}

const FIELDS = ['name', 'names', 'roast', 'openingHours', 'photos', 'lat', 'lng', 'quarter'] as const;
const OF_POSITION = ['quarter'] as const;
type Row = PlaceRecord<Cafe, (typeof FIELDS)[number], 'import' | 'guest'>;

const AT = 1_700_000_000_000;
const cafe = (name: string, over: Partial<Cafe> = {}): Cafe => ({ name, lat: 10, lng: 20, seats: 12, ...over });
const row = (place: string, over: Partial<Row> = {}): Row => ({ place, origin: 'import', source: cafe(place), ...over });

describe('a place', () => {
  it('reads as its source under its correction, and takes its id from its key', () => {
    const place = placeOf({ place: 'c1', source: cafe('Mlýn'), override: { name: 'The Mill', retired: false } });
    expect(place).toEqual({ id: 'c1', name: 'The Mill', lat: 10, lng: 20, seats: 12 });
    expect(valuesOf(place)).toEqual(cafe('The Mill'));
  });

  it("is retired by its admin or by the feed, and the admin's word wins", () => {
    expect(isRetired({})).toBe(false);
    expect(isRetired({ gone: AT })).toBe(true);
    expect(isRetired({ override: { retired: true } })).toBe(true);
    expect(isRetired({ override: { retired: false }, gone: AT })).toBe(false);
  });

  it('keeps of a correction only the fields an admin may change, where they differ from the source', () => {
    const wanted = { name: 'Mlýn', roast: 'dark' as const, lat: 10.1, seats: 99, retired: false };
    expect(overrideOf(cafe('Mlýn', { roast: 'light' }), wanted, false, FIELDS)).toEqual({ roast: 'dark', lat: 10.1, lng: 20 });
    expect(overrideOf(cafe('Mlýn'), { retired: true }, false, FIELDS)).toEqual({ retired: true });
    expect(overrideOf(cafe('Mlýn'), { name: 'Mlýn', retired: false }, false, FIELDS)).toBeUndefined();
  });

  it('names the corrected fields whose value in the feed moved', () => {
    const corrected = row('c1', { override: { name: 'The Mill', lat: 10.1 } });
    // Moved north only, and its longitude is the admin's as much as its latitude.
    expect(hiddenChanges(corrected, cafe('Mlýn u řeky', { lng: 21 }), FIELDS)).toEqual(['name', 'lng']);
    expect(hiddenChanges(row('c1', { override: { name: 'The Mill' } }), cafe('c1', { lng: 21 }), FIELDS)).toEqual([]);
    expect(hiddenChanges(row('c1'), cafe('Mlýn u řeky'), FIELDS)).toEqual([]);
  });

  // A store that maps its empty columns to `undefined` hands these over.
  it('reads as its source in a field its correction holds as undefined', () => {
    const source = cafe('Mlýn', { roast: 'light', names: { en: 'Mill', pl: 'Młyn' } });
    const override = { name: undefined, roast: undefined, lat: undefined, names: { en: 'The Mill', pl: undefined }, retired: undefined };
    expect(placeOf({ place: 'c1', source, override })).toEqual({ ...source, id: 'c1', names: { en: 'The Mill', pl: 'Młyn' } });
    expect(placeOf({ place: 'c1', source, override: { names: undefined } }).names).toEqual(source.names);
    expect(changeOf(row('c1', { source }), row('c1', { source, override }), FIELDS)).toEqual({ from: { names: { en: 'Mill' } }, to: { names: { en: 'The Mill' } } });
  });
});

describe('a position', () => {
  const source = cafe('Mlýn', { quarter: 'North' });
  const wanted = { name: 'Mlýn', lat: 10, lng: 20, quarter: 'North', retired: false };
  const corrected = (over: Partial<typeof wanted>) => overrideOf(source, { ...wanted, ...over }, false, FIELDS, OF_POSITION);

  it('is corrected whole, however little of it differs, or not at all', () => {
    expect(corrected({ lat: 10.1 })).toEqual({ lat: 10.1, lng: 20, quarter: 'North' });
    expect(corrected({ lng: 20.1, quarter: 'East' })).toEqual({ lat: 10, lng: 20.1, quarter: 'East' });
    expect(corrected({ name: 'The Mill' })).toEqual({ name: 'The Mill' });
    expect(corrected({})).toBeUndefined();
  });

  it('is completed from the source it was made on, where a correction holds a part of one', () => {
    expect(wholePosition(row('c1', { source, override: { name: 'The Mill', lat: 10.1 } }), OF_POSITION)).toEqual({ name: 'The Mill', lat: 10.1, lng: 20, quarter: 'North' });
    expect(wholePosition(row('c1', { source, override: { name: 'The Mill' } }), OF_POSITION)).toEqual({ name: 'The Mill' });
    expect(wholePosition(row('c1', { source }), OF_POSITION)).toBeUndefined();
  });

  it('is one change, naming what is worked out from it only where that is another', () => {
    const before = row('c1', { source });
    expect(changeOf(before, { ...before, override: corrected({ lat: 10.1 }) }, FIELDS, OF_POSITION)).toEqual({ from: { lat: 10, lng: 20 }, to: { lat: 10.1, lng: 20 } });
    expect(changeOf(before, { ...before, override: corrected({ lat: 10.1, quarter: 'South' }) }, FIELDS, OF_POSITION)).toEqual({
      from: { lat: 10, lng: 20, quarter: 'North' },
      to: { lat: 10.1, lng: 20, quarter: 'South' },
    });
  });

  it('is two numbers somewhere on Earth', () => {
    for (const at of [{ lat: 10, lng: 20 }, { lat: -90, lng: 180 }, { lat: 0, lng: 0 }]) expect(isPosition(at)).toBe(true);
    for (const at of [null, undefined, {}, { lat: 10 }, { lat: 90.1, lng: 20 }, { lat: 10, lng: -180.1 }, { lat: Number.NaN, lng: 20 }, { lat: 10, lng: Infinity }, { lat: '10', lng: '20' }]) {
      expect(isPosition(at)).toBe(false);
    }
  });
});

describe('a name per language', () => {
  const source = cafe('Mlýn', { names: { en: 'Mill', pl: 'Młyn' } });
  const names = (override: Row['override']) => placeOf({ place: 'c1', source, override }).names;

  it("reads each language's from the correction, and from the source where that says nothing", () => {
    expect(names({ names: { pl: 'Młynek' } })).toEqual({ en: 'Mill', pl: 'Młynek' });
    expect(names({ name: 'Mlýnek' })).toEqual({ en: 'Mill', pl: 'Młyn' });
    expect(placeOf({ place: 'c1', source: cafe('Mlýn') })).not.toHaveProperty('names');
  });

  it("keeps of a correction only the languages it changes, so the others stay the feed's", () => {
    const wanted = { names: { en: 'Mill', pl: 'Młynek', cs: 'Mlýnek' }, retired: false };
    expect(overrideOf(source, wanted, false, FIELDS)).toEqual({ names: { pl: 'Młynek', cs: 'Mlýnek' } });
    // A language it leaves out is the feed's, and a feed's name cannot be taken away.
    expect(overrideOf(source, { names: {}, retired: false }, false, FIELDS)).toBeUndefined();
  });

  it('names them among the hidden changes only where the feed moved a language that is corrected', () => {
    const corrected = row('c1', { source, override: { names: { pl: 'Młynek' } } });
    expect(hiddenChanges(corrected, { ...source, names: { en: 'Mill', pl: 'Wiatrak' } }, FIELDS)).toEqual(['names']);
    expect(hiddenChanges(corrected, { ...source, names: { en: 'Windmill', pl: 'Młyn' } }, FIELDS)).toEqual([]);
  });

  it('says in the history only the languages a change touched', () => {
    const before = row('c1', { source, override: { names: { pl: 'Młynek' } } });
    expect(changeOf(before, { ...before, override: { names: { pl: 'Młynek', cs: 'Mlýnek' } } }, FIELDS)).toEqual({ from: {}, to: { names: { cs: 'Mlýnek' } } });
    expect(changeOf(before, { ...before, override: undefined }, FIELDS)).toEqual({ from: { names: { pl: 'Młynek' } }, to: { names: { pl: 'Młyn' } } });
    expect(changeOf(null, row('c1', { source }), ['names'])).toEqual({ from: {}, to: { names: source.names } });
  });
});

describe('what a change did to a place', () => {
  const correct = (before: Row, override: Row['override']) => changeOf(before, { ...before, override }, FIELDS);

  it('is the fields the correction changed, as they read before it and after it', () => {
    expect(correct(row('c1'), { name: 'The Mill', roast: 'dark' })).toEqual({ from: { name: 'c1' }, to: { name: 'The Mill', roast: 'dark' } });
    // A field it leaves as another correction set it is not its change.
    expect(correct(row('c1', { override: { name: 'The Mill' } }), { name: 'The Mill', roast: 'dark' })).toEqual({ from: {}, to: { roast: 'dark' } });
    // Set back to what the feed says.
    expect(correct(row('c1', { override: { roast: 'dark' } }), undefined)).toEqual({ from: { roast: 'dark' }, to: {} });
  });

  it('is a whole position for a pin moved north only, as half of one says nowhere', () => {
    expect(correct(row('c1'), { lat: 10.1 })).toEqual({ from: { lat: 10, lng: 20 }, to: { lat: 10.1, lng: 20 } });
    // And for one that was corrected before.
    expect(correct(row('c1', { override: { lat: 10.1, lng: 20 } }), { lat: 10.2, lng: 20 })).toEqual({ from: { lat: 10.1, lng: 20 }, to: { lat: 10.2, lng: 20 } });
  });

  it('names a place taken out of use or kept in it as it read, whoever had retired it', () => {
    expect(correct(row('c1'), { retired: true })).toEqual({ from: { retired: false }, to: { retired: true } });
    expect(correct(row('c1', { gone: AT }), { retired: false })).toEqual({ from: { retired: true }, to: { retired: false } });
  });

  it('names a field handed back to the feed even where the feed now says the same', () => {
    expect(correct(row('c1', { source: cafe('The Mill'), override: { name: 'The Mill' } }), undefined)).toEqual({ from: { name: 'The Mill' }, to: { name: 'The Mill' } });
  });

  it('is nothing for a correction that leaves the place as it was', () => {
    const same = { name: 'The Mill', names: { pl: 'Młyn' }, retired: true };
    expect(changesNothing(correct(row('c1', { override: same }), same))).toBe(true);
    expect(changesNothing(correct(row('c1', { override: same }), { ...same, retired: undefined }))).toBe(false);
    expect(changesNothing(correct(row('c1', { override: same }), { ...same, names: undefined }))).toBe(false);
  });

  it('is everything an admin may change, for a place there was not', () => {
    expect(changeOf(null, row('c1', { source: cafe('Mlýn', { roast: 'light' }) }), FIELDS)).toEqual({ from: {}, to: { name: 'Mlýn', roast: 'light', lat: 10, lng: 20 } });
  });
});

// The rules know nothing of hours and photographs: a value is a value.
describe('opening hours and photographs, among the values of a place', () => {
  const week = (close: string): OpeningHours => ({
    days: { monday: [], friday: [{ open: '18:00', close }], saturday: [{ open: '08:00', close: '12:00' }, { open: '13:00', close: '18:00' }] },
    timezone: 'Etc/GMT-1',
  });
  const photo = (id: string): Photo => ({ id, url: `https://photos.example/${id}.jpg`, credit: null });

  it('are corrected whole, and follow the feed again once they say what it says', () => {
    const source = cafe('Mlýn', { openingHours: week('01:00'), photos: [photo('a'), photo('b')] });
    const wanted = { name: 'Mlýn', openingHours: week('02:00'), photos: [photo('b'), photo('a')], retired: false };
    const override = overrideOf(source, wanted, false, FIELDS);
    // The order of photographs is a correction too: the first is the place's own.
    expect(override).toEqual({ openingHours: week('02:00'), photos: [photo('b'), photo('a')] });
    expect(placeOf({ place: 'c1', source, override })).toMatchObject({ openingHours: week('02:00'), photos: [photo('b'), photo('a')] });
    expect(hiddenChanges({ source, override }, { ...source, openingHours: week('03:00') }, FIELDS)).toEqual(['openingHours']);
    expect(overrideOf(source, { ...wanted, openingHours: week('01:00'), photos: source.photos }, false, FIELDS)).toBeUndefined();
  });

  it('tell a day it is closed from a day nobody knows', () => {
    const source = cafe('Mlýn', { openingHours: { days: { monday: [] } } });
    expect(overrideOf(source, { name: 'Mlýn', openingHours: { days: {} }, retired: false }, false, FIELDS)).toEqual({ openingHours: { days: {} } });
  });
});

describe('an upsert by the stable key', () => {
  it('adds, changes, leaves alone, or refuses', () => {
    expect(upsertOf(null, cafe('c1'))).toBe('add');
    expect(upsertOf(undefined, cafe('c1'))).toBe('add');
    expect(upsertOf(row('c1'), cafe('c1'))).toBe('same');
    expect(upsertOf(row('c1'), cafe('c1', { seats: 13 }))).toBe('change');
    // Back in the feed as it left it: still something to write.
    expect(upsertOf(row('c1', { gone: AT }), cafe('c1'))).toBe('change');
    expect(upsertOf(row('c1', { origin: 'guest' }), cafe('c1'))).toBe('taken');
  });

  it('lets the import mark gone only a row of its own, once', () => {
    expect([row('c1'), row('c1', { gone: AT }), row('c1', { origin: 'guest' })].map(canLeave)).toEqual([true, false, false]);
  });
});

describe('the fingerprint of a source', () => {
  it('is the same whatever order its fields are in, and with a field that is undefined', () => {
    const hash = sourceHash({ lng: 20, lat: 10, name: 'a' });
    expect(sourceHash({ name: 'a', lat: 10, lng: 20 })).toBe(hash);
    expect(sourceHash({ name: 'a', names: undefined, lat: 10, lng: 20 })).toBe(hash);
    expect(sourceHash({ lng: 20, lat: 10, name: 'b' })).not.toBe(hash);
  });

  // An app may have stored one: another algorithm would make every place read as changed.
  it('never changes from one version of this package to the next', () => {
    expect(sourceHash({ name: 'Mlýn', names: { en: 'Mill' }, lat: 10.0000001, lng: -20 })).toBe('116702ad14078b');
    expect(sourceHash(cafe('a', { photos: [], roast: 'dark' }))).toBe('0660a4e4a8f2dc');
  });
});
