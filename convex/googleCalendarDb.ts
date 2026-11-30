import { v } from "convex/values";
import { internalMutation, internalQuery } from "./_generated/server";
import { enumerateDates } from "./calendarTime";
import {
  vCalendarEvent,
  vCalendarInfo,
  vGoogleAccountStatus,
  type CalendarEvent,
} from "./validators";

const OAUTH_STATE_TTL_MS = 10 * 60 * 1000;
const OAUTH_PENDING_TICKET_TTL_MS = 2 * 60 * 1000;

function compareEvents(a: CalendarEvent, b: CalendarEvent): number {
  if (a.startMin !== b.startMin) return a.startMin - b.startMin;
  if (a.endMin !== b.endMin) return a.endMin - b.endMin;
  if (a.title !== b.title) return a.title.localeCompare(b.title);
  return a.key.localeCompare(b.key);
}

export const createOAuthState = internalMutation({
  args: {
    nonce: v.string(),
    userId: v.id("users"),
    clientSecretHash: v.string(),
    returnUrl: v.string(),
    timeZone: v.optional(v.string()),
    referenceDate: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const now = Date.now();
    // Opportunistically prune expired OAuth states & pending tickets
    const expiredStates = await ctx.db
      .query("oauthStates")
      .withIndex("by_expires_at", (q) => q.lt("expiresAt", now))
      .take(25);
    for (const row of expiredStates) {
      await ctx.db.delete(row._id);
    }
    const expiredPending = await ctx.db
      .query("oauthPendingConnections")
      .withIndex("by_expires_at", (q) => q.lt("expiresAt", now))
      .take(25);
    for (const row of expiredPending) {
      await ctx.db.delete(row._id);
    }

    await ctx.db.insert("oauthStates", {
      nonce: args.nonce,
      userId: args.userId,
      clientSecretHash: args.clientSecretHash,
      returnUrl: args.returnUrl,
      expiresAt: now + OAUTH_STATE_TTL_MS,
      timeZone: args.timeZone,
      referenceDate: args.referenceDate,
    });
    return null;
  },
});

export const consumeOAuthState = internalMutation({
  args: {
    nonce: v.string(),
  },
  returns: v.union(
    v.null(),
    v.object({
      expired: v.literal(true),
      returnUrl: v.string(),
    }),
    v.object({
      expired: v.literal(false),
      userId: v.id("users"),
      clientSecretHash: v.optional(v.string()),
      returnUrl: v.string(),
      timeZone: v.optional(v.string()),
      referenceDate: v.optional(v.string()),
    }),
  ),
  handler: async (ctx, args) => {
    const doc = await ctx.db
      .query("oauthStates")
      .withIndex("by_nonce", (q) => q.eq("nonce", args.nonce))
      .unique();
    if (!doc) {
      return null;
    }
    await ctx.db.delete(doc._id);
    if (doc.expiresAt < Date.now()) {
      return {
        expired: true as const,
        returnUrl: doc.returnUrl,
      };
    }
    return {
      expired: false as const,
      userId: doc.userId,
      clientSecretHash: doc.clientSecretHash,
      returnUrl: doc.returnUrl,
      timeZone: doc.timeZone,
      referenceDate: doc.referenceDate,
    };
  },
});

export const createPendingConnection = internalMutation({
  args: {
    ticketHash: v.string(),
    userId: v.id("users"),
    clientSecretHash: v.string(),
    googleSub: v.string(),
    email: v.string(),
    encryptedRefreshToken: v.string(),
    encryptedAccessToken: v.string(),
    accessTokenExpiresAt: v.number(),
    calendars: v.array(vCalendarInfo),
    timeZone: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const now = Date.now();
    await ctx.db.insert("oauthPendingConnections", {
      ticketHash: args.ticketHash,
      userId: args.userId,
      clientSecretHash: args.clientSecretHash,
      googleSub: args.googleSub,
      email: args.email,
      encryptedRefreshToken: args.encryptedRefreshToken,
      encryptedAccessToken: args.encryptedAccessToken,
      accessTokenExpiresAt: args.accessTokenExpiresAt,
      calendars: args.calendars,
      timeZone: args.timeZone,
      expiresAt: now + OAUTH_PENDING_TICKET_TTL_MS,
    });
    return null;
  },
});

export const consumePendingConnection = internalMutation({
  args: {
    ticketHash: v.string(),
    userId: v.id("users"),
    clientSecretHash: v.string(),
  },
  returns: v.union(
    v.null(),
    v.object({
      googleSub: v.string(),
      email: v.string(),
      encryptedRefreshToken: v.string(),
      encryptedAccessToken: v.string(),
      accessTokenExpiresAt: v.number(),
      calendars: v.array(vCalendarInfo),
      timeZone: v.optional(v.string()),
    }),
  ),
  handler: async (ctx, args) => {
    const doc = await ctx.db
      .query("oauthPendingConnections")
      .withIndex("by_ticket_hash", (q) => q.eq("ticketHash", args.ticketHash))
      .unique();
    if (!doc) {
      return null;
    }
    const now = Date.now();
    if (doc.expiresAt < now) {
      await ctx.db.delete(doc._id);
      return null;
    }
    // Verify BOTH the authenticated Meridian user AND the initiating browser/client secret.
    if (doc.userId !== args.userId || doc.clientSecretHash !== args.clientSecretHash) {
      return null;
    }
    await ctx.db.delete(doc._id);
    return {
      googleSub: doc.googleSub,
      email: doc.email,
      encryptedRefreshToken: doc.encryptedRefreshToken,
      encryptedAccessToken: doc.encryptedAccessToken,
      accessTokenExpiresAt: doc.accessTokenExpiresAt,
      calendars: doc.calendars,
      timeZone: doc.timeZone,
    };
  },
});

/**
 * Resolves the canonical calendar time zone for a Meridian account so devices
 * in different time zones cannot freeze the wrong week. Initializes from the
 * first valid synced time zone if unset.
 */
export const getOrInitUserCalendarTimeZone = internalMutation({
  args: {
    userId: v.id("users"),
    fallbackTimeZone: v.string(),
  },
  returns: v.string(),
  handler: async (ctx, args) => {
    const user = await ctx.db.get(args.userId);
    if (!user) return args.fallbackTimeZone;
    if (user.calendarTimeZone) {
      return user.calendarTimeZone;
    }
    await ctx.db.patch(user._id, {
      calendarTimeZone: args.fallbackTimeZone,
    });
    return args.fallbackTimeZone;
  },
});

export const getAccountByUserAndSub = internalQuery({
  args: {
    userId: v.id("users"),
    googleSub: v.string(),
  },
  returns: v.union(
    v.null(),
    v.object({
      _id: v.id("googleAccounts"),
      encryptedRefreshToken: v.string(),
      selectedCalendarIds: v.array(v.string()),
      initialLookbackDone: v.boolean(),
    }),
  ),
  handler: async (ctx, args) => {
    const doc = await ctx.db
      .query("googleAccounts")
      .withIndex("by_user_sub", (q) =>
        q.eq("userId", args.userId).eq("googleSub", args.googleSub),
      )
      .unique();
    if (!doc) return null;
    return {
      _id: doc._id,
      encryptedRefreshToken: doc.encryptedRefreshToken,
      selectedCalendarIds: doc.selectedCalendarIds,
      initialLookbackDone: doc.initialLookbackDone,
    };
  },
});

export const upsertGoogleAccount = internalMutation({
  args: {
    userId: v.id("users"),
    googleSub: v.string(),
    email: v.string(),
    encryptedRefreshToken: v.string(),
    accessToken: v.string(),
    accessTokenExpiresAt: v.number(),
    calendars: v.array(vCalendarInfo),
  },
  returns: v.id("googleAccounts"),
  handler: async (ctx, args) => {
    const now = Date.now();
    const existing = await ctx.db
      .query("googleAccounts")
      .withIndex("by_user_sub", (q) =>
        q.eq("userId", args.userId).eq("googleSub", args.googleSub),
      )
      .unique();

    const validCalendarIds = new Set(args.calendars.map((c) => c.id));
    const defaultPrimary =
      args.calendars.find((c) => c.primary)?.id ?? args.calendars[0]?.id;

    if (existing) {
      const preservedSelected = existing.selectedCalendarIds.filter((id) =>
        validCalendarIds.has(id),
      );
      const selectedCalendarIds =
        preservedSelected.length > 0
          ? preservedSelected
          : defaultPrimary
            ? [defaultPrimary]
            : [];

      await ctx.db.patch(existing._id, {
        email: args.email,
        encryptedRefreshToken: args.encryptedRefreshToken,
        accessToken: args.accessToken,
        accessTokenExpiresAt: args.accessTokenExpiresAt,
        calendars: args.calendars,
        selectedCalendarIds,
        status: "connected",
        selectionVersion: (existing.selectionVersion ?? 0) + 1,
        selectionUpdatedAt: now,
        lastError: undefined,
        updatedAt: now,
      });
      return existing._id;
    }

    const selectedCalendarIds = defaultPrimary ? [defaultPrimary] : [];
    return await ctx.db.insert("googleAccounts", {
      userId: args.userId,
      googleSub: args.googleSub,
      email: args.email,
      encryptedRefreshToken: args.encryptedRefreshToken,
      accessToken: args.accessToken,
      accessTokenExpiresAt: args.accessTokenExpiresAt,
      calendars: args.calendars,
      selectedCalendarIds,
      status: "connected",
      initialLookbackDone: false,
      lastSyncedAt: undefined,
      lastSyncStartedAt: undefined,
      selectionVersion: 1,
      selectionUpdatedAt: now,
      lastError: undefined,
      updatedAt: now,
    });
  },
});

export const listUserGoogleAccountsInternal = internalQuery({
  args: {
    userId: v.id("users"),
  },
  returns: v.array(
    v.object({
      _id: v.id("googleAccounts"),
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
      lastError: v.optional(v.string()),
      updatedAt: v.number(),
    }),
  ),
  handler: async (ctx, args) => {
    const docs = await ctx.db
      .query("googleAccounts")
      .withIndex("by_user", (q) => q.eq("userId", args.userId))
      .collect();
    return docs.map((doc) => ({
      _id: doc._id,
      userId: doc.userId,
      googleSub: doc.googleSub,
      email: doc.email,
      encryptedRefreshToken: doc.encryptedRefreshToken,
      accessToken: doc.accessToken,
      accessTokenExpiresAt: doc.accessTokenExpiresAt,
      calendars: doc.calendars,
      selectedCalendarIds: doc.selectedCalendarIds,
      status: doc.status,
      initialLookbackDone: doc.initialLookbackDone,
      lastSyncedAt: doc.lastSyncedAt,
      lastError: doc.lastError,
      updatedAt: doc.updatedAt,
    }));
  },
});

export const getOwnedGoogleAccountInternal = internalQuery({
  args: {
    userId: v.id("users"),
    accountId: v.id("googleAccounts"),
  },
  returns: v.union(
    v.null(),
    v.object({
      _id: v.id("googleAccounts"),
      encryptedRefreshToken: v.string(),
      accessToken: v.optional(v.string()),
    }),
  ),
  handler: async (ctx, args) => {
    const doc = await ctx.db.get(args.accountId);
    if (!doc || doc.userId !== args.userId) {
      return null;
    }
    return {
      _id: doc._id,
      encryptedRefreshToken: doc.encryptedRefreshToken,
      accessToken: doc.accessToken,
    };
  },
});

export const updateAccountTokens = internalMutation({
  args: {
    accountId: v.id("googleAccounts"),
    accessToken: v.string(),
    accessTokenExpiresAt: v.number(),
    encryptedRefreshToken: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const existing = await ctx.db.get(args.accountId);
    if (!existing) return null;
    await ctx.db.patch(args.accountId, {
      accessToken: args.accessToken,
      accessTokenExpiresAt: args.accessTokenExpiresAt,
      ...(args.encryptedRefreshToken
        ? { encryptedRefreshToken: args.encryptedRefreshToken }
        : {}),
      updatedAt: Date.now(),
    });
    return null;
  },
});

export const updateAccountCalendars = internalMutation({
  args: {
    accountId: v.id("googleAccounts"),
    calendars: v.array(vCalendarInfo),
  },
  returns: v.object({
    selectedCalendarIds: v.array(v.string()),
    selectionVersion: v.number(),
  }),
  handler: async (ctx, args) => {
    const existing = await ctx.db.get(args.accountId);
    if (!existing) {
      return { selectedCalendarIds: [], selectionVersion: 0 };
    }
    const validIds = new Set(args.calendars.map((c) => c.id));
    const selectedCalendarIds = existing.selectedCalendarIds.filter((id) =>
      validIds.has(id),
    );
    await ctx.db.patch(args.accountId, {
      calendars: args.calendars,
      selectedCalendarIds,
      updatedAt: Date.now(),
    });
    return {
      selectedCalendarIds,
      selectionVersion: existing.selectionVersion ?? 0,
    };
  },
});

export const markAccountError = internalMutation({
  args: {
    accountId: v.id("googleAccounts"),
    status: vGoogleAccountStatus,
    lastError: v.string(),
    syncStartedAt: v.number(),
  },
  returns: v.boolean(),
  handler: async (ctx, args) => {
    const existing = await ctx.db.get(args.accountId);
    if (!existing) return false;
    // Do not let an older in-flight sync overwrite a newer reconnect or sync,
    // and never let a transient error revert `reconnect_required` back to `connected`.
    if (
      (existing.selectionUpdatedAt ?? 0) > args.syncStartedAt ||
      (existing.lastSyncStartedAt ?? 0) > args.syncStartedAt ||
      (existing.status === "reconnect_required" && args.status === "connected")
    ) {
      return false;
    }
    await ctx.db.patch(args.accountId, {
      status: args.status,
      lastError: args.lastError,
      ...(args.status === "reconnect_required"
        ? {
            accessToken: undefined,
            accessTokenExpiresAt: undefined,
            lastSyncStartedAt: Math.max(
              existing.lastSyncStartedAt ?? 0,
              args.syncStartedAt,
            ),
          }
        : {}),
      updatedAt: Date.now(),
    });
    return true;
  },
});

/**
 * Freezes every existing `calendarDays` document strictly before `beforeDate`
 * and returns the list of dates that are frozen (so sync never re-fetches or
 * mutates them).
 */
export const freezePastCalendarDays = internalMutation({
  args: {
    userId: v.id("users"),
    beforeDate: v.string(),
  },
  returns: v.array(v.string()),
  handler: async (ctx, args) => {
    const docs = await ctx.db
      .query("calendarDays")
      .withIndex("by_user", (q) => q.eq("userId", args.userId))
      .collect();

    const frozenDates: string[] = [];
    for (const doc of docs) {
      if (doc.date < args.beforeDate) {
        if (!doc.frozen) {
          await ctx.db.patch(doc._id, { frozen: true });
        }
        frozenDates.push(doc.date);
      } else if (doc.frozen) {
        frozenDates.push(doc.date);
      }
    }
    return frozenDates;
  },
});

/**
 * Atomically commits freshly synced active-window calendar days (never touching
 * any `frozen: true` row), inserts missing lookback days as frozen history, and
 * updates account sync metadata.
 */
export const commitCalendarSync = internalMutation({
  args: {
    userId: v.id("users"),
    syncStartedAt: v.number(),
    activeStart: v.string(),
    activeEnd: v.string(),
    syncedAccounts: v.array(
      v.object({
        accountId: v.id("googleAccounts"),
        fetchedSelectionVersion: v.number(),
      }),
    ),
    lookbackCompletedAccountIds: v.array(v.id("googleAccounts")),
    activeEventsByDate: v.record(v.string(), v.array(vCalendarEvent)),
    lookbackEventsByDate: v.record(v.string(), v.array(vCalendarEvent)),
  },
  returns: v.object({
    updatedActiveDays: v.number(),
    insertedLookbackDays: v.number(),
  }),
  handler: async (ctx, args) => {
    const now = Date.now();

    // Re-check currently owned accounts, their selected calendars, and staleness
    // inside this transaction so an older in-flight sync can never:
    //  - restore events for a removed account or deselected calendar
    //  - erase events for an account connected mid-sync
    //  - overwrite newer events from a later sync or calendar-selection change
    const liveAccounts = await ctx.db
      .query("googleAccounts")
      .withIndex("by_user", (q) => q.eq("userId", args.userId))
      .collect();
    const liveSelectedByAccount = new Map<string, Set<string>>();
    const liveAccountMap = new Map(liveAccounts.map((acc) => [acc._id, acc]));
    for (const acc of liveAccounts) {
      liveSelectedByAccount.set(acc._id, new Set(acc.selectedCalendarIds));
    }

    const effectiveSyncedAccountSet = new Set<string>();
    for (const entry of args.syncedAccounts) {
      const acc = liveAccountMap.get(entry.accountId);
      if (!acc || acc.status !== "connected") continue;
      // Use monotonic sync start time (not finish time!) and exact selectionVersion
      // so a newer overlapping sync never loses to an older sync that finished later.
      const supersededByNewerSync =
        (acc.lastSyncStartedAt ?? 0) > args.syncStartedAt;
      const selectionChanged =
        (acc.selectionVersion ?? 0) !== entry.fetchedSelectionVersion;
      if (!supersededByNewerSync && !selectionChanged) {
        effectiveSyncedAccountSet.add(entry.accountId);
      }
    }

    const isEventStillAllowed = (ev: { accountId: string; calendarId: string }) => {
      const allowedCals = liveSelectedByAccount.get(ev.accountId);
      return !!allowedCals && allowedCals.has(ev.calendarId);
    };

    const existingDocs = await ctx.db
      .query("calendarDays")
      .withIndex("by_user", (q) => q.eq("userId", args.userId))
      .collect();

    const existingByDate = new Map(existingDocs.map((doc) => [doc.date, doc]));

    let updatedActiveDays = 0;
    const activeDates = enumerateDates(args.activeStart, args.activeEnd);

    for (const date of activeDates) {
      const existing = existingByDate.get(date);
      // Never modify frozen dates.
      if (existing?.frozen) {
        continue;
      }

      const freshEvents = (args.activeEventsByDate[date] ?? []).filter(
        (ev) => effectiveSyncedAccountSet.has(ev.accountId) && isEventStillAllowed(ev),
      );
      // Keep existing events for ANY live allowed account that is NOT being
      // replaced by a non-stale result from this run.
      const keptEvents = existing
        ? existing.events.filter(
            (ev) => !effectiveSyncedAccountSet.has(ev.accountId) && isEventStillAllowed(ev),
          )
        : [];

      const byKey = new Map<string, (typeof freshEvents)[number]>();
      for (const ev of [...keptEvents, ...freshEvents]) {
        byKey.set(ev.key, ev);
      }
      const merged = Array.from(byKey.values()).sort(compareEvents);

      if (existing) {
        await ctx.db.patch(existing._id, {
          frozen: false,
          events: merged,
          syncedAt: now,
        });
        updatedActiveDays += 1;
      } else if (merged.length > 0) {
        await ctx.db.insert("calendarDays", {
          userId: args.userId,
          date,
          frozen: false,
          events: merged,
          syncedAt: now,
        });
        updatedActiveDays += 1;
      }
    }

    // Commit one-time initial 2-week lookback for newly connected accounts.
    // If another account already froze a date, merge the new account's events
    // into that frozen day (deduplicated by key) while preserving all existing
    // events intact.
    let insertedLookbackDays = 0;
    for (const [date, rawEvents] of Object.entries(args.lookbackEventsByDate)) {
      if (date >= args.activeStart) continue;
      const events = rawEvents.filter(
        (ev) => effectiveSyncedAccountSet.has(ev.accountId) && isEventStillAllowed(ev),
      );
      if (events.length === 0) continue;

      const existing = existingByDate.get(date);
      if (existing) {
        const existingKeys = new Set(existing.events.map((ev) => ev.key));
        const additions = events.filter((ev) => !existingKeys.has(ev.key));
        if (additions.length === 0) continue;
        const mergedFrozen = [...existing.events, ...additions].sort(compareEvents);
        await ctx.db.patch(existing._id, {
          frozen: true,
          events: mergedFrozen,
          syncedAt: now,
        });
        insertedLookbackDays += 1;
      } else {
        const sorted = [...events].sort(compareEvents);
        await ctx.db.insert("calendarDays", {
          userId: args.userId,
          date,
          frozen: true,
          events: sorted,
          syncedAt: now,
        });
        insertedLookbackDays += 1;
      }
    }

    const lookbackDoneSet = new Set<string>(args.lookbackCompletedAccountIds);
    for (const entry of args.syncedAccounts) {
      const accountId = entry.accountId;
      if (!effectiveSyncedAccountSet.has(accountId)) continue;
      const account = await ctx.db.get(accountId);
      if (!account || account.userId !== args.userId) continue;
      await ctx.db.patch(accountId, {
        status: "connected",
        lastSyncedAt: now,
        lastSyncStartedAt: args.syncStartedAt,
        lastError: undefined,
        ...(lookbackDoneSet.has(accountId) ? { initialLookbackDone: true } : {}),
        updatedAt: now,
      });
    }

    return { updatedActiveDays, insertedLookbackDays };
  },
});

export const deleteGoogleAccountAndPruneActiveEvents = internalMutation({
  args: {
    userId: v.id("users"),
    accountId: v.id("googleAccounts"),
  },
  returns: v.boolean(),
  handler: async (ctx, args) => {
    const account = await ctx.db.get(args.accountId);
    if (!account || account.userId !== args.userId) {
      return false;
    }

    await ctx.db.delete(args.accountId);

    const dayDocs = await ctx.db
      .query("calendarDays")
      .withIndex("by_user", (q) => q.eq("userId", args.userId))
      .collect();

    const now = Date.now();
    for (const doc of dayDocs) {
      // Preserve frozen history intact!
      if (doc.frozen) continue;

      const remaining = doc.events.filter(
        (ev) => ev.accountId !== args.accountId,
      );
      if (remaining.length !== doc.events.length) {
        await ctx.db.patch(doc._id, {
          events: remaining,
          syncedAt: now,
        });
      }
    }

    return true;
  },
});
