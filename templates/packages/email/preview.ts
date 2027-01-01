/**
 * Writes every email to tmp/emails.html, on a phone and a computer, light and
 * dark: `npm run emails:preview`, then open the file.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { previewPage } from '@monkilabs/email-kit';
import { SAMPLES } from './src/samples';

const emails = Object.entries(SAMPLES).map(([name, build]) => [name, { ...build('en'), headers: {} }] as const);
mkdirSync('tmp', { recursive: true });
writeFileSync('tmp/emails.html', previewPage(Object.fromEntries(emails)));
console.log(`${emails.length} emails in tmp/emails.html`);
