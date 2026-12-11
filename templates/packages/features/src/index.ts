/**
 * `{{scope}}/features` — shared smart screens + hooks.
 *
 * Screens compose `@ui` (presentation) + `{{scope}}/domain` / `useAuth`
 * (data) + `{{scope}}/platform` (navigation) + `{{scope}}/i18n`
 * (translations), so web and mobile pages are thin shells: render the screen
 * inside the app's adapter providers. Must not import `next/*`, `next-intl`,
 * `@ionic/*`, or `@capacitor/*` (enforced by module boundaries).
 */
export { useAuth } from './auth/useAuth';
export { AUTH_ERROR_CODES, type AuthErrorCode } from './auth/authErrors';
export { useAuthErrorMessage } from './auth/useAuthErrorMessage';
export { authHref, pathFromRedirect } from './auth/authRedirect';
export { SignInScreen } from './auth/SignInScreen';
export { SignUpScreen } from './auth/SignUpScreen';
export { ForgotPasswordScreen } from './auth/ForgotPasswordScreen';
