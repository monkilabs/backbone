---
id: rate-limit
risk: critical
owner: backbone
depends_on: []
---

# Rate limit

## Purpose

Keep one person, address or API key from doing something too often: guessing a code, asking for another email, starting a paid job.

A limit is a number of attempts (`max`) in a length of time (the window). Every key has a counter of its own, and always the same limit.

## Requirements

- RATE-1  When a key has been allowed `max` attempts in its open window, every further attempt in that window is refused.
- RATE-2  A window opens with the first allowed attempt and ends one window length later. One millisecond before the end an attempt over the limit is still refused. At the end it is allowed. The next window opens with the next allowed attempt, however long after the end that comes.
- RATE-3  A refused attempt costs the key nothing: the window ends when it would have ended without it, and the next window has all its attempts.
- RATE-4  Attempts by one key never count against another. Two keys are the same only when every character is: `ann` isn't `Ann`, and isn't `anna`.
- RATE-5  When the next attempt would be refused, the wait is the time left until the window ends, exact to the millisecond. When it would be allowed, the wait is 0. Asking for the wait isn't an attempt, and stores nothing.
- RATE-6  A limit works with any window from one second to the longest window the limiter takes, both included.
- RATE-7  When the window is even one millisecond longer than that, an attempt fails with an error and stores nothing. It is neither allowed nor refused. Which error is up to the app.
- RATE-8  The clean-up deletes every counter whose window opened longer ago than the longest window the limiter takes, however many there are (the tests use 2,000). A counter exactly that old may stay until the next clean-up, and one whose window has ended may go sooner.
- RATE-9  The clean-up never deletes a counter whose window is still open, so it never gives a key new attempts.
- RATE-10  A key never has more than one counter.
- RATE-11  A counter that is already in the store counts from the first attempt on, so a new version carries on where the last one stopped: a key with `max` attempts or more in an open window is refused, and its wait is the time left.

## Always true

- RATE-A1  For any series of attempts by any keys, with clean-ups between any two of them, the limiter gives the verdicts these requirements give when each is worked out by hand: no window has more than `max` allowed attempts, and no attempt is refused while its window has room.

## Stored data

One counter for each key: the key, when its window opened in milliseconds since 1970, and how many attempts were counted in it. Nothing else.

The app names the table and its fields, and keeps those names. A new name starts every counter again from zero, so for one window everybody gets their attempts twice. `store` in the app's adapter holds the names, and RATE-11 fails when the limiter no longer reads them.

A key can hold an email address or an account's ID. That is why RATE-8 exists.

## Each app decides

- The limits themselves, and what the refused person sees.
- The longest window it takes. Counters can live that long, so a longer one keeps addresses longer.
- How often the clean-up runs: at least once a day. The app has a test of its own that it is scheduled.

## Not covered

- **Whether an attempt still counts when the action it guards then fails.** A database that undoes a failed transaction undoes the count with it, so a wrong guess would never count. The unit that calls the limiter has a requirement for that, with its own test.
- **Things that happen at the same moment:** two attempts by one key, or an attempt in the middle of a clean-up. The limiter relies on the database to run them one after the other.
- **Deleting an account.** The app deletes the counters that name the person.
- **A counter whose window opened in the future,** as when two servers' clocks differ.
- **A key used with more than one limit,** and a `max` or a window outside the contract.
- **The wait for a window that is too long** (RATE-7).

## Why

A fixed window needs one small record for each key, and one read and one write for each attempt. The price is that up to twice `max` attempts can pass around the moment one window ends and the next one opens. A sliding window would close that gap, and would need a record for every attempt.
