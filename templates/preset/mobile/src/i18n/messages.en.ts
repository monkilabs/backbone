/**
 * English message catalog for the mobile app. Mirrors the namespaces in
 * apps/web/messages/en.json — keep the two in sync when adding keys (the
 * shared screens in {{scope}}/features read from both through the
 * {{scope}}/i18n adapter).
 */
export const messages = {
  common: {
    appName: '{{projectName}}',
    loading: 'Loading…',
    error: 'Something went wrong',
    retry: 'Try again',
  },
  auth: {
    signIn: 'Sign in',
    signUp: 'Sign up',
    signOut: 'Sign out',
    email: 'Email',
    password: 'Password',
    forgotPassword: 'Forgot password?',
    resetPassword: 'Reset password',
    verificationCode: 'Verification code',
    verifyEmail: 'Verify your email',
    enterCode: 'Enter the code we sent to your email',
    confirmPassword: 'Confirm password',
    welcomeBack: 'Welcome back! Enter your details to continue.',
    createAccount: 'Create your account to get started.',
    firstName: 'First name',
    lastName: 'Last name',
    signingIn: 'Signing in…',
    creatingAccount: 'Creating account…',
    verify: 'Verify',
    verifying: 'Verifying…',
    noAccount: "Don't have an account?",
    haveAccount: 'Already have an account?',
    forgotPasswordDescription: 'Enter your email to receive a password reset link.',
    sendResetLink: 'Send reset link',
    sending: 'Sending…',
    emailSent: 'Email sent!',
    resetLinkSent: 'Reset link sent! Please check your inbox.',
    validation: {
      firstNameRequired: 'First name is required',
      lastNameRequired: 'Last name is required',
      emailRequired: 'Email is required',
      emailInvalid: 'Invalid email address',
      passwordMin: 'Password must be at least 8 characters',
      passwordsDontMatch: "Passwords don't match",
    },
    errors: {
      invalidCredentials: 'Invalid email or password. After several failed attempts, wait a while before trying again.',
      invalidCode: 'That code is wrong or has expired. Check it, or start again to get a new one.',
      accountExists: 'An account with this email already exists. Sign in to finish, or reset your password.',
      signInFailed: 'Sign in failed. Please try again.',
      signUpFailed: 'Sign up failed. Please try again.',
      verifyFailed: 'Verification failed. Check the code and try again.',
      resetFailed: 'Password reset failed. Please try again.',
      resetConfirmFailed: 'Password reset failed. Check the code and try again.',
      signOutFailed: 'Sign out failed. Please try again.',
      rateLimited: 'Too many attempts. Please try again later.',
    },
    rememberPassword: 'Remember your password?',
  },
} as const;
