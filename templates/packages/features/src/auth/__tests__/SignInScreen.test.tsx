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
    codeSentTo: 'Enter the code we sent to {email}.',
    verificationCode: 'Verification code',
    verify: 'Verify',
    verifying: 'Verifying…',
    resendCode: 'Send a new code',
    codeResent: 'A new code is on its way. Please check your inbox.',
    useDifferentEmail: 'Use a different email',
    errors: {
      invalidCredentials: 'Invalid email or password.',
      invalidCode: 'That code is wrong or has expired.',
      rateLimited: 'Too many attempts. Please try again later.',
    },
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

/** Renders the screen at /sign-in with `search` as its query string. */
function renderScreen(search = '') {
  const params = new URLSearchParams(search);
  const platform: PlatformAdapter = {
    Link: ({ href, children }) => <a href={href}>{children}</a>,
    Image: ({ alt }) => <img alt={alt} />,
    usePathname: () => '/sign-in',
    useRouter: () => ({ push, replace: jest.fn(), back: jest.fn() }),
    useSearchParams: () => ({ get: (key) => params.get(key) }),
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

  // Browsers and password managers fill a form only when its fields say what they hold.
  it('names its fields for autofill', () => {
    renderScreen();
    expect(screen.getByLabelText(/Email/)).toHaveAttribute('autocomplete', 'email');
    expect(screen.getByLabelText(/Password/)).toHaveAttribute('autocomplete', 'current-password');
  });

  describe('a link opened signed out (?redirect=)', () => {
    const promised = '?redirect=%2Fsettings%3Ftab%3Dbilling%23plan';

    it('leads to the page it promised once signed in', async () => {
      const user = userEvent.setup();
      signIn.mockResolvedValue({ error: null, signingIn: true });
      renderScreen(promised);

      await user.type(screen.getByLabelText(/Email/), 'ada@example.com');
      await user.type(screen.getByLabelText(/Password/), 'hunter2hunter2');
      await user.click(screen.getByRole('button', { name: 'Sign in' }));

      await waitFor(() => expect(push).toHaveBeenCalledWith('/settings?tab=billing#plan'));
    });

    // Encoded, so the page's own query and hash survive the hop.
    it('keeps the way back on the way to sign-up or a reset', () => {
      renderScreen(promised);
      expect(screen.getByRole('link', { name: 'Sign up' })).toHaveAttribute('href', `/sign-up${promised}`);
      expect(screen.getByRole('link', { name: 'Forgot password?' })).toHaveAttribute('href', `/forgot-password${promised}`);
    });

    it('leads to the promised page after the code step too', async () => {
      const user = userEvent.setup();
      signIn.mockResolvedValue({ error: null, signingIn: false });
      verifyEmail.mockResolvedValue({ error: null });
      renderScreen(promised);
      await user.type(screen.getByLabelText(/Email/), 'ada@example.com');
      await user.type(screen.getByLabelText(/Password/), 'hunter2hunter2');
      await user.click(screen.getByRole('button', { name: 'Sign in' }));

      await user.type(await screen.findByLabelText(/Verification code/), '123456');
      await user.click(screen.getByRole('button', { name: 'Verify' }));

      await waitFor(() => expect(push).toHaveBeenCalledWith('/settings?tab=billing#plan'));
    });

    it('goes home instead when the redirect leads off the site', async () => {
      const user = userEvent.setup();
      signIn.mockResolvedValue({ error: null, signingIn: true });
      renderScreen('?redirect=%2F%2Fevil.example%2Fsign-in');

      expect(screen.getByRole('link', { name: 'Sign up' })).toHaveAttribute('href', '/sign-up');
      await user.type(screen.getByLabelText(/Email/), 'ada@example.com');
      await user.type(screen.getByLabelText(/Password/), 'hunter2hunter2');
      await user.click(screen.getByRole('button', { name: 'Sign in' }));

      await waitFor(() => expect(push).toHaveBeenCalledWith('/'));
    });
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

  describe('the code step', () => {
    async function toCodeStep(email = 'ada@example.com') {
      const user = userEvent.setup();
      signIn.mockResolvedValue({ error: null, signingIn: false });
      renderScreen();
      await user.type(screen.getByLabelText(/Email/), email);
      await user.type(screen.getByLabelText(/Password/), 'hunter2hunter2');
      await user.click(screen.getByRole('button', { name: 'Sign in' }));
      await screen.findByRole('heading', { name: 'Verify your email' });
      return user;
    }

    it('names the address the code went to, and takes the focus for the code', async () => {
      await toCodeStep();

      expect(screen.getByText('Enter the code we sent to ada@example.com.')).toBeInTheDocument();
      expect(screen.getByLabelText(/Verification code/)).toHaveFocus();
    });

    it('lets a phone offer the code from the email and show a number pad', async () => {
      await toCodeStep();

      const code = screen.getByLabelText(/Verification code/);
      expect(code).toHaveAttribute('autocomplete', 'one-time-code');
      expect(code).toHaveAttribute('inputmode', 'numeric');
    });

    it('signs in once the code checks out', async () => {
      const user = await toCodeStep();
      verifyEmail.mockResolvedValue({ error: null });

      await user.type(screen.getByLabelText(/Verification code/), '123456');
      await user.click(screen.getByRole('button', { name: 'Verify' }));

      await waitFor(() => expect(push).toHaveBeenCalledWith('/'));
      expect(verifyEmail).toHaveBeenCalledWith('ada@example.com', '123456');
    });

    it('puts a wrong code into words', async () => {
      const user = await toCodeStep();
      verifyEmail.mockResolvedValue({ error: 'invalidCode' });

      await user.type(screen.getByLabelText(/Verification code/), '000000');
      await user.click(screen.getByRole('button', { name: 'Verify' }));

      expect(await screen.findByRole('alert')).toHaveTextContent('That code is wrong or has expired.');
      expect(push).not.toHaveBeenCalled();
    });

    it('sends a new code by signing in again with the same password', async () => {
      const user = await toCodeStep();

      await user.click(screen.getByRole('button', { name: 'Send a new code' }));

      expect(await screen.findByRole('alert')).toHaveTextContent('A new code is on its way. Please check your inbox.');
      expect(signIn).toHaveBeenCalledTimes(2);
      expect(signIn).toHaveBeenLastCalledWith('ada@example.com', 'hunter2hunter2');
    });

    it('says why no new code was sent', async () => {
      const user = await toCodeStep();
      signIn.mockResolvedValue({ error: 'rateLimited', signingIn: false });

      await user.click(screen.getByRole('button', { name: 'Send a new code' }));

      expect(await screen.findByRole('alert')).toHaveTextContent('Too many attempts. Please try again later.');
      expect(screen.queryByText(/A new code is on its way/)).not.toBeInTheDocument();
    });

    it('goes back to the form, ready to correct the address', async () => {
      const user = await toCodeStep('ada@exmaple.com');

      await user.click(screen.getByRole('button', { name: 'Use a different email' }));

      expect(screen.getByRole('heading', { name: 'Sign in' })).toBeInTheDocument();
      const email = screen.getByLabelText(/Email/);
      expect(email).toHaveFocus();
      expect(email).toHaveValue('ada@exmaple.com');

      await user.clear(email);
      await user.type(email, 'ada@example.com');
      await user.click(screen.getByRole('button', { name: 'Sign in' }));
      expect(await screen.findByText('Enter the code we sent to ada@example.com.')).toBeInTheDocument();
    });
  });
});
