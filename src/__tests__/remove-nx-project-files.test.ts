import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtemp, mkdir, readFile, rm, writeFile, access } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { removeNxProjectFiles } from '../cli/create.js';

/* Turborepo scaffolds drop the Nx project.json files the shared templates carry. */

const NX_PROJECT = JSON.stringify({ name: 'x', $schema: '../node_modules/nx/schemas/project-schema.json' });
let out: string;

const exists = (path: string) => access(join(out, path)).then(() => true, () => false);
async function put(path: string, content: string) {
  await mkdir(join(out, path, '..'), { recursive: true });
  await writeFile(join(out, path), content);
}

beforeEach(async () => {
  out = await mkdtemp(join(tmpdir(), 'backbone-turbo-'));
});
afterEach(async () => {
  await rm(out, { recursive: true, force: true });
});

describe('removeNxProjectFiles', () => {
  it("removes a cleanup dir's own project.json, like convex/project.json", async () => {
    await put('convex/project.json', NX_PROJECT);
    await put('convex/schema.ts', 'export default {}');

    await removeNxProjectFiles(out);

    expect(await exists('convex/project.json')).toBe(false);
    expect(await exists('convex/schema.ts')).toBe(true);
  });

  it('removes the project.json files one level down, as before', async () => {
    await put('apps/web/project.json', NX_PROJECT);
    await put('packages/ui/project.json', NX_PROJECT);

    await removeNxProjectFiles(out);

    expect(await exists('apps/web/project.json')).toBe(false);
    expect(await exists('packages/ui/project.json')).toBe(false);
  });

  it('keeps a project.json that is not an Nx one', async () => {
    await put('convex/project.json', '{"name":"something else"}');

    await removeNxProjectFiles(out);

    expect(await readFile(join(out, 'convex/project.json'), 'utf8')).toBe('{"name":"something else"}');
  });

  it('copes with cleanup dirs that do not exist', async () => {
    await expect(removeNxProjectFiles(out)).resolves.toBeUndefined();
  });
});
