/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type * as ResendOTP from "../ResendOTP.js";
import type * as ResendOTPPasswordReset from "../ResendOTPPasswordReset.js";
import type * as access from "../access.js";
import type * as auth from "../auth.js";
import type * as authEmail from "../authEmail.js";
import type * as crons from "../crons.js";
import type * as email from "../email.js";
import type * as emailLocale from "../emailLocale.js";
import type * as http from "../http.js";
import type * as passwordChange from "../passwordChange.js";
import type * as plans from "../plans.js";
import type * as random from "../random.js";
import type * as rateLimit from "../rateLimit.js";
import type * as rateLimitUtils from "../rateLimitUtils.js";
import type * as roles from "../roles.js";
import type * as seed from "../seed.js";
import type * as stripe from "../stripe.js";
import type * as userSettings from "../userSettings.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  ResendOTP: typeof ResendOTP;
  ResendOTPPasswordReset: typeof ResendOTPPasswordReset;
  access: typeof access;
  auth: typeof auth;
  authEmail: typeof authEmail;
  crons: typeof crons;
  email: typeof email;
  emailLocale: typeof emailLocale;
  http: typeof http;
  passwordChange: typeof passwordChange;
  plans: typeof plans;
  random: typeof random;
  rateLimit: typeof rateLimit;
  rateLimitUtils: typeof rateLimitUtils;
  roles: typeof roles;
  seed: typeof seed;
  stripe: typeof stripe;
  userSettings: typeof userSettings;
}>;

/**
 * A utility for referencing Convex functions in your app's public API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = api.myModule.myFunction;
 * ```
 */
export declare const api: FilterApi<
  typeof fullApi,
  FunctionReference<any, "public">
>;

/**
 * A utility for referencing Convex functions in your app's internal API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = internal.myModule.myFunction;
 * ```
 */
export declare const internal: FilterApi<
  typeof fullApi,
  FunctionReference<any, "internal">
>;

export declare const components: {};
