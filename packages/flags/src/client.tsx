'use client';

import { FlagProvider, type evaluateFlags } from '@unleash/nextjs';
import type { ReactNode } from 'react';

export interface UnleashProviderProps {
  children: ReactNode;
  /**
   * The toggles a server component evaluated for this page. They are the
   * client's first state, so the first render in the browser shows what the
   * server rendered, until the client has heard from the flag server itself.
   */
  bootstrapToggles?: ReturnType<typeof evaluateFlags>['toggles'];
}

/**
 * The Unleash client for `useFlag` and the other hooks of
 * `@unleash/nextjs/client`, with the address and token of the build
 * (NEXT_PUBLIC_UNLEASH_FRONTEND_API_URL and _TOKEN). A build without an address
 * has no flag server to ask: it gets no client and makes no request, and the
 * hooks answer that every flag is off.
 */
export function UnleashProvider({ children, bootstrapToggles }: UnleashProviderProps) {
  // Written out, because Next.js puts the value in where it reads this exact text.
  if (!process.env.NEXT_PUBLIC_UNLEASH_FRONTEND_API_URL) return <>{children}</>;
  return (
    <FlagProvider config={bootstrapToggles?.length ? { bootstrap: bootstrapToggles, bootstrapOverride: false } : undefined}>
      {children}
    </FlagProvider>
  );
}
