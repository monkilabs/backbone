/** The days of the week, Monday first. */
export const WEEKDAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'] as const;

export type Weekday = (typeof WEEKDAYS)[number];

/**
 * A stretch of being open, by the clock on the place's wall: 24-hour `HH:MM`.
 * It belongs to the day it opens on. A close earlier than its opening is on the
 * next day: `18:00` to `02:00`.
 *
 * Everything has one way to be written, so that the same hours from a feed and
 * from a person are the same value, and no correction:
 *
 * - Midnight at the end is `24:00`, never `00:00`. At the start it is `00:00`.
 * - A whole day is `00:00` to `24:00`.
 * - A stretch never closes at the time it opens. Where a store has that, also
 *   `00:00` to `00:00`, it does not say whether it means the whole day or no time
 *   at all, so it is left out.
 */
export interface OpenStretch {
  open: string;
  close: string;
}

/** The hours a place keeps in an ordinary week. */
export interface OpeningHours {
  /**
   * Each day's stretches, in order: two where it closes for lunch. An empty
   * list is a day it is closed. A day left out is one nobody knows the hours of,
   * which is not the same: a page must not call it closed.
   */
  days: Partial<Record<Weekday, OpenStretch[]>>;
  /**
   * The IANA name of the zone that clock is in. Left out where nobody recorded
   * it: the hours can still be shown, but whether it is open now cannot be told,
   * least of all from the clock of the server that asks.
   */
  timezone?: string;
  /** What the hours do not say, for a reader: `The kitchen closes at 21:00`. */
  notes?: string;
}
