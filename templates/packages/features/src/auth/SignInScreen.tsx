'use client';

import { useMemo, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { AuthCard, Input, Button, FormAlert } from '@ui';
import { Link, useRouter } from '{{scope}}/platform';
import { useTranslations, type TFunction } from '{{scope}}/i18n';
import { useAuth } from './useAuth';
import { useAuthErrorMessage } from './useAuthErrorMessage';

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
  const { signIn, verifyEmail } = useAuth();
  const authError = useAuthErrorMessage();
  const router = useRouter();
  const schema = useMemo(() => signInSchema(t), [t]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [step, setStep] = useState<'form' | 'verify'>('form');
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');

  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<SignInData>({
    resolver: zodResolver(schema),
    defaultValues: { email: '', password: '' },
  });

  async function onSubmit(data: SignInData) {
    setLoading(true);
    setError('');
    const result = await signIn(data.email, data.password);
    if (result.error) {
      setError(result.error);
      setLoading(false);
    } else if (!result.signingIn) {
      setEmail(data.email);
      setStep('verify');
      setLoading(false);
    } else {
      router.push('/');
    }
  }

  async function onVerify(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError('');
    const result = await verifyEmail(email, code);
    if (result.error) {
      setError(result.error);
      setLoading(false);
    } else {
      router.push('/');
    }
  }

  if (step === 'verify') {
    return (
      <AuthCard title={t('verifyEmail')} description={t('enterCode')}>
        <form noValidate onSubmit={onVerify}>
          {error && <FormAlert type="error" message={authError(error)} />}
          <Input
            label={t('verificationCode')}
            type="text"
            value={code}
            onChange={(e) => setCode(e.target.value)}
            required
          />
          <Button type="submit" disabled={loading || !code}>
            {loading ? t('verifying') : t('verify')}
          </Button>
        </form>
      </AuthCard>
    );
  }

  return (
    <AuthCard title={t('signIn')} description={t('welcomeBack')}>
      <form noValidate onSubmit={handleSubmit(onSubmit)}>
        {error && <FormAlert type="error" message={authError(error)} />}
        <Input
          label={t('email')}
          type="email"
          error={errors.email?.message}
          required
          {...register('email')}
        />
        <Input
          label={t('password')}
          type="password"
          error={errors.password?.message}
          required
          {...register('password')}
        />
        <div>
          <Link href="/forgot-password">{t('forgotPassword')}</Link>
        </div>
        <Button type="submit" disabled={loading}>
          {loading ? t('signingIn') : t('signIn')}
        </Button>
        <p>
          {t('noAccount')} <Link href="/sign-up">{t('signUp')}</Link>
        </p>
      </form>
    </AuthCard>
  );
}
