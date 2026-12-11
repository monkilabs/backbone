/** @jest-environment node */
import { passwordResetEmail, verificationCodeEmail, welcomeEmail } from '../templates';

/** The body's first element, when it holds only text. */
function firstBodyElement(html: string): string | undefined {
  return /<body[^>]*>\s*(<[a-z0-9]+[^>]*>[^<]*<\/[a-z0-9]+>)/.exec(html)?.[1];
}

describe.each([
  ['verification', verificationCodeEmail, 'Your verification code'],
  ['password reset', passwordResetEmail, 'Your password reset code'],
])('the %s email', (_name, build, subject) => {
  const email = build('24681357', 'en');

  // An inbox list shows the subject first: it says a code is inside.
  it('names the code in its subject', () => {
    expect(email.subject).toBe(subject);
  });

  // Inbox previews and phone notifications show the body's first text.
  it('opens the body with a hidden line holding the code', () => {
    const first = firstBodyElement(email.html);
    expect(first).toMatch(/^<div style="display: none;[^"]*">[^<]*: 24681357<\/div>$/);
  });

  it('sends a plain-text part that opens with the code, then its expiry', () => {
    const [codeLine, expiry] = email.text.split('\n');
    expect(codeLine).toMatch(/: 24681357$/);
    expect(expiry).toMatch(/expires in 15 minutes/);
  });

  it('keeps the code in the HTML body as well', () => {
    expect(email.html.split('24681357')).toHaveLength(3);
  });

  it('falls back to English for a language it has no text for', () => {
    expect(build('24681357', 'xx')).toEqual(email);
  });
});

describe('the welcome email', () => {
  it('escapes the name it greets', () => {
    const { subject, html } = welcomeEmail('<Ada>', 'en');
    expect(subject).toBe('Welcome!');
    expect(html).toContain('Welcome, &lt;Ada&gt;!');
    expect(html).not.toContain('<Ada>');
  });
});
