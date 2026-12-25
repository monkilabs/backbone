# @monkilabs/places

One model of a place, for apps that import places from a feed and let a person
correct them. What the feed says and what the person corrected are kept apart on
one record, so the next import never undoes a correction.

```bash
npm install @monkilabs/places
```

```ts
import { IMPORTED, overrideOf, placeOf, type PlaceRecord, type PlaceValues } from '@monkilabs/places';

/** What this app keeps of a place, beside its name and position. */
interface Cafe extends PlaceValues {
  seats?: number;
}

/** What an admin of this app may correct. */
const FIELDS = ['name', 'names', 'seats', 'lat', 'lng'] as const;
type Field = (typeof FIELDS)[number];

const row: PlaceRecord<Cafe, Field> = {
  place: 'cafe-1',
  origin: IMPORTED,
  source: { name: 'Cafe Alder', lat: 10.5, lng: 20.5, seats: 12 },
};

// An admin says it has 14 seats. Only what differs from the feed is kept.
const wanted = { name: 'Cafe Alder', lat: 10.5, lng: 20.5, seats: 14, retired: false };
const override = overrideOf(row.source, wanted, false, FIELDS); // { seats: 14 }

placeOf({ ...row, override }); // { id: 'cafe-1', name: 'Cafe Alder', lat: 10.5, lng: 20.5, seats: 14 }
```

It has no dependency and calls nothing but the language itself, so it runs in
Node, in a browser and in a database's own JavaScript runtime. It never reads a
clock, a file or the network. `import` and `require` both load it.

## The record

A `PlaceRecord` is a place as it is stored:

| Field | What it holds | Who writes it |
|-------|---------------|---------------|
| `place` | The id. Given once, never changed | Whoever adds the place |
| `origin` | `import` for a place from the feed. Any other word is yours, and the import leaves that place alone | Whoever adds the place |
| `source` | What the feed says. For a place a person proposed, what its approval took | The import |
| `override` | The correction: only the fields an admin changed, and `retired` | An admin |
| `gone` | When the import found that it had left the feed | The import |

`placeOf(row)` is the place your app shows: the source with the correction on
top. `isRetired(row)` says whether it is out of use. A place is never deleted,
because what people did there names it: visits, reviews, photos. The feed can drop
one, an admin can retire one or keep one that the feed dropped, and the admin's
word wins.

`PlaceValues` is what every place has: `name`, `names`, `lat` and `lng`. The rest
is your app's. Extend it, as `Cafe` does above. Columns that are not about the
place itself, such as a city or a sequence number, go beside the record.

### Names

`name` is what the place is called where it stands. `names` has it in a language,
where it has a name in that language. Show `names[language] ?? name`.

Each language is corrected by itself: an admin who fixes the English name leaves
the Polish one to the feed.

The languages are Czech, English and Polish (`LANGUAGES`). An app stores and shows
exactly these, and its own schema lists them. Adding one here would break the type
check that keeps the two alike, so it takes a new major version.

### Position

A corrected position is kept whole. An admin who moves a pin north has said where
the place is, so the longitude is kept as well. Otherwise the feed could move it
later, and the pin would stand where neither of them put it.

The same goes for what your app works out from the position, such as a district.
Name those fields as `ofPosition` wherever a function takes it, and they are
corrected together with the pin.

## The import

`planImport` works out what a feed would do to everything stored, and writes
nothing:

```ts
import { planImport } from '@monkilabs/places';

const plan = planImport({ places, retired }, rows, { at: Date.now(), fields: FIELDS });
if (plan.problems.length > 0) throw new Error(JSON.stringify(plan.problems));
```

`places` are the feed's places as they are now, and `retired` the ids of those it
has dropped. The plan lists what to `add`, `change` and `retire`, and in `after`
every row as it will be.

- **A place is matched by its id**, never by its name or position.
- **A correction stays.** Where the feed changed a field that an admin corrected,
  the place still reads as corrected. The plan has a `hidden` note about it,
  because the feed may be right by now.
- **A place leaves when the feed says so.** One that is only missing stays, with an
  `unlisted` note: the feed may be old, or cut short. If your feed has no list of
  what it dropped, pass the ids of your imported places that are not in it, and
  `maxDrop` is what catches a short one.
- **A place that comes back** has its correction as it was.
- **An import that takes out too much is refused.** Above `maxDrop`, 10 percent of
  the places in use, the plan has a `drop` problem. That looks like a feed that
  failed to load.
- **The import touches only its own places.** An id that belongs to a place of
  another origin is a `taken` problem.
- **The same feed twice changes nothing.**

Notes and problems are data. The words are your app's.

When the write runs in many small transactions, a row may have changed since the
plan was made. So decide again for each row, by the same rules:

| `upsertOf(row, source)` | Write |
|-------------------------|-------|
| `add` | A new row: `place`, `origin: IMPORTED` and `source` |
| `change` | The new `source`, no `gone`, and `wholePosition(row, ofPosition)` as the `override` |
| `same` | Nothing |
| `taken` | Nothing, and stop: the row is not the import's |

For a place the feed dropped, set `gone` if `canLeave(row)`.

`change` sets the override too because an older row may hold half a position.
`wholePosition` fills in the rest from the source it was made on, before the new
source replaces it. Every other correction comes back as it was.

## Corrections and their history

| Function | What it answers |
|----------|-----------------|
| `overrideOf(source, wanted, gone, fields, ofPosition)` | The correction that makes a place read as `wanted`. A field set back to what the feed says is the feed's again |
| `changeOf(before, after, fields, ofPosition)` | What one change did, as `{ from, to }`, for the place's history |
| `changesNothing(change)` | Whether there is nothing to write |
| `hiddenChanges(row, source, fields, ofPosition)` | The corrected fields that the feed has since changed |
| `sourceHash(source)` | A fingerprint of the source, the same whatever order its keys are in |

A correction can replace a value, not remove one: `undefined` means "not
corrected". A field that an admin must be able to empty needs a value that says
so, such as `[]` for a list.

## Opening hours, photos, credits and proposals

These are types. An app that has the data puts them among its place's values, and
an app that does not leaves them out.

**`OpeningHours`** has a list of stretches for each day:

```ts
import type { OpeningHours } from '@monkilabs/places';

const hours: OpeningHours = {
  days: {
    monday: [], // closed
    tuesday: [{ open: '11:00', close: '14:00' }, { open: '17:00', close: '22:00' }],
    friday: [{ open: '18:00', close: '02:00' }], // until two on Saturday morning
    saturday: [{ open: '00:00', close: '24:00' }], // all day
  }, // no other day: nobody knows
  timezone: 'Atlantic/Azores',
};
```

A missing day is unknown, not closed. Without `timezone` you can show the hours but
not say whether the place is open now: the server's clock is not the place's.

**`Photo`** has to say its `credit`: who made it and under what licence. Where
nobody wrote that down it is `null`, which is a question to answer and not a
permission.

**`Credit`** is what a source is owed, be it of places or of one photo, and
**`Credits`** is a list of them by id.

**`PlaceProposal`** is a place that somebody suggested, with the verdict on it. The
id it was proposed under becomes the place's id, so a photo or a visit made while
it waited still finds it. An app that asks for an address, and may not find it on
the map, uses `PlaceProposal<Partial<Position>>`.

## Check a row where it enters your app

This package checks no data. Every store has its own way to do it, and a second
one here would drift from it. So check at the edge and hold your check to these
types.

**A database with validators in its schema** (Convex and the like). Write the
validator beside the schema, and let the type checker compare the two:

```ts
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
const alike: Same<Infer<typeof storedPlace>, PlaceRecord<Cafe, Field>> = true;
```

A field added on one side only then fails the type check. A Zod schema is held the
same way, with `z.infer`.

**A store that accepts any document** (a CMS, a JSON file). Read each document
through one function that returns a record, or `null` for one that cannot be a
place. `isPosition` is the check every such function needs: both coordinates are
finite numbers and in range. It accepts `0, 0`, which is a real point in the sea.
Refuse it yourself if your feed writes that for "unknown".

## Move an app to it

### An app that carries these rules as a folder

1. Install the package, and import from `@monkilabs/places` wherever the folder
   was imported.
2. Delete the folder and its tests. They are in this package now.
3. Keep what is yours: the kinds of places, the list of fields an admin may
   correct, the words for notes and problems, the validators.
4. Run the type check and the tests.

The stored data stays as it is. `sourceHash` answers what it did before, which a
test here pins, so the first import after the move finds nothing changed.

### An app whose places are documents in a CMS

Start with reading. Write one function from a document to a record, and let the
pages read places through it:

```ts
import { IMPORTED, WEEKDAYS, isPosition, type OpeningHours, type Photo, type PlaceRecord, type PlaceValues } from '@monkilabs/places';

interface Venue extends PlaceValues {
  slug: string;
  openingHours?: OpeningHours;
  photos: Photo[];
}

function recordOf(doc: VenueDocument): PlaceRecord<Venue> | null {
  const at = doc.location?.geopoint;
  if (!isPosition(at)) return null; // no pin, so no place: list these for somebody to fix
  return {
    place: doc._id,
    origin: IMPORTED,
    source: {
      name: doc.name,
      slug: doc.slug.current,
      lat: at.lat,
      lng: at.lng,
      ...(doc.openingHours && { openingHours: hoursOf(doc.openingHours) }),
      photos: (doc.images ?? []).map(({ _key, url }) => ({ id: _key, url, credit: null })),
    },
    ...(doc.hidden && { override: { retired: true } }),
  };
}

const CLOCK = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Hours stored as a row for each day, with flags for a closed day and a whole one. */
function hoursOf({ regular = [], timezone, notes }: VenueHours): OpeningHours {
  const days: OpeningHours['days'] = {};
  for (const { day, isClosed, is24Hours, slots = [] } of regular) {
    if (!WEEKDAYS.includes(day)) continue;
    const read = slots.filter((s) => CLOCK.test(s.open) && CLOCK.test(s.close));
    if (isClosed) days[day] = [];
    else if (is24Hours) days[day] = [{ open: '00:00', close: '24:00' }];
    else if (read.length > 0) days[day] = read.map(({ open, close }) => ({ open, close }));
  }
  return { days, ...(timezone && { timezone }), ...(notes && { notes }) };
}
```

Then, before an import writes through these rules, store what the feed said and
what a person corrected apart. A document with one value for each field cannot tell
the two from each other, so nothing can protect the correction:

1. Give the document a `source` that only the import writes, and an `override` that
   only the editor writes. The fields the pages read are what `placeOf` answers.
2. Fill them once. Take today's values as the `source`, and as the `override`
   whatever you know a person changed. What you cannot tell stays in the `source`,
   and the next import may change it. Read that plan's `change` list before you
   write it.
3. Where the import deletes documents, mark them `gone` instead.
4. Give an approved proposal's place the proposal's id.

## Work on it

`src/__tests__/histories.test.mts` runs the rules through 4,000 random histories of
imports, corrections and removals. When one fails, it names the seed.

[packages/README.md](https://github.com/monkilabs/backbone/blob/main/packages/README.md)
says how the package is checked and released.
