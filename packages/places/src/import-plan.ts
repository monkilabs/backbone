import { canLeave, hasTime, hiddenChanges, isRetired, upsertOf, valuesOf, wholePosition, type OfPosition, type Place, type PlaceRecord, type PlaceValues, type Unkeyed } from './place.js';

/*
 * What an import of a feed would do to the places stored, worked out before
 * it writes anything. Pure: whoever runs it reads the feed and the rows,
 * shows this, and writes it only when there are no problems. What a note or
 * a problem says is the app's to word.
 *
 * Its rules:
 *
 * - **Match by id.** A place's id never changes, because what people did
 *   there names it.
 * - **Retire, never delete.** A place the feed says is leaving (`retired`)
 *   is marked `gone`. One missing that the feed did not say is leaving stays,
 *   with a note: the feed is older than what is stored, or was cut short.
 * - **Never overwrite an admin's edit.** It writes the source's values, and an
 *   admin's correction stays on top of them, reading as it did: a position
 *   stored in part is completed from the values it was made on first
 *   (`wholePosition`).
 * - **Refuse a drop.** More than `maxDrop` of the places leaving at once
 *   looks like a source that failed to load, not a decision.
 */

/** The share of the places one import may take out of use, unless told otherwise. */
export const MAX_DROP = 0.1;

/** What a feed says: its places as they are now, and the ids of every one it has dropped. */
export interface Feed<P> {
  places: readonly P[];
  retired: readonly string[];
}

/**
 * Worth reading, not stopping for, about one place:
 *
 * - `hidden`: the feed changed `fields` that an admin corrected. The
 *   correction stays.
 * - `unlisted`: it is missing from the feed, which did not say it is
 *   leaving. It stays.
 * - `kept`: it left the feed, and an admin keeps it.
 */
export type ImportNote<K = string> = { place: string; name: string } & ({ kind: 'hidden'; fields: K[] } | { kind: 'unlisted' } | { kind: 'kept' });

/**
 * Why the import must not be written:
 *
 * - `taken`: a place that is not the import's already has this one's id.
 * - `drop`: too many would leave at once, `dropped` of the `of` in use.
 */
export type ImportProblem = { kind: 'taken'; place: string; name: string } | { kind: 'drop'; dropped: number; of: number };

export interface ImportPlan<P, R, K = string> {
  /** Places new to the store. */
  add: P[];
  /** Places whose values changed, and places back in the feed after leaving. */
  change: P[];
  /** Of `change`: the ids of the ones the feed had dropped and now has again. */
  back: string[];
  /** The ids of the places that left the feed. */
  retire: string[];
  /** Places the import leaves as they are. */
  unchanged: number;
  /** Places in use, before and after: neither retired by an admin nor gone without an admin keeping them. */
  inUse: { before: number; after: number };
  notes: ImportNote<K>[];
  /** Nothing is written while there are any. */
  problems: ImportProblem[];
  /** Every row as it will be once written. */
  after: R[];
}

/**
 * The plan for importing `feed` over `rows`, everything stored. `at` is when
 * the import runs: the time it marks a place gone. `fields` are the ones the
 * app lets an admin correct, and `ofPosition` the ones of them it works out
 * from where the place is. `read` is how the app reads a row written in an
 * older shape, so that a value which only changed its field is no change
 * worth a note.
 */
export function planImport<V extends PlaceValues<string>, K extends keyof V, Origin extends string>(
  feed: Feed<Place<V>>,
  rows: readonly PlaceRecord<V, K, Origin | 'import'>[],
  { at, fields, ofPosition = [], read = (row) => row, maxDrop = MAX_DROP }: {
    at: number;
    fields: readonly K[];
    ofPosition?: readonly OfPosition<V, NoInfer<K>>[];
    read?: (row: Pick<PlaceRecord<V, K>, 'source' | 'override'>) => Pick<PlaceRecord<V, K>, 'source' | 'override'>;
    maxDrop?: number;
  },
): ImportPlan<Place<V>, PlaceRecord<V, K, Origin | 'import'>, K> {
  const stored = new Map(rows.map((r) => [r.place, r]));
  const after = new Map(stored);
  const plan: ImportPlan<Place<V>, PlaceRecord<V, K, Origin | 'import'>, K> = {
    add: [], change: [], back: [], retire: [], unchanged: 0, inUse: { before: 0, after: 0 }, notes: [], problems: [], after: [],
  };

  for (const place of feed.places) {
    const row = stored.get(place.id);
    // A place is its values and its id, so what is left is V, which TypeScript cannot say of a rest.
    const source = valuesOf(place) as unknown as Unkeyed<V>;
    const upsert = upsertOf(row, source);
    if (row === undefined) {
      plan.add.push(place);
      after.set(place.id, { place: place.id, origin: 'import', source });
      continue;
    }
    if (upsert === 'taken') {
      plan.problems.push({ kind: 'taken', place: place.id, name: place.name });
      continue;
    }
    if (upsert === 'same') {
      plan.unchanged += 1;
      continue;
    }
    plan.change.push(place);
    const { gone, ...kept } = row;
    if (hasTime(gone)) plan.back.push(place.id);
    after.set(place.id, { ...kept, source, ...(row.override && { override: wholePosition(row, ofPosition) }) });
    const hidden = hiddenChanges(read(row), read({ source }).source, fields, ofPosition);
    if (hidden.length > 0) plan.notes.push({ kind: 'hidden', place: place.id, name: place.name, fields: hidden });
  }

  const listed = new Set(feed.places.map((p) => p.id));
  const leaving = new Set(feed.retired);
  for (const row of rows) {
    if (!canLeave(row) || listed.has(row.place)) continue;
    const named = { place: row.place, name: row.source.name };
    if (!leaving.has(row.place)) {
      plan.notes.push({ kind: 'unlisted', ...named });
      continue;
    }
    plan.retire.push(row.place);
    after.set(row.place, { ...row, gone: at });
    if (row.override?.retired === false) plan.notes.push({ kind: 'kept', ...named });
  }

  plan.after = [...after.values()];
  plan.inUse = { before: rows.filter((r) => !isRetired(r)).length, after: plan.after.filter((r) => !isRetired(r)).length };
  const dropped = plan.inUse.before - plan.inUse.after;
  if (plan.inUse.before > 0 && dropped / plan.inUse.before > maxDrop) plan.problems.push({ kind: 'drop', dropped, of: plan.inUse.before });
  return plan;
}
