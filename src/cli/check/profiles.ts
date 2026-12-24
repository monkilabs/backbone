import { installedBy, type Repo } from './repo.js';

/** The parts a repo can have. A check that belongs to other parts doesn't apply to it. */
export const PROFILES = ['web', 'mobile', 'convex', 'supabase'] as const;
export type Profile = (typeof PROFILES)[number];

export const isProfile = (value: unknown): value is Profile => (PROFILES as readonly unknown[]).includes(value);

const SIGNS: Record<Profile, { packages: string[]; files: RegExp }> = {
  // Wide on purpose: a site this misses would lose its E2E check. An Ionic app counts too.
  web: { packages: ['next', 'astro', 'vite', 'react-dom'], files: /(^|\/)(next|astro|vite)\.config\.[cm]?[jt]s$/ },
  mobile: { packages: ['@ionic/react', '@capacitor/core', 'expo'], files: /(^|\/)capacitor\.config\.(ts|js|json)$/ },
  convex: { packages: ['convex'], files: /(^|\/)convex\/schema\.ts$/ },
  supabase: { packages: ['@supabase/supabase-js', '@supabase/ssr'], files: /(^|\/)supabase\/config\.toml$/ },
};

/** The profiles a repo's packages and config files show. */
export function detectProfiles(repo: Repo): Profile[] {
  const installed = new Set(repo.packages.flatMap((pkg) => Object.keys(installedBy(pkg))));
  return PROFILES.filter((profile) => {
    const { packages, files } = SIGNS[profile];
    return packages.some((name) => installed.has(name)) || repo.files.some((file) => files.test(file));
  });
}
