'use client';

import Link from 'next/link';
import { useConvexAuth } from 'convex/react';
import { useTranslations } from 'next-intl';
import { useAuth } from '{{scope}}/features';

export function AuthNav() {
  const t = useTranslations('auth');
  const { isAuthenticated, isLoading } = useConvexAuth();
  const { signOut } = useAuth();

  if (isLoading) return null;

  if (isAuthenticated) {
    return (
      <nav>
        <button type="button" onClick={() => signOut()}>
          {t('signOut')}
        </button>
      </nav>
    );
  }

  return (
    <nav>
      <Link href="/sign-in">{t('signIn')}</Link>
      <Link href="/sign-up">{t('signUp')}</Link>
    </nav>
  );
}
