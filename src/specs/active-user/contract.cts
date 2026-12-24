/** How an account is stored when a case starts with it. */
export type StoredAs = 'active' | 'blocked' | 'being deleted';

/**
 * The functions of an app that need a signed-in person, as the shared tests see
 * them. The app writes this adapter around its own code; it adds no behaviour of
 * its own.
 *
 * `person` is always what `addAccount` gave back. Every person has a session token
 * that was issued before anything happened to the account, and it never runs out
 * during a test.
 */
export interface SignedInFunctions {
  /** The name of every function that needs a signed-in person. At least one only reads, and at least one changes something. */
  readonly names: readonly string[];

  /**
   * Puts an account straight into the store, without the app's own sign-up or
   * block: the tables and the fields as the app's last release wrote them. It has
   * the role and the data it takes to call every function on the list. The tests
   * add a few accounts for every function. An app that deletes an account in one
   * step never stores one as being deleted; there, add an account and delete it.
   */
  addAccount(storedAs: StoredAs): Promise<string>;

  /**
   * Calls the function `name` with the session token of `person`. Where it takes
   * the ID of something, that is something of theirs, also after it was deleted.
   * Resolves to the answer, or rejects with the error, as the client gets it.
   * Leave out what differs from call to call, such as a request ID.
   */
  call(name: string, person: string): Promise<unknown>;

  /** The same call with the same arguments, but without a session. */
  callSignedOut(name: string, person: string): Promise<unknown>;

  /** Blocks the account, the way the app does. An app that can't do that yet writes what its guard reads. */
  block(person: string): Promise<void>;

  /**
   * Takes the block away. When the app ends the sessions of a blocked account, this
   * also signs the person in again. `block` and `unblock` may fail once the deletion
   * has begun, and the tests go on.
   */
  unblock(person: string): Promise<void>;

  /** Takes the first step of deleting the account, as if the rest were still to come. In an app that has only one step, that deletes it. */
  beginDeletion(person: string): Promise<void>;

  /** Takes all the steps that are left, until the account is gone. */
  finishDeletion(person: string): Promise<void>;

  /**
   * Everything the app keeps, in the same order each time: the rows of all tables,
   * the jobs that wait, and the messages that went out. The tests only compare it
   * with an earlier one.
   */
  stored(): Promise<unknown>;
}
