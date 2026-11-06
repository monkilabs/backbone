<!-- Populated by agents. Add known issues here during sessions. -->

# Known Issues

Tracked issues, limitations, and accepted risks discovered during agent sessions. Agents check this file before starting work to avoid known pitfalls, and update it when new issues are found or existing ones are resolved.

## How to Use

- **Before starting work:** Scan for entries relevant to your task area
- **When discovering an issue:** Add a new row with the next available ID
- **When fixing an issue:** Update the status to `Closed` and add the resolution date

## Issues

| Issue ID | Status | Severity | Summary | Evidence | Root Cause | Solution Options |
|----------|--------|----------|---------|----------|------------|------------------|
| KI-001 | Open | Low | Generated CI's `nx affected -t typecheck` skips the ORM and CMS projects (prisma, drizzle, sanity, contentful, strapi) and the Expo app | `src/cli/generators/{prisma,drizzle,sanity,contentful,strapi}.ts` write project.json files without a `typecheck` target; Expo is not an Nx project (MON-695, 6 Nov 2026) | Those projects hold a few config files their own tools load (no tsconfig of their own), and each tool types them its own way | Add a per-tool `typecheck` target with a tsconfig once a project grows real TypeScript; type errors there surface in the tool's own dev/build until then |
| KI-002 | Open | Low | Every password reset in a generated Convex app holds an action for at least 2 s | `templates/backend/convex/auth.ts` RESET_MIN_DURATION_MS (MON-695) | Padding to a fixed floor is what keeps an existing account's reset (which sends mail) from answering measurably later than an unknown address's; a flood of resets costs action concurrency | Accepted trade-off. If a deployment's action concurrency becomes a bottleneck, send the reset email from a scheduled function so both paths return fast, then shorten the floor |

### Status Values

- **Open** — Issue is active and unresolved
- **Mitigated** — Workaround is in place but root cause remains
- **Closed** — Issue is fully resolved

### Severity Levels

- **Critical** — Blocks core functionality or causes data loss
- **High** — Significant impact on user experience or developer workflow
- **Medium** — Noticeable issue with a reasonable workaround
- **Low** — Minor inconvenience or cosmetic issue
