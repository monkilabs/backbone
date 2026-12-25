import { UnleashProvider } from '@monkilabs/flags/client';
import { evaluateFlags, getDefinitionsWithFallback } from '../lib/unleash';
import { Flag } from './flag';

export const dynamic = 'force-dynamic';

export default async function Page() {
  const definitions = await getDefinitionsWithFallback();
  return (
    <UnleashProvider bootstrapToggles={definitions ? evaluateFlags(definitions).toggles : []}>
      <Flag name="in-the-snapshot" />
      <Flag name="on-the-server" />
    </UnleashProvider>
  );
}
