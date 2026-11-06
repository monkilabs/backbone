/** @jest-environment jsdom */
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom';

// The screen's data layer (useAuth) wraps Convex auth — mock it at the
// module boundary so the test exercises the screen, not the backend.
jest.mock('../useAuth', () => ({ useAuth: jest.fn() }));

import { I18nProvider, createCatalogAdapter } from '{{scope}}/i18n';
import { PlatformProvider, type PlatformAdapter } from '{{scope}}/platform';
import { useAuth } from '../useAuth';
import { SignInScreen } from '../SignInScreen';

const messages = {
  auth: {
    signIn: 'Sign in',
    welcomeBack: 'Welcome back! Enter your details to continue.',
    email: 'Email',
    password: 'Password',
    forgotPassword: 'Forgot password?',
    signingIn: 'Signing in…',
    noAccount: "Don't have an account?",
    signUp: 'Sign up',
    verifyEmail: 'Verify your email',
    enterCode: 'Enter the code we sent to your email',
    verificationCode: 'Verification code',
    verify: 'Verify',
    verifying: 'Verifying…',
    errors: { invalidCredentials: 'Invalid email or password.' },
    // Not the English the schemas once hard-coded, so a pass proves the
    // screen reads the catalog.
    validation: {
      emailRequired: 'Zadejte e-mail',
      emailInvalid: 'Tohle není e-mailová adresa',
      passwordMin: 'Heslo musí mít aspoň 8 znaků',
    },
  },
};

const push = jest.fn();

function renderScreen() {
  const platform: PlatformAdapter = {
    Link: ({ href, children }) => <a href={href}>{children}</a>,
    Image: ({ alt }) => <img alt={alt} />,
    usePathname: () => '/sign-in',
    useRouter: () => ({ push, replace: jest.fn(), back: jest.fn() }),
    useSearchParams: () => ({ get: () => null }),
    useParams: () => ({}),
    track: jest.fn(),
    replaceUrl: jest.fn(),
  };
  return render(
    <PlatformProvider adapter={platform}>
      <I18nProvider adapter={createCatalogAdapter(messages)}>
        <SignInScreen />
      </I18nProvider>
    </PlatformProvider>,
  );
}

describe('SignInScreen', () => {
  const signIn = jest.fn();
  const verifyEmail = jest.fn();

  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(useAuth).mockReturnValue({
      signIn,
      verifyEmail,
      signUp: jest.fn(),
      resetPassword: jest.fn(),
      confirmPasswordReset: jest.fn(),
      signOut: jest.fn(),
    });
  });

  it('renders translated copy through the injected adapters', () => {
    renderScreen();
    expect(screen.getByRole('heading', { name: 'Sign in' })).toBeInTheDocument();
    expect(screen.getByText('Welcome back! Enter your details to continue.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Forgot password?' })).toHaveAttribute(
      'href',
      '/forgot-password',
    );
  });

  it('signs in and navigates home on success', async () => {
    const user = userEvent.setup();
    signIn.mockResolvedValue({ error: null, signingIn: true });
    renderScreen();

    await user.type(screen.getByLabelText(/Email/), 'ada@example.com');
    await user.type(screen.getByLabelText(/Password/), 'hunter2hunter2');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));

    await waitFor(() => expect(push).toHaveBeenCalledWith('/'));
    expect(signIn).toHaveBeenCalledWith('ada@example.com', 'hunter2hunter2');
  });

  it('shows the error message when sign-in fails', async () => {
    const user = userEvent.setup();
    signIn.mockResolvedValue({ error: 'Invalid credentials', signingIn: false });
    renderScreen();

    await user.type(screen.getByLabelText(/Email/), 'ada@example.com');
    await user.type(screen.getByLabelText(/Password/), 'hunter2hunter2');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));

    expect(await screen.findByText('Invalid credentials')).toBeInTheDocument();
    expect(push).not.toHaveBeenCalled();
  });

  it("puts useAuth's error code into the app's words", async () => {
    const user = userEvent.setup();
    signIn.mockResolvedValue({ error: 'invalidCredentials', signingIn: false });
    renderScreen();

    await user.type(screen.getByLabelText(/Email/), 'ada@example.com');
    await user.type(screen.getByLabelText(/Password/), 'hunter2hunter2');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));

    expect(await screen.findByText('Invalid email or password.')).toBeInTheDocument();
    expect(screen.queryByText('invalidCredentials')).not.toBeInTheDocument();
  });

  it("words the field checks in the catalog's language", async () => {
    const user = userEvent.setup();
    renderScreen();

    await user.click(screen.getByRole('button', { name: 'Sign in' }));

    expect(await screen.findByText('Zadejte e-mail')).toBeInTheDocument();
    expect(screen.getByText('Heslo musí mít aspoň 8 znaků')).toBeInTheDocument();

    await user.type(screen.getByLabelText(/Email/), 'ada.example.com');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));

    expect(await screen.findByText('Tohle není e-mailová adresa')).toBeInTheDocument();
    expect(signIn).not.toHaveBeenCalled();
  });

  it('switches to the verification step when the account is unverified', async () => {
    const user = userEvent.setup();
    signIn.mockResolvedValue({ error: null, signingIn: false });
    renderScreen();

    await user.type(screen.getByLabelText(/Email/), 'ada@example.com');
    await user.type(screen.getByLabelText(/Password/), 'hunter2hunter2');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));

    expect(await screen.findByRole('heading', { name: 'Verify your email' })).toBeInTheDocument();
  });
});
