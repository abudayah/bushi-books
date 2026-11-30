import { defineAuth } from '@aws-amplify/backend';

/**
 * Owner-only Cognito authentication for the Bushi Books Admin UI.
 * Self-signup is disabled in backend.ts so only the owner user created via
 * Cognito Console/CLI can sign in to the *.amplifyapp.com admin panel.
 */
export const auth = defineAuth({
  loginWith: {
    email: true,
  },
});
