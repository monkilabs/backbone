/** @jest-environment jsdom */
import { render, screen, waitFor } from '@testing-library/react';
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
    verifyEmail: 'Verify your email',
    codeSentTo: 'Enter the code we sent to {email}.',
    verificationCode: 'Verification code',
    verify: 'Verify',
    verifying: 'Verifying…',
    resendCode: 'Send a new code',
    codeResent: 'A new code is on its way. Please check your inbox.',
    useDifferentEmail: 'Use a different email',
    errors: { invalidCode: 'That code is wrong or has expired.' },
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

  describe('the code step', () => {
    async function toCodeStep(email = 'ada@example.com') {
      const user = userEvent.setup();
      signUp.mockResolvedValue({ error: null });
      renderScreen();
      await user.type(screen.getByLabelText(/First name/), 'Ada');
      await user.type(screen.getByLabelText(/Last name/), 'Lovelace');
      await user.type(screen.getByLabelText(/Email/), email);
      await user.type(screen.getByLabelText('Password'), 'hunter2hunter2');
      await user.type(screen.getByLabelText('Confirm password'), 'hunter2hunter2');
      await user.click(screen.getByRole('button', { name: 'Sign up' }));
      await screen.findByRole('heading', { name: 'Verify your email' });
      return user;
    }

    it('names the address the code went to, and takes the focus for the code', async () => {
      await toCodeStep();

      expect(screen.getByText('Enter the code we sent to ada@example.com.')).toBeInTheDocument();
      const code = screen.getByLabelText(/Verification code/);
      expect(code).toHaveFocus();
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

    it('sends a new code by signing in to the new, unverified account', async () => {
      const user = await toCodeStep();
      signIn.mockResolvedValue({ error: null, signingIn: false });

      await user.click(screen.getByRole('button', { name: 'Send a new code' }));

      expect(await screen.findByRole('alert')).toHaveTextContent('A new code is on its way. Please check your inbox.');
      expect(signIn).toHaveBeenCalledWith('ada@example.com', 'hunter2hunter2');
      expect(signUp).toHaveBeenCalledTimes(1);
    });

    it('goes back to the form, ready to correct the address', async () => {
      const user = await toCodeStep('ada@exmaple.com');

      await user.click(screen.getByRole('button', { name: 'Use a different email' }));

      expect(screen.getByRole('heading', { name: 'Sign up' })).toBeInTheDocument();
      expect(screen.getByLabelText(/Email/)).toHaveFocus();
      expect(screen.getByLabelText(/Email/)).toHaveValue('ada@exmaple.com');
    });
  });

  it('ties each label to its own field, even when a translation words two labels alike', () => {
    renderScreen({ auth: { ...messages.auth, password: 'Heslo', confirmPassword: 'Heslo' } });

    const fields = screen.getAllByLabelText('Heslo');
    expect(fields).toHaveLength(2);
    expect(fields[0]).not.toBe(fields[1]);
  });
});
