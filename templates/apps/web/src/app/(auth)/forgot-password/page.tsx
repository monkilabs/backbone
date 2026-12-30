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

const forgotPasswordSchema = z.object({
  email: z
    .string()
    .min(1, 'Email is required')
    .email('Invalid email address'),
});

const resetCodeSchema = z
  .object({
    code: z.string().trim().min(1, 'Enter the code from the email'),
    newPassword: z
      .string()
      .min(8, 'Password must be at least 8 characters'),
    confirmPassword: z
      .string()
      .min(8, 'Password must be at least 8 characters'),
  })
  .refine((data) => data.newPassword === data.confirmPassword, {
    message: "Passwords don't match",
    path: ['confirmPassword'],
  });

type ForgotPasswordData = z.infer<typeof forgotPasswordSchema>;
type ResetCodeData = z.infer<typeof resetCodeSchema>;

export default function ForgotPasswordPage() {
  const { resetPassword } = useAuth();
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
    resolver: zodResolver(forgotPasswordSchema),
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
    <AuthCard
      title="Forgot Password"
      description="Enter your email to receive a password reset code."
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
        <Button
          type="submit"
          disabled={loading}
        >
          {loading ? 'Sending…' : 'Send reset code'}
        </Button>
        <p>
          Remember your password?{' '}
          <Link href="/sign-in">
            Sign in
          </Link>
        </p>
      </form>
    </AuthCard>
  );
}

/** The emailed code and the new password, for the address a reset was asked for. */
function ResetCodeStep({ email, onChangeEmail }: { email: string; onChangeEmail: () => void }) {
  const { resetPassword, confirmPasswordReset } = useAuth();
  const router = useRouter();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [resent, setResent] = useState(false);

  const {
    register,
    handleSubmit,
    setFocus,
    formState: { errors },
  } = useForm<ResetCodeData>({
    resolver: zodResolver(resetCodeSchema),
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
      router.push(result.signingIn ? '/' : '/sign-in');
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
    <AuthCard
      title="Reset Password"
      description="Enter the code from the email and choose a new password."
    >
      <form method="post" noValidate onSubmit={handleSubmit(onSubmit)}>
        {error ? (
          <FormAlert type="error" message={error} />
        ) : (
          // The same words whether or not the address has an account, and no
          // claim that a code went out: the page must not tell who has one.
          <FormAlert
            type="success"
            message={`If an account uses ${email}, a ${resent ? 'new ' : ''}reset code is on its way.`}
          />
        )}
        <Input
          label="Verification code"
          type="text"
          inputMode="numeric"
          autoComplete="one-time-code"
          error={errors.code?.message}
          required
          {...register('code')}
        />
        <Input
          label="New password"
          type="password"
          autoComplete="new-password"
          error={errors.newPassword?.message}
          required
          {...register('newPassword')}
        />
        <Input
          label="Confirm new password"
          type="password"
          autoComplete="new-password"
          error={errors.confirmPassword?.message}
          required
          {...register('confirmPassword')}
        />
        <Button type="submit" disabled={loading}>
          {loading ? 'Setting password…' : 'Set new password'}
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
