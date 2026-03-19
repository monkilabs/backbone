import Resend from '@auth/core/providers/resend';
import { alphabet, generateRandomString } from 'oslo/crypto';
import { verificationCodeEmail } from '../packages/email/src/templates';

export const ResendOTP = Resend({
  id: 'resend-otp',
  apiKey: process.env.AUTH_RESEND_KEY,
  async sendVerificationRequest({ identifier: email, token }) {
    const { subject, html } = verificationCodeEmail(token);
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${process.env.AUTH_RESEND_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: process.env.AUTH_EMAIL_FROM ?? 'noreply@example.com',
        to: [email],
        subject,
        html,
      }),
    });
    if (!res.ok) {
      throw new Error(`Resend error: ${res.status} ${await res.text()}`);
    }
  },
  generateVerificationToken() {
    return generateRandomString(8, alphabet('0-9'));
  },
});
