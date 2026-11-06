/** @jest-environment jsdom */
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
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
    // Not the English the schema once hard-coded, so a pass proves the
    // screen reads the catalog.
    validation: {
      firstNameRequired: 'Zadejte jméno',
      lastNameRequired: 'Zadejte příjmení',
      emailRequired: 'Zadejte e-mail',
      emailInvalid: 'Tohle není e-mailová adresa',
      passwordMin: 'Heslo musí mít aspoň 8 znaků',
      passwordsDontMatch: 'Hesla se neshodují',
    },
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

  it("words the field checks in the catalog's language", async () => {
    const user = userEvent.setup();
    renderScreen();

    await user.click(screen.getByRole('button', { name: 'Sign up' }));

    expect(await screen.findByText('Zadejte jméno')).toBeInTheDocument();
    expect(screen.getByText('Zadejte příjmení')).toBeInTheDocument();
    expect(screen.getByText('Zadejte e-mail')).toBeInTheDocument();
    expect(screen.getAllByText('Heslo musí mít aspoň 8 znaků')).toHaveLength(2);

    await user.type(screen.getByLabelText(/Email/), 'ada.example.com');
    await user.type(screen.getByLabelText('Password'), 'hunter2hunter2');
    await user.type(screen.getByLabelText('Confirm password'), 'hunter3hunter3');
    await user.click(screen.getByRole('button', { name: 'Sign up' }));

    expect(await screen.findByText('Tohle není e-mailová adresa')).toBeInTheDocument();
    expect(screen.getByText('Hesla se neshodují')).toBeInTheDocument();
    expect(signUp).not.toHaveBeenCalled();
  });

  it('ties each label to its own field, even when a translation words two labels alike', () => {
    renderScreen({ auth: { ...messages.auth, password: 'Heslo', confirmPassword: 'Heslo' } });

    const fields = screen.getAllByLabelText('Heslo');
    expect(fields).toHaveLength(2);
    expect(fields[0]).not.toBe(fields[1]);
  });
});
