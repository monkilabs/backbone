import type { Meta, StoryObj } from '@storybook/react-vite';
import { Input } from './Input';

const meta: Meta<typeof Input> = {
  title: 'Components/Input',
  component: Input,
  argTypes: {
    label: { control: 'text' },
    type: { control: 'select', options: ['text', 'email', 'password'] },
    error: { control: 'text' },
    note: { control: 'text' },
    placeholder: { control: 'text' },
  },
};

export default meta;
type Story = StoryObj<typeof Input>;

export const Default: Story = {
  args: { label: 'Email', type: 'email', placeholder: 'you@example.com' },
};

export const WithError: Story = {
  args: {
    label: 'Email',
    type: 'email',
    error: 'Please enter a valid email address',
  },
};

export const Password: Story = {
  args: { label: 'Password', type: 'password' },
};

export const WithNote: Story = {
  args: { label: 'Password', type: 'password', autoComplete: 'new-password', note: 'At least 8 characters' },
};
