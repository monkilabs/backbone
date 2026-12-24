---
id: active-user
risk: critical
owner: backbone
depends_on: []
---

# Active user

## Purpose

Shut a person out the moment their account is blocked or deleted.

A session token says who somebody was when it was issued. It stays valid until it runs out, often for an hour, whatever happens to the account in the meantime. So a function on the server that needs a signed-in person looks at the account on every call, and lets the person in only while the account is active: it exists, it isn't blocked, and nobody has begun to delete it.

"Function" means anything on the server that a client can call: a query, an endpoint, a server action. "Shut" means blocked, being deleted or gone.

## Requirements

- ACTIVE-1  Every function works for a person whose account is active: the call doesn't fail, and its answer or what it changes isn't what a call without a session gets.
- ACTIVE-2  From the first call after an account is blocked, its session token gets from every function exactly what the same call without a session gets: the same answer, or the same error. It makes no difference whether the person called the function before, and it stays so however often they call.
- ACTIVE-3  The same holds from the moment somebody begins to delete the account, not only once the last of its data is gone.
- ACTIVE-4  The same holds when the account is gone and there is nothing left to look at.
- ACTIVE-5  A call with the token of a shut account changes nothing, and neither does a call without a session. Nothing is written, no data comes back for a deleted account, no job starts and no message goes out.
- ACTIVE-6  When the block is taken away, every function works again from the next call on. An account can be blocked and unblocked any number of times.
- ACTIVE-7  Taking the block away doesn't undo a deletion. An account that was blocked when somebody began to delete it stays shut after it is unblocked.
- ACTIVE-8  Blocking or deleting one account changes nothing for anybody else.
- ACTIVE-9  An account that is already stored as blocked, or as being deleted, is shut from the first call on, and a stored block can be taken away. So a new version keeps the accounts shut that the last one shut.

## Always true

- ACTIVE-A1  In whatever order an account is blocked, unblocked and deleted, a call with its token works exactly while the account is active, and gets what a call without a session gets at every other moment.

## Stored data

Two facts about every account: whether it is blocked, and whether its deletion has begun. They are two, because with one status field for both, taking the block away would open an account that is being deleted (ACTIVE-7).

The app names the fields, and keeps those names. A new name for the block lets every blocked person back in, and nobody notices. `addAccount` in the app's adapter holds the names, and ACTIVE-9 fails when the guard no longer reads them.

## Each app decides

- What a call without a session gets: an error, nothing, or an empty list. A shut account gets the same, so a client needs no second path, and the answer doesn't give the block away.
- Who can block an account, and whether that also ends its sessions. When it does, the person signs in again after the block is taken away.
- What the guard is, and how it makes sure that no function is without one. These tests see only the functions on the adapter's list, so the app has a test of its own that fails when a function reads the session token without the guard. With that test the list may be a selection. It still holds a function that reads, one that changes something, and one for every way the guard finds the account: a function without direct access to the database, for example, has to ask another one.
- Which functions a shut account may still call. There are two good reasons: a function tells the open pages that the account is blocked, so that they sign the person out, and a function lets the person finish a deletion that was interrupted. The app keeps them off the list, writes the reason next to each, and tests what they give away.

No role is an exception. The functions for administrators are functions like any other, and an administrator can be blocked.

## Not covered

- **Signing in.** The app refuses a new session, and a new token for an old session, to a shut account. It has its own tests for that.
- **Other keys to the account,** such as API keys and shared links. A call with one of them has no session.
- **An account that waits for something,** such as a confirmed email address. Such an account isn't blocked, and what it may do is up to the app.
- **A call that was already running** when the account was blocked, and a job that an earlier call started.
- **What is already on the person's screen.**

## Why

The other way is to take the tokens back: short-lived ones, or a list of revoked ones that every function asks. A short life only makes the gap smaller, and a list is one more thing to keep. The account is there already, and most functions read it anyway. The price is one read for each call.

Nothing remembers the verdict from one call to the next, not even for a minute: that minute is when a block matters most.
