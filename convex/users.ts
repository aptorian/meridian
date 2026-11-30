import { vGoogleProfile } from "@convex-dev/auth/methods/google/server";
import { v } from "convex/values";
import { internalMutation } from "./_generated/server";

/**
 * Called once by `@convex-dev/auth` when a Google identity signs up for the
 * first time. Owns the application's `users` row creation.
 */
export const createUserGoogle = internalMutation({
  args: {
    method: v.object({
      name: v.literal("google"),
      profile: vGoogleProfile,
    }),
  },
  returns: v.id("users"),
  handler: async (ctx, args) => {
    const now = Date.now();
    const { profile } = args.method;
    return await ctx.db.insert("users", {
      email: profile.email,
      name: profile.name,
      picture: profile.picture,
      googleSub: profile.id,
      createdAt: now,
      lastSignInAt: now,
    });
  },
});

/**
 * Called by `@convex-dev/auth` on every Google sign-in (including the first)
 * to keep profile metadata and last sign-in timestamp fresh.
 */
export const onSignInGoogle = internalMutation({
  args: {
    method: v.object({
      name: v.literal("google"),
      profile: vGoogleProfile,
    }),
    userId: v.id("users"),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const { profile } = args.method;
    await ctx.db.patch(args.userId, {
      email: profile.email,
      name: profile.name,
      picture: profile.picture,
      googleSub: profile.id,
      lastSignInAt: Date.now(),
    });
    return null;
  },
});
