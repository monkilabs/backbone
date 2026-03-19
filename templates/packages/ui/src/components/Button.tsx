import { type ButtonHTMLAttributes } from 'react';

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary';
}

export function Button({
  children,
  ...props
}: ButtonProps) {
  return (
    <button {...props}>
      {children}
    </button>
  );
}
