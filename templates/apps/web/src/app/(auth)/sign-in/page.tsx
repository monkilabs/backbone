'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import '../../../lib/zod';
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
  const [notice, setNotice] = useState('');
  // Kept for "Send a new code", and dropped with "Use a different email".
  const password = useRef('');
  const codeInput = useRef<HTMLInputElement>(null);
  const backFromCode = useRef(false);

  const {
    register,
    handleSubmit,
    setFocus,
    formState: { errors },
  } = useForm<SignInData>({
    resolver: zodResolver(signInSchema),
    defaultValues: { email: '', password: '' },
  });

  // Each step change moves the focus to where the user goes on: the code
  // field, or the address they came back to correct.
  useEffect(() => {
    if (step === 'verify') {
      codeInput.current?.focus();
    } else if (backFromCode.current) {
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
      router.push('/');
    }
  }

  // A new code comes from signing in again with the password just typed:
  // that is how an account whose email isn't verified yet gets one.
  async function onResend() {
    setLoading(true);
    setError('');
    setNotice('');
    const result = await signIn(email, password.current);
    if (result.error) {
      setError(result.error);
      setLoading(false);
    } else if (result.signingIn) {
      router.push('/');
    } else {
      setNotice('A new code is on its way. Please check your inbox.');
      setLoading(false);
    }
  }

  function onChangeEmail() {
    password.current = '';
    setCode('');
    setError('');
    setNotice('');
    backFromCode.current = true;
    setStep('form');
  }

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
      router.push('/');
    }
  }

  if (step === 'verify') {
    return (
      // Keyed apart from the form's card: without it React reuses the code
      // field as the email field on the way back, which lost the address.
      <AuthCard
        key="verify"
        title="Verify Email"
        description={`Enter the code we sent to ${email}.`}
      >
        <form method="post" noValidate onSubmit={onVerify}>
          {error && <FormAlert type="error" message={error} />}
          {notice && <FormAlert type="success" message={notice} />}
          <Input
            ref={codeInput}
            label="Verification code"
            type="text"
            inputMode="numeric"
            autoComplete="one-time-code"
            value={code}
            onChange={(e) => setCode(e.target.value)}
            required
          />
          <Button type="submit" disabled={loading || !code}>
            {loading ? 'Verifying…' : 'Verify'}
          </Button>
          <div>
            <Button type="button" variant="secondary" onClick={onResend} disabled={loading}>
              Send a new code
            </Button>
            <Button type="button" variant="secondary" onClick={onChangeEmail} disabled={loading}>
              Use a different email
            </Button>
          </div>
        </form>
      </AuthCard>
    );
  }

  return (
    <AuthCard
      key="form"
      title="Sign In"
      description="Welcome back! Enter your details to continue."
    >
      <form method="post" noValidate onSubmit={handleSubmit(onSubmit)}>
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
