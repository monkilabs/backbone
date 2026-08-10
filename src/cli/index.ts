import { isValidProjectName, CancelledError } from './types.js';
import { parseCliArgs, resolveNonInteractiveOptions, UsageError, USAGE, type ParsedCliArgs } from './args.js';
import { collectOptions } from './prompts.js';
import { create } from './create.js';
import { checkCommand } from './check.js';

export async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  if (argv[0] === 'check') {
    process.exitCode = await checkCommand(argv.slice(1));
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
    await create(options);
  } catch (err) {
    if (err instanceof CancelledError) {
      process.exit(0);
      return;
    }
    console.error(err);
    process.exit(1);
  }
}
