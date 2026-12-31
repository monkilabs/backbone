/** The Node major a scaffold's workflows and Dockerfile pin. */
export const TEMPLATE_NODE_MAJOR = 24;

/**
 * Single source of truth for dependency versions that appear in more than one
 * place (generator code and/or the workspace templates). `backbone check`
 * compares an existing repo with these. The Phase-0 smoke
 * gate caught a real instance of the failure mode this prevents: the stripe
 * generator pinned `^17` while the workspace template carried `^22`, and the
 * generator silently won — breaking every preset build.
 *
 * Bump versions here; `src/__tests__/versions.test.ts` keeps
 * `templates/nx/package.json` in agreement for the entries it also declares.
 */
export const TEMPLATE_VERSIONS = {
  stripe: '^22.0.0',
  // nx and every @nx/* package move together: Nx refuses mismatched plugin
  // versions. Nx 24 pins minimatch 11 exactly (11.0.8 in 24.1.1); the
  // `minimatch@11` override in templates/nx/package.json lifts it past
  // GHSA-3924-r96c-gp9w. Nx 24 also removed the @nx/eslint,
  // @nx/jest, @nx/next, @nx/vite and @nx/playwright executors, so the
  // project.json templates run those tools through nx:run-commands.
  nx: '^24.1.1',
  // backbone's devDependency matches, so the auth tests run on the release
  // generated apps install. Dependabot raises the devDependency; raise this
  // with it, or convex-auth/library.test.ts fails.
  convex: '^1.51.2',
  // A caret on 0.0.x allows this release only. convex/auth.ts wraps the
  // library's internals (Password's options.authorize, its error strings), so
  // read the diff and run the auth tests before moving it. In 0.0.99 a sign-up
  // for an address with an account counts a wrong password toward the lockout
  // and refuses a locked account with a new error. convex/auth.ts refuses such
  // a sign-up before the library runs, and answers that error, which only two
  // racing sign-ups can meet, as AccountExists. 0.0.100 fixes account-takeover
  // advisories and refuses email-verification for an already verified account
  // before it checks the code, which convex/auth.ts answers as a wrong code.
  // Its other changes (a reset that carries a code, a code or address that
  // isn't a string, account linking) need nothing from the wrapper, which
  // already refuses the first two. The auth tables are unchanged.
  convexDevAuth: '^0.0.100',
  // The peer range @convex-dev/auth 0.0.100 asks for (unchanged since 0.0.96).
  authCore: '^0.41.2',
  // The generated useAuth tells "Supabase answered" from "no answer" by the
  // status supabase-js reports, whose error classes changed within 2.x
  // (2.110 reports a 5xx as AuthRetryableFetchError). backbone's devDependency
  // matches, so its tests run the version generated apps install.
  supabaseJs: '^2.120.1',
  // The layout of every email. backbone's devDependency matches, so its tests
  // run the templates on the release generated apps install.
  emailKit: '^1.0.0',
  next: '^16.0.0',
  react: '^19.0.0',
  tailwindcss: '^4.0.0',
  ionicReact: '^9.0.0',
  capacitorCore: '^8.0.0',
  eslint: '^10.0.0',
  jest: '^30.0.0',
  astro: '^5.0.0',
  astrojsNode: '^9.0.0',
  astrojsCheck: '^0.9.0',
  vitest: '^4.0.0',
  typescript: '^5.0.0',
  tsx: '^4.0.0',
  turbo: '^2.0.0',
  // EXACT, the one entry without a caret. `opencastle init` and `sync` write
  // files whose content changes between releases, so two people on different
  // versions rewrite each other's on every sync. Finding the devDependency,
  // OpenCastle writes hooks that run `npx --no opencastle` (this pin) rather
  // than a version of their own. Raise it by hand to the release
  // `npm view opencastle version` prints; a generated repo's Dependabot then
  // moves its own copy, still exact (versioning-strategy: increase).
  opencastle: '1.22.0',
} as const;
