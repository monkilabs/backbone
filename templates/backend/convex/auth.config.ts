/**
 * Tells the deployment which tokens to trust: the ones its own Convex Auth
 * signs (auth.ts), issued from its HTTP actions' address. Without this file
 * sign-in still hands out tokens, but every function sees the caller as
 * signed out ("No auth provider found matching the given token").
 */
export default {
  providers: [
    {
      domain: process.env.CONVEX_SITE_URL,
      applicationID: 'convex',
    },
  ],
};
