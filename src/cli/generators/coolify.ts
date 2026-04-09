import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { CliOptions } from '../types.js';

export async function generateCoolify(
  _projectName: string,
  outDir: string,
  options: CliOptions,
): Promise<void> {
  const buildCommand =
    options.monorepo === 'nx'
      ? 'npx nx build web'
      : 'npx turbo build --filter=web';

  const dockerfile =
    options.framework === 'nextjs'
      ? `FROM node:22-alpine AS builder
WORKDIR /app
COPY . .
RUN npm ci
RUN ${buildCommand}

FROM node:22-alpine AS runner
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
      : `FROM node:22-alpine AS builder
WORKDIR /app
COPY . .
RUN npm ci
RUN ${buildCommand}

FROM node:22-alpine AS runner
WORKDIR /app
RUN npm install -g serve@14
COPY --from=builder /app/apps/web/dist ./dist
EXPOSE 3000
CMD ["serve", "-s", "dist", "-l", "3000"]
`;

  await writeFile(join(outDir, 'Dockerfile'), dockerfile, 'utf8');
}
