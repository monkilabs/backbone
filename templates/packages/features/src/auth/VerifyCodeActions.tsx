'use client';

import { Button } from '@ui';
import { useTranslations } from '{{scope}}/i18n';

interface VerifyCodeActionsProps {
  onResend: () => void;
  onChangeEmail: () => void;
  disabled?: boolean;
}

/**
 * Under a code field: ask for a new code, or go back and use a different
 * email. Without them a code that never arrived, or went to a mistyped
 * address, left the user stuck on the step.
 */
export function VerifyCodeActions({ onResend, onChangeEmail, disabled }: VerifyCodeActionsProps) {
  const t = useTranslations('auth');
  return (
    <div>
      <Button type="button" variant="secondary" onClick={onResend} disabled={disabled}>
        {t('resendCode')}
      </Button>
      <Button type="button" variant="secondary" onClick={onChangeEmail} disabled={disabled}>
        {t('useDifferentEmail')}
      </Button>
    </div>
  );
}
