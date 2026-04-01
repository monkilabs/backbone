import { describe, it, expect, vi, beforeEach } from 'vitest';

// Mock @clack/prompts before importing create
vi.mock('@clack/prompts', () => ({
  spinner: vi.fn(() => ({ start: vi.fn(), stop: vi.fn() })),
  log: {
    error: vi.fn(),
    success: vi.fn(),
  },
}));

// Mock all generator modules
vi.mock('../cli/generators/nx.js', () => ({
  generateNxWorkspace: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('../cli/generators/nextjs.js', () => ({
  generateNextjsApp: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('../cli/generators/ionic.js', () => ({
  generateIonicApp: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('../cli/generators/ui-lib.js', () => ({
  generateUiLib: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('../cli/generators/llm-lib.js', () => ({
  generateLlmLib: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('../cli/generators/email-lib.js', () => ({
  generateEmailLib: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('../cli/generators/convex.js', () => ({
  generateConvex: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('../cli/generators/supabase.js', () => ({
  generateSupabase: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('../cli/generators/github-actions.js', () => ({
  generateGithubActions: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('../cli/generators/readme.js', () => ({
  generateReadme: vi.fn().mockResolvedValue(undefined),
}));

import { create } from '../cli/create.js';
import { generateNxWorkspace } from '../cli/generators/nx.js';
import { generateNextjsApp } from '../cli/generators/nextjs.js';
import { generateIonicApp } from '../cli/generators/ionic.js';
import { generateUiLib } from '../cli/generators/ui-lib.js';
import { generateLlmLib } from '../cli/generators/llm-lib.js';
import { generateEmailLib } from '../cli/generators/email-lib.js';
import { generateConvex } from '../cli/generators/convex.js';
import { generateSupabase } from '../cli/generators/supabase.js';
import { generateGithubActions } from '../cli/generators/github-actions.js';
import { generateReadme } from '../cli/generators/readme.js';

describe('create()', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('with backend: convex', () => {
    it('calls all non-backend generators exactly once', async () => {
      await create({ projectName: 'test-app', backend: 'convex' });

      expect(generateNxWorkspace).toHaveBeenCalledOnce();
      expect(generateNextjsApp).toHaveBeenCalledOnce();
      expect(generateIonicApp).toHaveBeenCalledOnce();
      expect(generateUiLib).toHaveBeenCalledOnce();
      expect(generateLlmLib).toHaveBeenCalledOnce();
      expect(generateEmailLib).toHaveBeenCalledOnce();
      expect(generateGithubActions).toHaveBeenCalledOnce();
      expect(generateReadme).toHaveBeenCalledOnce();
    });

    it('calls generateConvex exactly once', async () => {
      await create({ projectName: 'test-app', backend: 'convex' });
      expect(generateConvex).toHaveBeenCalledOnce();
    });

    it('does NOT call generateSupabase', async () => {
      await create({ projectName: 'test-app', backend: 'convex' });
      expect(generateSupabase).not.toHaveBeenCalled();
    });

    it('passes the project name to each generator', async () => {
      await create({ projectName: 'test-app', backend: 'convex' });
      expect(generateNxWorkspace).toHaveBeenCalledWith('test-app', expect.any(String));
      expect(generateConvex).toHaveBeenCalledWith('test-app', expect.any(String));
      expect(generateGithubActions).toHaveBeenCalledWith('test-app', expect.any(String), 'convex');
      expect(generateReadme).toHaveBeenCalledWith('test-app', expect.any(String), 'convex');
    });
  });

  describe('with backend: supabase', () => {
    it('calls generateSupabase exactly once', async () => {
      await create({ projectName: 'test-app', backend: 'supabase' });
      expect(generateSupabase).toHaveBeenCalledOnce();
    });

    it('does NOT call generateConvex', async () => {
      await create({ projectName: 'test-app', backend: 'supabase' });
      expect(generateConvex).not.toHaveBeenCalled();
    });

    it('calls all other generators exactly once', async () => {
      await create({ projectName: 'test-app', backend: 'supabase' });

      expect(generateNxWorkspace).toHaveBeenCalledOnce();
      expect(generateNextjsApp).toHaveBeenCalledOnce();
      expect(generateIonicApp).toHaveBeenCalledOnce();
      expect(generateUiLib).toHaveBeenCalledOnce();
      expect(generateLlmLib).toHaveBeenCalledOnce();
      expect(generateEmailLib).toHaveBeenCalledOnce();
      expect(generateGithubActions).toHaveBeenCalledOnce();
      expect(generateReadme).toHaveBeenCalledOnce();
    });

    it('passes supabase backend to generateReadme', async () => {
      await create({ projectName: 'test-app', backend: 'supabase' });
      expect(generateReadme).toHaveBeenCalledWith('test-app', expect.any(String), 'supabase');
    });
  });

  describe('error propagation', () => {
    it('rethrows errors from generators', async () => {
      const boom = new Error('nx exploded');
      vi.mocked(generateNxWorkspace).mockRejectedValueOnce(boom);

      await expect(create({ projectName: 'test-app', backend: 'convex' })).rejects.toThrow(
        'nx exploded',
      );
    });

    it('stops calling subsequent generators after a failure', async () => {
      vi.mocked(generateNxWorkspace).mockRejectedValueOnce(new Error('fail'));

      await expect(create({ projectName: 'test-app', backend: 'convex' })).rejects.toThrow();
      expect(generateNextjsApp).not.toHaveBeenCalled();
    });

    it('rethrows errors from the backend generator', async () => {
      const err = new Error('convex failed');
      vi.mocked(generateConvex).mockRejectedValueOnce(err);

      await expect(create({ projectName: 'test-app', backend: 'convex' })).rejects.toThrow(
        'convex failed',
      );
    });
  });
});
