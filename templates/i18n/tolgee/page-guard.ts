/**
 * Truncation guard for the Tolgee translations snapshot.
 *
 * Its own module so the one rule that stands between a short Tolgee response
 * and deleted translations is tested on its own, apart from run-push.ts.
 */

/** Max page size we ask Tolgee for in one round-trip. */
export const PAGE_SIZE = 2000;

export interface TolgeeTranslationsResponse {
  _embedded?: {
    keys?: Array<{
      keyId: number;
      keyName: string;
      keyNamespace: string | null;
      translations: Record<string, { id?: number; text?: string | null } | undefined>;
    }>;
  };
  page?: { totalElements?: number };
}

/**
 * Refuse to proceed on a truncated page.
 *
 * The snapshot this guards is the sole basis for the push's "removed" diff, and
 * that step DELETES every key it doesn't see — so a short response silently
 * destroys translations.
 *
 * Compares against the rows that actually came back, not the size we *asked*
 * for: a server that caps page size below {@link PAGE_SIZE} returns a truncated
 * page even for a namespace smaller than `PAGE_SIZE`, which a
 * `totalElements > PAGE_SIZE` check would wave through.
 *
 * `totalElements` is scoped by `filterNamespace`, so this compares like with
 * like and cannot fire spuriously on a project with several namespaces. A
 * response with no `page` metadata is treated as complete: there is nothing to
 * compare against, and failing closed there would block every push.
 */
export function assertFullPage(resp: TolgeeTranslationsResponse, namespace: string): void {
  const received = resp._embedded?.keys?.length ?? 0;
  const totalElements = resp.page?.totalElements;
  if (typeof totalElements === 'number' && totalElements > received) {
    throw new Error(
      `Tolgee reports ${totalElements} keys for namespace "${namespace}" but returned ` +
        `only ${received} in one page (requested ${PAGE_SIZE}). Refusing to continue: ` +
        `the ${totalElements - received} unfetched key(s) would be treated as deleted. ` +
        `Implement paging in fetchRemoteEnglish before pushing again.`,
    );
  }
}
