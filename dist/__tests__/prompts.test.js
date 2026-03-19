import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as clack from '@clack/prompts';
vi.mock('@clack/prompts', () => ({
    intro: vi.fn(),
    outro: vi.fn(),
    select: vi.fn(),
    isCancel: vi.fn().mockReturnValue(false),
    cancel: vi.fn(),
}));
import { collectOptions } from '../cli/prompts.js';
describe('collectOptions()', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        // Default: not cancelled
        vi.mocked(clack.isCancel).mockReturnValue(false);
    });
    afterEach(() => {
        vi.restoreAllMocks();
    });
    describe('happy path — backend: convex', () => {
        it('resolves with correct projectName and backend', async () => {
            vi.mocked(clack.select).mockResolvedValue('convex');
            const result = await collectOptions('my-app');
            expect(result).toEqual({ projectName: 'my-app', backend: 'convex' });
        });
        it('calls clack.intro() exactly once', async () => {
            vi.mocked(clack.select).mockResolvedValue('convex');
            await collectOptions('my-app');
            expect(clack.intro).toHaveBeenCalledOnce();
        });
        it('calls clack.outro() exactly once', async () => {
            vi.mocked(clack.select).mockResolvedValue('convex');
            await collectOptions('my-app');
            expect(clack.outro).toHaveBeenCalledOnce();
        });
    });
    describe('happy path — backend: supabase', () => {
        it('resolves with backend: supabase', async () => {
            vi.mocked(clack.select).mockResolvedValue('supabase');
            const result = await collectOptions('my-app');
            expect(result).toEqual({ projectName: 'my-app', backend: 'supabase' });
        });
        it('preserves the passed projectName unchanged', async () => {
            vi.mocked(clack.select).mockResolvedValue('supabase');
            const result = await collectOptions('cool-project');
            expect(result.projectName).toBe('cool-project');
        });
        it('calls intro and outro each exactly once', async () => {
            vi.mocked(clack.select).mockResolvedValue('supabase');
            await collectOptions('my-app');
            expect(clack.intro).toHaveBeenCalledOnce();
            expect(clack.outro).toHaveBeenCalledOnce();
        });
    });
    describe('cancellation', () => {
        it('calls process.exit(0) when user cancels', async () => {
            const cancelSymbol = Symbol('cancel');
            vi.mocked(clack.select).mockResolvedValue(cancelSymbol);
            vi.mocked(clack.isCancel).mockReturnValue(true);
            const exitSpy = vi.spyOn(process, 'exit').mockImplementation((() => {
                throw new Error('PROCESS_EXIT_0');
            }));
            await expect(collectOptions('my-app')).rejects.toThrow('PROCESS_EXIT_0');
            expect(exitSpy).toHaveBeenCalledWith(0);
        });
        it('calls clack.cancel() with a message before exiting', async () => {
            const cancelSymbol = Symbol('cancel');
            vi.mocked(clack.select).mockResolvedValue(cancelSymbol);
            vi.mocked(clack.isCancel).mockReturnValue(true);
            vi.spyOn(process, 'exit').mockImplementation((() => {
                throw new Error('exit');
            }));
            await expect(collectOptions('my-app')).rejects.toThrow();
            expect(clack.cancel).toHaveBeenCalledOnce();
        });
    });
});
//# sourceMappingURL=prompts.test.js.map