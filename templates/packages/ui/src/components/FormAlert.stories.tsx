import type { Meta, StoryObj } from '@storybook/react-vite';
import { FormAlert } from './FormAlert';

const meta: Meta<typeof FormAlert> = {
  title: 'Components/FormAlert',
  component: FormAlert,
  argTypes: {
    type: { control: 'select', options: ['error', 'success'] },
    message: { control: 'text' },
  },
};

export default meta;
type Story = StoryObj<typeof FormAlert>;

export const Error: Story = {
  args: { type: 'error', message: 'Invalid email or password.' },
};

export const Success: Story = {
  args: { type: 'success', message: 'Account created! Check your email.' },
};
