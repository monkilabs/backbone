import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { CliOptions } from '../types.js';
import { forDeployBackend } from './github-actions.js';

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

export async function generateDokku(
  _projectName: string,
  outDir: string,
  options: CliOptions,
): Promise<void> {
  await writeDockerignore(outDir);

  // Nx + Next.js gets the hardened Dockerfile (BUILDPLATFORM build stages,
  // non-root runner, NEXT_PUBLIC build args) at apps/web/Dockerfile — the
  // path the build-web-image composite action builds from.
  if (options.monorepo === 'nx' && options.framework === 'nextjs') {
    const dockerfileTemplate = join(CI_TEMPLATE_DIR, 'Dockerfile');
    const s = await stat(dockerfileTemplate).catch(() => null);
    if (!s?.isFile()) {
      throw new Error(`[Dokku] Dockerfile template not found: ${dockerfileTemplate}`);
    }
    await mkdir(join(outDir, 'apps', 'web'), { recursive: true });
    // Its supabase-deploy build args match the ones build-web-image passes.
    const dockerfile = forDeployBackend(await readFile(dockerfileTemplate, 'utf8'), options.backend);
    await writeFile(join(outDir, 'apps', 'web', 'Dockerfile'), dockerfile, 'utf8');
    return;
  }

  const buildCommand =
    options.monorepo === 'nx'
      ? 'npx nx build web'
      : 'npx turbo build --filter=web';

  const dockerfile =
    options.framework === 'nextjs'
      ? `FROM node:24-alpine AS builder
WORKDIR /app
COPY . .
RUN npm ci
RUN ${buildCommand}

FROM node:24-alpine AS runner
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
      : `FROM node:24-alpine AS builder
WORKDIR /app
COPY . .
RUN npm ci
RUN ${buildCommand}

FROM node:24-alpine AS runner
WORKDIR /app
RUN npm install -g serve@14
COPY --from=builder /app/apps/web/dist ./dist
EXPOSE 3000
CMD ["serve", "-s", "dist", "-l", "3000"]
`;

  await writeFile(join(outDir, 'Dockerfile'), dockerfile, 'utf8');
}
