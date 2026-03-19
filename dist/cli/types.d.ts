export type BackendChoice = 'convex' | 'supabase';
export interface ScaffoldOptions {
    projectName: string;
    backend: BackendChoice;
    outputDir: string;
}
export interface TemplateFile {
    src: string;
    dest: string;
}
//# sourceMappingURL=types.d.ts.map