'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { AuthCard, Input, Button, FormAlert } from '@ui';
import { useAuth } from '../../../lib/auth-actions';

const signInSchema = z.object({
  email: z
    .string()
    .min(1, 'Email is required')
    .email('Invalid email address'),
  password: z
    .string()
    .min(8, 'Password must be at least 8 characters'),
});

type SignInData = z.infer<typeof signInSchema>;

export default function SignInPage() {
  const { signIn, verifyEmail } = useAuth();
  const router = useRouter();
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
    resolver: zodResolver(signInSchema),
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
      <AuthCard
        title="Verify Email"
        description="Enter the verification code sent to your email."
      >
        <form noValidate onSubmit={onVerify}>
          {error && <FormAlert type="error" message={error} />}
          <Input
            label="Verification code"
            type="text"
            value={code}
            onChange={(e) => setCode(e.target.value)}
            required
          />
          <Button type="submit" disabled={loading || !code}>
            {loading ? 'Verifying…' : 'Verify'}
          </Button>
        </form>
      </AuthCard>
    );
  }

  return (
    <AuthCard
      title="Sign In"
      description="Welcome back! Enter your details to continue."
    >
      <form noValidate onSubmit={handleSubmit(onSubmit)}>
        {error && <FormAlert type="error" message={error} />}
        <Input
          label="Email"
          type="email"
          error={errors.email?.message}
          required
          {...register('email')}
        />
        <Input
          label="Password"
          type="password"
          error={errors.password?.message}
          required
          {...register('password')}
        />
        <div>
          <Link href="/forgot-password">
            Forgot password?
          </Link>
        </div>
        <Button type="submit" disabled={loading}>
          {loading ? 'Signing in…' : 'Sign In'}
        </Button>
        <p>
          Don&apos;t have an account?{' '}
          <Link href="/sign-up">
            Sign up
          </Link>
        </p>
      </form>
    </AuthCard>
  );
}
