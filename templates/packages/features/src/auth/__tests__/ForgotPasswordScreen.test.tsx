/** @jest-environment jsdom */
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom';
import { ConvexError } from 'convex/values';

// The real useAuth runs; only Convex is mocked, at the boundary, so the test
// covers what reaches the screen for an address with and without an account.
const convexSignIn = jest.fn();
jest.mock('@convex-dev/auth/react', () => ({
  useAuthActions: () => ({ signIn: convexSignIn, signOut: jest.fn() }),
}));
const storeLocale = jest.fn();
jest.mock('convex/react', () => ({ useMutation: () => storeLocale }));

import { I18nProvider, createCatalogAdapter } from '{{scope}}/i18n';
import { PlatformProvider, type PlatformAdapter } from '{{scope}}/platform';
import { ForgotPasswordScreen } from '../ForgotPasswordScreen';

const messages = {
  auth: {
    resetPassword: 'Reset password',
    forgotPasswordDescription: 'Enter your email to receive a password reset code.',
    email: 'Email',
    sending: 'Sending…',
    sendResetCode: 'Send reset code',
    rememberPassword: 'Remember your password?',
    signIn: 'Sign in',
    resetCodeSent: 'If an account uses {email}, a reset code is on its way.',
    resetCodeDescription: 'Enter the code from the email and choose a new password.',
    verificationCode: 'Verification code',
    newPassword: 'New password',
    passwordHint: 'At least 8 characters',
    confirmNewPassword: 'Confirm new password',
    setNewPassword: 'Set new password',
    settingPassword: 'Setting password…',
    resendCode: 'Send a new code',
    resetCodeResent: 'If an account uses {email}, a new reset code is on its way.',
    useDifferentEmail: 'Use a different email',
    errors: {
      resetFailed: 'Password reset failed. Please try again.',
      invalidCode: 'That code is wrong or has expired.',
      resetConfirmFailed: 'Password reset failed. Check the code and try again.',
    },
    // Not the English the schemas once hard-coded, so a pass proves the
    // screen reads the catalog.
    validation: {
      emailRequired: 'Zadejte e-mail',
      emailInvalid: 'Tohle není e-mailová adresa',
      codeRequired: 'Zadejte kód z e-mailu',
      passwordMin: 'Heslo musí mít aspoň 8 znaků',
      passwordsDontMatch: 'Hesla se neshodují',
    },
  },
};

// What convex/auth.ts sends when the auth library finds no account.
const NO_ACCOUNT = new ConvexError({ code: 'InvalidCredentials' });
// What it sends for a wrong, expired or another account's code.
const INVALID_CODE = new ConvexError({ code: 'InvalidCode' });
// Any other error a function throws, as a production deployment delivers it.
const OUTAGE = new Error('[CONVEX A(auth:signIn)] [Request ID: 5f3a] Server Error\n  Called by client');

const push = jest.fn();

/** Renders the screen at /forgot-password with `search` as its query string. */
function renderScreen(search = '') {
  const params = new URLSearchParams(search);
  const platform: PlatformAdapter = {
    Link: ({ href, children }) => <a href={href}>{children}</a>,
    Image: ({ alt }) => <img alt={alt} />,
    usePathname: () => '/forgot-password',
    useRouter: () => ({ push, replace: jest.fn(), back: jest.fn() }),
    useSearchParams: () => ({ get: (key) => params.get(key) }),
    useParams: () => ({}),
    track: jest.fn(),
    replaceUrl: jest.fn(),
  };
  return render(
    <PlatformProvider adapter={platform}>
      <I18nProvider adapter={createCatalogAdapter(messages)}>
        <ForgotPasswordScreen />
      </I18nProvider>
    </PlatformProvider>,
  );
}

async function requestReset(email: string, search = '') {
  const user = userEvent.setup();
  renderScreen(search);
  await user.type(screen.getByLabelText(/Email/), email);
  await user.click(screen.getByRole('button', { name: 'Send reset code' }));
  return user;
}

/** Asks for a reset and lands on the code step. The reset itself succeeds. */
async function toCodeStep(email = 'ada@example.com', search = '') {
  convexSignIn.mockResolvedValueOnce({ signingIn: false });
  const user = await requestReset(email, search);
  await screen.findByLabelText(/Verification code/);
  return user;
}

async function setNewPassword(user: ReturnType<typeof userEvent.setup>, code: string, password: string, confirmation = password) {
  if (code) await user.type(screen.getByLabelText(/Verification code/), code);
  await user.type(screen.getByLabelText('New password'), password);
  await user.type(screen.getByLabelText('Confirm new password'), confirmation);
  await user.click(screen.getByRole('button', { name: 'Set new password' }));
}

describe('ForgotPasswordScreen', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    convexSignIn.mockReset();
    storeLocale.mockResolvedValue(null);
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => {
    jest.mocked(console.error).mockRestore();
  });

  it.each([
    ['an email that has an account', 'ada@example.com', () => convexSignIn.mockResolvedValueOnce({ signingIn: false })],
    ['an email without one', 'nobody@example.com', () => convexSignIn.mockRejectedValueOnce(NO_ACCOUNT)],
  ])('asks %s for the code and a new password, without claiming the code went out', async (_case, email, answer) => {
    answer();

    await requestReset(email);

    expect(await screen.findByText(`If an account uses ${email}, a reset code is on its way.`)).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Reset password' })).toBeInTheDocument();
    expect(screen.getByText('Enter the code from the email and choose a new password.')).toBeInTheDocument();
    expect(screen.getByLabelText('New password')).toBeInTheDocument();
    expect(screen.getByLabelText('Confirm new password')).toBeInTheDocument();
    expect(screen.queryByText(/InvalidCredentials/)).not.toBeInTheDocument();
    expect(convexSignIn).toHaveBeenCalledWith('password', { email, flow: 'reset' });
  });

  // Browsers and password managers fill a form only when its fields say what they hold.
  it('names the address for autofill', () => {
    renderScreen();
    expect(screen.getByLabelText(/Email/)).toHaveAttribute('autocomplete', 'email');
  });

  it('states the password rule before the first try, and offers to make a new one', async () => {
    await toCodeStep();

    const password = screen.getByLabelText('New password');
    expect(password).toHaveAccessibleDescription('At least 8 characters');
    expect(password).toHaveAttribute('autocomplete', 'new-password');
    expect(screen.getByLabelText('Confirm new password')).toHaveAttribute('autocomplete', 'new-password');
  });

  describe('a link opened signed out (?redirect=)', () => {
    const promised = '?redirect=%2Fsettings%3Ftab%3Dbilling%23plan';

    it('keeps the way back on the way to sign-in', () => {
      renderScreen(promised);
      expect(screen.getByRole('link', { name: 'Sign in' })).toHaveAttribute('href', `/sign-in${promised}`);
    });

    it('leads to the page it promised once the new password signs the user in', async () => {
      const user = await toCodeStep('ada@example.com', promised);
      convexSignIn.mockResolvedValueOnce({ signingIn: true });

      await setNewPassword(user, '123456', 'new-password-1');

      await waitFor(() => expect(push).toHaveBeenCalledWith('/settings?tab=billing#plan'));
    });

    it('keeps the way back when the user still has to sign in', async () => {
      const user = await toCodeStep('ada@example.com', promised);
      convexSignIn.mockResolvedValueOnce({ signingIn: false });

      await setNewPassword(user, '123456', 'new-password-1');

      await waitFor(() => expect(push).toHaveBeenCalledWith(`/sign-in${promised}`));
    });
  });

  it('takes the focus for the code, and lets a phone offer it from the email', async () => {
    await toCodeStep();

    const code = screen.getByLabelText(/Verification code/);
    expect(code).toHaveFocus();
    expect(code).toHaveAttribute('autocomplete', 'one-time-code');
    expect(code).toHaveAttribute('inputmode', 'numeric');
  });

  it('sets the new password with the code, then goes into the app signed in', async () => {
    const user = await toCodeStep();
    convexSignIn.mockResolvedValueOnce({ signingIn: true });

    await setNewPassword(user, '123456', 'new-password-1');

    await waitFor(() => expect(push).toHaveBeenCalledWith('/'));
    expect(convexSignIn).toHaveBeenLastCalledWith('password', {
      email: 'ada@example.com',
      code: '123456',
      newPassword: 'new-password-1',
      flow: 'reset-verification',
    });
  });

  it('goes to sign-in when setting the password left the user signed out', async () => {
    const user = await toCodeStep();
    convexSignIn.mockResolvedValueOnce({ signingIn: false });

    await setNewPassword(user, '123456', 'new-password-1');

    await waitFor(() => expect(push).toHaveBeenCalledWith('/sign-in'));
  });

  it('puts a wrong or expired code into words, and stays for another try', async () => {
    const user = await toCodeStep();
    convexSignIn.mockRejectedValueOnce(INVALID_CODE);

    await setNewPassword(user, '000000', 'new-password-1');

    expect(await screen.findByText('That code is wrong or has expired.')).toBeInTheDocument();
    expect(screen.getByLabelText(/Verification code/)).toBeInTheDocument();
    expect(push).not.toHaveBeenCalled();
  });

  it("checks the code and new password in the catalog's language before sending them", async () => {
    const user = await toCodeStep();

    await setNewPassword(user, '', 'short', 'shorter');

    expect(await screen.findByText('Zadejte kód z e-mailu')).toBeInTheDocument();
    expect(screen.getAllByText('Heslo musí mít aspoň 8 znaků')).toHaveLength(2);

    await user.type(screen.getByLabelText(/Verification code/), '123456');
    await user.clear(screen.getByLabelText('New password'));
    await user.type(screen.getByLabelText('New password'), 'new-password-1');
    await user.clear(screen.getByLabelText('Confirm new password'));
    await user.type(screen.getByLabelText('Confirm new password'), 'new-password-2');
    await user.click(screen.getByRole('button', { name: 'Set new password' }));

    expect(await screen.findByText('Hesla se neshodují')).toBeInTheDocument();
    expect(convexSignIn).toHaveBeenCalledTimes(1);
  });

  it('sends a new code in words that still claim nothing', async () => {
    const user = await toCodeStep();
    convexSignIn.mockRejectedValueOnce(NO_ACCOUNT);

    await user.click(screen.getByRole('button', { name: 'Send a new code' }));

    expect(await screen.findByText('If an account uses ada@example.com, a new reset code is on its way.')).toBeInTheDocument();
    expect(convexSignIn).toHaveBeenCalledTimes(2);
    expect(convexSignIn).toHaveBeenLastCalledWith('password', { email: 'ada@example.com', flow: 'reset' });
  });

  it('goes back to the email form, ready to correct the address', async () => {
    const user = await toCodeStep('ada@exmaple.com');

    await user.click(screen.getByRole('button', { name: 'Use a different email' }));

    const email = screen.getByLabelText(/Email/);
    expect(email).toHaveFocus();
    expect(email).toHaveValue('ada@exmaple.com');
    expect(screen.getByRole('button', { name: 'Send reset code' })).toBeEnabled();
  });

  it("words the email check in the catalog's language", async () => {
    const user = userEvent.setup();
    renderScreen();

    await user.click(screen.getByRole('button', { name: 'Send reset code' }));
    expect(await screen.findByText('Zadejte e-mail')).toBeInTheDocument();

    await user.type(screen.getByLabelText(/Email/), 'ada.example.com');
    await user.click(screen.getByRole('button', { name: 'Send reset code' }));
    expect(await screen.findByText('Tohle není e-mailová adresa')).toBeInTheDocument();
    expect(convexSignIn).not.toHaveBeenCalled();
  });

  it('shows a plain message, not the server text, when the request itself fails', async () => {
    convexSignIn.mockRejectedValueOnce(OUTAGE);

    await requestReset('ada@example.com');

    expect(await screen.findByText('Password reset failed. Please try again.')).toBeInTheDocument();
    expect(screen.queryByText(/Server Error|Request ID/)).not.toBeInTheDocument();
    expect(screen.queryByText(/a reset code is on its way/)).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/Verification code/)).not.toBeInTheDocument();
  });
});
