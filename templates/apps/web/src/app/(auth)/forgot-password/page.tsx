'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { AuthCard, Input, Button, FormAlert } from '@ui';
import { useAuth } from '../../../lib/auth-actions';

const forgotPasswordSchema = z.object({
  email: z
    .string()
    .min(1, 'Email is required')
    .email('Invalid email address'),
});

type ForgotPasswordData = z.infer<typeof forgotPasswordSchema>;

export default function ForgotPasswordPage() {
  const { resetPassword } = useAuth();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState(false);

  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<ForgotPasswordData>({
    resolver: zodResolver(forgotPasswordSchema),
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
      setSuccess(true);
      setLoading(false);
    }
  }

  return (
    <AuthCard
      title="Forgot Password"
      description="Enter your email to receive a password reset link."
    >
      <form noValidate onSubmit={handleSubmit(onSubmit)}>
        {error && <FormAlert type="error" message={error} />}
        {success && (
          <FormAlert
            type="success"
            message="Reset link sent! Please check your inbox."
          />
        )}
        <Input
          label="Email"
          type="email"
          error={errors.email?.message}
          required
          {...register('email')}
        />
        <Button
          type="submit"
          disabled={loading || success}
        >
          {loading ? 'Sending…' : success ? 'Email sent!' : 'Send reset link'}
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
