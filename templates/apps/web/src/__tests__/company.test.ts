import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fillCompanyFacts, type Company } from '../lib/company';

const FILLED: Company = {
  name: 'Example & Sons Ltd',
  id: '12345678',
  street: '1 Example Street',
  postalCode: '100 00',
  city: 'Exampleton',
  registerNumber: 'X 987',
};
const BLANK: Company = { name: '', id: '', street: '', postalCode: '', city: '', registerNumber: '' };

describe('the company facts in a text', () => {
  it('replace every placeholder, as often as it appears', () => {
    const text = '{{company.name}} ({{company.id}}), {{company.address}}, {{ company.registerNumber }}. {{company.name}}.';

    expect(fillCompanyFacts(text, FILLED)).toBe(
      'Example & Sons Ltd (12345678), 1 Example Street, 100 00 Exampleton, X 987. Example & Sons Ltd.',
    );
  });

  it('show a marker for each one that is blank', () => {
    expect(fillCompanyFacts('{{company.name}} {{company.id}} {{company.registerNumber}}', BLANK)).toBe(
      '[company name] [company number] [register number]',
    );
    expect(fillCompanyFacts('{{company.name}}', { ...FILLED, name: '  ' })).toBe('[company name]');
  });

  it('show which part of the address is blank', () => {
    expect(fillCompanyFacts('{{company.address}}', BLANK)).toBe('[street], [postal code] [city]');
    expect(fillCompanyFacts('{{company.address}}', { ...FILLED, postalCode: '' })).toBe(
      '1 Example Street, [postal code] Exampleton',
    );
  });

  it.each(['{{company.vat}}', '{{company.street}}', '{{Company.name}}', '{{company}}', '{{company.toString}}'])(
    'throw on %s, which is none of them',
    (placeholder) => {
      expect(() => fillCompanyFacts(`Run by ${placeholder}.`, FILLED)).toThrow(`Unknown company fact ${placeholder}`);
    },
  );
});

// An unknown fact throws when a visitor asks for the page. This finds it first.
const LEGAL = join(__dirname, '../../content/legal');
const texts = readdirSync(LEGAL, { recursive: true, encoding: 'utf8' }).filter((file) => file.endsWith('.md'));

it.each(texts)('content/legal/%s names only facts there are', (file) => {
  expect(fillCompanyFacts(readFileSync(join(LEGAL, file), 'utf8'), FILLED)).not.toContain('{{');
});
