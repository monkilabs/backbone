/** @jest-environment node */
import { SAMPLES } from '../samples';
import { passwordResetEmail, verificationCodeEmail, welcomeEmail } from '../templates';

const ownEnv = process.env;
beforeEach(() => {
  process.env = { ...ownEnv };
  delete process.env.SITE_URL;
  delete process.env.NEXT_PUBLIC_SITE_URL;
});
afterAll(() => {
  process.env = ownEnv;
});

/** The first words in the body, hidden ones too: what an inbox list shows after the subject. */
function firstText(html: string): string | undefined {
  const body = html.slice(html.indexOf('<body'));
  return />\s*([^<\s][^<]*)</.exec(body)?.[1]?.trim();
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
  it('opens the body with a line holding the code', () => {
    expect(firstText(email.html)).toMatch(/: 24681357/);
  });

  it('has the code and its expiry in the body and in the plain text', () => {
    expect(email.html.split('24681357')).toHaveLength(3);
    expect(email.html).toContain('expires in 15 minutes');
    expect(email.text).toMatch(/^24681357$/m);
    expect(email.text).toContain('expires in 15 minutes');
  });

  it('falls back to English for a language it has no text for', () => {
    expect(build('24681357', 'xx')).toEqual(email);
  });
});

describe('the welcome email', () => {
  it('escapes the name it greets in the HTML, and leaves the plain text as it is', () => {
    const { subject, html, text } = welcomeEmail('<Ada>', 'en');
    expect(subject).toBe('Welcome!');
    expect(html).toContain('Welcome, &lt;Ada&gt;!');
    expect(html).not.toContain('<Ada>');
    expect(text).toContain('Welcome, <Ada>!');
  });
});

describe.each(Object.keys(SAMPLES))('the %s email', (name) => {
  const build = SAMPLES[name]!;

  it('says who sends it at the end, in both versions', () => {
    const line = `© ${new Date().getUTCFullYear()} {{projectName}}`;
    const { html, text } = build('en');
    expect(html).toContain(line);
    expect(text.trimEnd().endsWith(line)).toBe(true);
  });

  it.each(['SITE_URL', 'NEXT_PUBLIC_SITE_URL'])('says in its subject that it comes from staging, by %s', (variable) => {
    process.env[variable] = 'https://example.com';
    const { subject } = build('en');
    expect(subject).not.toContain('staging');
    process.env[variable] = 'https://staging.example.com';
    expect(build('en').subject).toBe(`[staging] ${subject}`);
  });
});
