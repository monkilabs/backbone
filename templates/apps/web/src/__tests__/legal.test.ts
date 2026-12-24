import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openMarkers, readLegalText } from '../lib/legal';

jest.mock('../i18n/routing', () => ({ routing: { locales: ['en', 'cs'], defaultLocale: 'en' } }));

let app: string;
const write = (file: string, text: string) => {
  mkdirSync(join(app, 'content/legal', file, '..'), { recursive: true });
  writeFileSync(join(app, 'content/legal', file), text);
};

beforeEach(() => {
  app = mkdtempSync(join(tmpdir(), 'legal-'));
  jest.spyOn(process, 'cwd').mockReturnValue(app);
  write('en/privacy.md', '# Privacy');
  write('en/terms.md', '# Terms');
});

afterEach(() => {
  jest.restoreAllMocks();
  rmSync(app, { recursive: true, force: true });
});

describe('a legal text', () => {
  it('is the one written in the language of the page', async () => {
    write('cs/privacy.md', '# Soukromí');

    expect(await readLegalText('privacy', 'cs')).toEqual({ markdown: '# Soukromí', locale: 'cs' });
    expect(await readLegalText('privacy', 'en')).toEqual({ markdown: '# Privacy', locale: 'en' });
  });

  it('is the English one, and says so, where there is no translation', async () => {
    expect(await readLegalText('terms', 'cs')).toEqual({ markdown: '# Terms', locale: 'en' });
  });

  it('is never read from a folder that the address makes up', async () => {
    write('de/terms.md', '# Not a language of this app');

    expect((await readLegalText('terms', 'de')).markdown).toBe('# Terms');
    expect((await readLegalText('terms', '../legal/de')).markdown).toBe('# Terms');
  });

  it('fails when even the English one is missing', async () => {
    rmSync(join(app, 'content/legal/en/terms.md'));

    await expect(readLegalText('terms', 'cs')).rejects.toThrow('ENOENT');
  });

  it('fails when a translation is there and cannot be read', async () => {
    mkdirSync(join(app, 'content/legal/cs/terms.md'), { recursive: true });

    await expect(readLegalText('terms', 'cs')).rejects.toThrow('EISDIR');
  });

  it('fails on a company fact there is none of', async () => {
    write('en/terms.md', 'Run by {{company.nmae}}.');

    await expect(readLegalText('terms', 'en')).rejects.toThrow('Unknown company fact {{company.nmae}}');
  });
});

describe('the open markers of a text', () => {
  it('are its texts in square brackets, in order', () => {
    expect(openMarkers('Run by [company name].\n\n## Data\n\n[What you\ncollect.] Since [date].')).toEqual([
      '[company name]',
      '[What you collect.]',
      '[date]',
    ]);
  });

  it('are none once everything is filled in', () => {
    expect(openMarkers('Run by Example Ltd. See [the authority](https://example.com) \\[sic].')).toEqual([]);
  });

  it('count a marker beside a link', () => {
    expect(openMarkers('[The authority](https://example.com), [its address]')).toEqual(['[its address]']);
  });
});
