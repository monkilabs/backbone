/** The company that runs this app, as its register has it. */
export interface Company {
  name: string;
  /** The company number. */
  id: string;
  street: string;
  postalCode: string;
  city: string;
  /** The number of its entry in the companies register. */
  registerNumber: string;
}

/**
 * Fill these in once. Every legal text takes them from here, so a new address
 * is one edit and not one per page and language.
 */
export const COMPANY: Company = {
  name: '',
  id: '',
  street: '',
  postalCode: '',
  city: '',
  registerNumber: '',
};

/** What a page shows for a fact that is still blank, so that nobody misses the gap. */
const MARKERS: Company = {
  name: '[company name]',
  id: '[company number]',
  street: '[street]',
  postalCode: '[postal code]',
  city: '[city]',
  registerNumber: '[register number]',
};

/**
 * Puts the company's facts in place of `{{company.name}}`, `{{company.id}}`,
 * `{{company.address}}` and `{{company.registerNumber}}`. Any other
 * `{{company.…}}` is a typo that visitors would read, so it throws.
 */
export function fillCompanyFacts(text: string, company: Company = COMPANY): string {
  const fact = (key: keyof Company) => company[key].trim() || MARKERS[key];
  const facts = new Map([
    ['company.name', fact('name')],
    ['company.id', fact('id')],
    ['company.address', `${fact('street')}, ${fact('postalCode')} ${fact('city')}`],
    ['company.registerNumber', fact('registerNumber')],
  ]);
  return text.replace(/\{\{\s*(company\b[^{}]*?)\s*\}\}/gi, (placeholder, key: string) => {
    const value = facts.get(key);
    if (value === undefined) {
      throw new Error(`Unknown company fact ${placeholder}. Known: ${[...facts.keys()].join(', ')}`);
    }
    return value;
  });
}
