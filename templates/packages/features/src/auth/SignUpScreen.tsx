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
  const { signUp, verifyEmail } = useAuth();
  const authError = useAuthErrorMessage();
  const router = useRouter();
  const schema = useMemo(() => signUpSchema(t), [t]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [step, setStep] = useState<'form' | 'verify'>('form');
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');

  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<SignUpData>({
    resolver: zodResolver(schema),
    defaultValues: { firstName: '', lastName: '', email: '', password: '', confirmPassword: '' },
  });

  async function onSubmit(data: SignUpData) {
    setLoading(true);
    setError('');
    const result = await signUp(data.email, data.password, data.firstName, data.lastName);
    if (result.error) {
      setError(result.error);
    } else {
      setEmail(data.email);
      setStep('verify');
    }
    setLoading(false);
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
    <AuthCard title={t('signUp')} description={t('createAccount')}>
      <form noValidate onSubmit={handleSubmit(onSubmit)}>
        {error && <FormAlert type="error" message={authError(error)} />}
        <Input
          label={t('firstName')}
          type="text"
          error={errors.firstName?.message}
          required
          {...register('firstName')}
        />
        <Input
          label={t('lastName')}
          type="text"
          error={errors.lastName?.message}
          required
          {...register('lastName')}
        />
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
        <Input
          label={t('confirmPassword')}
          type="password"
          error={errors.confirmPassword?.message}
          required
          {...register('confirmPassword')}
        />
        <Button type="submit" disabled={loading}>
          {loading ? t('creatingAccount') : t('signUp')}
        </Button>
        <p>
          {t('haveAccount')} <Link href="/sign-in">{t('signIn')}</Link>
        </p>
      </form>
    </AuthCard>
  );
}
