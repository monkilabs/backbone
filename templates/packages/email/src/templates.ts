import {
  type Brand,
  code as codeBox,
  defineBrand,
  email,
  heading,
  note,
  paragraph,
  type Part,
  rich,
} from '@monkilabs/email-kit';

/**
 * Email templates with locale support.
 *
 * --- Adding a new locale ---
 * 1. Extend SupportedLocale: export type SupportedLocale = 'en' | 'fr';
 * 2. Add the locale string to the `supported` array in normalizeLocale().
 * 3. Add a translation entry to each translation object below.
 * ---------------------------
 */

// Add your supported locales here, e.g.: 'en' | 'es' | 'fr'
export type SupportedLocale = 'en';

function normalizeLocale(locale: string): SupportedLocale {
  const supported: SupportedLocale[] = ['en'];
  // Add new locales to the array above when you extend SupportedLocale
  return supported.includes(locale as SupportedLocale) ? (locale as SupportedLocale) : 'en';
}

/** An email, ready for `sendEmail`. */
export type EmailContent = { subject: string; html: string; text: string };

const APP_NAME = '{{projectName}}';

/**
 * What every email has in common: the header and the footer. Colours, links in
 * the footer and more: the README of @monkilabs/email-kit.
 *
 * Without a logo the header is the app's name. Once there is one, put it in
 * the web app's `public/` and add `logo: { src: 'https://<your live site>/email-logo.png', width: 160 }`.
 * A PNG, since Gmail shows no SVG; one that reads on white and on near black,
 * since an email has one image for light and dark; and at the live site's
 * address on staging too, where a login may keep mail apps out.
 *
 * Made for each email, so that the footer has the year it is sent in.
 */
function brand(): Brand {
  return defineBrand({
    name: APP_NAME,
    footer: { lines: [`© ${new Date().getUTCFullYear()} ${APP_NAME}`] },
  });
}

/** A staging deployment writes to real inboxes, so its subjects say where they are from. */
function marked(subject: string): string {
  // SITE_URL on a Convex deployment, NEXT_PUBLIC_SITE_URL in the web app.
  const site = process.env.SITE_URL ?? process.env.NEXT_PUBLIC_SITE_URL ?? '';
  return /^https?:\/\/staging\./i.test(site) ? `[staging] ${subject}` : subject;
}

/**
 * The layout, light and dark, and the plain-text part. The kit escapes every
 * value: pass a name or a title as it is.
 */
function render(locale: SupportedLocale, subject: string, parts: Part[], preheader?: string): EmailContent {
  const { html, text } = email({ brand: brand(), lang: locale, subject, preheader, parts });
  return { subject: marked(subject), html, text };
}

type CodeEmailText = { subject: string; heading: string; body: string; codeLabel: string; expiry: string };

/**
 * An email with a code. Inbox previews and phone notifications show the start
 * of an email, which is the hidden preheader: so the code is in it.
 */
function codeEmail(t: CodeEmailText, code: string, locale: SupportedLocale): EmailContent {
  return render(
    locale,
    t.subject,
    [heading(t.heading), paragraph(t.body), codeBox(code), note(t.expiry)],
    `${t.codeLabel}: ${code}`,
  );
}

// Each code email's subject names the code, so an inbox list says what is
// inside before the email is opened.
const verificationCodeTranslations: Record<SupportedLocale, CodeEmailText> = {
  en: {
    subject: 'Your verification code',
    heading: 'Verify your email',
    body: 'Use the code below to complete your sign-up:',
    codeLabel: 'Your verification code',
    expiry: "This code expires in 15 minutes. If you didn't request this, ignore this email.",
  },
};

const passwordResetTranslations: Record<SupportedLocale, CodeEmailText> = {
  en: {
    subject: 'Your password reset code',
    heading: 'Reset your password',
    body: 'Use the code below to reset your password:',
    codeLabel: 'Your reset code',
    expiry: "This code expires in 15 minutes. If you didn't request this, ignore this email.",
  },
};

const welcomeTranslations: Record<
  SupportedLocale,
  { subject: string; heading: string; body: string }
> = {
  en: {
    subject: 'Welcome!',
    heading: 'Welcome, {name}!',
    body: 'Your account has been verified and is ready to use.',
  },
};

export function verificationCodeEmail(code: string, locale = 'en'): EmailContent {
  const lang = normalizeLocale(locale);
  return codeEmail(verificationCodeTranslations[lang], code, lang);
}

export function passwordResetEmail(code: string, locale = 'en'): EmailContent {
  const lang = normalizeLocale(locale);
  return codeEmail(passwordResetTranslations[lang], code, lang);
}

export function welcomeEmail(name: string, locale = 'en'): EmailContent {
  const lang = normalizeLocale(locale);
  const t = welcomeTranslations[lang];
  return render(lang, t.subject, [heading(rich(t.heading, { name })), paragraph(t.body)]);
}
