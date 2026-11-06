/** @jest-environment jsdom */
import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';

// The screen's data layer (useAuth) wraps Convex auth: mocked at the module
// boundary, so the test exercises the screen, not the backend.
jest.mock('../useAuth', () => ({ useAuth: jest.fn() }));

import { I18nProvider, createCatalogAdapter } from '{{scope}}/i18n';
import { PlatformProvider, type PlatformAdapter } from '{{scope}}/platform';
import { useAuth } from '../useAuth';
import { SignUpScreen } from '../SignUpScreen';

const messages = {
  auth: {
    signUp: 'Sign up',
    createAccount: 'Create your account to get started.',
    firstName: 'First name',
    lastName: 'Last name',
    email: 'Email',
    password: 'Password',
    confirmPassword: 'Confirm password',
    creatingAccount: 'Creating account…',
    haveAccount: 'Already have an account?',
    signIn: 'Sign in',
  },
};

const push = jest.fn();

function renderScreen(catalog: Record<string, unknown> = messages) {
  const platform: PlatformAdapter = {
    Link: ({ href, children }) => <a href={href}>{children}</a>,
    Image: ({ alt }) => <img alt={alt} />,
    usePathname: () => '/sign-up',
    useRouter: () => ({ push, replace: jest.fn(), back: jest.fn() }),
    useSearchParams: () => ({ get: () => null }),
    useParams: () => ({}),
    track: jest.fn(),
    replaceUrl: jest.fn(),
  };
  return render(
    <PlatformProvider adapter={platform}>
      <I18nProvider adapter={createCatalogAdapter(catalog)}>
        <SignUpScreen />
      </I18nProvider>
    </PlatformProvider>,
  );
}

describe('SignUpScreen', () => {
  const signUp = jest.fn();
  const signIn = jest.fn();
  const verifyEmail = jest.fn();

  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(useAuth).mockReturnValue({
      signIn,
      signUp,
      verifyEmail,
      resetPassword: jest.fn(),
      confirmPasswordReset: jest.fn(),
      signOut: jest.fn(),
    });
  });

  it('ties each label to its own field, even when a translation words two labels alike', () => {
    renderScreen({ auth: { ...messages.auth, password: 'Heslo', confirmPassword: 'Heslo' } });

    const fields = screen.getAllByLabelText('Heslo');
    expect(fields).toHaveLength(2);
    expect(fields[0]).not.toBe(fields[1]);
  });
});
