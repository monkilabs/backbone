import { cronJobs } from 'convex/server';
import { internal } from './_generated/api';

const crons = cronJobs();

// Sign-in language rows are read by the OTP send within seconds; this clears
// the ones abandoned sign-ins leave, each holding an email address.
crons.interval('sweepStaleEmailLocales', { hours: 1 }, internal.emailLocale.sweepStaleLocales);

export default crons;
