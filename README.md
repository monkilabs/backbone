# BACKBONE

Scaffold a production-ready Nx monorepo for MonkiLabs projects.

## What you get

Running the CLI generates an Nx monorepo with:

- **Next.js** web app (`apps/web/`)
- **Ionic + Capacitor** mobile app (`apps/mobile/`)
- Shared **UI component library** (`packages/ui/`)
- **LLM prompts & tools library** with Resend email client (`packages/llm/`)
- **Convex** or **Supabase** backend (your choice)
- **Tailwind CSS** in both apps (no styling — blank slate)
- **Jest** unit tests + **Playwright** E2E tests
- **GitHub Actions** workflow for Coolify deployment on push to `main`

## Quickstart

```bash
npx @monkilabs/backbone my-app
```

The CLI will prompt you to select a backend (Convex or Supabase), then scaffold the project:

```bash
cd my-app
npm install
npx nx run-many --target=build --all
```

## Requirements

- Node.js ≥ 22.5.0

## Project name rules

Must be lowercase, start with a letter, and contain only letters, digits, and hyphens (e.g. `my-app`, `acme2`).

## Generated project structure

```
my-app/
├── apps/
│   ├── web/          # Next.js app
│   └── mobile/       # Ionic + Capacitor app
├── packages/
│   ├── ui/           # Shared UI component library
│   └── llm/          # LLM prompts, tools, Resend email client
├── convex/           # (if Convex selected)
├── supabase/         # (if Supabase selected)
├── docs/             # Documentation placeholder
├── templates/        # Templates placeholder
├── .github/workflows/deploy.yml
├── nx.json
├── tsconfig.base.json
├── playwright.config.ts
├── .env.example
└── package.json
```

## Deployment

The generated project includes a GitHub Actions workflow (`.github/workflows/deploy.yml`) that triggers a Coolify deployment on every push to `main`.

### Required GitHub Actions secret

| Secret | Description |
|--------|-------------|
| `COOLIFY_WEBHOOK_URL` | Your Coolify application webhook URL (see [Coolify docs](https://coolify.io/docs/)) |

Add the secret in your repo's **Settings → Secrets and variables → Actions**.

## Development

```bash
# Build the CLI
npm run build

# Run tests
npm test

# Watch mode
npm run dev        # TypeScript
npm run test:watch # Vitest
```
