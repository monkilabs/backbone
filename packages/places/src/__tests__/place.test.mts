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
  planImport,
  sourceHash,
  upsertOf,
  valuesOf,
  wholePosition,
  type OpeningHours,
  type Photo,
  type PlaceOverride,
  type PlaceRecord,
  type PlaceValues,
} from '../index.js';

// The contract on the places of an app that never was: cafés, with a quarter
// worked out from where they are.

interface Cafe extends PlaceValues<'cs' | 'de' | 'en' | 'pl'> {
  roast?: 'light' | 'dark';
  seats: number;
  /** Null: there is none. The one field of its own this app lets be corrected to nothing, with the quarter. */
  website?: string | null;
  quarter?: string | null;
  openingHours?: OpeningHours;
  photos?: Photo[];
}

const FIELDS = ['name', 'names', 'roast', 'website', 'openingHours', 'photos', 'lat', 'lng', 'quarter'] as const;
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

  // A store with columns hands over null for an empty one, and a cast lets it through.
  it('is in use where its row has null for what nobody wrote', () => {
    const empty = { ...row('c1'), override: null, gone: null } as unknown as Row;
    expect(isRetired(empty)).toBe(false);
    expect(canLeave(empty)).toBe(true);
    expect(upsertOf(empty, cafe('c1'))).toBe('same');
    expect(placeOf(empty)).toEqual({ id: 'c1', ...cafe('c1') });
    expect(hiddenChanges(empty, cafe('c2'), FIELDS)).toEqual([]);
    expect(changesNothing(changeOf(empty, row('c1'), FIELDS))).toBe(true);
    expect(changesNothing(changeOf(empty, { ...empty, override: { retired: null } } as unknown as Row, FIELDS))).toBe(true);
  });

  it('keeps of a correction only the fields an admin may change, where they differ from the source', () => {
    const wanted = { name: 'Mlýn', roast: 'dark' as const, lat: 10.1, seats: 99, retired: false };
    expect(overrideOf({ source: cafe('Mlýn', { roast: 'light' }) }, wanted, FIELDS)).toEqual({ roast: 'dark', lat: 10.1, lng: 20 });
    expect(overrideOf({ source: cafe('Mlýn') }, { retired: true }, FIELDS)).toEqual({ retired: true });
    expect(overrideOf({ source: cafe('Mlýn') }, { name: 'Mlýn', retired: false }, FIELDS)).toBeUndefined();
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

// Null is a correction: there is none, whatever the feed says. Undefined, or no
// key, is no correction.
describe('a field corrected to nothing', () => {
  const source = cafe('Mlýn', { website: 'https://feed.example', names: { en: 'Mill', pl: 'Młyn' } });
  const wanted = { name: 'Mlýn', website: null, retired: false };
  const none = row('c1', { source, override: { website: null } });

  it('is kept, and reads as nothing', () => {
    expect(overrideOf({ source }, wanted, FIELDS)).toEqual({ website: null });
    expect(placeOf(none).website).toBeNull();
    expect(wholePosition(none)).toEqual({ website: null });
  });

  it('is in the history, when it is made and when it is handed back to the feed', () => {
    const before = row('c1', { source });
    expect(changeOf(before, none, FIELDS)).toEqual({ from: { website: 'https://feed.example' }, to: { website: null } });
    expect(changeOf(none, before, FIELDS)).toEqual({ from: { website: null }, to: { website: 'https://feed.example' } });
    // Also from another correction, and where the feed has none by now.
    expect(changeOf(row('c1', { source, override: { website: 'https://a.example' } }), none, FIELDS)).toEqual({ from: { website: 'https://a.example' }, to: { website: null } });
    expect(changeOf(row('c1', { override: { website: null } }), row('c1'), FIELDS)).toEqual({ from: { website: null }, to: {} });
    expect(changesNothing(changeOf(none, none, FIELDS))).toBe(true);
  });

  it('hides what the feed changes under it', () => {
    expect(hiddenChanges(none, { ...source, website: 'https://new.example' }, FIELDS)).toEqual(['website']);
    expect(hiddenChanges(none, source, FIELDS)).toEqual([]);
  });

  it('is no correction where the feed has nothing either, as an empty field of a form is not one', () => {
    expect(overrideOf({ source: cafe('Mlýn') }, wanted, FIELDS)).toBeUndefined();
    expect(overrideOf({ source: cafe('Mlýn', { website: null }) }, { ...wanted, website: undefined }, FIELDS)).toBeUndefined();
  });

  // The feed dropping its value is no word of a person's: it may bring it back.
  it('stays when the feed drops the value and the place is saved again, until a person takes it back', () => {
    const dropped = { source: cafe('Mlýn', { names: { pl: 'Młyn' } }), override: { website: null, names: { en: null } } };
    const saved = { name: 'The Mill', website: null, names: { en: null, pl: 'Młyn' }, retired: false };
    expect(overrideOf(dropped, saved, FIELDS)).toEqual({ name: 'The Mill', website: null, names: { en: null } });
    // Set to what the feed says, left out, or given another value.
    expect(overrideOf({ ...dropped, source }, { ...saved, name: 'Mlýn', website: source.website, names: source.names }, FIELDS)).toBeUndefined();
    expect(overrideOf(dropped, { ...saved, website: undefined, names: { pl: 'Młyn' } }, FIELDS)).toEqual({ name: 'The Mill' });
    expect(overrideOf(dropped, { ...saved, website: 'https://a.example', names: { en: 'Mill' } }, FIELDS)).toEqual({ name: 'The Mill', website: 'https://a.example', names: { en: 'Mill' } });
    expect(changeOf(row('c1', dropped), row('c1', { ...dropped, override: { names: { en: null } } }), FIELDS)).toEqual({ from: { website: null }, to: {} });
  });

  it('is one language of its names, the others staying as they are', () => {
    const override = overrideOf({ source }, { names: { en: null, pl: 'Młyn', de: null }, retired: false }, FIELDS);
    expect(override).toEqual({ names: { en: null } });
    const corrected = row('c1', { source, override });
    expect(placeOf(corrected).names).toEqual({ en: null, pl: 'Młyn' });
    expect(changeOf(row('c1', { source }), corrected, FIELDS)).toEqual({ from: { names: { en: 'Mill' } }, to: { names: { en: null } } });
    expect(changeOf(corrected, row('c1', { source }), FIELDS)).toEqual({ from: { names: { en: null } }, to: { names: { en: 'Mill' } } });
    expect(hiddenChanges(corrected, { ...source, names: { en: 'Windmill', pl: 'Młyn' } }, FIELDS)).toEqual(['names']);
  });

  it('is what is worked out from a pin moved to where there is none', () => {
    const at = cafe('Mlýn', { quarter: 'North' });
    const override = overrideOf({ source: at }, { lat: 10.5, lng: 20, quarter: null, retired: false }, FIELDS, OF_POSITION);
    expect(override).toEqual({ lat: 10.5, lng: 20, quarter: null });
    expect(wholePosition({ source: at, override }, OF_POSITION)).toEqual(override);
    expect(changeOf(row('c1', { source: at }), row('c1', { source: at, override }), FIELDS, OF_POSITION)).toEqual({
      from: { lat: 10, lng: 20, quarter: 'North' },
      to: { lat: 10.5, lng: 20, quarter: null },
    });
  });

  it('is never a field every place has, nor one the app did not say may be empty', () => {
    const field = <T extends PlaceOverride<Cafe>>(override: T) => Object.keys(override);
    expect(field({ website: null, quarter: null, names: { en: null } })).toHaveLength(3);
    // @ts-expect-error -- every place has a name
    field({ name: null });
    // @ts-expect-error -- and a position
    field({ lat: null });
    // @ts-expect-error -- a required field of this app
    field({ seats: null });
    // @ts-expect-error -- an optional one, which its values do not say can be null
    field({ roast: null });
    // @ts-expect-error -- names are emptied one language at a time
    field({ names: null });
  });
});

describe('a position', () => {
  const source = cafe('Mlýn', { quarter: 'North' });
  const wanted = { name: 'Mlýn', lat: 10, lng: 20, quarter: 'North', retired: false };
  const corrected = (over: Partial<typeof wanted>) => overrideOf({ source }, { ...wanted, ...over }, FIELDS, OF_POSITION);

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

  // Without the null, the feed's word for its own position would show beside the corrected pin.
  it('has null for what is worked out from it and nobody knew, so that the feed cannot fill it in', () => {
    const old = row('c1', { source: cafe('Mlýn'), override: { lat: 10.5, lng: 20 } });
    const whole = { lat: 10.5, lng: 20, quarter: null };
    expect(wholePosition(old, OF_POSITION)).toEqual(whole);
    expect(overrideOf({ source: cafe('Mlýn') }, { lat: 10.5, lng: 20, retired: false }, FIELDS, OF_POSITION)).toEqual(whole);
    // Only of a position that is corrected.
    expect(wholePosition(row('c1', { override: { name: 'The Mill' } }), OF_POSITION)).toEqual({ name: 'The Mill' });

    const [after] = planImport({ places: [{ ...source, id: 'c1' }], retired: [] }, [old], { at: AT, fields: FIELDS, ofPosition: OF_POSITION }).after;
    expect(placeOf(after!)).toMatchObject(whole);
    expect(hiddenChanges(old, source, FIELDS, OF_POSITION)).toEqual(['quarter']);
    expect(changesNothing(changeOf(after!, { ...after!, override: whole }, FIELDS, OF_POSITION))).toBe(true);
  });

  it('is worked out into fields that can be null, where they can be missing', () => {
    // @ts-expect-error -- `roast` may be missing, and its type has no null for a position without one
    expect(wholePosition(row('c1'), ['roast'])).toBeUndefined();
    // One that is always there needs none.
    expect(wholePosition(row('c1'), ['name'])).toBeUndefined();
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
    expect(overrideOf({ source }, wanted, FIELDS)).toEqual({ names: { pl: 'Młynek', cs: 'Mlýnek' } });
    // A language it leaves out is the feed's, and a feed's name cannot be taken away.
    expect(overrideOf({ source }, { names: {}, retired: false }, FIELDS)).toBeUndefined();
  });

  it('knows no list of languages: every rule reads the ones a place has', () => {
    const german = { ...source, names: { ...source.names, de: 'Mühle' } };
    const override = overrideOf({ source: german }, { names: { ...german.names, de: 'Zur Mühle' }, retired: false }, FIELDS);
    expect(override).toEqual({ names: { de: 'Zur Mühle' } });
    expect(placeOf({ place: 'c1', source: german, override }).names).toEqual({ en: 'Mill', pl: 'Młyn', de: 'Zur Mühle' });
    expect(hiddenChanges({ source: german, override }, { ...german, names: { de: 'Windmühle' } }, FIELDS)).toEqual(['names']);
    expect(changeOf(row('c1', { source: german }), row('c1', { source: german, override }), FIELDS)).toEqual({ from: { names: { de: 'Mühle' } }, to: { names: { de: 'Zur Mühle' } } });
    expect(changeOf(null, row('c1', { source: german }), ['names']).to).toEqual({ names: german.names });
  });

  it('writes them in the same order, whatever order a store hands them back in', () => {
    const wanted = { names: { pl: 'Młynek', de: 'Mühle', en: 'The Mill' }, retired: false };
    expect(Object.keys(overrideOf({ source }, wanted, FIELDS)!.names!)).toEqual(['de', 'en', 'pl']);
  });

  it("is in the languages its app names, which has none to say it has only the local one", () => {
    const values = <V extends PlaceValues<string>>(v: V) => v.names;
    const dutch: PlaceValues<'nl'> = { ...cafe('De Molen'), names: { nl: 'De Molen' } };
    expect(values(dutch)).toEqual({ nl: 'De Molen' });
    // @ts-expect-error -- not one of its languages
    const wrong: PlaceValues<'nl'> = { ...cafe('De Molen'), names: { fr: 'Le Moulin' } };
    const local: PlaceValues<never> = { name: 'De Molen', lat: 10, lng: 20 };
    expect([values(wrong), values(local)]).toEqual([{ fr: 'Le Moulin' }, undefined]);
    // @ts-expect-error -- an app with only the local name has no `names`, in any language
    const named: PlaceValues<never> = { ...local, names: { fr: 'Le Moulin' } };
    expect(named).toHaveProperty('names');
    // @ts-expect-error -- an app says its languages: there is no list to fall back on
    const unsaid: PlaceValues = local;
    expect(unsaid).toBe(local);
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
    const override = overrideOf({ source }, wanted, FIELDS);
    // The order of photographs is a correction too: the first is the place's own.
    expect(override).toEqual({ openingHours: week('02:00'), photos: [photo('b'), photo('a')] });
    expect(placeOf({ place: 'c1', source, override })).toMatchObject({ openingHours: week('02:00'), photos: [photo('b'), photo('a')] });
    expect(hiddenChanges({ source, override }, { ...source, openingHours: week('03:00') }, FIELDS)).toEqual(['openingHours']);
    expect(overrideOf({ source }, { ...wanted, openingHours: week('01:00'), photos: source.photos }, FIELDS)).toBeUndefined();
  });

  it('tell a day it is closed from a day nobody knows', () => {
    const source = cafe('Mlýn', { openingHours: { days: { monday: [] } } });
    expect(overrideOf({ source }, { name: 'Mlýn', openingHours: { days: {} }, retired: false }, FIELDS)).toEqual({ openingHours: { days: {} } });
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

  // With its id among its values, every place reads as changed on every import.
  it('takes the values of a place in the feed, not the place', () => {
    const fed = { ...cafe('c1'), id: 'c1' };
    expect(upsertOf(row('c1'), valuesOf(fed))).toBe('same');
    expect(sourceHash(valuesOf(fed))).toBe(sourceHash(cafe('c1')));
    // @ts-expect-error -- `valuesOf(fed)` is meant
    expect(upsertOf(row('c1'), fed)).toBe('change');
    // @ts-expect-error -- and here
    expect(sourceHash(fed)).not.toBe(sourceHash(cafe('c1')));
  });

  it('has no place from the feed as the source of a row, which would read as changed for ever', () => {
    const fed = { ...cafe('c1'), id: 'c1' };
    expect(upsertOf(row('c1', { source: valuesOf(fed) }), cafe('c1'))).toBe('same');
    // @ts-expect-error -- `valuesOf(fed)` is meant
    const stored: Row = { place: 'c1', origin: 'import', source: fed };
    expect(upsertOf(stored, cafe('c1'))).toBe('change');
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
