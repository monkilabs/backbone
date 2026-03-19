import { Resend } from 'resend';

// Initialised lazily; throws at call-time (not import-time) if env var is missing.
export const resend = new Resend(process.env['RESEND_API_KEY']);
