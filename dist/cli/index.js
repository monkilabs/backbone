import { collectOptions } from './prompts.js';
import { create } from './create.js';
export async function main() {
    const projectName = process.argv[2];
    if (!projectName) {
        console.error('Error: project name is required.');
        process.exit(1);
    }
    if (!/^[a-z][a-z0-9-]*$/.test(projectName)) {
        console.error(`Error: invalid project name "${projectName}". Must match /^[a-z][a-z0-9-]*$/`);
        process.exit(1);
    }
    try {
        const options = await collectOptions(projectName);
        await create(options);
    }
    catch (err) {
        console.error(err);
        process.exit(1);
    }
}
//# sourceMappingURL=index.js.map