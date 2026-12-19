import {
  REPO_TO_TOLGEE,
  TOLGEE_TO_REPO,
  TOLGEE_TARGETS,
  repoToTolgee,
  tolgeeToRepo,
  remapDownloadedFilename,
} from '../locale-map';
import { readdirSync } from 'node:fs';
import path from 'node:path';
import { firstTarget } from './fake-tolgee';

const messagesDir = path.resolve(__dirname, '..', '..', '..', 'apps/web/messages');

describe('locale-map', () => {
  it('round-trips every repo locale through Tolgee and back, with no two sharing a tag', () => {
    for (const [repo, tolgee] of Object.entries(REPO_TO_TOLGEE)) {
      expect(TOLGEE_TO_REPO[tolgee]).toBe(repo);
    }
    expect(Object.keys(TOLGEE_TO_REPO)).toHaveLength(Object.keys(REPO_TO_TOLGEE).length);
  });

  it('keeps the source language en under its own name', () => {
    expect(REPO_TO_TOLGEE.en).toBe('en');
  });

  // A catalog with no mapping is never pulled, and a mapping with no catalog
  // pulls a language the app does not serve.
  it('maps exactly the catalogs the web app has', () => {
    const catalogs = readdirSync(messagesDir)
      .filter((f) => f.endsWith('.json'))
      .map((f) => f.replace(/\.json$/, ''))
      .sort();
    expect(Object.keys(REPO_TO_TOLGEE).sort()).toEqual(catalogs);
  });

  it('targets every mapped language but the source', () => {
    expect(TOLGEE_TARGETS.has('en')).toBe(false);
    expect([...TOLGEE_TARGETS].sort()).toEqual(Object.values(REPO_TO_TOLGEE).filter((t) => t !== 'en').sort());
    expect(TOLGEE_TARGETS.size).toBeGreaterThan(0);
  });

  it('converts in both directions, and throws on a code it does not know', () => {
    const { tag, repo } = firstTarget();
    expect(repoToTolgee(repo)).toBe(tag);
    expect(tolgeeToRepo(tag)).toBe(repo);
    expect(() => repoToTolgee('xx')).toThrow(/Unknown repo locale/);
    expect(() => tolgeeToRepo('xx-YY')).toThrow(/Unknown Tolgee locale/);
  });

  it('remaps a downloaded file to its repo name, and passes anything else through', () => {
    const { tag, repo } = firstTarget();
    expect(remapDownloadedFilename(`${tag}.json`)).toBe(`${repo}.json`);
    expect(remapDownloadedFilename('something-weird.json')).toBe('something-weird.json');
    expect(remapDownloadedFilename('README.md')).toBe('README.md');
  });
});
