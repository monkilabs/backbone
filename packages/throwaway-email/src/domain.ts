/** The lower-cased domain of an address, or null when it has none. */
export function emailDomain(email: string): string | null {
  const at = email.lastIndexOf('@');
  const domain = at < 0 ? '' : email.slice(at + 1).trim().toLowerCase().replace(/\.+$/, '');
  return domain.includes('.') ? domain : null;
}
