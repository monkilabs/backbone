import path from 'node:path';

// This app runs in a directory of the package, whose node_modules has what an app has: Next.js, React and @unleash/nextjs.
const root = path.resolve(import.meta.dirname, '..');

export default {
  turbopack: { root },
  outputFileTracingRoot: root,
  // There is a tsconfig.json only because @unleash/nextjs has TypeScript in it,
  // which Turbopack reads in a TypeScript app alone.
  typescript: { ignoreBuildErrors: true },
};
