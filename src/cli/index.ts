import { isValidProjectName, CancelledError } from './types.js';
import { collectOptions } from './prompts.js';
import { create } from './create.js';

export async function main(): Promise<void> {
  const projectName = process.argv[2];

  if (!projectName) {
    console.error('Error: project name is required.');
    process.exit(1);
  }

  if (!isValidProjectName(projectName)) {
    console.error(`Error: invalid project name "${projectName}". Must match /^[a-z][a-z0-9_-]{0,213}$/ (max 214 chars) and must not be a reserved name.`);
    process.exit(1);
  }

  try {
    const options = await collectOptions(projectName);
    await create(options);
  } catch (err) {
    if (err instanceof CancelledError) {
      process.exit(0);
    }
    console.error(err);
    process.exit(1);
  }
}
