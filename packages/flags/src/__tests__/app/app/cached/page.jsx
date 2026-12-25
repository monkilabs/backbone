import { evaluateFlags, getDefinitionsWithFallback } from '../../lib/unleash';

export const dynamic = 'force-dynamic';

/** Next.js keeps the answer for a second, and shows an old one while it asks for a new one. */
export default async function Page() {
  const definitions = await getDefinitionsWithFallback({ fetchOptions: { next: { revalidate: 1 } } });
  const { toggles } = evaluateFlags(definitions ?? { version: 2, features: [] });
  return toggles.map(({ name }) => <b key={name}>{`${name} is on`}</b>);
}
