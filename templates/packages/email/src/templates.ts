export function verificationCodeEmail(code: string): { subject: string; html: string } {
  return {
    subject: 'Your verification code',
    html: `<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8" /></head>
<body style="font-family: sans-serif; max-width: 480px; margin: 0 auto; padding: 24px;">
  <h2 style="margin: 0 0 16px;">Verify your email</h2>
  <p>Use the code below to complete your sign-up:</p>
  <p style="font-size: 32px; font-weight: bold; letter-spacing: 4px; padding: 16px 0;">${code}</p>
  <p style="color: #666; font-size: 14px;">This code expires in 15 minutes. If you didn't request this, ignore this email.</p>
</body>
</html>`,
  };
}

export function passwordResetEmail(code: string): { subject: string; html: string } {
  return {
    subject: 'Reset your password',
    html: `<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8" /></head>
<body style="font-family: sans-serif; max-width: 480px; margin: 0 auto; padding: 24px;">
  <h2 style="margin: 0 0 16px;">Reset your password</h2>
  <p>Use the code below to reset your password:</p>
  <p style="font-size: 32px; font-weight: bold; letter-spacing: 4px; padding: 16px 0;">${code}</p>
  <p style="color: #666; font-size: 14px;">This code expires in 15 minutes. If you didn't request this, ignore this email.</p>
</body>
</html>`,
  };
}

export function welcomeEmail(name: string): { subject: string; html: string } {
  return {
    subject: 'Welcome!',
    html: `<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8" /></head>
<body style="font-family: sans-serif; max-width: 480px; margin: 0 auto; padding: 24px;">
  <h2 style="margin: 0 0 16px;">Welcome, ${name}!</h2>
  <p>Your account has been verified and is ready to use.</p>
</body>
</html>`,
  };
}
