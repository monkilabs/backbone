import * as p from '@clack/prompts';
async function main() {
    p.intro('backbone — Nx monorepo scaffolder');
    const projectName = await p.text({
        message: 'Project name',
        placeholder: 'my-project',
        validate: (v) => (v.trim().length === 0 ? 'Project name is required' : undefined),
    });
    if (p.isCancel(projectName)) {
        p.cancel('Cancelled.');
        process.exit(0);
    }
    const backend = await p.select({
        message: 'Backend',
        options: [
            { value: 'convex', label: 'Convex' },
            { value: 'supabase', label: 'Supabase' },
        ],
    });
    if (p.isCancel(backend)) {
        p.cancel('Cancelled.');
        process.exit(0);
    }
    const outputDir = await p.text({
        message: 'Output directory',
        placeholder: `./${projectName}`,
        defaultValue: `./${projectName}`,
    });
    if (p.isCancel(outputDir)) {
        p.cancel('Cancelled.');
        process.exit(0);
    }
    const options = {
        projectName: projectName,
        backend: backend,
        outputDir: outputDir,
    };
    p.log.info(`Scaffolding ${options.projectName} with ${options.backend} backend into ${options.outputDir}`);
    // TODO: invoke scaffold runner with options
    p.outro('Done! Your Nx monorepo is ready.');
}
main().catch((err) => {
    console.error(err);
    process.exit(1);
});
//# sourceMappingURL=index.js.map