import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { CliOptions } from '../types.js';
import { TEMPLATE_NODE_MAJOR } from '../versions.js';
import { forDeployBackend, hasRichCi } from './github-actions.js';

const CI_TEMPLATE_DIR = join(
  dirname(fileURLToPath(import.meta.url)),
  '../../..',
  'templates',
  'ci',
);

/**
 * Every Dockerfile this generator writes builds with the repository root as
 * its context and copies all of it (`COPY . .`), so the ignore file ships with
 * each of them, at the context root where `docker build` looks for it.
 */
async function writeDockerignore(outDir: string): Promise<void> {
  const template = join(CI_TEMPLATE_DIR, 'dockerignore');
  const content = await readFile(template, 'utf8').catch((err: unknown) => {
    throw new Error(`[Dokku] .dockerignore template not found: ${template} (${String(err)})`);
  });
  await writeFile(join(outDir, '.dockerignore'), content, 'utf8');
}

/**
 * The route the deploy workflows' smoke check probes (the smoke-check action
 * of monkilabs/.github requires `"status":"ok"` from /api/public-health), with
 * the test that pins its answer. Written with the workflows that call the
 * check: Nx + Next.js + Playwright on Dokku.
 */
async function writePublicHealthRoute(outDir: string): Promise<void> {
  const routeDir = join(outDir, 'apps', 'web', 'src', 'app', 'api', 'public-health');
  const testDir = join(outDir, 'apps', 'web', 'src', '__tests__');
  await mkdir(routeDir, { recursive: true });
  await mkdir(testDir, { recursive: true });
  for (const [template, dest] of [
    ['route.ts', join(routeDir, 'route.ts')],
    ['route.test.ts', join(testDir, 'public-health.test.ts')],
  ] as const) {
    const src = join(CI_TEMPLATE_DIR, 'public-health', template);
    const content = await readFile(src, 'utf8').catch((err: unknown) => {
      throw new Error(`[Dokku] public-health template not found: ${src} (${String(err)})`);
    });
    await writeFile(dest, content, 'utf8');
  }
}

export async function generateDokku(
  _projectName: string,
  outDir: string,
  options: CliOptions,
): Promise<void> {
  await writeDockerignore(outDir);

  // Nx + Next.js gets the hardened Dockerfile (BUILDPLATFORM build stages,
  // non-root runner, NEXT_PUBLIC build args) at apps/web/Dockerfile — the
  // path the shared build-web-image action builds by default.
  if (options.monorepo === 'nx' && options.framework === 'nextjs') {
    const dockerfileTemplate = join(CI_TEMPLATE_DIR, 'Dockerfile');
    const s = await stat(dockerfileTemplate).catch(() => null);
    if (!s?.isFile()) {
      throw new Error(`[Dokku] Dockerfile template not found: ${dockerfileTemplate}`);
    }
    await mkdir(join(outDir, 'apps', 'web'), { recursive: true });
    // Its supabase-deploy build args match the ones the deploy workflows pass.
    const dockerfile = forDeployBackend(await readFile(dockerfileTemplate, 'utf8'), options.backend);
    await writeFile(join(outDir, 'apps', 'web', 'Dockerfile'), dockerfile, 'utf8');
    if (hasRichCi(options)) await writePublicHealthRoute(outDir);
    return;
  }

  const buildCommand =
    options.monorepo === 'nx'
      ? 'npx nx build web'
      : 'npx turbo build --filter=web';

  const dockerfile =
    options.framework === 'nextjs'
      ? `FROM node:${TEMPLATE_NODE_MAJOR}-alpine AS builder
WORKDIR /app
COPY . .
RUN npm ci
RUN ${buildCommand}

FROM node:${TEMPLATE_NODE_MAJOR}-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production
# Next.js standalone output preserves the monorepo directory structure.
# After COPY, /app/apps/web/server.js and /app/apps/web/.next/ exist at their original relative paths.
COPY --from=builder /app/apps/web/.next/standalone ./
COPY --from=builder /app/apps/web/.next/static ./apps/web/.next/static
COPY --from=builder /app/apps/web/public ./apps/web/public
EXPOSE 3000
CMD ["node", "apps/web/server.js"]
`
      : `FROM node:${TEMPLATE_NODE_MAJOR}-alpine AS builder
WORKDIR /app
COPY . .
RUN npm ci
RUN ${buildCommand}

FROM node:${TEMPLATE_NODE_MAJOR}-alpine AS runner
WORKDIR /app
RUN npm install -g serve@14
COPY --from=builder /app/apps/web/dist ./dist
EXPOSE 3000
CMD ["serve", "-s", "dist", "-l", "3000"]
`;

  await writeFile(join(outDir, 'Dockerfile'), dockerfile, 'utf8');
}
