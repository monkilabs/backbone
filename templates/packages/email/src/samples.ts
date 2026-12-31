import { type EmailContent, passwordResetEmail, verificationCodeEmail, welcomeEmail } from './templates';

/**
 * Every email, filled with made-up values: what `npm run emails:preview`
 * shows and the tests read. Add a new email here.
 */
export const SAMPLES: Record<string, (locale: string) => EmailContent> = {
  verification: (locale) => verificationCodeEmail('24681357', locale),
  'password reset': (locale) => passwordResetEmail('24681357', locale),
  welcome: (locale) => welcomeEmail('Ada', locale),
};
