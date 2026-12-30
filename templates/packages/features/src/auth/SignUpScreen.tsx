'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import './zod';
import { z } from 'zod';
import { AuthCard, Input, Button, FormAlert } from '@ui';
import { Link } from '{{scope}}/platform';
import { useTranslations, type TFunction } from '{{scope}}/i18n';
import { authHref, useRedirectBack } from './authRedirect';
import { useAuth } from './useAuth';
import { useAuthErrorMessage } from './useAuthErrorMessage';
import { VerifyEmailStep } from './VerifyEmailStep';

/** The form's checks, worded from the catalog (`auth.validation`) in the app's language. */
function signUpSchema(t: TFunction) {
  return z
    .object({
      firstName: z.string().min(1, t('validation.firstNameRequired')),
      lastName: z.string().min(1, t('validation.lastNameRequired')),
      email: z.string().min(1, t('validation.emailRequired')).email(t('validation.emailInvalid')),
      password: z.string().min(8, t('validation.passwordMin')),
      confirmPassword: z.string().min(8, t('validation.passwordMin')),
    })
    .refine((data) => data.password === data.confirmPassword, {
      message: t('validation.passwordsDontMatch'),
      path: ['confirmPassword'],
    });
}

type SignUpData = z.infer<ReturnType<typeof signUpSchema>>;

/** Shared sign-up screen with email verification. See SignInScreen for the architecture notes. */
export function SignUpScreen() {
  const t = useTranslations('auth');
  const { signUp, signIn } = useAuth();
  const authError = useAuthErrorMessage();
  // Carried to sign-in, and followed by the code step once the account is verified.
  const redirect = useRedirectBack();
  const schema = useMemo(() => signUpSchema(t), [t]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [step, setStep] = useState<'form' | 'verify'>('form');
  const [email, setEmail] = useState('');
  // Kept for "Send a new code": signing in to the new account, whose email
  // isn't verified yet, sends a fresh one.
  const password = useRef('');
  const backFromCode = useRef(false);

  const {
    register,
    handleSubmit,
    setFocus,
    formState: { errors },
  } = useForm<SignUpData>({
    resolver: zodResolver(schema),
    defaultValues: { firstName: '', lastName: '', email: '', password: '', confirmPassword: '' },
  });

  // Back from the code step to correct the address: put the focus on it.
  useEffect(() => {
    if (step === 'form' && backFromCode.current) {
      backFromCode.current = false;
      setFocus('email');
    }
  }, [step, setFocus]);

  async function onSubmit(data: SignUpData) {
    setLoading(true);
    setError('');
    const result = await signUp(data.email, data.password, data.firstName, data.lastName);
    if (result.error) {
      setError(result.error);
    } else {
      setEmail(data.email);
      password.current = data.password;
      setStep('verify');
    }
    setLoading(false);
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
    <AuthCard title={t('signUp')} description={t('createAccount')}>
      <form method="post" noValidate onSubmit={handleSubmit(onSubmit)}>
        {error && <FormAlert type="error" message={authError(error)} />}
        {/* Autofill purposes (WCAG 1.3.5); new-password lets a password
            manager offer a strong one and save it. */}
        <Input
          label={t('firstName')}
          type="text"
          autoComplete="given-name"
          error={errors.firstName?.message}
          required
          {...register('firstName')}
        />
        <Input
          label={t('lastName')}
          type="text"
          autoComplete="family-name"
          error={errors.lastName?.message}
          required
          {...register('lastName')}
        />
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
          autoComplete="new-password"
          // The rule shows before the first try, not only as the error after
          // a refused one (WCAG 3.3.2).
          note={t('passwordHint')}
          error={errors.password?.message}
          required
          {...register('password')}
        />
        <Input
          label={t('confirmPassword')}
          type="password"
          autoComplete="new-password"
          error={errors.confirmPassword?.message}
          required
          {...register('confirmPassword')}
        />
        <Button type="submit" disabled={loading}>
          {loading ? t('creatingAccount') : t('signUp')}
        </Button>
        <p>
          {t('haveAccount')} <Link href={authHref('/sign-in', redirect)}>{t('signIn')}</Link>
        </p>
      </form>
    </AuthCard>
  );
}
