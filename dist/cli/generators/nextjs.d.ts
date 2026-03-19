/**
 * Generates a Next.js 15 web app at `outDir/apps/web/` by copying
 * `src/cli/templates/apps/web/` and interpolating tokens.
 *
 * Token substitutions applied to all file contents:
 *   - `{{projectName}}` → `projectName`
 *   - `{{scope}}`       → `@monkilabs`
 *
 * The generated `apps/web/package.json` declares:
 *   - `next@^15.0.0`, `tailwindcss@^4.0.0`, `jest` with `ts-jest`, `@playwright/test`
 *
 * Styling uses Tailwind's base reset only — no color values, design tokens,
 * or layout CSS are added.
 */
export declare function generateNextjsApp(projectName: string, outDir: string): Promise<void>;
//# sourceMappingURL=nextjs.d.ts.map