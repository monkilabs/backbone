import { expect, it } from 'vitest';
import type { PlaceOverride, PlaceRecord, PlaceValues, Same } from '../index.js';

// `npm run typecheck` is what fails here: each line says whether a validator's
// type is the contract's, and does not compile when `Same` answers otherwise.

interface Cafe extends PlaceValues<'cs' | 'en'> {
  seats?: number;
  tags: string[];
}
type Row = PlaceRecord<Cafe, 'name' | 'names' | 'seats', 'import' | 'guest'>;

/** What an app's validator infers. */
interface Names {
  cs?: string | null;
  en?: string | null;
}
interface Source {
  name: string;
  names?: Names;
  lat: number;
  lng: number;
  seats?: number;
  tags: string[];
}
interface Stored {
  place: string;
  origin: 'import' | 'guest';
  source: Source;
  override?: { name?: string; names?: Names; seats?: number; retired?: boolean };
  gone?: number;
}
type With<Changed> = Omit<Stored, keyof Changed> & Changed;

it('is true for a validator that says what the contract says', () => {
  const alike: [Same<Stored, Row>, Same<Row, Stored>, Same<With<{ gone?: number }>, Row>] = [true, true, true];
  expect(alike).toEqual([true, true, true]);
});

it('knows an app without translated names, whose rows have no `names`', () => {
  interface Venue extends PlaceValues<never> {
    slug: string;
  }
  interface Plain {
    name: string;
    lat: number;
    lng: number;
    slug: string;
  }
  type Rows<Values> = { place: string; origin: string; source: Values; override?: Partial<Values> & { retired?: boolean }; gone?: number };
  const answers: [Same<Plain, Venue>, Same<Rows<Plain>, PlaceRecord<Venue>>, Same<Plain & { names?: { en?: string } }, Venue>] = [true, true, false];
  expect(answers).toEqual([true, true, false]);
});

it('is false for one that drifted, also in a field that may be missing', () => {
  const drifted: [
    Same<Omit<Stored, 'gone'>, Row>,
    Same<Omit<Stored, 'override'>, Row>,
    Same<Omit<Stored, 'origin'>, Row>,
    Same<With<{ goner?: number }>, Row>,
    // Further down: a field, a language, a list's entries, a correction's own word.
    Same<With<{ source: Omit<Source, 'seats'> }>, Row>,
    Same<With<{ source: Omit<Source, 'names'> & { names?: Names & { de?: string | null } } }>, Row>,
    Same<With<{ source: Omit<Source, 'tags'> & { tags: number[] } }>, Row>,
    Same<With<{ source: Source & { id?: string } }>, Row>,
    Same<With<{ override?: Omit<NonNullable<Stored['override']>, 'retired'> }>, Row>,
    Same<PlaceOverride<Cafe, 'name'>, PlaceOverride<Cafe, 'name' | 'seats'>>,
    // A field that must be there on one side only.
    Same<With<{ gone: number }>, Row>,
    Same<With<{ gone?: number | null }>, Row>,
    // A validator that takes anything holds nothing to the contract.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    Same<With<{ source: any }>, Row>,
  ] = [false, false, false, false, false, false, false, false, false, false, false, false, false];
  expect(drifted).not.toContain(true);
});
