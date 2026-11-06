/** @jest-environment jsdom */
import { render, screen } from '@testing-library/react';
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
    errors: { resetFailed: 'Password reset failed. Please try again.' },
    // Not the English the schema once hard-coded, so a pass proves the
    // screen reads the catalog.
    validation: {
      emailRequired: 'Zadejte e-mail',
      emailInvalid: 'Tohle není e-mailová adresa',
    },
  },
};

// What convex/auth.ts sends when the auth library finds no account.
const NO_ACCOUNT = new ConvexError({ code: 'InvalidCredentials' });
// Any other error a function throws, as a production deployment delivers it.
const OUTAGE = new Error('[CONVEX A(auth:signIn)] [Request ID: 5f3a] Server Error\n  Called by client');

function renderScreen() {
  const platform: PlatformAdapter = {
    Link: ({ href, children }) => <a href={href}>{children}</a>,
    Image: ({ alt }) => <img alt={alt} />,
    usePathname: () => '/forgot-password',
    useRouter: () => ({ push: jest.fn(), replace: jest.fn(), back: jest.fn() }),
    useSearchParams: () => ({ get: () => null }),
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

async function requestReset(email: string) {
  const user = userEvent.setup();
  renderScreen();
  await user.type(screen.getByLabelText(/Email/), email);
  await user.click(screen.getByRole('button', { name: 'Send reset code' }));
}

describe('ForgotPasswordScreen', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    storeLocale.mockResolvedValue(null);
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => {
    jest.mocked(console.error).mockRestore();
  });

  it('answers an email that has an account without claiming the code went out', async () => {
    convexSignIn.mockResolvedValue({ signingIn: false });

    await requestReset('ada@example.com');

    expect(await screen.findByText('If an account uses ada@example.com, a reset code is on its way.')).toBeInTheDocument();
    expect(convexSignIn).toHaveBeenCalledWith('password', { email: 'ada@example.com', flow: 'reset' });
  });

  it('answers an email without an account in the same words', async () => {
    convexSignIn.mockRejectedValue(NO_ACCOUNT);

    await requestReset('nobody@example.com');

    expect(await screen.findByText('If an account uses nobody@example.com, a reset code is on its way.')).toBeInTheDocument();
    expect(screen.queryByText(/InvalidCredentials/)).not.toBeInTheDocument();
  });

  it("words the field check in the catalog's language", async () => {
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
    convexSignIn.mockRejectedValue(OUTAGE);

    await requestReset('ada@example.com');

    expect(await screen.findByText('Password reset failed. Please try again.')).toBeInTheDocument();
    expect(screen.queryByText(/Server Error|Request ID/)).not.toBeInTheDocument();
    expect(screen.queryByText(/a reset code is on its way/)).not.toBeInTheDocument();
  });
});
