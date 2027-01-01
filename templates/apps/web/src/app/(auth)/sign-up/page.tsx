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

const signUpSchema = z
  .object({
    firstName: z.string().min(1, 'First name is required'),
    lastName: z.string().min(1, 'Last name is required'),
    email: z
      .string()
      .min(1, 'Email is required')
      .email('Invalid email address'),
    password: z
      .string()
      .min(8, 'Password must be at least 8 characters'),
    confirmPassword: z
      .string()
      .min(8, 'Password must be at least 8 characters'),
  })
  .refine((data) => data.password === data.confirmPassword, {
    message: "Passwords don't match",
    path: ['confirmPassword'],
  });

type SignUpData = z.infer<typeof signUpSchema>;

export default function SignUpPage() {
  const { signUp, resendSignUpCode, verifyEmail } = useAuth();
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
  } = useForm<SignUpData>({
    resolver: zodResolver(signUpSchema),
    defaultValues: { firstName: '', lastName: '', email: '', password: '', confirmPassword: '' },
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

  async function onSubmit(data: SignUpData) {
    setLoading(true);
    setError('');
    const result = await signUp(
      data.email,
      data.password,
      data.firstName,
      data.lastName
    );
    if (result.error) {
      setError(result.error);
      setLoading(false);
    } else if (result.signingIn) {
      // The backend opened a session without asking for a code (Supabase
      // with "Confirm email" off): there is no code to wait for.
      router.push('/');
    } else {
      setEmail(data.email);
      password.current = data.password;
      setStep('verify');
      setLoading(false);
    }
  }

  // A new code for the address just signed up, the way the backend sends one
  // (Convex: signing in again with the password just typed; Supabase: resend).
  async function onResend() {
    setLoading(true);
    setError('');
    setNotice('');
    const result = await resendSignUpCode(email, password.current);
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
      title="Sign Up"
      description="Create your account to get started."
    >
      <form method="post" noValidate onSubmit={handleSubmit(onSubmit)}>
        {error && <FormAlert type="error" message={error} />}
        <div>
          <Input
            label="First name"
            type="text"
            error={errors.firstName?.message}
            required
            {...register('firstName')}
          />
          <Input
            label="Last name"
            type="text"
            error={errors.lastName?.message}
            required
            {...register('lastName')}
          />
        </div>
        <Input
          label="Email"
          type="email"
          error={errors.email?.message}
          required
          {...register('email')}
        />
        <div>
          <Input
            label="Password"
            type="password"
            error={errors.password?.message}
            required
            {...register('password')}
          />
          <Input
            label="Confirm password"
            type="password"
            error={errors.confirmPassword?.message}
            required
            {...register('confirmPassword')}
          />
        </div>
        <Button
          type="submit"
          disabled={loading}
        >
          {loading ? 'Creating account…' : 'Sign Up'}
        </Button>
        <p>
          Already have an account?{' '}
          <Link href="/sign-in">
            Sign in
          </Link>
        </p>
      </form>
    </AuthCard>
  );
}
