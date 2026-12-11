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

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#x27;');
}

function normalizeLocale(locale: string): SupportedLocale {
  const supported: SupportedLocale[] = ['en'];
  // Add new locales to the array above when you extend SupportedLocale
  return supported.includes(locale as SupportedLocale) ? (locale as SupportedLocale) : 'en';
}

/**
 * Hidden text placed before everything else in the body. Inbox previews and
 * phone notifications show it as the email's first line, so a code email
 * shows its code there instead of its heading.
 */
function preheader(text: string): string {
  return `<div style="display: none; max-height: 0; overflow: hidden; mso-hide: all;">${escapeHtml(text)}</div>`;
}

type CodeEmailText = { heading: string; body: string; codeLabel: string; expiry: string };

/** The code sentence a code email opens with, in the preheader and the plain text. */
function codeLine(t: CodeEmailText, code: string): string {
  return `${t.codeLabel}: ${code}`;
}

/**
 * The plain-text part of a code email. It opens with the code, as the
 * preheader does: without it Resend derives the text from the HTML, which
 * puts the code below the heading and the body.
 */
function codeEmailText(t: CodeEmailText, code: string): string {
  return [codeLine(t, code), t.expiry, '', t.heading, t.body].join('\n');
}

// Each code email's subject names the code, so an inbox list says what is
// inside before the email is opened.
const verificationCodeTranslations: Record<SupportedLocale, CodeEmailText & { subject: string }> = {
  en: {
    subject: 'Your verification code',
    heading: 'Verify your email',
    body: 'Use the code below to complete your sign-up:',
    codeLabel: 'Your verification code',
    expiry: "This code expires in 15 minutes. If you didn't request this, ignore this email.",
  },
};

const passwordResetTranslations: Record<SupportedLocale, CodeEmailText & { subject: string }> = {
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

export function verificationCodeEmail(
  code: string,
  locale = 'en',
): { subject: string; html: string; text: string } {
  const t = verificationCodeTranslations[normalizeLocale(locale)];
  return {
    subject: t.subject,
    html: `<!DOCTYPE html>
<html lang="${normalizeLocale(locale)}">
<head><meta charset="utf-8" /></head>
<body style="font-family: sans-serif; max-width: 480px; margin: 0 auto; padding: 24px;">
  ${preheader(codeLine(t, code))}
  <h2 style="margin: 0 0 16px;">${t.heading}</h2>
  <p>${t.body}</p>
  <p style="font-size: 32px; font-weight: bold; letter-spacing: 4px; padding: 16px 0;">${code}</p>
  <p style="color: #666; font-size: 14px;">${t.expiry}</p>
</body>
</html>`,
    text: codeEmailText(t, code),
  };
}

export function passwordResetEmail(
  code: string,
  locale = 'en',
): { subject: string; html: string; text: string } {
  const t = passwordResetTranslations[normalizeLocale(locale)];
  return {
    subject: t.subject,
    html: `<!DOCTYPE html>
<html lang="${normalizeLocale(locale)}">
<head><meta charset="utf-8" /></head>
<body style="font-family: sans-serif; max-width: 480px; margin: 0 auto; padding: 24px;">
  ${preheader(codeLine(t, code))}
  <h2 style="margin: 0 0 16px;">${t.heading}</h2>
  <p>${t.body}</p>
  <p style="font-size: 32px; font-weight: bold; letter-spacing: 4px; padding: 16px 0;">${code}</p>
  <p style="color: #666; font-size: 14px;">${t.expiry}</p>
</body>
</html>`,
    text: codeEmailText(t, code),
  };
}

export function welcomeEmail(
  name: string,
  locale = 'en',
): { subject: string; html: string } {
  const t = welcomeTranslations[normalizeLocale(locale)];
  const heading = t.heading.replace('{name}', escapeHtml(name));
  return {
    subject: t.subject,
    html: `<!DOCTYPE html>
<html lang="${normalizeLocale(locale)}">
<head><meta charset="utf-8" /></head>
<body style="font-family: sans-serif; max-width: 480px; margin: 0 auto; padding: 24px;">
  <h2 style="margin: 0 0 16px;">${heading}</h2>
  <p>${t.body}</p>
</body>
</html>`,
  };
}
