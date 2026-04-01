'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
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
  const { signUp, verifyEmail } = useAuth();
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
  } = useForm<SignUpData>({
    resolver: zodResolver(signUpSchema),
    defaultValues: { firstName: '', lastName: '', email: '', password: '', confirmPassword: '' },
  });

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
      title="Sign Up"
      description="Create your account to get started."
    >
      <form noValidate onSubmit={handleSubmit(onSubmit)}>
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
