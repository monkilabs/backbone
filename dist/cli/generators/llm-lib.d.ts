/**
 * Generate the LLM library package under `outDir/packages/llm/`.
 *
 * Copies templates from `src/cli/templates/packages/llm/`, replacing
 * `{{projectName}}` and `{{scope}}` tokens in all file contents.
 * The output `package.json` will use the scoped name
 * `@monkilabs/<projectName>-llm`.
 */
export declare function generateLlmLib(projectName: string, outDir: string): Promise<void>;
//# sourceMappingURL=llm-lib.d.ts.map