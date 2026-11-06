// What went wrong, as a code the screens put into words with
// useAuthErrorMessage, in the app's language. The server's own text never
// reaches them: it can carry a stack trace, internals, or whether an account
// exists.
export const AUTH_ERROR_CODES = [
  'invalidCredentials',
  'invalidCode',
  'accountExists',
  'rateLimited',
  'signInFailed',
  'signUpFailed',
  'verifyFailed',
  'resetFailed',
  'resetConfirmFailed',
  'signOutFailed',
] as const;
export type AuthErrorCode = (typeof AUTH_ERROR_CODES)[number];
