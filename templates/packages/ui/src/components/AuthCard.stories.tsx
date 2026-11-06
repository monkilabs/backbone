import type { Meta, StoryObj } from '@storybook/react-vite';
import { AuthCard } from './AuthCard';

const meta: Meta<typeof AuthCard> = {
  title: 'Components/AuthCard',
  component: AuthCard,
  argTypes: {
    title: { control: 'text' },
    description: { control: 'text' },
  },
};

export default meta;
type Story = StoryObj<typeof AuthCard>;

export const Default: Story = {
  args: {
    title: 'Sign In',
    description: 'Welcome back! Enter your details to continue.',
    children: 'Form content goes here',
  },
};
