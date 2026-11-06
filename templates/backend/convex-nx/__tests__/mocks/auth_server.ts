import { defineTable } from 'convex/server';
import { v } from 'convex/values';

export const getAuthUserId = jest.fn();
export const modifyAccountCredentials = jest.fn(async () => undefined);
export const createAccount = jest.fn();
export const retrieveAccount = jest.fn();
export const getAuthSessionId = jest.fn(async () => null);
export const invalidateSessions = jest.fn(async () => undefined);
export const convexAuth = jest.fn(() => ({ auth: {}, signIn: {}, signOut: {}, store: {} }));

/**
 * The auth library's own tables, as @convex-dev/auth 0.0.80 defines them
 * (`dist/server/implementation/types.js`; unchanged through 0.0.96). The real
 * module is ESM-only, so this CommonJS Jest cannot load it, and schema.ts
 * spreads whatever this exports. With `{}` here, the shared fake backend
 * (`../fakeConvex.ts`) would refuse every function that touches sessions or
 * accounts for naming a table that is not in schema.ts. `users` is here too,
 * as in the library; schema.ts replaces it if it defines its own.
 */
export const authTables = {
  users: defineTable({
    name: v.optional(v.string()),
    image: v.optional(v.string()),
    email: v.optional(v.string()),
    emailVerificationTime: v.optional(v.number()),
    phone: v.optional(v.string()),
    phoneVerificationTime: v.optional(v.number()),
    isAnonymous: v.optional(v.boolean()),
  })
    .index('email', ['email'])
    .index('phone', ['phone']),
  authSessions: defineTable({
    userId: v.id('users'),
    expirationTime: v.number(),
  }).index('userId', ['userId']),
  authAccounts: defineTable({
    userId: v.id('users'),
    provider: v.string(),
    providerAccountId: v.string(),
    secret: v.optional(v.string()),
    emailVerified: v.optional(v.string()),
    phoneVerified: v.optional(v.string()),
  })
    .index('userIdAndProvider', ['userId', 'provider'])
    .index('providerAndAccountId', ['provider', 'providerAccountId']),
  authRefreshTokens: defineTable({
    sessionId: v.id('authSessions'),
    expirationTime: v.number(),
    firstUsedTime: v.optional(v.number()),
    parentRefreshTokenId: v.optional(v.id('authRefreshTokens')),
  })
    .index('sessionId', ['sessionId'])
    .index('sessionIdAndParentRefreshTokenId', ['sessionId', 'parentRefreshTokenId']),
  authVerificationCodes: defineTable({
    accountId: v.id('authAccounts'),
    provider: v.string(),
    code: v.string(),
    expirationTime: v.number(),
    verifier: v.optional(v.string()),
    emailVerified: v.optional(v.string()),
    phoneVerified: v.optional(v.string()),
  })
    .index('accountId', ['accountId'])
    .index('code', ['code']),
  authVerifiers: defineTable({
    sessionId: v.optional(v.id('authSessions')),
    signature: v.optional(v.string()),
  }).index('signature', ['signature']),
  authRateLimits: defineTable({
    identifier: v.string(),
    lastAttemptTime: v.number(),
    attemptsLeft: v.number(),
  }).index('identifier', ['identifier']),
};
