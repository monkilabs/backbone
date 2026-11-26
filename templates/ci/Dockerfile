# Build stages run on BUILDPLATFORM (the runner's native arch); the runner
# stage inherits the target platform from `docker buildx --platforms`.
#
# Every FROM pins node:24-alpine by tag AND multi-arch index digest. The digest
# is what lets Dependabot's docker entry see that the tag was rebuilt and open
# a PR (see .github/dependabot.yml); on the tag alone it never opens one. The
# digest is the one this file was generated with, so the first Dependabot run
# may move it straight away. Keep the three FROM lines on the same digest.

# --- Install dependencies ---
FROM --platform=$BUILDPLATFORM node:24-alpine@sha256:116b800c3754b440ee0aa3ed2f20f5bf3d99a554bfd9adeea09ea8017f6e85f5 AS deps
WORKDIR /app
COPY package.json package-lock.json .npmrc ./
RUN npm ci

# --- Build the Next.js app ---
FROM --platform=$BUILDPLATFORM node:24-alpine@sha256:116b800c3754b440ee0aa3ed2f20f5bf3d99a554bfd9adeea09ea8017f6e85f5 AS builder
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .

# Build-time env vars (NEXT_PUBLIC_* are inlined into the client bundle and
# baked into the initial SSG render). Server-side reads additionally use the
# runtime values supplied by the deploy platform — keep both in sync.
ARG NEXT_PUBLIC_CONVEX_URL
ARG NEXT_PUBLIC_SITE_URL
# >>> supabase-deploy
# The Supabase client reads both in the browser, so without them every auth
# page throws. The anon key is public by design (RLS guards the data).
ARG NEXT_PUBLIC_SUPABASE_URL
ARG NEXT_PUBLIC_SUPABASE_ANON_KEY
# <<< supabase-deploy

ENV NEXT_PUBLIC_CONVEX_URL=$NEXT_PUBLIC_CONVEX_URL
ENV NEXT_PUBLIC_SITE_URL=$NEXT_PUBLIC_SITE_URL
# >>> supabase-deploy
ENV NEXT_PUBLIC_SUPABASE_URL=$NEXT_PUBLIC_SUPABASE_URL
ENV NEXT_PUBLIC_SUPABASE_ANON_KEY=$NEXT_PUBLIC_SUPABASE_ANON_KEY
# <<< supabase-deploy
ENV NX_DAEMON=false

RUN npx nx run web:build

# --- Production runner ---
FROM node:24-alpine@sha256:116b800c3754b440ee0aa3ed2f20f5bf3d99a554bfd9adeea09ea8017f6e85f5 AS runner
WORKDIR /app

ENV NODE_ENV=production

RUN addgroup --system --gid 1001 nodejs && \
    adduser --system --uid 1001 nextjs && \
    apk add --no-cache curl

# Copy standalone build output (mirrors monorepo structure)
COPY --from=builder /app/apps/web/public ./apps/web/public
COPY --from=builder --chown=nextjs:nodejs /app/apps/web/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/apps/web/.next/static ./apps/web/.next/static

USER nextjs

EXPOSE 3000
ENV PORT=3000
ENV HOSTNAME="0.0.0.0"

CMD ["node", "apps/web/server.js"]
