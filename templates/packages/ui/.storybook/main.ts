import type { StorybookConfig } from '@storybook/react-vite';

const config: StorybookConfig = {
  stories: ['../src/**/*.stories.@(ts|tsx)'],
  // Storybook 9 moved the essentials (controls, actions, viewport,
  // backgrounds) into core and dropped @storybook/addon-essentials; naming it
  // only earns a "could not resolve addon" warning on every run.
  addons: [],
  framework: {
    name: '@storybook/react-vite',
    options: {},
  },
};

export default config;
