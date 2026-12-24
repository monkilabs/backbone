import { THROWAWAY_EMAIL_DOMAINS } from './domains.js';

export { emailDomain } from './domain.js';
export { THROWAWAY_EMAIL_DOMAINS };

/**
 * On the throwaway list: the domain itself or any parent of it (`x.mail.tm`
 * for `mail.tm`). Asks nobody; new domains that no list has yet are for
 * `checkMailServers`.
 */
export function isThrowawayDomain(domain: string): boolean {
  const labels = domain.toLowerCase().split('.');
  for (let i = 0; i < labels.length - 1; i++) {
    if (THROWAWAY_EMAIL_DOMAINS.has(labels.slice(i).join('.'))) return true;
  }
  return false;
}
