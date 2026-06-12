'use client';

import { SignInScreen } from '{{scope}}/features';

// Thin shell: the screen lives in {{scope}}/features and the platform/i18n
// adapters are injected app-wide in app/providers.tsx (layered architecture).
export default function SignInPage() {
  return <SignInScreen />;
}
