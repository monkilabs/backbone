import { cronJobs } from 'convex/server';
import { internal } from './_generated/api';

const crons = cronJobs();

// Sign-in language rows are read by the OTP send within seconds; this clears
// the ones abandoned sign-ins leave, each holding an email address.
crons.interval('sweepStaleEmailLocales', { hours: 1 }, internal.emailLocale.sweepStaleLocales);

// Rate-limit counters reset on their next use anyway; this deletes the stale
// ones, many of which name an email address.
crons.interval('sweepExpiredRateLimits', { hours: 1 }, internal.rateLimit.sweepExpiredAttempts);

export default crons;
