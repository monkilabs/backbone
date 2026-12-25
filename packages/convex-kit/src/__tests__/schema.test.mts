import { defineSchema, defineTable } from 'convex/server';
import { v } from 'convex/values';
import { describe, expect, it } from 'vitest';
import { idsIn, tableListProblems, tablesHoldingIdOf } from '../schema.js';

const file = v.id('_storage');
const schema = defineSchema({
  users: defineTable({ name: v.string(), photo: v.optional(file) }),
  stories: defineTable({ userId: v.id('users'), pages: v.array(v.object({ picture: v.union(file, v.null()) })) }),
  jobs: defineTable({ userId: v.optional(v.id('users')), result: v.any() }),
  albums: defineTable({ files: v.record(file, v.string()) }),
  covers: defineTable({ files: v.record(v.string(), file) }),
  events: defineTable(v.union(v.object({ type: v.literal('in') }), v.object({ type: v.literal('out'), by: v.id('users') }))),
  plans: defineTable({ price: v.number(), stories: v.optional(v.id('stories')) }),
});

describe('tablesHoldingIdOf', () => {
  it('finds an id at any depth, and what can hold anything', () => {
    expect(tablesHoldingIdOf(schema, '_storage')).toEqual(['users', 'stories', 'jobs', 'albums', 'covers']);
    expect(tablesHoldingIdOf(schema, 'users')).toEqual(['stories', 'jobs', 'events']);
    expect(tablesHoldingIdOf(schema, 'plans')).toEqual(['jobs']);
  });
});

describe('idsIn', () => {
  const normalize = (text: string) => (text.startsWith('f') ? text : null);

  it('finds them in every corner of a document, once each', () => {
    const document = { _id: 'x', a: 'f1', list: ['f2', ['f3', 7, null, true, 1n]], record: { f4: 'x', g: { h: 'f1' } }, bytes: new ArrayBuffer(8), none: undefined };
    expect([...idsIn(document, normalize)].sort()).toEqual(['f1', 'f2', 'f3', 'f4']);
    expect([...idsIn('f1', normalize)]).toEqual(['f1']);
    expect([...idsIn(null, normalize)]).toEqual([]);
  });

  it('does not look at text longer than an id can be', () => {
    const asked: number[] = [];
    idsIn(['f'.repeat(128), 'f'.repeat(129)], (text) => (asked.push(text.length), null));
    expect(asked).toEqual([128]);
  });
});

describe('tableListProblems', () => {
  const lists = {
    exported: ['users', 'stories', 'albums', 'covers'],
    leftOut: { jobs: 'What our own tools did.', events: 'A security log.' },
    notPersonal: { plans: 'The price list.' },
  };

  it('has none when every table is in one list', () => {
    expect(tableListProblems(schema, lists)).toEqual([]);
    expect(tableListProblems(schema, lists, { personal: ['exported', 'leftOut'] })).toEqual([]);
  });

  it('names a table nobody decided about, one in two lists, one that is gone, and one without a reason', () => {
    const { users: _gone, ...tables } = schema.tables;
    const wrong = { exported: ['users', 'stories', 'albums'], leftOut: { jobs: ' ', events: 'A log.', stories: 'x' }, notPersonal: { plans: 'Prices.' } };
    expect(tableListProblems({ tables }, wrong)).toEqual([
      '"stories" is in exported and leftOut',
      '"covers" is in no list',
      '"users" is in exported, and not in the schema',
      '"jobs" is in leftOut without a reason',
    ]);
  });

  it('names a table that points at a person and is listed as not about one', () => {
    const { events, ...leftOut } = lists.leftOut;
    const wrong = { ...lists, leftOut, notPersonal: { ...lists.notPersonal, events } };
    expect(tableListProblems(schema, wrong)).toEqual([]);
    expect(tableListProblems(schema, wrong, { personal: ['exported', 'leftOut'] })).toEqual(['"events" can hold an id of "users", and is in notPersonal']);
  });
});
