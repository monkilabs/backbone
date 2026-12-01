/**
 * NOTE: This test file depends on `src/cli/index.ts` which was expected to be
 * created by the `cli-entry` agent task but was not found on disk.
 * Tests will fail with "module not found" until that file is created.
 *
 * Expected contract for src/cli/index.ts:
 *   - exports `main(): Promise<void>`
 *   - reads project name from process.argv[2]
 *   - calls process.exit(1) if argv[2] is missing
 *   - calls process.exit(1) if argv[2] doesn't match /^[a-z][a-z0-9-]*$/
 *   - calls collectOptions(projectName) then create(options) on valid input
 *   - calls process.exit(1) on unhandled error
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('../cli/prompts.js', () => ({
  collectOptions: vi.fn(),
}));
vi.mock('../cli/create.js', () => ({
  create: vi.fn(),
}));
vi.mock('../cli/setupDb.js', () => ({
  setupDatabase: vi.fn(),
}));

import { main } from '../cli/index.js';
import { collectOptions } from '../cli/prompts.js';
import { create } from '../cli/create.js';
import { setupDatabase } from '../cli/setupDb.js';
import { join } from 'node:path';

describe('main()', () => {
  let exitSpy: ReturnType<typeof vi.spyOn>;
  const originalArgv = process.argv;

  beforeEach(() => {
    vi.clearAllMocks();
    exitSpy = vi.spyOn(process, 'exit').mockImplementation(((code: number) => {
      throw new Error(`PROCESS_EXIT_${code}`);
    }) as never);
  });

  afterEach(() => {
    process.argv = originalArgv;
    vi.restoreAllMocks();
  });

  describe('missing project name', () => {
    it('calls process.exit(1) when argv[2] is absent', async () => {
      process.argv = ['node', 'cli'];

      await expect(main()).rejects.toThrow();
      expect(exitSpy).toHaveBeenCalledWith(1);
    });

    it('does not call collectOptions or create', async () => {
      process.argv = ['node', 'cli'];

      await expect(main()).rejects.toThrow();
      expect(collectOptions).not.toHaveBeenCalled();
      expect(create).not.toHaveBeenCalled();
    });
  });

  describe('invalid project name', () => {
    it('calls process.exit(1) for names with uppercase letters', async () => {
      process.argv = ['node', 'cli', 'My_Invalid Name'];

      await expect(main()).rejects.toThrow();
      expect(exitSpy).toHaveBeenCalledWith(1);
    });

    it('calls process.exit(1) for names starting with a digit', async () => {
      process.argv = ['node', 'cli', '1bad-name'];

      await expect(main()).rejects.toThrow();
      expect(exitSpy).toHaveBeenCalledWith(1);
    });

    it('calls process.exit(1) for names with spaces', async () => {
      process.argv = ['node', 'cli', 'bad name'];

      await expect(main()).rejects.toThrow();
      expect(exitSpy).toHaveBeenCalledWith(1);
    });

    it('does not call collectOptions or create', async () => {
      process.argv = ['node', 'cli', 'InvalidName'];

      await expect(main()).rejects.toThrow();
      expect(collectOptions).not.toHaveBeenCalled();
      expect(create).not.toHaveBeenCalled();
    });

    it('calls process.exit(1) for reserved name: node_modules', async () => {
      process.argv = ['node', 'cli', 'node_modules'];

      await expect(main()).rejects.toThrow();
      expect(exitSpy).toHaveBeenCalledWith(1);
    });

    it('calls process.exit(1) for reserved name: dist', async () => {
      process.argv = ['node', 'cli', 'dist'];

      await expect(main()).rejects.toThrow();
      expect(exitSpy).toHaveBeenCalledWith(1);
    });
  });

  describe('valid project name', () => {
    const options = {
      projectName: 'valid-app',
      monorepo: 'nx' as const,
      framework: 'nextjs' as const,
      backend: 'convex' as const,
      cms: 'none' as const,
      testing: 'playwright' as const,
      deployment: 'none' as const,
      mobile: 'ionic' as const,
      packages: { uiLib: true, emailLib: true, llmLib: true },
      payments: 'none' as const,
      observability: 'none' as const,
    };

    beforeEach(() => {
      process.argv = ['node', 'cli', 'valid-app'];
      vi.mocked(collectOptions).mockResolvedValue(options);
      vi.mocked(create).mockResolvedValue(undefined);
      // Valid flow should not call exit — override spy to not throw
      exitSpy.mockImplementation((() => undefined) as never);
    });

    it('calls collectOptions with the project name and no provided options', async () => {
      await main();
      expect(collectOptions).toHaveBeenCalledWith('valid-app', {});
    });

    it('calls create with the options returned by collectOptions', async () => {
      await main();
      expect(create).toHaveBeenCalledWith(options);
    });

    it('does NOT call process.exit(1)', async () => {
      await main();
      expect(exitSpy).not.toHaveBeenCalledWith(1);
    });

    it('resolves without throwing', async () => {
      await expect(main()).resolves.toBeUndefined();
    });

    it('sets up no database unless asked', async () => {
      await main();
      expect(setupDatabase).not.toHaveBeenCalled();
    });

    it('with --setup-db, sets up the database in the new project once it is written', async () => {
      process.argv = ['node', 'cli', 'valid-app', '--setup-db', '--admin', 'ada@example.com'];
      await main();
      expect(create).toHaveBeenCalled();
      expect(setupDatabase).toHaveBeenCalledWith(join(process.cwd(), 'valid-app'), 'ada@example.com');
      expect(vi.mocked(create).mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(setupDatabase).mock.invocationCallOrder[0]);
    });

    it('refuses --setup-db for another backend, before writing anything', async () => {
      process.argv = ['node', 'cli', 'valid-app', '--setup-db'];
      vi.mocked(collectOptions).mockResolvedValue({ ...options, backend: 'supabase' });
      vi.spyOn(console, 'error').mockImplementation(() => undefined);
      await main();
      expect(exitSpy).toHaveBeenCalledWith(1);
      expect(create).not.toHaveBeenCalled();
      expect(setupDatabase).not.toHaveBeenCalled();
    });
  });

  describe('error propagation', () => {
    it('calls process.exit(1) when create() throws', async () => {
      process.argv = ['node', 'cli', 'valid-app'];
      vi.mocked(collectOptions).mockResolvedValue({
        projectName: 'valid-app',
        monorepo: 'nx',
        framework: 'nextjs',
        backend: 'convex',
        cms: 'none',
        testing: 'playwright',
        deployment: 'none',
        mobile: 'ionic',
        packages: { uiLib: true, emailLib: true, llmLib: true },
        payments: 'none',
        observability: 'none',
      });
      vi.mocked(create).mockRejectedValue(new Error('scaffold failed'));

      await expect(main()).rejects.toThrow();
      expect(exitSpy).toHaveBeenCalledWith(1);
    });

    it('calls process.exit(1) when collectOptions() throws', async () => {
      process.argv = ['node', 'cli', 'valid-app'];
      vi.mocked(collectOptions).mockRejectedValue(new Error('prompt failed'));

      await expect(main()).rejects.toThrow();
      expect(exitSpy).toHaveBeenCalledWith(1);
    });
  });
});
