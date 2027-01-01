'use client';

import { useEffect, useRef, useState } from 'react';
import { AuthCard, Input, Button, FormAlert } from '@ui';
import { useRouter } from '{{scope}}/platform';
import { useTranslations } from '{{scope}}/i18n';
import type { AuthErrorCode } from './authErrors';
import { useRedirectBack } from './authRedirect';
import { useAuth } from './useAuth';
import { useAuthErrorMessage } from './useAuthErrorMessage';
import { VerifyCodeActions } from './VerifyCodeActions';

interface VerifyEmailStepProps {
  /** The address the code went to. */
  email: string;
  /**
   * Asks for a fresh code. Signing in again with the password just typed is
   * how an account whose email isn't verified yet gets one.
   */
  onResend: () => Promise<{ error: AuthErrorCode | null; signingIn: boolean }>;
  /** Back to the form, to use a different address. */
  onChangeEmail: () => void;
}

/** The code step after signing up, or signing in to an account whose email isn't verified yet. */
export function VerifyEmailStep({ email, onResend, onChangeEmail }: VerifyEmailStepProps) {
  const t = useTranslations('auth');
  const { verifyEmail } = useAuth();
  const authError = useAuthErrorMessage();
  const router = useRouter();
  const redirect = useRedirectBack();
  const [code, setCode] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const codeInput = useRef<HTMLInputElement>(null);

  // The form this step replaced held the focus; without this it falls back
  // to the page, and a keyboard or screen-reader user starts over from the top.
  useEffect(() => {
    codeInput.current?.focus();
  }, []);

  async function onVerify(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError('');
    setNotice('');
    const result = await verifyEmail(email, code);
    if (result.error) {
      setError(result.error);
      setLoading(false);
    } else {
      router.push(redirect ?? '/');
    }
  }

  async function onResendClick() {
    setLoading(true);
    setError('');
    setNotice('');
    const result = await onResend();
    if (result.error) {
      setError(result.error);
      setLoading(false);
    } else if (result.signingIn) {
      // Verified meanwhile (in another tab, say): the sign-in went through.
      router.push(redirect ?? '/');
    } else {
      setNotice(t('codeResent'));
      setLoading(false);
    }
  }

  return (
    <AuthCard title={t('verifyEmail')} description={t('codeSentTo', { email })}>
      <form method="post" noValidate onSubmit={onVerify}>
        {error && <FormAlert type="error" message={authError(error)} />}
        {notice && <FormAlert type="success" message={notice} />}
        <Input
          ref={codeInput}
          label={t('verificationCode')}
          type="text"
          inputMode="numeric"
          autoComplete="one-time-code"
          value={code}
          onChange={(e) => setCode(e.target.value)}
          required
        />
        <Button type="submit" disabled={loading || !code}>
          {loading ? t('verifying') : t('verify')}
        </Button>
        <VerifyCodeActions onResend={onResendClick} onChangeEmail={onChangeEmail} disabled={loading} />
      </form>
    </AuthCard>
  );
}
