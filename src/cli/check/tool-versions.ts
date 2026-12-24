import { TEMPLATE_NODE_MAJOR, TEMPLATE_VERSIONS } from '../versions.js';
import type { Profile } from './profiles.js';
import { installedBy, type Repo } from './repo.js';

export interface Tool {
  /** The check is `version-<id>`. */
  id: string;
  name: string;
  /** The major the templates ask for. */
  major: number;
  /** The npm package that carries the version. Node has none: its pins are in several files. */
  package?: string;
  profiles?: readonly Profile[];
}

const majorOf = (range: string): number => Number(/\d+/.exec(range)![0]);

/** Tools whose major decides what else works. A package below 1.0 has no major to compare. */
export const TOOLS: readonly Tool[] = [
  { id: 'node', name: 'Node.js', major: TEMPLATE_NODE_MAJOR },
  { id: 'typescript', name: 'TypeScript', package: 'typescript', major: majorOf(TEMPLATE_VERSIONS.typescript) },
  { id: 'nx', name: 'Nx', package: 'nx', major: majorOf(TEMPLATE_VERSIONS.nx) },
  { id: 'turbo', name: 'Turborepo', package: 'turbo', major: majorOf(TEMPLATE_VERSIONS.turbo) },
  { id: 'eslint', name: 'ESLint', package: 'eslint', major: majorOf(TEMPLATE_VERSIONS.eslint) },
  { id: 'jest', name: 'Jest', package: 'jest', major: majorOf(TEMPLATE_VERSIONS.jest) },
  { id: 'vitest', name: 'Vitest', package: 'vitest', major: majorOf(TEMPLATE_VERSIONS.vitest) },
  { id: 'react', name: 'React', package: 'react', major: majorOf(TEMPLATE_VERSIONS.react), profiles: ['web', 'mobile'] },
  { id: 'next', name: 'Next.js', package: 'next', major: majorOf(TEMPLATE_VERSIONS.next), profiles: ['web'] },
  { id: 'astro', name: 'Astro', package: 'astro', major: majorOf(TEMPLATE_VERSIONS.astro), profiles: ['web'] },
  { id: 'tailwind', name: 'Tailwind CSS', package: 'tailwindcss', major: majorOf(TEMPLATE_VERSIONS.tailwindcss), profiles: ['web', 'mobile'] },
  { id: 'ionic', name: 'Ionic', package: '@ionic/react', major: majorOf(TEMPLATE_VERSIONS.ionicReact), profiles: ['mobile'] },
  { id: 'capacitor', name: 'Capacitor', package: '@capacitor/core', major: majorOf(TEMPLATE_VERSIONS.capacitorCore), profiles: ['mobile'] },
  { id: 'convex', name: 'Convex', package: 'convex', major: majorOf(TEMPLATE_VERSIONS.convex), profiles: ['convex'] },
  { id: 'supabase', name: 'Supabase', package: '@supabase/supabase-js', major: majorOf(TEMPLATE_VERSIONS.supabaseJs), profiles: ['supabase'] },
  { id: 'stripe', name: 'Stripe', package: 'stripe', major: majorOf(TEMPLATE_VERSIONS.stripe) },
];

/** One place that says which version of a tool the repo uses. */
export interface Pin {
  range: string;
  where: string;
}

/** The highest major that one part of a range, such as `^15.2.0` or `<17`, lets in. */
function highestMajorOfComparator(comparator: string): number | undefined {
  if (/^(\*|x|latest)?$/i.test(comparator)) return Infinity;
  const match = /^(\^|~|>=|<=|>|<|=)?v?(\d+)(?:\.(\d+|x|\*))?(?:\.(\d+|x|\*))?(?:[-+][\w.-]+)?$/i.exec(comparator);
  if (!match) return undefined;
  const [, operator, major, minor, patch] = match;
  if (operator === '>' || operator === '>=') return Infinity;
  // `<17` and `<17.0.0` let in 16 at most; `<17.2` lets in 17.
  if (operator === '<' && !Number(minor ?? 0) && !Number(patch ?? 0)) return Number(major) - 1;
  return Number(major);
}

/**
 * The highest major a range lets in, Infinity when it has no upper end. Undefined
 * for what names no version: a tag, a path, `workspace:*`, `lts/*`.
 */
export function highestMajor(range: string): number | undefined {
  const alternatives = range
    .replace(/^npm:.+@/, '')
    .replace(/(\S+)\s+-\s+(\S+)/g, '>=$1 <=$2')
    .replace(/(\^|~|>=|<=|>|<|=)\s+/g, '$1')
    .split('||')
    .map((alternative) => alternative.trim().split(/\s+/).map(highestMajorOfComparator));
  if (alternatives.flat().includes(undefined)) return undefined;
  return Math.max(...(alternatives as number[][]).map((comparators) => Math.min(...comparators)));
}

function packagePins(repo: Repo, name: string): Pin[] {
  return repo.packages.flatMap((pkg) => {
    const installed = installedBy(pkg);
    const range = installed[name];
    // Expo fixes the React version of its app, so there it isn't the repo's choice.
    if (range === undefined || (name === 'react' && 'expo' in installed)) return [];
    return [{ range, where: pkg.dir === '' ? 'package.json' : `${pkg.dir}/package.json` }];
  });
}

const isDockerfile = (file: string): boolean => /(^|\/)(Dockerfile(\.[\w.-]+)?|[\w.-]+\.Dockerfile)$/.test(file);

/** The tag of every `FROM node:…`, with an `ARG` default filled in. */
function nodeImages(dockerfile: string): string[] {
  const defaults = new Map([...dockerfile.matchAll(/^\s*ARG\s+(\w+)=["']?([\w.-]+)/gm)].map(([, name, value]) => [name, value]));
  return [...dockerfile.matchAll(/^\s*FROM\s+(?:--\S+\s+)*(?:\S+\/)?node:(\S+)/gim)].map(([, tag]) =>
    // `24-alpine@sha256:…` is Node 24: the rest names the base image.
    tag!.replace(/\$\{?(\w+)[^}]*\}?/g, (all, name: string) => defaults.get(name) ?? all).replace(/[-@].*$/, ''),
  );
}

async function nodePins(repo: Repo): Promise<Pin[]> {
  const pins: Pin[] = repo.packages.flatMap(({ dir, json }) => {
    const range = json.engines?.node;
    return typeof range === 'string' ? [{ range, where: `engines in ${dir === '' ? '' : `${dir}/`}package.json` }] : [];
  });
  // Hidden files at the root are in `files`; only hidden folders are left out.
  for (const file of repo.files) {
    const text = async (): Promise<string> => (await repo.read(file)) ?? '';
    if (/(^|\/)\.(nvmrc|node-version)$/.test(file)) {
      pins.push({ range: (await text()).trim(), where: file });
    } else if (/(^|\/)\.tool-versions$/.test(file)) {
      for (const [, version] of (await text()).matchAll(/^nodejs[ \t]+(\S+)/gm)) pins.push({ range: version!, where: file });
    } else if (/^\.github\/(workflows|actions)\/.+\.ya?ml$/.test(file)) {
      const pinned = /^(?!\s*#).*?\bnode-version:[ \t]*["']?([\w.*]+)/gm;
      for (const [, version] of (await text()).matchAll(pinned)) pins.push({ range: version!, where: file });
    } else if (isDockerfile(file)) {
      for (const tag of nodeImages(await text())) pins.push({ range: tag, where: file });
    }
  }
  return pins;
}

export type VersionVerdict = { state: 'unused' } | { state: 'current' } | { state: 'behind'; pins: Pin[] };

/** Behind is a pin that keeps the templates' major out. A range that lets it in, or a newer one, is fine. */
export async function compareVersion(repo: Repo, tool: Tool): Promise<VersionVerdict> {
  const pins = tool.package === undefined ? await nodePins(repo) : packagePins(repo, tool.package);
  const readable = pins.flatMap((pin) => {
    const major = highestMajor(pin.range);
    return major === undefined ? [] : [{ pin, major }];
  });
  if (readable.length === 0) return { state: 'unused' };
  const behind = readable.filter(({ major }) => major < tool.major).map(({ pin }) => pin);
  return behind.length === 0 ? { state: 'current' } : { state: 'behind', pins: behind };
}

/** `22 in Dockerfile and .nvmrc, ^20 in package.json`: each version once, with all its places. */
export function describePins(pins: readonly Pin[]): string {
  const places = new Map<string, Set<string>>();
  for (const { range, where } of pins) places.set(range, (places.get(range) ?? new Set()).add(where));
  return [...places].map(([range, where]) => `${range} in ${[...where].join(' and ')}`).join(', ');
}
