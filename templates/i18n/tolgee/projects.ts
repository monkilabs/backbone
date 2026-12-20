/**
 * Registry of workspace projects that have translations to sync with Tolgee.
 *
 * A registry entry makes `tsx scripts/tolgee/push.ts --project=<name>` (and
 * its `pull` counterpart) work — the scripts read the registry, no
 * per-project code branches. It is not the whole wiring: the project also
 * needs its i18n targets and a place in i18n-push.yml (scripts/tolgee/README.md,
 * "Adding a new project"), which projects.test.ts checks.
 *
 * Conventions:
 *   - The key is the Nx project that carries the `i18n-*` targets.
 *   - `messagesDir` is workspace-relative.
 *   - `namespace` is the Tolgee namespace. One Tolgee project can hold
 *     several (the app's catalogs, its emails'), and translators see each
 *     under its own tab. It must be unique across projects.
 */

export interface I18nProject {
  /** Workspace-relative directory holding `<locale>.json` files. */
  messagesDir: string;
  /**
   * Tolgee namespace. Distinct namespaces let translators tell projects
   * apart in the Tolgee UI, and let pull/push scope key edits to one project
   * without leaking changes across others.
   */
  namespace: string;
}

export const I18N_PROJECTS = {
  web: {
    messagesDir: 'apps/web/messages',
    namespace: 'web',
  },
} as const satisfies Record<string, I18nProject>;

export type I18nProjectName = keyof typeof I18N_PROJECTS;

export function isI18nProjectName(name: string): name is I18nProjectName {
  return Object.prototype.hasOwnProperty.call(I18N_PROJECTS, name);
}

export function getProjectConfig(name: string): I18nProject {
  if (!isI18nProjectName(name)) {
    const known = Object.keys(I18N_PROJECTS).join(', ');
    throw new Error(`Unknown i18n project: "${name}". Known projects: ${known}.`);
  }
  return I18N_PROJECTS[name];
}

/**
 * Parse `--project=<name>` from `process.argv`. Exits the process with a
 * helpful message on missing/invalid input.
 */
export function parseProjectArg(argv: readonly string[]): I18nProjectName {
  const arg = argv.find((a) => a.startsWith('--project='));
  if (!arg) {
    const known = Object.keys(I18N_PROJECTS).join(', ');
    console.error(
      `\x1b[31m✗ Missing required --project=<name> argument. Known projects: ${known}.\x1b[0m`,
    );
    process.exit(1);
  }
  const value = arg.split('=')[1];
  if (!value || !isI18nProjectName(value)) {
    const known = Object.keys(I18N_PROJECTS).join(', ');
    console.error(
      `\x1b[31m✗ Invalid --project value "${value}". Known projects: ${known}.\x1b[0m`,
    );
    process.exit(1);
  }
  return value;
}
