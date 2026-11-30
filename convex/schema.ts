import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";
import {
  vBlock,
  vCalendarEvent,
  vCalendarInfo,
  vGoogleAccountStatus,
  vTag,
} from "./validators";

/**
 * Note: `@convex-dev/auth` v2 stores sessions and OAuth accounts inside its
 * mounted Convex components (`auth` and `authGoogle` in `convex.config.ts`),
 * while the application owns the `users` table directly.
 */
export default defineSchema({
  users: defineTable({
    email: v.optional(v.string()),
    name: v.optional(v.string()),
    picture: v.optional(v.string()),
    googleSub: v.optional(v.string()),
    createdAt: v.number(),
    lastSignInAt: v.number(),
  })
    .index("by_email", ["email"])
    .index("by_google_sub", ["googleSub"]),

  userSettings: defineTable({
    userId: v.id("users"),
    theme: v.string(),
    darkVariant: v.string(),
    hoursStart: v.number(),
    hoursEnd: v.number(),
    muted: v.boolean(),
    quoteCategories: v.array(v.string()),
    tags: v.array(vTag),
    updatedAt: v.number(),
  }).index("by_user", ["userId"]),

  dayBlocks: defineTable({
    userId: v.id("users"),
    date: v.string(), // YYYY-MM-DD
    blocks: v.array(vBlock),
    updatedAt: v.number(),
  })
    .index("by_user", ["userId"])
    .index("by_user_date", ["userId", "date"]),

  userNotes: defineTable({
    userId: v.id("users"),
    columnKey: v.string(),
    html: v.string(),
    updatedAt: v.number(),
  })
    .index("by_user", ["userId"])
    .index("by_user_column", ["userId", "columnKey"]),

  googleAccounts: defineTable({
    userId: v.id("users"),
    googleSub: v.string(),
    email: v.string(),
    encryptedRefreshToken: v.string(),
    accessToken: v.optional(v.string()),
    accessTokenExpiresAt: v.optional(v.number()),
    calendars: v.array(vCalendarInfo),
    selectedCalendarIds: v.array(v.string()),
    status: vGoogleAccountStatus,
    initialLookbackDone: v.boolean(),
    lastSyncedAt: v.optional(v.number()),
    selectionUpdatedAt: v.optional(v.number()),
    lastError: v.optional(v.string()),
    updatedAt: v.number(),
  })
    .index("by_user", ["userId"])
    .index("by_user_sub", ["userId", "googleSub"]),

  calendarDays: defineTable({
    userId: v.id("users"),
    date: v.string(), // YYYY-MM-DD
    frozen: v.boolean(),
    events: v.array(vCalendarEvent),
    syncedAt: v.number(),
  })
    .index("by_user", ["userId"])
    .index("by_user_date", ["userId", "date"]),

  oauthStates: defineTable({
    nonce: v.string(),
    userId: v.id("users"),
    returnUrl: v.string(),
    expiresAt: v.number(),
    timeZone: v.optional(v.string()),
    referenceDate: v.optional(v.string()),
  }).index("by_nonce", ["nonce"]),
});
