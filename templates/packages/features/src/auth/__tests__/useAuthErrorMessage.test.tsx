/** @jest-environment jsdom */
import { renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { I18nProvider, createCatalogAdapter } from '{{scope}}/i18n';
import { useAuthErrorMessage } from '../useAuthErrorMessage';

const messages = { auth: { errors: { invalidCredentials: 'Wrong email or password', rateLimited: 'Slow down' } } };

function render(catalog: Record<string, unknown> = messages) {
  const wrapper = ({ children }: { children: ReactNode }) => (
    <I18nProvider adapter={createCatalogAdapter(catalog)}>{children}</I18nProvider>
  );
  return renderHook(() => useAuthErrorMessage(), { wrapper }).result.current;
}

describe('useAuthErrorMessage', () => {
  it('puts a code into the catalog\'s words', () => {
    const message = render();

    expect(message('invalidCredentials')).toBe('Wrong email or password');
    expect(message('rateLimited')).toBe('Slow down');
  });

  it('passes a message that is not a code through unchanged', () => {
    expect(render()('Passwords do not match')).toBe('Passwords do not match');
  });

  it('turns no error into no message', () => {
    const message = render();

    expect(message(null)).toBe('');
    expect(message('')).toBe('');
  });
});
