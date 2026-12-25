import { checkMailServers, type CheckOptions, type EmailVerdict } from './dns.js';
import { emailDomain, isThrowawayDomain } from './list.js';

export { checkMailServers, isReservedForTesting, THROWAWAY_MAIL_HOSTS } from './dns.js';
export type { CheckOptions, EmailVerdict } from './dns.js';
export { emailDomain, isThrowawayDomain, THROWAWAY_EMAIL_DOMAINS } from './list.js';

/**
 * Whether sign-up may use this address: first the list, which needs no
 * network, then the domain's mail servers over DNS. Text that is not one plain
 * address is `malformed`: nobody can say where a mail service would take it.
 */
export async function checkSignUpEmail(email: string, options: CheckOptions = {}): Promise<EmailVerdict> {
  const domain = emailDomain(email);
  if (domain === null) return 'malformed';
  if (isThrowawayDomain(domain)) return 'throwaway';
  return checkMailServers(email, options);
}
