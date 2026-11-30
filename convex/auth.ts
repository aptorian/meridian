import { setupConvexAuth } from "@convex-dev/auth/server";
import { setupGoogle } from "@convex-dev/auth/methods/google/server";
import { v } from "convex/values";
import { components, internal } from "./_generated/api";
import { mutation } from "./_generated/server";
import { generateRandomToken, sha256Base64Url, sha256Hex } from "./crypto";
import {
  assertAllowedReturnUrl,
  getAllowedRedirectOrigins,
} from "./redirectPolicy";

const GOOGLE_AUTHORIZATION_ENDPOINT =
  "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_SIGNIN_SCOPES = ["openid", "email", "profile"] as const;

const auth = setupConvexAuth({
  component: components.auth,
  usersTable: "users",
});

export const { signOut, refreshSession, isAuthenticated } = auth;

const googleAuth = setupGoogle(auth, {
  component: components.authGoogle,
  allowedRedirectOrigins: getAllowedRedirectOrigins(),
}).attachUserCallbacks({
  createUser: internal.users.createUserGoogle,
  onSignIn: internal.users.onSignInGoogle,
});

export const completeSignInWithGoogle = googleAuth.completeSignInWithGoogle;

/**
 * Starts Google OAuth sign-in for both web (`SITE_URL` / localhost) and
 * Electron RFC 8252 loopback callbacks (`http://127.0.0.1:<port>/callback`).
 *
 * Matches the exact signature expected by `useSignInWithGoogle(api.auth)` from
 * `@convex-dev/auth/methods/google/react`.
 */
export const startSignInWithGoogle = mutation({
  args: {
    redirectTo: v.string(),
  },
  returns: v.object({
    redirect: v.string(),
    state: v.string(),
  }),
  handler: async (ctx, args) => {
    const redirectTo = assertAllowedReturnUrl(args.redirectTo);

    const state = generateRandomToken();
    const codeVerifier = generateRandomToken();
    const { clientId, callbackUrl } = await ctx.runMutation(
      components.authGoogle.provider._internal_dangerous_createAuthorizationRequest,
      {
        stateHash: await sha256Hex(state),
        redirectTo,
        codeVerifier,
      },
    );

    if (new URL(callbackUrl).pathname === "/callback") {
      throw new Error(
        `Google OAuth component is missing httpPrefix; callback URL resolved to ${callbackUrl}.`,
      );
    }

    const url = new URL(GOOGLE_AUTHORIZATION_ENDPOINT);
    url.searchParams.set("response_type", "code");
    url.searchParams.set("client_id", clientId);
    url.searchParams.set("redirect_uri", callbackUrl);
    url.searchParams.set("state", state);
    url.searchParams.set("code_challenge", await sha256Base64Url(codeVerifier));
    url.searchParams.set("code_challenge_method", "S256");
    url.searchParams.set("scope", GOOGLE_SIGNIN_SCOPES.join(" "));

    return {
      redirect: url.toString(),
      state,
    };
  },
});
