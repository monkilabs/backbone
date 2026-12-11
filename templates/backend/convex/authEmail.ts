/**
 * The one spelling of an address that sign-in uses everywhere: trimmed and
 * lower-cased, the way the Password provider's profile stores the account.
 * The auth library counts wrong codes per address exactly as it is given, so
 * any other spelling would start a fresh count against the same account, and
 * an address typed with other capitals would find no account or make a second.
 */
export function normalizeAuthEmail(email: string): string {
  return email.trim().toLowerCase();
}
