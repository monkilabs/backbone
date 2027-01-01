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
import { VerifyCodeActions } from './VerifyCodeActions';

/** The form's check, worded from the catalog (`auth.validation`) in the app's language. */
function forgotPasswordSchema(t: TFunction) {
  return z.object({
    email: z.string().min(1, t('validation.emailRequired')).email(t('validation.emailInvalid')),
  });
}

/** The code step's checks, worded the same way. */
function resetCodeSchema(t: TFunction) {
  return z
    .object({
      code: z.string().trim().min(1, t('validation.codeRequired')),
      newPassword: z.string().min(8, t('validation.passwordMin')),
      confirmPassword: z.string().min(8, t('validation.passwordMin')),
    })
    .refine((data) => data.newPassword === data.confirmPassword, {
      message: t('validation.passwordsDontMatch'),
      path: ['confirmPassword'],
    });
}

type ForgotPasswordData = z.infer<ReturnType<typeof forgotPasswordSchema>>;
type ResetCodeData = z.infer<ReturnType<typeof resetCodeSchema>>;

/**
 * Shared forgot-password screen: the address, then the emailed code and a new
 * password. See SignInScreen for the architecture notes.
 */
export function ForgotPasswordScreen() {
  const t = useTranslations('auth');
  const { resetPassword } = useAuth();
  const authError = useAuthErrorMessage();
  // Sign-in's way back: the reset signs the account in, and leads there.
  const redirect = useRedirectBack();
  const schema = useMemo(() => forgotPasswordSchema(t), [t]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  // The address a reset was asked for; set, the code step shows.
  const [sentTo, setSentTo] = useState('');
  const backFromCode = useRef(false);

  const {
    register,
    handleSubmit,
    setFocus,
    formState: { errors },
  } = useForm<ForgotPasswordData>({
    resolver: zodResolver(schema),
    defaultValues: { email: '' },
  });

  // Back from the code step to correct the address: put the focus on it.
  useEffect(() => {
    if (!sentTo && backFromCode.current) {
      backFromCode.current = false;
      setFocus('email');
    }
  }, [sentTo, setFocus]);

  async function onSubmit(data: ForgotPasswordData) {
    setLoading(true);
    setError('');
    const result = await resetPassword(data.email);
    setLoading(false);
    if (result.error) setError(result.error);
    else setSentTo(data.email);
  }

  if (sentTo) {
    return (
      <ResetCodeStep
        email={sentTo}
        onChangeEmail={() => {
          backFromCode.current = true;
          setSentTo('');
        }}
      />
    );
  }

  return (
    <AuthCard title={t('resetPassword')} description={t('forgotPasswordDescription')}>
      <form method="post" noValidate onSubmit={handleSubmit(onSubmit)}>
        {error && <FormAlert type="error" message={authError(error)} />}
        <Input
          label={t('email')}
          type="email"
          autoComplete="email"
          error={errors.email?.message}
          required
          {...register('email')}
        />
        <Button type="submit" disabled={loading}>
          {loading ? t('sending') : t('sendResetCode')}
        </Button>
        <p>
          {t('rememberPassword')} <Link href={authHref('/sign-in', redirect)}>{t('signIn')}</Link>
        </p>
      </form>
    </AuthCard>
  );
}

/** The emailed code and the new password, for the address a reset was asked for. */
function ResetCodeStep({ email, onChangeEmail }: { email: string; onChangeEmail: () => void }) {
  const t = useTranslations('auth');
  const { resetPassword, confirmPasswordReset } = useAuth();
  const authError = useAuthErrorMessage();
  const router = useRouter();
  const redirect = useRedirectBack();
  const schema = useMemo(() => resetCodeSchema(t), [t]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [resent, setResent] = useState(false);

  const {
    register,
    handleSubmit,
    setFocus,
    formState: { errors },
  } = useForm<ResetCodeData>({
    resolver: zodResolver(schema),
    defaultValues: { code: '', newPassword: '', confirmPassword: '' },
  });

  // The email form this step replaced held the focus; the code comes next.
  useEffect(() => {
    setFocus('code');
  }, [setFocus]);

  async function onSubmit(data: ResetCodeData) {
    setLoading(true);
    setError('');
    const result = await confirmPasswordReset(email, data.code, data.newPassword);
    if (result.error) {
      setError(result.error);
      setLoading(false);
    } else {
      router.push(result.signingIn ? (redirect ?? '/') : authHref('/sign-in', redirect));
    }
  }

  async function onResend() {
    setLoading(true);
    setError('');
    setResent(false);
    const result = await resetPassword(email);
    if (result.error) setError(result.error);
    else setResent(true);
    setLoading(false);
  }

  return (
    <AuthCard title={t('resetPassword')} description={t('resetCodeDescription')}>
      <form method="post" noValidate onSubmit={handleSubmit(onSubmit)}>
        {error ? (
          <FormAlert type="error" message={authError(error)} />
        ) : (
          // The same words whether or not the address has an account, and no
          // claim that a code went out: the form must not tell who has one.
          <FormAlert
            type="success"
            message={resent ? t('resetCodeResent', { email }) : t('resetCodeSent', { email })}
          />
        )}
        <Input
          label={t('verificationCode')}
          type="text"
          inputMode="numeric"
          autoComplete="one-time-code"
          error={errors.code?.message}
          required
          {...register('code')}
        />
        <Input
          label={t('newPassword')}
          type="password"
          autoComplete="new-password"
          // The rule up front, as on sign-up (WCAG 3.3.2).
          note={t('passwordHint')}
          error={errors.newPassword?.message}
          required
          {...register('newPassword')}
        />
        <Input
          label={t('confirmNewPassword')}
          type="password"
          autoComplete="new-password"
          error={errors.confirmPassword?.message}
          required
          {...register('confirmPassword')}
        />
        <Button type="submit" disabled={loading}>
          {loading ? t('settingPassword') : t('setNewPassword')}
        </Button>
        <VerifyCodeActions onResend={onResend} onChangeEmail={onChangeEmail} disabled={loading} />
      </form>
    </AuthCard>
  );
}
