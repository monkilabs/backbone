import type { Meta, StoryObj } from '@storybook/react-vite';
import { HelloWorld } from './HelloWorld';

const meta: Meta<typeof HelloWorld> = {
  title: 'Components/HelloWorld',
  component: HelloWorld,
  argTypes: {
    name: { control: 'text' },
  },
};

export default meta;
type Story = StoryObj<typeof HelloWorld>;

export const Default: Story = {};

export const WithName: Story = {
  args: { name: '{{projectName}}' },
};
