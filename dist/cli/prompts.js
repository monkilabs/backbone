import * as clack from '@clack/prompts';
export async function collectOptions(projectName) {
    clack.intro('🏗  BACKBONE — Nx monorepo scaffolding');
    const backend = await clack.select({
        message: 'Select a backend:',
        options: [
            { value: 'convex', label: 'Convex', hint: 'Real-time serverless backend' },
            { value: 'supabase', label: 'Supabase', hint: 'Postgres + Auth + Storage' },
        ],
    });
    if (clack.isCancel(backend)) {
        clack.cancel('Setup cancelled.');
        process.exit(0);
    }
    clack.outro('Options collected — scaffolding your project…');
    return { projectName, backend };
}
//# sourceMappingURL=prompts.js.map