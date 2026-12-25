import { isDeepStrictEqual } from 'node:util';
import { describe, expect, it } from 'vitest';
import {
  changeOf,
  changesNothing,
  isRetired,
  overrideOf,
  placeOf,
  planImport,
  type Feed,
  type Place,
  type PlaceOverride,
  type PlaceRecord,
  type PlaceValues,
} from '../index.js';

// Thousands of random histories of one small store: a feed that moves, renames,
// drops and brings back its places, an admin who corrects them, and imports in
// between. What must hold after every step is in `imported` and `corrected`.

const HISTORIES = 4_000;
const STEPS = 14;

/** This app's languages, one more than the rules were first written for. */
const LANGUAGES = ['cs', 'de', 'en', 'pl'] as const;
type Language = (typeof LANGUAGES)[number];

interface Stop extends PlaceValues<Language> {
  kind: string;
  /** Null: it has none. */
  note?: string | null;
  /** Worked out from where it is, by `zoneAt` and nothing else. Null: it is in none. Missing: the feed does not know zones yet. */
  zone?: string | null;
}

const FIELDS = ['name', 'names', 'kind', 'note', 'lat', 'lng', 'zone'] as const;
const OF_POSITION = ['zone'] as const;
type Field = (typeof FIELDS)[number];
type Row = PlaceRecord<Stop, Field, 'import' | 'guest'>;
type Override = PlaceOverride<Stop, Field>;

const zoneAt = (lat: number, lng: number) => (lat > 2 ? null : `${Math.floor(lat)}/${Math.floor(lng)}`);
const readOf = (row: Row) => placeOf(row);
/** Where it is, as a reader sees it: no zone and a zone nobody knows look alike. */
const positionOf = ({ lat, lng, zone }: Stop) => ({ lat, lng, zone: zone ?? null });

/** mulberry32: the same numbers for the same seed, so a history that fails can be run again. */
function random(seed: number) {
  let a = seed;
  const next = () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const pick = <T,>(from: readonly T[]): T => from[Math.floor(next() * from.length)]!;
  return { chance: (p: number) => next() < p, pick };
}
type Random = ReturnType<typeof random>;

// Few values, so that two writers often choose the same one, a pin often moves
// along one axis only, and often stays in its zone.
const DEGREES = [0, 0.25, 0.5, 1, 1.5, 2.25];
const NAMES = ['Alder', 'Birch', 'Cedar'];
const KINDS = ['stop', 'halt'];
const NOTES = ['shade', 'bench', undefined];

const namesFrom = (r: Random) => {
  const names = Object.fromEntries(LANGUAGES.flatMap((l) => (r.chance(0.4) ? [[l, r.pick(NAMES)]] : [])));
  return Object.keys(names).length > 0 ? { names } : {};
};
const noteFrom = (r: Random) => {
  const note = r.pick(NOTES);
  return note === undefined ? {} : { note };
};
const at = (lat: number, lng: number) => ({ lat, lng, zone: zoneAt(lat, lng) });
/** As the feed says it, which has not known the zone of every place from the start. */
const fedAt = (r: Random, lat: number, lng: number) => (r.chance(0.3) ? { lat, lng } : at(lat, lng));
const stop = (r: Random): Stop => ({ name: r.pick(NAMES), ...namesFrom(r), kind: r.pick(KINDS), ...noteFrom(r), ...fedAt(r, r.pick(DEGREES), r.pick(DEGREES)) });

/** A correction as one was stored before a position was kept whole: each field by itself, where it differs. */
function inParts(source: Stop, pin: { lat: number; lng: number; zone: string | null }): Override | undefined {
  // Where the feed knew no zones yet, the app knew none either, and stored the pin alone.
  const parts = Object.fromEntries((['lat', 'lng', 'zone'] as const).flatMap((f) => (pin[f] === source[f] || source[f] === undefined ? [] : [[f, pin[f]]])));
  return Object.keys(parts).length > 0 ? parts : undefined;
}

// Millions of checks: `expect` takes a minute over them, these a few seconds.
function must(holds: boolean, what: string): void {
  if (!holds) throw new Error(what);
}
function mustEqual(actual: unknown, expected: unknown, what: string): void {
  if (!isDeepStrictEqual(actual, expected)) throw new Error(`${what}: ${JSON.stringify(actual)}, not ${JSON.stringify(expected)}`);
}

/** Frozen all the way down: a rule that wrote on what it was given would throw. */
function frozen<T>(x: T): T {
  if (x !== null && typeof x === 'object' && !Object.isFrozen(x)) Object.values(Object.freeze(x)).forEach(frozen);
  return x;
}

/** A place that is not the import's, under an id the feed uses too, for a place of its own or for one it dropped. */
const GUEST = 'e';

class Feeds {
  readonly listed = new Map<string, Stop>();
  /** Every place that left, as it was when it did. */
  readonly left = new Map<string, Stop>();
  readonly dropped = new Set<string>();

  constructor(private readonly r: Random) {
    for (const id of ['a', 'b', 'c']) this.listed.set(id, stop(r));
  }

  turn() {
    const { r, listed, left, dropped } = this;
    const id = r.pick(['a', 'b', 'c', 'd', GUEST]);
    const now = listed.get(id);
    if (now === undefined) {
      // New, or back after leaving, sometimes just as it left.
      const was = r.chance(0.5) ? left.get(id) : undefined;
      listed.set(id, was ?? stop(r));
      dropped.delete(id);
    } else if (r.chance(0.25)) {
      listed.delete(id);
      left.set(id, now);
      // Sometimes the feed is cut short, and does not say the place is leaving.
      if (r.chance(0.8)) dropped.add(id);
    } else if (r.chance(0.5)) {
      const { zone: _zone, ...rest } = now;
      listed.set(id, { ...rest, ...(r.chance(0.5) ? fedAt(r, r.pick(DEGREES), now.lng) : fedAt(r, r.pick(DEGREES), r.pick(DEGREES))) });
    } else if (r.chance(0.3)) {
      // It has no note any more, and says nothing else.
      const { note: _note, ...rest } = now;
      listed.set(id, rest);
    } else if (r.chance(0.3)) {
      // It says the zone now, of a place that is where it was.
      listed.set(id, { ...now, ...at(now.lat, now.lng) });
    } else {
      const { names: _names, note: _note, ...rest } = now;
      listed.set(id, { ...rest, name: r.pick(NAMES), ...namesFrom(r), kind: r.pick(KINDS), ...noteFrom(r) });
    }
  }

  say(): Feed<Place<Stop>> {
    return frozen({ places: [...this.listed].map(([id, values]) => ({ ...values, id })), retired: [...this.dropped, GUEST].filter((id) => !this.listed.has(id)) });
  }
}

const importOf = (feed: Feed<Place<Stop>>, rows: Row[], time: number) => planImport(feed, frozen(rows), { at: time, fields: FIELDS, ofPosition: OF_POSITION, maxDrop: 1 });

/** An import, and everything that must be true of one. */
function imported(feed: Feed<Place<Stop>>, rows: Row[], time: number): Row[] {
  const plan = importOf(feed, rows, time);
  const after = new Map(plan.after.map((row) => [row.place, row]));
  const listed = new Map(feed.places.map(({ id, ...values }) => [id, values as Stop]));

  for (const before of rows) {
    const { place } = before;
    const row = after.get(place);
    if (row === undefined) throw new Error(`${place} was deleted`);
    if (before.origin !== 'import') must(row === before, `${place} is not the import's, and was touched`);

    // Whatever the correction says reads as it did. Any part of a position is all of it.
    const correction: Override = before.override ?? {};
    const [was, is] = [readOf(before), readOf(row)];
    if (['lat', 'lng', 'zone'].some((f) => f in correction)) mustEqual(positionOf(is), positionOf(was), `${place} was corrected, and moved`);
    if ('name' in correction) mustEqual(is.name, was.name, `${place} lost its corrected name`);
    if ('kind' in correction) mustEqual(is.kind, was.kind, `${place} lost its corrected kind`);
    if ('note' in correction) mustEqual(is.note, was.note, `${place} lost its corrected note`);
    for (const l of LANGUAGES) if (correction.names?.[l] !== undefined) mustEqual(is.names?.[l], was.names?.[l], `${place} lost its corrected name in ${l}`);
    if (correction.retired !== undefined) mustEqual(isRetired(row), correction.retired, `${place}: whether it is in use is the admin's word`);

    // And whatever it does not say is the feed's.
    const said = before.origin === 'import' ? listed.get(place) : undefined;
    mustEqual(row.source, said ?? before.source, `${place} has another source than the feed's`);
    must((row.override === undefined) === (before.override === undefined), `${place} gained or lost a correction`);
    const leaves = before.origin === 'import' && !listed.has(place) && (before.gone !== undefined || feed.retired.includes(place));
    must((row.gone !== undefined) === leaves, `${place} is gone, or is not, against the feed`);
  }
  for (const id of listed.keys()) must(after.has(id), `${id} is in the feed, and was not added`);
  for (const row of plan.after) {
    const { lat, lng, zone } = readOf(row);
    must(zone === undefined || zone === null || zone === zoneAt(lat, lng), `${row.place} is in a zone its pin is not in`);
  }

  const { add, change, back, retire, after: settled } = importOf(feed, plan.after, time + 1);
  mustEqual({ add, change, back, retire, settled }, { add: [], change: [], back: [], retire: [], settled: plan.after }, 'the same feed changed something the second time');
  return plan.after;
}

/** An admin's correction as a form sends it, the whole place as it should read, and what must be true of one. */
function corrected(r: Random, row: Row): Row {
  const now = readOf(row);
  const { source } = row;
  // The app works out the zone of a pin a person moved. Of one they did not, it is the feed's.
  const pinAt = (lat: number, lng: number) => (lat === source.lat && lng === source.lng ? positionOf(source) : at(lat, lng));
  const pin = r.pick([
    () => pinAt(now.lat, now.lng),
    () => pinAt(r.pick(DEGREES), now.lng),
    () => pinAt(r.pick(DEGREES), r.pick(DEGREES)),
    // Set back to where the feed has it.
    () => positionOf(source),
  ])();
  const wanted = {
    name: r.chance(0.3) ? r.pick(NAMES) : now.name,
    // A name or a note is written, or taken away.
    names: r.chance(0.3) ? { ...now.names, [r.pick(LANGUAGES)]: r.pick([...NAMES, null]) } : now.names,
    kind: r.chance(0.3) ? r.pick(KINDS) : now.kind,
    note: r.chance(0.3) ? r.pick(['shade', 'quiet', null, null]) : now.note,
    ...pin,
    retired: r.chance(0.2) ? !isRetired(row) : isRetired(row),
  };
  const override = overrideOf(row, wanted, FIELDS, OF_POSITION);
  const { override: _was, ...rest } = row;
  const after: Row = frozen({ ...rest, ...(override && { override }) });

  const { id: _id, ...read } = readOf(after);
  // Nothing said and nothing there read alike, so an empty field of a form pins nothing.
  const said = ({ names, note, zone, ...rest }: Partial<Stop>) => ({ ...rest, note: note ?? null, zone: zone ?? null, names: Object.fromEntries(LANGUAGES.map((l) => [l, names?.[l] ?? null])) });
  mustEqual({ ...said(read), retired: isRetired(after) }, { ...said(wanted), retired: wanted.retired }, 'a place does not read as its admin wanted it');
  if (source.note && wanted.note === null) must(override?.note === null, 'a note taken away is not in the correction');
  // What a person took away stays away until a person says otherwise, whatever the feed has by now.
  if (row.override?.note === null && wanted.note === null) must(override?.note === null, 'a note taken away came back to the feed by itself');
  for (const l of LANGUAGES) if (row.override?.names?.[l] === null && wanted.names?.[l] === null) must(override?.names?.[l] === null, `a name taken away in ${l} came back to the feed by itself`);

  // Its history says how each side read, and names every field that reads otherwise now.
  const { from, to } = changeOf(row, after, FIELDS, OF_POSITION);
  for (const [side, state] of [[from, row], [to, after]] as const) {
    const reads = { ...readOf(state), retired: isRetired(state) };
    for (const f of [...FIELDS, 'retired'] as const) {
      if (f === 'names') for (const [l, name] of Object.entries(side.names ?? {})) mustEqual(name, reads.names?.[l as Language], `the history has another name in ${l}`);
      else if (side[f] !== undefined) mustEqual(side[f], reads[f] ?? null, `the history has another ${f}`);
    }
  }
  must('lat' in to === 'lng' in to && 'lat' in from === 'lng' in from, 'the history has half a position');
  for (const f of ['name', 'kind', 'note', 'lat', 'lng', 'zone'] as const) must(f in to || f in from || (now[f] ?? null) === (read[f] ?? null), `the history leaves out the ${f}`);
  must(changesNothing(changeOf(after, after, FIELDS, OF_POSITION)), 'the history has a change where there was none');
  return after;
}

describe(`${HISTORIES} random histories of corrections and imports`, () => {
  it('never undo a correction, never lose a place, and settle after one import', () => {
    const seen = { imports: 0, corrections: 0, pinned: 0, back: 0, backCorrected: 0, inParts: 0, emptied: 0, keptEmpty: 0, zoned: 0 };
    for (let seed = 1; seed <= HISTORIES; seed++) {
      try {
        const r = random(seed);
        const feeds = new Feeds(r);
        let rows = imported(feeds.say(), [], 0);
        rows = [...rows, { place: GUEST, origin: 'guest', source: stop(r) }];
        // One row in the shape corrections had before a position was kept whole.
        rows = rows.map((row) => {
          const override = row.place === 'a' ? inParts(row.source, at(r.pick(DEGREES), r.pick(DEGREES))) : undefined;
          if (override !== undefined && Object.keys(override).length < 3) seen.inParts += 1;
          return override === undefined ? row : { ...row, override };
        });

        for (let step = 1; step <= STEPS; step++) {
          if (r.chance(0.4)) {
            const { place, source, override } = r.pick(rows);
            rows = rows.map((row) => (row.place === place ? corrected(r, row) : row));
            // Saved again over a note that was taken away, and that the feed has dropped since.
            if (override?.note === null && !source.note) seen.keptEmpty += 1;
            seen.corrections += 1;
            continue;
          }
          feeds.turn();
          if (r.chance(0.4)) feeds.turn();
          const before = new Map(rows.map((row) => [row.place, row]));
          rows = imported(feeds.say(), rows, step);
          seen.imports += 1;
          for (const row of rows) {
            const was = before.get(row.place);
            if (was?.override?.lat !== undefined && row.source !== was.source) seen.pinned += 1;
            if (was?.override?.note === null && row.source !== was.source) seen.emptied += 1;
            // The feed learnt the zone of a place whose corrected pin had none.
            if (was?.override?.lat !== undefined && !was.override.zone && was.source.zone === undefined && row.source.zone) seen.zoned += 1;
            if (was?.gone !== undefined && row.gone === undefined) {
              seen.back += 1;
              if (was.override !== undefined) seen.backCorrected += 1;
            }
          }
        }
      } catch (error) {
        throw new Error(`history ${seed}: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
      }
    }
    // The histories did go through what they are here to try.
    expect(seen.imports).toBeGreaterThan(HISTORIES * 5);
    expect(seen.corrections).toBeGreaterThan(HISTORIES * 3);
    for (const times of [seen.pinned, seen.back, seen.backCorrected, seen.inParts]) expect(times).toBeGreaterThan(HISTORIES / 4);
    for (const times of [seen.emptied, seen.zoned]) expect(times).toBeGreaterThan(HISTORIES / 16);
    expect(seen.keptEmpty).toBeGreaterThan(HISTORIES / 50);
  });
});
