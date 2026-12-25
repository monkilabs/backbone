import { defineSchema, defineTable, type ActionBuilder, type DataModelFromSchemaDefinition, type HttpActionBuilder, type MutationBuilder, type QueryBuilder } from 'convex/server';
import { v } from 'convex/values';
import { vi } from 'vitest';
import { createFakeConvex } from '../testing/index.js';
import * as server from '../testing/server.js';

// The app the tests are written against: its schema, its generated builders with
// the types Convex gives them, its auth mocks, and its `fakeConvex`.

export const schema = defineSchema({
  users: defineTable({ name: v.optional(v.string()) }),
  orders: defineTable({ userId: v.id('users'), cents: v.number(), createdAt: v.number(), note: v.optional(v.object({ text: v.optional(v.string()) })) }).index('by_user_date', ['userId', 'createdAt']),
  plans: defineTable({ userId: v.id('users'), plan: v.union(v.literal('free'), v.literal('paid')), createdAt: v.number() }).index('by_user', ['userId']),
  counters: defineTable({ name: v.string(), start: v.number(), count: v.number() }).index('by_name', ['name']).index('by_start', ['start']),
  anything: defineTable(v.any()).index('by_value', ['value']),
  authSessions: defineTable({ userId: v.id('users'), expirationTime: v.number() }).index('userId', ['userId']),
  authRefreshTokens: defineTable({ sessionId: v.id('authSessions'), expirationTime: v.number() }).index('sessionId', ['sessionId']),
});

type DataModel = DataModelFromSchemaDefinition<typeof schema>;

export const query = server.query as unknown as QueryBuilder<DataModel, 'public'>;
export const internalQuery = server.internalQuery as unknown as QueryBuilder<DataModel, 'internal'>;
export const mutation = server.mutation as unknown as MutationBuilder<DataModel, 'public'>;
export const internalMutation = server.internalMutation as unknown as MutationBuilder<DataModel, 'internal'>;
export const action = server.action as unknown as ActionBuilder<DataModel, 'public'>;
export const internalAction = server.internalAction as unknown as ActionBuilder<DataModel, 'internal'>;
export const httpAction = server.httpAction as unknown as HttpActionBuilder;

export const auth = { getAuthUserId: vi.fn(), getAuthSessionId: vi.fn(), invalidateSessions: vi.fn() };

export const fakeConvex = createFakeConvex({ schema, auth });
