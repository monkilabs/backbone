import { byKey, fingerprint } from './fingerprint.js';
import type { Position } from './position.js';

/*
 * A place, as any app that keeps places from a feed has one. What only one app
 * knows of its places (their kinds, their address, the district it works out)
 * is that app's: it extends `PlaceValues`.
 *
 * Two kinds of values sit on one record, kept apart so neither writer undoes
 * the other:
 *
 * - `source`: what the feed said, written only by the import; for a place a
 *   person proposed, the values its approval took.
 * - `override`: an admin's correction. Each field it sets wins over the
 *   source's, and what it reads as is never the import's to change. `null`
 *   is a correction too, to nothing: there is none, whatever the feed says.
 *   A field that is `undefined`, or not there, is not corrected. A position
 *   is one correction, whichever way the pin moved (`wholePosition`).
 *
 * A place is never deleted, because what people did there names it: it is
 * retired. The import marks one that left the feed `gone`; an admin can
 * retire one, or keep one the feed dropped, and the admin's choice wins.
 */

/** Something said in several languages, by an app that names them: one value for each language that has one. */
export type Localized<Language extends string, T> = Partial<Record<Language, T>>;

/**
 * What every place has, whatever else its app keeps of it. `Language` is the
 * languages the app has names in, or `never` for an app that shows only the
 * local one, whose places then have no `names`. The rules know no list of
 * languages: they read the ones a place has.
 *
 * A field that can be corrected to nothing says so in its type, as `names`
 * does: `website?: string | null`.
 */
export type PlaceValues<Language extends string> = LocalValues & ([Language] extends [never] ? unknown : NamedValues<Language>);

interface LocalValues extends Position {
  /** As it is called where it stands: what a reader is shown whose language is not in `names`. */
  name: string;
}

interface NamedValues<Language extends string> {
  /**
   * What it is called in a language, where it has a name in it. The local
   * language needs none, being `name`; and none is made up, as most places
   * have only the local one. Null: it has none in that language, which is how
   * a wrong one in the feed is taken away.
   */
  names?: Localized<Language, string | null>;
}

/** The values of a place of any app, whichever languages it has. */
type AnyValues = PlaceValues<string>;

/** A place as its app reads it: its values, with the id that never changes. */
export type Place<V extends AnyValues> = V & { id: string };

/**
 * Values without an id. A place from the feed has all of `V` and so passes
 * for one, but the id among its values makes it another place than the one
 * stored: `valuesOf` takes it off, and this makes the compiler ask for that.
 */
export type Unkeyed<V> = V & NoId;

interface NoId {
  id?: never;
}

/**
 * An admin's correction: the fields it changes, of the ones (`K`) the app
 * lets an admin change. Of `names`, only the languages it changes: each is
 * the admin's or the feed's by itself. A field, or a language, that is null
 * is corrected to nothing; one that is `undefined` is not corrected.
 */
export type PlaceOverride<V, K extends keyof V = keyof V> = Partial<Pick<V, K>> & {
  /** True: an admin retired it. False: an admin keeps it, whatever the feed says. */
  retired?: boolean;
};

/** The origin of a place the import writes. Every other one is somebody else's, and the import leaves it alone. */
export const IMPORTED = 'import';

/** A place as it is stored. */
export interface PlaceRecord<V extends AnyValues, K extends keyof V = keyof V, Origin extends string = string> {
  /** The stable key: the place's id, given once and never changed. */
  place: string;
  origin: Origin;
  source: Unkeyed<V>;
  override?: PlaceOverride<V, K>;
  /**
   * When the import found it gone from the feed. A store that hands over null
   * for an empty column gets away with it: null is not a time, so not gone.
   */
  gone?: number;
}

/** Who a source is, whether of places or of one photograph, and what it is owed. */
export interface Credit {
  /** Shown to the reader, beside the place. */
  name: string;
  url: string | null;
  /** SPDX-ish identifier, or null when the source publishes no terms. */
  licence: string | null;
  licenceUrl?: string;
  /** The exact credit line the licence requires, where one does. */
  attribution: string;
  /**
   * True when the source states no re-use terms. Facts are generally not
   * copyrightable one by one, but the EU grants *sui generis database rights*
   * over substantial extraction from a database. Bulk-importing from such a
   * source needs permission or a considered risk decision.
   */
  unclear?: boolean;
}

/** Every source some places came from, by its id. */
export type Credits = Record<string, Credit>;

/**
 * A place somebody proposed, with whatever has since been said about it.
 *
 * `Where` is what the app knows of its position. By default that is a pin the
 * proposer stood at. An app that asks for an address and looks it up may not
 * find it: `PlaceProposal<Partial<Position>>`, which nobody can approve into a
 * place before somebody sets the pin.
 */
export type PlaceProposal<Where extends Partial<Position> = Position> = Where & {
  /** The id it was proposed under, which becomes the place's. */
  place: string;
  name: string;
  note: string;
  at: number;
  /** Who proposed it. */
  by: string | null;
  status: 'pending' | 'approved' | 'rejected';
  /** When it was judged, or 0 while it waits. */
  judgedAt: number;
  /** Who judged it. */
  judgedBy: string | null;
  why?: string;
};

/** The place an app sees: the source's values, under the admin's corrections. */
export function placeOf<V extends AnyValues>({ place, source, override }: { place: string; source: Unkeyed<V>; override?: PlaceOverride<NoInfer<V>> }): Place<V> {
  const read: Place<V> = { ...(source as V), id: place };
  const { retired: _retired, ...corrected } = override ?? {};
  for (const [field, value] of Object.entries(corrected)) put(read, field, value);
  const names = namesOf(source, override);
  if (Object.keys(names).length > 0) put(read, 'names', names);
  return read;
}

/** Whether a row has a time it left the feed at (`PlaceRecord.gone`). */
export const hasTime = (gone: number | null | undefined): boolean => gone !== undefined && gone !== null;

/** Out of use: retired by an admin, or gone from the feed and not kept by one. */
export function isRetired({ override, gone }: { override?: { retired?: boolean }; gone?: number }): boolean {
  return override?.retired ?? hasTime(gone);
}

/** A fingerprint of a place's values in the feed: a changed place is told from the one stored before by it. */
export function sourceHash(source: Unkeyed<AnyValues>): string {
  return fingerprint(source);
}

/** A place's values, without its id, which is the record's key. */
export function valuesOf<P extends { id: string }>({ id: _id, ...values }: P): Omit<P, 'id'> {
  return values;
}

/** The fields that say where a place is: its latitude and longitude, and `ofPosition`, what its app works out from them. */
const positionOf = <K>(ofPosition: readonly K[]): readonly (K | 'lat' | 'lng')[] => ['lat', 'lng', ...ofPosition];

/**
 * The fields an app works out from where a place is. One that a place can be
 * without has null in its type, because a corrected position without it says
 * so: with nothing there, the feed's word for its own position would show.
 */
export type OfPosition<V, K extends keyof V> = { [F in K]: Pick<V, F> extends Required<Pick<V, F>> ? F : null extends V[F] ? F : never }[K];

/**
 * A correction with its position whole: with any part of one, it has every
 * part, the ones it left out being its source's, or null where that has none.
 * Without that they would follow the feed when it moves the place or learns
 * more of it, and the pin would stand where nobody put it, or in a district it
 * is not in. `overrideOf` keeps a position whole; a correction stored before it
 * did may hold only the parts that differed, so the import completes one from
 * the source it was made on before it writes the next.
 */
export function wholePosition<V extends AnyValues, K extends keyof V>(
  { source, override }: Pick<PlaceRecord<V, K>, 'source' | 'override'>,
  ofPosition: readonly OfPosition<V, NoInfer<K>>[] = [],
): PlaceOverride<V, K> | undefined {
  const set = override as Partial<V> | undefined;
  const parts = positionOf(ofPosition);
  if (!override || !parts.some((f) => set?.[f] !== undefined)) return override ?? undefined;
  const whole = { ...override };
  for (const f of parts) if (set?.[f] === undefined) put(whole, f, source[f] ?? null);
  return whole;
}

/**
 * The override that makes a place read as `wanted`: only what differs from
 * its source, so a field set back to what the feed says is the feed's again,
 * and a later import's change to it shows. A field `wanted` leaves out is the
 * feed's too.
 *
 * One it has as null is corrected to nothing, unless the feed has nothing
 * there either: an empty field of a form is no correction of an empty one.
 * But one that is null in the row's own correction stays null, whatever the
 * feed has by now. A person took that value away, and the feed dropping it is
 * not that person taking it back: the feed may bring it again.
 *
 * A position is kept whole or not at all, by whether the pin moved; what is
 * worked out from it and has no value there is null in `wanted`, as left out
 * it would be the feed's. `retired` is kept only where the admin's word
 * differs from the feed's: out of use though in it, or kept though `gone`
 * from it. Undefined when the place reads as the feed says.
 */
export function overrideOf<V extends AnyValues, K extends keyof V>(
  { source, override: stored, gone }: Kept<V, K>,
  wanted: Partial<Pick<V, NoInfer<K>>> & { retired: boolean },
  fields: readonly K[],
  ofPosition: readonly OfPosition<V, NoInfer<K>>[] = [],
): PlaceOverride<V, K> | undefined {
  const override: PlaceOverride<V, K> = {};
  const emptied = (was: unknown, is: unknown) => was === null && is === null;
  const pin = wanted as Partial<Position>;
  const moved = (pin.lat ?? source.lat) !== source.lat || (pin.lng ?? source.lng) !== source.lng;
  const position: readonly PropertyKey[] = positionOf(ofPosition);
  for (const f of fields) {
    if (f === 'names') put(override, f, namesWhere(namesIn(wanted), (l, name) => !same(name, source.names?.[l]) || emptied(namesIn(stored)?.[l], name)));
    else if (position.includes(f)) put(override, f, moved ? firstSaid(wanted[f], source[f] ?? null) : undefined);
    else if (!same(wanted[f], source[f]) || emptied(stored?.[f], wanted[f])) put(override, f, wanted[f]);
  }
  if (wanted.retired !== hasTime(gone)) override.retired = wanted.retired;
  return Object.keys(override).length > 0 ? override : undefined;
}

/** The fields an admin corrected whose value in the feed is another now: the feed moved, and the admin's value hides it. */
export function hiddenChanges<V extends AnyValues, K extends keyof V>(
  row: Pick<PlaceRecord<V, K>, 'source' | 'override'>,
  source: V,
  fields: readonly K[],
  ofPosition: readonly OfPosition<V, NoInfer<K>>[] = [],
): K[] {
  const override = wholePosition(row, ofPosition);
  if (override === undefined) return [];
  return fields.filter((f) =>
    f === 'names'
      ? namesWhere(namesIn(override), (l) => !same(row.source.names?.[l], source.names?.[l])) !== undefined
      : override[f] !== undefined && !same(row.source[f], source[f]),
  );
}

/**
 * What one change by a person did to a place, for its history: the fields it
 * changed, as they read before it and after it. A field the place had no
 * value for is left out of that side, and one that was corrected to nothing is
 * null in it.
 */
export interface PlaceChange<V, K extends keyof V = keyof V> {
  from: PlaceOverride<V, K>;
  to: PlaceOverride<V, K>;
}

/**
 * The change between two states of a row, by what an admin set: a field
 * handed back to the feed is named even where the feed says the same by now,
 * a pin moved along one axis is a whole position, with what is worked out
 * from it (`ofPosition`) where that reads differently, and of `names` only
 * the languages it touched are in it. `before` null: the place is new, and
 * every field an admin may change is its change.
 */
export function changeOf<V extends AnyValues, K extends keyof V>(
  before: Kept<V, K> | null,
  after: Kept<V, K>,
  fields: readonly K[],
  ofPosition: readonly OfPosition<V, NoInfer<K>>[] = [],
): PlaceChange<V, K> {
  const change: PlaceChange<V, K> = { from: {}, to: {} };
  const was = before && (wholePosition(before, ofPosition) as Partial<V> | undefined);
  const is = wholePosition(after, ofPosition) as Partial<V> | undefined;
  const read = (f: keyof V) => firstSaid(was?.[f], before?.source[f]);
  const reads = (f: keyof V) => firstSaid(is?.[f], after.source[f]);
  // A correction to nothing is one, and none is not, though both read as nothing here.
  const differs = (f: keyof V) => (was?.[f] === undefined) !== (is?.[f] === undefined) || !same(was?.[f], is?.[f]);
  const readsOtherwise = (f: keyof V) => !same(read(f), reads(f));
  const moved = differs('lat') || differs('lng') || ofPosition.some(readsOtherwise);
  const changed = (f: keyof V) => (f === 'lat' || f === 'lng' ? moved : (ofPosition as readonly PropertyKey[]).includes(f) ? readsOtherwise(f) : differs(f));
  const renamed = (l: string) => before === null || namesIn(before.override)?.[l] !== namesIn(after.override)?.[l];
  for (const f of fields) {
    if (f === 'names') {
      if (before !== null) put(change.from, f, namesWhere(namesOf(before.source, before.override), renamed));
      put(change.to, f, namesWhere(namesOf(after.source, after.override), renamed));
      continue;
    }
    if (before !== null && !changed(f)) continue;
    if (before !== null) put(change.from, f, read(f));
    put(change.to, f, reads(f));
  }
  if (before !== null && !same(before.override?.retired, after.override?.retired)) {
    change.from.retired = isRetired(before);
    change.to.retired = isRetired(after);
  }
  return change;
}

/** Whether a change left the place as it was: nothing to write, and nothing for its history. */
export const changesNothing = ({ from, to }: PlaceChange<unknown, never>): boolean => Object.keys({ ...from, ...to }).length === 0;

type Kept<V extends AnyValues, K extends keyof V> = Pick<PlaceRecord<V, K>, 'source' | 'override' | 'gone'>;

const put = (on: object, field: PropertyKey, value: unknown): void => {
  if (value !== undefined) Object.assign(on, { [field]: value });
};

/** What is said first: undefined says nothing, and null says there is none. */
const firstSaid = <T, S>(corrected: T, source: S): T | S => (corrected === undefined ? source : corrected);

type Names = Localized<string, string | null>;

/** The names a correction has, whichever fields its app lets an admin change. */
const namesIn = (correction: object | undefined): Names | undefined => (correction as Partial<AnyValues> | undefined)?.names;

/** The names a place reads by: each language's from the correction, else from the source. */
function namesOf(source: AnyValues, override: object | undefined): Names {
  const names = { ...source.names };
  for (const [language, name] of Object.entries(namesIn(override) ?? {})) put(names, language, name);
  return names;
}

/** The names in the languages `keep` says, or undefined for none. Sorted, so a correction is written alike whatever order a store hands its languages back in. */
function namesWhere(names: Names | undefined, keep: (language: string, name: string | null) => boolean): Names | undefined {
  const kept: Names = {};
  for (const [language, name] of Object.entries(names ?? {}).sort(byKey)) if (name !== undefined && keep(language, name)) put(kept, language, name);
  return Object.keys(kept).length > 0 ? kept : undefined;
}

/**
 * What importing `source` does to the row stored under its key: `add` where
 * there is none, `change` where its values differ or it had left the feed,
 * `same` where there is nothing to write, and `taken` where the row is not
 * the import's to write.
 */
export function upsertOf<V extends AnyValues>(row: Pick<PlaceRecord<V>, 'origin' | 'source' | 'gone'> | null | undefined, source: Unkeyed<V>): 'add' | 'change' | 'same' | 'taken' {
  if (!row) return 'add';
  if (row.origin !== IMPORTED) return 'taken';
  return !hasTime(row.gone) && fingerprint(row.source) === fingerprint(source) ? 'same' : 'change';
}

/** Whether the import may mark a row gone: its own, and not gone already. */
export function canLeave({ origin, gone }: Pick<PlaceRecord<AnyValues>, 'origin' | 'gone'>): boolean {
  return origin === IMPORTED && !hasTime(gone);
}

/** Whether two values read the same. Null and undefined both read as nothing. */
const same = (a: unknown, b: unknown): boolean => fingerprint(a) === fingerprint(b);
