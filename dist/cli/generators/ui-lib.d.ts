/**
 * Generate the UI library package under `outDir/packages/ui/`.
 *
 * Copies templates from `src/cli/templates/packages/ui/`, replacing
 * `{{projectName}}` and `{{scope}}` tokens in all file contents.
 * The output `package.json` will declare `tailwindcss@^4.0.0` and use the
 * scoped name `@monkilabs/<projectName>-ui`.
 */
export declare function generateUiLib(projectName: string, outDir: string): Promise<void>;
//# sourceMappingURL=ui-lib.d.ts.map