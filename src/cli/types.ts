export type BackendChoice = 'convex' | 'supabase';

export interface ScaffoldOptions {
  projectName: string;
  backend: BackendChoice;
  outputDir: string;
}

export interface TemplateFile {
  src: string;  // path relative to templates/
  dest: string; // path relative to project root
}
