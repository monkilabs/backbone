import type { Store } from './store.js';

export type Identity = { subject: string; tokenIdentifier: string; issuer: string } | null;
type AuthContext = { auth: { getUserIdentity(): Promise<Identity> } };

/** @convex-dev/auth writes the user's id and the session's into the token's subject, with this between them. */
const DIVIDER = '|';

export const identityOf = (userId: string | null, sessionId = 'session'): Identity =>
  userId === null ? null : { subject: `${userId}${DIVIDER}${sessionId}`, tokenIdentifier: `test|${userId}`, issuer: 'test' };

/**
 * The app's mocks of `@convex-dev/auth/server`, as its suites import them. The
 * library ships ES modules only, so a CommonJS Jest cannot load the real ones.
 */
export type AuthMocks = { getAuthUserId?: unknown; getAuthSessionId?: unknown; invalidateSessions?: unknown };

type Mock = { mockImplementation(implementation: (...args: never[]) => unknown): unknown };
const isMock = (value: unknown): value is Mock => typeof (value as Mock | null | undefined)?.mockImplementation === 'function';

/** Gives the app's auth mocks what the library does, over this backend's rows and the identity each call runs as. */
export function bindAuth(mocks: AuthMocks, store: Store): void {
  const subjectPart = (part: 0 | 1) => async (ctx: AuthContext) => {
    const identity = await ctx.auth.getUserIdentity();
    return identity === null ? null : (identity.subject.split(DIVIDER)[part] ?? null);
  };
  if (mocks.getAuthUserId !== undefined && !isMock(mocks.getAuthUserId)) {
    throw new Error('fakeConvex: auth.getAuthUserId must be a mock function (jest.fn() or vi.fn()); leave it out when the suite brings an implementation of its own');
  }
  // A suite that mocks the library with a factory of its own may lack the other two.
  if (isMock(mocks.getAuthUserId)) mocks.getAuthUserId.mockImplementation(subjectPart(0));
  if (isMock(mocks.getAuthSessionId)) mocks.getAuthSessionId.mockImplementation(subjectPart(1));
  if (isMock(mocks.invalidateSessions)) {
    // As the library's `invalidateSessionsImpl`: every session of the user but the ones to keep goes, with its refresh tokens.
    mocks.invalidateSessions.mockImplementation(async (_ctx: unknown, { userId, except = [] }: { userId: string; except?: string[] }) => {
      const ended = new Set(store.removeWhere('authSessions', (row) => row['userId'] === userId && !except.includes(row._id)));
      store.removeWhere('authRefreshTokens', (row) => ended.has(row['sessionId'] as string));
    });
  }
}
