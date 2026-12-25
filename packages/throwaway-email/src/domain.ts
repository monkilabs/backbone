/** The lower-cased domain of an address, or null when it has none. */
export function emailDomain(email: string): string | null {
  const at = email.lastIndexOf('@');
  // Up to the first character no domain has: mail services also take
  // `Jo <jo@example.com>`, and the rest of that would hide the domain from the list.
  const [domain = ''] = at < 0 ? [] : (/^[^\s<>()[\]{},;:"'\\/|]+/.exec(email.slice(at + 1).trim()) ?? []);
  const name = domain.toLowerCase().replace(/\.+$/, '');
  return name.includes('.') ? name : null;
}
