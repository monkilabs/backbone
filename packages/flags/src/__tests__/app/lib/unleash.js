import { createGetDefinitions } from '@monkilabs/flags';

export { evaluateFlags } from '@unleash/nextjs';

export const getDefinitionsWithFallback = createGetDefinitions({
  loadSnapshot: async () => {
    try {
      return await import('./unleash-snapshot.json');
    } catch {
      return null;
    }
  },
});
