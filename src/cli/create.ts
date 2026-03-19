import * as clack from '@clack/prompts';
import { join } from 'node:path';
import { generateNxWorkspace } from './generators/nx.js';
import { generateNextjsApp } from './generators/nextjs.js';
import { generateIonicApp } from './generators/ionic.js';
import { generateUiLib } from './generators/ui-lib.js';
import { generateLlmLib } from './generators/llm-lib.js';
import { generateEmailLib } from './generators/email-lib.js';
import { generateConvex } from './generators/convex.js';
import { generateSupabase } from './generators/supabase.js';
import { generateGithubActions } from './generators/github-actions.js';
import { generateReadme } from './generators/readme.js';
import type { CliOptions } from './prompts.js';

export async function create(options: CliOptions): Promise<void> {
  const outDir = join(process.cwd(), options.projectName);
  const spinner = clack.spinner();

  try {
    spinner.start('Generating Nx workspace…');
    await generateNxWorkspace(options.projectName, outDir);
    spinner.stop('Nx workspace created');

    spinner.start('Generating Next.js app…');
    await generateNextjsApp(options.projectName, outDir);
    spinner.stop('Next.js app created');

    spinner.start('Generating Ionic app…');
    await generateIonicApp(options.projectName, outDir);
    spinner.stop('Ionic app created');

    spinner.start('Generating UI library…');
    await generateUiLib(options.projectName, outDir);
    spinner.stop('UI library created');

    spinner.start('Generating LLM library…');
    await generateLlmLib(options.projectName, outDir);
    spinner.stop('LLM library created');

    spinner.start('Generating Email library…');
    await generateEmailLib(options.projectName, outDir);
    spinner.stop('Email library created');

    if (options.backend === 'convex') {
      spinner.start('Generating Convex backend…');
      await generateConvex(options.projectName, outDir);
      spinner.stop('Convex backend created');
    } else {
      spinner.start('Generating Supabase backend…');
      await generateSupabase(options.projectName, outDir);
      spinner.stop('Supabase backend created');
    }

    spinner.start('Generating GitHub Actions workflows…');
    await generateGithubActions(options.projectName, outDir, options.backend);
    spinner.stop('GitHub Actions workflows created');

    spinner.start('Generating README…');
    await generateReadme(options.projectName, outDir, options.backend);
    spinner.stop('README created');
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    clack.log.error(message);
    throw err;
  }

  clack.log.success(
    [
      `✅ Project "${options.projectName}" scaffolded successfully!`,
      '',
      'Next steps:',
      `  cd ${options.projectName}`,
      '  npm install',
      '  npx nx run-many --target=build --all',
    ].join('\n'),
  );
}
