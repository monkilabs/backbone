import { isValidProjectName, CancelledError } from './types.js';
import { parseCliArgs, resolveNonInteractiveOptions, UsageError, USAGE, type ParsedCliArgs } from './args.js';
import { collectOptions } from './prompts.js';
import { create } from './create.js';
import { join } from 'node:path';
import { setupDatabase } from './setupDb.js';
import { checkCommand } from './check.js';
import { unitCommand } from './unit.js';
import { lightCommand } from './light.js';

export async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  if (argv[0] === 'check') {
    process.exitCode = await checkCommand(argv.slice(1));
    return;
  }
  if (argv[0] === 'unit') {
    process.exitCode = await unitCommand(argv.slice(1));
    return;
  }
  if (argv[0] === 'light') {
    process.exitCode = await lightCommand(argv.slice(1));
    return;
  }

  let parsed: ParsedCliArgs;
  try {
    parsed = parseCliArgs(process.argv.slice(2));
  } catch (err) {
    if (err instanceof UsageError) {
      console.error(`Error: ${err.message}\n`);
      console.error(USAGE);
      process.exit(1);
      return;
    }
    throw err;
  }

  if (parsed.help) {
    console.log(USAGE);
    return;
  }

  const projectName = parsed.projectName;
  if (!projectName) {
    console.error('Error: project name is required.\n');
    console.error(USAGE);
    process.exit(1);
    return;
  }

  if (!isValidProjectName(projectName)) {
    console.error(`Error: invalid project name "${projectName}". Must match /^[a-z][a-z0-9_-]{0,213}$/ (max 214 chars) and must not be a reserved name.`);
    process.exit(1);
    return;
  }

  try {
    const options = parsed.nonInteractive
      ? resolveNonInteractiveOptions(projectName, parsed)
      : await collectOptions(projectName, parsed.provided);
    // Refused before anything is written: the setup is Convex's.
    if (parsed.setupDb && options.backend !== 'convex') {
      console.error(`Error: --setup-db sets up a local Convex backend; this project's backend is ${options.backend}.`);
      process.exit(1);
      return;
    }
    await create(options);
    if (parsed.setupDb) setupDatabase(join(process.cwd(), projectName), parsed.setupDb.admin);
  } catch (err) {
    if (err instanceof CancelledError) {
      process.exit(0);
      return;
    }
    console.error(err);
    process.exit(1);
  }
}
