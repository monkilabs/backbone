import * as p from '@clack/prompts';
import { isValidProjectName, CancelledError } from './cli/types.js';
import { collectOptions } from './cli/prompts.js';
import { create } from './cli/create.js';

async function main(): Promise<void> {
  // Interactive entry point — prompts for project name.
  // For CLI usage with argv, see src/cli/index.ts (used by bin/cli.mjs).
  const projectName = await p.text({
    message: 'Project name',
    placeholder: 'my-project',
    validate: (v) => {
      const trimmed = v.trim();
      if (trimmed.length === 0) return 'Project name is required';
      if (!isValidProjectName(trimmed)) {
        return 'Project name must start with a lowercase letter, contain only lowercase letters, numbers, hyphens, or underscores, be at most 214 characters, and must not be a reserved name';
      }
      return undefined;
    },
  });

  if (p.isCancel(projectName)) {
    p.cancel('Cancelled.');
    process.exit(0);
  }

  const options = await collectOptions(projectName as string);
  await create(options);
}

main().catch((err) => {
  if (err instanceof CancelledError) {
    process.exit(0);
  }
  console.error(err);
  process.exit(1);
});
