'use client';

import { useMemo, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { AuthCard, Input, Button, FormAlert } from '@ui';
import { Link } from '{{scope}}/platform';
import { useTranslations, type TFunction } from '{{scope}}/i18n';
import { useAuth } from './useAuth';
import { useAuthErrorMessage } from './useAuthErrorMessage';

/** The form's check, worded from the catalog (`auth.validation`) in the app's language. */
function forgotPasswordSchema(t: TFunction) {
  return z.object({
    email: z.string().min(1, t('validation.emailRequired')).email(t('validation.emailInvalid')),
  });
}

type ForgotPasswordData = z.infer<ReturnType<typeof forgotPasswordSchema>>;

/** Shared forgot-password screen. See SignInScreen for the architecture notes. */
export function ForgotPasswordScreen() {
  const t = useTranslations('auth');
  const { resetPassword } = useAuth();
  const authError = useAuthErrorMessage();
  const schema = useMemo(() => forgotPasswordSchema(t), [t]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  // The address the answer names, once a reset was asked for.
  const [sentTo, setSentTo] = useState('');

  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<ForgotPasswordData>({
    resolver: zodResolver(schema),
    defaultValues: { email: '' },
  });

  async function onSubmit(data: ForgotPasswordData) {
    setLoading(true);
    setError('');
    const result = await resetPassword(data.email);
    if (result.error) {
      setError(result.error);
      setLoading(false);
    } else {
      setSentTo(data.email);
      setLoading(false);
    }
  }

  return (
    <AuthCard title={t('resetPassword')} description={t('forgotPasswordDescription')}>
      <form noValidate onSubmit={handleSubmit(onSubmit)}>
        {error && <FormAlert type="error" message={authError(error)} />}
        {/* The same words whether or not the address has an account, and no
            claim that a code went out: the form must not tell who has one. */}
        {sentTo && <FormAlert type="success" message={t('resetCodeSent', { email: sentTo })} />}
        <Input
          label={t('email')}
          type="email"
          error={errors.email?.message}
          required
          {...register('email')}
        />
        <Button type="submit" disabled={loading || Boolean(sentTo)}>
          {loading ? t('sending') : t('sendResetCode')}
        </Button>
        <p>
          {t('rememberPassword')} <Link href="/sign-in">{t('signIn')}</Link>
        </p>
      </form>
    </AuthCard>
  );
}
