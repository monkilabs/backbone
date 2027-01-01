'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import './zod';
import { z } from 'zod';
import { AuthCard, Input, Button, FormAlert } from '@ui';
import { Link, useRouter } from '{{scope}}/platform';
import { useTranslations, type TFunction } from '{{scope}}/i18n';
import { authHref, useRedirectBack } from './authRedirect';
import { useAuth } from './useAuth';
import { useAuthErrorMessage } from './useAuthErrorMessage';
import { VerifyEmailStep } from './VerifyEmailStep';

/** The form's checks, worded from the catalog (`auth.validation`) in the app's language. */
function signInSchema(t: TFunction) {
  return z.object({
    email: z.string().min(1, t('validation.emailRequired')).email(t('validation.emailInvalid')),
    password: z.string().min(8, t('validation.passwordMin')),
  });
}

type SignInData = z.infer<ReturnType<typeof signInSchema>>;

/**
 * Shared sign-in screen — the golden-path example of the layered
 * architecture: `@ui` presentation + `useAuth` (Convex via `{{scope}}/api`)
 * + host-injected navigation (`{{scope}}/platform`) and translations
 * (`{{scope}}/i18n`). Web and mobile render this same component inside their
 * own adapter providers.
 */
export function SignInScreen() {
  const t = useTranslations('auth');
  const { signIn } = useAuth();
  const authError = useAuthErrorMessage();
  const router = useRouter();
  // Where a link opened signed out leads once signed in (`?redirect=`).
  const redirect = useRedirectBack();
  const schema = useMemo(() => signInSchema(t), [t]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [step, setStep] = useState<'form' | 'verify'>('form');
  const [email, setEmail] = useState('');
  // Kept for "Send a new code": signing in again is how an account whose
  // email isn't verified yet gets a fresh code.
  const password = useRef('');
  const backFromCode = useRef(false);

  const {
    register,
    handleSubmit,
    setFocus,
    formState: { errors },
  } = useForm<SignInData>({
    resolver: zodResolver(schema),
    defaultValues: { email: '', password: '' },
  });

  // Back from the code step to correct the address: put the focus on it.
  useEffect(() => {
    if (step === 'form' && backFromCode.current) {
      backFromCode.current = false;
      setFocus('email');
    }
  }, [step, setFocus]);

  async function onSubmit(data: SignInData) {
    setLoading(true);
    setError('');
    const result = await signIn(data.email, data.password);
    if (result.error) {
      setError(result.error);
      setLoading(false);
    } else if (!result.signingIn) {
      setEmail(data.email);
      password.current = data.password;
      setStep('verify');
      setLoading(false);
    } else {
      router.push(redirect ?? '/');
    }
  }

  function onChangeEmail() {
    password.current = '';
    backFromCode.current = true;
    setStep('form');
  }

  if (step === 'verify') {
    return (
      <VerifyEmailStep
        email={email}
        onResend={() => signIn(email, password.current)}
        onChangeEmail={onChangeEmail}
      />
    );
  }

  return (
    <AuthCard title={t('signIn')} description={t('welcomeBack')}>
      <form method="post" noValidate onSubmit={handleSubmit(onSubmit)}>
        {error && <FormAlert type="error" message={authError(error)} />}
        {/* Autofill purposes, so browsers and password managers fill the
            form instead of the user typing it all (WCAG 1.3.5). */}
        <Input
          label={t('email')}
          type="email"
          autoComplete="email"
          error={errors.email?.message}
          required
          {...register('email')}
        />
        <Input
          label={t('password')}
          type="password"
          autoComplete="current-password"
          error={errors.password?.message}
          required
          {...register('password')}
        />
        <div>
          {/* A reset signs the account in too: it keeps the way back. */}
          <Link href={authHref('/forgot-password', redirect)}>{t('forgotPassword')}</Link>
        </div>
        <Button type="submit" disabled={loading}>
          {loading ? t('signingIn') : t('signIn')}
        </Button>
        <p>
          {t('noAccount')} <Link href={authHref('/sign-up', redirect)}>{t('signUp')}</Link>
        </p>
      </form>
    </AuthCard>
  );
}
