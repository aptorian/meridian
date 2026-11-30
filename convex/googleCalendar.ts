import { getAuthUserId } from "@convex-dev/auth/server";
import { ConvexError, v } from "convex/values";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import {
  action,
  internalAction,
  mutation,
  query,
  type ActionCtx,
} from "./_generated/server";
import {
  addDays,
  assertValidDateKey,
  assertValidTimeZone,
  getMondayOfWeek,
  isValidTimeZone,
  splitEventIntoLocalDays,
  todayInTimeZone,
  zonedMidnightToUtcMs,
} from "./calendarTime";
import { decryptSecret, encryptSecret, generateRandomToken, sha256Hex } from "./crypto";
import { assertAllowedReturnUrl } from "./redirectPolicy";
import {
  vCalendarInfo,
  vGoogleAccountStatus,
  type CalendarEvent,
  type CalendarInfo,
} from "./validators";

const GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
const GOOGLE_REVOKE_URL = "https://oauth2.googleapis.com/revoke";
const GOOGLE_USERINFO_URL = "https://openidconnect.googleapis.com/v1/userinfo";
const GOOGLE_CALENDAR_API_BASE = "https://www.googleapis.com/calendar/v3";

const GOOGLE_CALENDAR_SCOPES = [
  "openid",
  "email",
  "https://www.googleapis.com/auth/calendar.calendarlist.readonly",
  "https://www.googleapis.com/auth/calendar.events.readonly",
].join(" ");

const DEFAULT_CALENDAR_COLOR = "#7a8fa6";
const TOKEN_EXPIRY_BUFFER_MS = 60 * 1000;
const FETCH_TIMEOUT_MS = 15 * 1000;
const MAX_CALENDAR_LIST_PAGES = 10;
const MAX_EVENTS_PAGES_PER_CALENDAR = 25;

class ReconnectRequiredError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ReconnectRequiredError";
  }
}

type GoogleAccountInternal = {
  _id: Id<"googleAccounts">;
  userId: Id<"users">;
  googleSub: string;
  email: string;
  encryptedRefreshToken: string;
  accessToken?: string;
  accessTokenExpiresAt?: number;
  calendars: CalendarInfo[];
  selectedCalendarIds: string[];
  status: "connected" | "reconnect_required";
  initialLookbackDone: boolean;
  lastSyncedAt?: number;
  lastError?: string;
  updatedAt: number;
};

type GoogleCalendarListResponse = {
  items?: Array<{
    id?: string;
    summary?: string;
    summaryOverride?: string;
    backgroundColor?: string;
    primary?: boolean;
    deleted?: boolean;
  }>;
  nextPageToken?: string;
};

type GoogleEventsListResponse = {
  items?: Array<{
    id?: string;
    status?: string;
    summary?: string;
    start?: { dateTime?: string; date?: string };
    end?: { dateTime?: string; date?: string };
    hangoutLink?: string;
    conferenceData?: {
      entryPoints?: Array<{
        entryPointType?: string;
        uri?: string;
      }>;
    };
  }>;
  nextPageToken?: string;
};

async function requireActionUserId(ctx: ActionCtx): Promise<Id<"users">> {
  const userId = await getAuthUserId(
    ctx as unknown as Parameters<typeof getAuthUserId>[0],
  );
  if (userId === null) {
    throw new ConvexError("Unauthenticated");
  }
  return userId as Id<"users">;
}

function getGoogleCalendarCredentials(): {
  clientId: string;
  clientSecret: string;
} {
  const clientId = (
    process.env.GOOGLE_CALENDAR_CLIENT_ID ||
    process.env.AUTH_GOOGLE_ID ||
    ""
  ).trim();
  const clientSecret = (
    process.env.GOOGLE_CALENDAR_CLIENT_SECRET ||
    process.env.AUTH_GOOGLE_SECRET ||
    ""
  ).trim();

  if (!clientId || !clientSecret) {
    throw new Error(
      "Google Calendar OAuth credentials are not configured. Set GOOGLE_CALENDAR_CLIENT_ID and GOOGLE_CALENDAR_CLIENT_SECRET (or AUTH_GOOGLE_ID / AUTH_GOOGLE_SECRET).",
    );
  }
  return { clientId, clientSecret };
}

function getConvexSiteUrl(): string {
  const siteUrl = (process.env.CONVEX_SITE_URL || "").trim().replace(/\/+$/, "");
  if (!siteUrl) {
    throw new Error(
      "CONVEX_SITE_URL is not available in the Convex environment.",
    );
  }
  return siteUrl;
}

function getGoogleCallbackUri(): string {
  return `${getConvexSiteUrl()}/google/callback`;
}

async function fetchWithTimeout(
  url: string,
  init?: RequestInit,
): Promise<Response> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timeout);
  }
}

function isSafeHttpUrl(raw: unknown): raw is string {
  if (typeof raw !== "string" || !raw.trim()) return false;
  try {
    const parsed = new URL(raw);
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
}

function extractMeetingLink(
  event: NonNullable<GoogleEventsListResponse["items"]>[number],
): string | null {
  if (isSafeHttpUrl(event.hangoutLink)) {
    return event.hangoutLink;
  }
  const entryPoints = event.conferenceData?.entryPoints;
  if (Array.isArray(entryPoints)) {
    for (const ep of entryPoints) {
      if (ep?.entryPointType === "video" && isSafeHttpUrl(ep.uri)) {
        return ep.uri;
      }
    }
  }
  return null;
}

async function fetchGoogleCalendarList(
  fetcher: (url: string) => Promise<Response>,
): Promise<CalendarInfo[]> {
  const calendars: CalendarInfo[] = [];
  let pageToken: string | undefined;

  for (let page = 0; page < MAX_CALENDAR_LIST_PAGES; page += 1) {
    const url = new URL(`${GOOGLE_CALENDAR_API_BASE}/users/me/calendarList`);
    url.searchParams.set("minAccessRole", "reader");
    url.searchParams.set("showDeleted", "false");
    url.searchParams.set("showHidden", "false");
    url.searchParams.set("maxResults", "250");
    if (pageToken) {
      url.searchParams.set("pageToken", pageToken);
    }

    const res = await fetcher(url.toString());
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      throw new Error(
        `Google calendarList.list failed (${res.status}): ${body.slice(0, 300)}`,
      );
    }

    const data = (await res.json()) as GoogleCalendarListResponse;
    for (const item of data.items ?? []) {
      if (!item.id || item.deleted) continue;
      calendars.push({
        id: item.id,
        summary: item.summaryOverride || item.summary || item.id,
        backgroundColor: item.backgroundColor || undefined,
        primary: item.primary === true,
      });
    }

    if (!data.nextPageToken) break;
    pageToken = data.nextPageToken;
  }

  calendars.sort((a, b) => {
    if (a.primary !== b.primary) return a.primary ? -1 : 1;
    return a.summary.localeCompare(b.summary);
  });

  return calendars;
}

async function fetchCalendarEvents(
  fetcher: (url: string) => Promise<Response>,
  calendarId: string,
  timeMinIso: string,
  timeMaxIso: string,
): Promise<NonNullable<GoogleEventsListResponse["items"]>> {
  const items: NonNullable<GoogleEventsListResponse["items"]> = [];
  let pageToken: string | undefined;

  for (let page = 0; page < MAX_EVENTS_PAGES_PER_CALENDAR; page += 1) {
    const url = new URL(
      `${GOOGLE_CALENDAR_API_BASE}/calendars/${encodeURIComponent(calendarId)}/events`,
    );
    url.searchParams.set("singleEvents", "true");
    url.searchParams.set("orderBy", "startTime");
    url.searchParams.set("showDeleted", "false");
    url.searchParams.set("maxResults", "250");
    url.searchParams.set("timeMin", timeMinIso);
    url.searchParams.set("timeMax", timeMaxIso);
    if (pageToken) {
      url.searchParams.set("pageToken", pageToken);
    }

    const res = await fetcher(url.toString());
    if (res.status === 404 || res.status === 410) {
      // Calendar was deleted or unshared; skip quietly.
      return items;
    }
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      throw new Error(
        `Google events.list failed for calendar "${calendarId}" (${res.status}): ${body.slice(0, 300)}`,
      );
    }

    const data = (await res.json()) as GoogleEventsListResponse;
    if (Array.isArray(data.items)) {
      items.push(...data.items);
    }
    if (!data.nextPageToken) break;
    pageToken = data.nextPageToken;
  }

  return items;
}

/**
 * Per-account token manager: refreshes using the encrypted refresh token when
 * expired or on a 401 retry (once), deduplicating concurrent refreshes across
 * parallel calendar fetches for the same account.
 */
function createAccountGoogleFetcher(
  ctx: ActionCtx,
  account: GoogleAccountInternal,
): (url: string) => Promise<Response> {
  let currentToken = account.accessToken;
  let currentExpiresAt = account.accessTokenExpiresAt ?? 0;
  let inFlightRefresh: Promise<string> | null = null;

  const refreshAccessToken = async (): Promise<string> => {
    if (inFlightRefresh) {
      return await inFlightRefresh;
    }

    inFlightRefresh = (async () => {
      let refreshToken: string;
      try {
        refreshToken = await decryptSecret(account.encryptedRefreshToken);
      } catch {
        throw new ReconnectRequiredError(
          "Stored Google credentials could not be decrypted. Please reconnect this account.",
        );
      }

      const { clientId, clientSecret } = getGoogleCalendarCredentials();
      const body = new URLSearchParams({
        grant_type: "refresh_token",
        client_id: clientId,
        client_secret: clientSecret,
        refresh_token: refreshToken,
      });

      const res = await fetchWithTimeout(GOOGLE_TOKEN_URL, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body,
      });

      const text = await res.text();
      let payload: Record<string, unknown> = {};
      try {
        payload = JSON.parse(text) as Record<string, unknown>;
      } catch {
        // Leave payload empty; handled below.
      }

      if (!res.ok) {
        const errorCode =
          typeof payload.error === "string" ? payload.error : "";
        if (
          errorCode === "invalid_grant" ||
          errorCode === "invalid_token" ||
          errorCode === "unauthorized_client"
        ) {
          throw new ReconnectRequiredError(
            "Google access expired or was revoked. Please reconnect this account.",
          );
        }
        throw new Error(
          `Google token refresh failed (${res.status}): ${errorCode || text.slice(0, 200)}`,
        );
      }

      const newAccessToken =
        typeof payload.access_token === "string" ? payload.access_token : "";
      if (!newAccessToken) {
        throw new Error("Google token refresh returned no access_token.");
      }
      const expiresInSec =
        typeof payload.expires_in === "number" && payload.expires_in > 0
          ? payload.expires_in
          : 3600;
      const expiresAt = Date.now() + expiresInSec * 1000;

      let rotatedEncryptedRefreshToken: string | undefined;
      if (
        typeof payload.refresh_token === "string" &&
        payload.refresh_token.length > 0
      ) {
        rotatedEncryptedRefreshToken = await encryptSecret(
          payload.refresh_token,
        );
      }

      currentToken = newAccessToken;
      currentExpiresAt = expiresAt;

      await ctx.runMutation(internal.googleCalendarDb.updateAccountTokens, {
        accountId: account._id,
        accessToken: newAccessToken,
        accessTokenExpiresAt: expiresAt,
        encryptedRefreshToken: rotatedEncryptedRefreshToken,
      });

      return newAccessToken;
    })();

    try {
      return await inFlightRefresh;
    } finally {
      inFlightRefresh = null;
    }
  };

  const getValidToken = async (forceRefresh = false): Promise<string> => {
    if (
      !forceRefresh &&
      currentToken &&
      currentExpiresAt > Date.now() + TOKEN_EXPIRY_BUFFER_MS
    ) {
      return currentToken;
    }
    return await refreshAccessToken();
  };

  return async (url: string): Promise<Response> => {
    const token = await getValidToken(false);
    const first = await fetchWithTimeout(url, {
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/json",
      },
    });
    if (first.status !== 401) {
      return first;
    }
    // Retry once with a forced refresh on 401.
    const freshToken = await getValidToken(true);
    return await fetchWithTimeout(url, {
      headers: {
        Authorization: `Bearer ${freshToken}`,
        Accept: "application/json",
      },
    });
  };
}

type AccountSyncOutcome =
  | {
      kind: "synced";
      accountId: Id<"googleAccounts">;
      fetchedSelectionVersion: number;
      lookbackCompleted: boolean;
      activeEventsByDate: Record<string, CalendarEvent[]>;
      lookbackEventsByDate: Record<string, CalendarEvent[]>;
    }
  | {
      kind: "reconnect_required";
      accountId: Id<"googleAccounts">;
      error: string;
    }
  | {
      kind: "transient_error";
      accountId: Id<"googleAccounts">;
      error: string;
    }
  | {
      kind: "stale_ignored";
      accountId: Id<"googleAccounts">;
    };

async function syncSingleAccount(
  ctx: ActionCtx,
  account: GoogleAccountInternal,
  params: {
    syncStartedAt: number;
    timeZone: string;
    activeStart: string;
    activeEnd: string;
    lookbackStart: string;
    frozenDates: Set<string>;
  },
): Promise<AccountSyncOutcome> {
  try {
    const fetcher = createAccountGoogleFetcher(ctx, account);

    // 1. Refresh calendar list and sync selectedCalendarIds.
    const calendars = await fetchGoogleCalendarList(fetcher);
    const {
      selectedCalendarIds: selectedIds,
      selectionVersion: fetchedSelectionVersion,
    } = await ctx.runMutation(
      internal.googleCalendarDb.updateAccountCalendars,
      {
        accountId: account._id,
        calendars,
      },
    );

    const activeEventsByDate: Record<string, CalendarEvent[]> = {};
    const lookbackEventsByDate: Record<string, CalendarEvent[]> = {};

    const needLookback = !account.initialLookbackDone;
    const calendarMap = new Map(calendars.map((c) => [c.id, c]));
    const selectedCalendars = selectedIds
      .map((id) => calendarMap.get(id))
      .filter((c): c is CalendarInfo => c !== undefined);

    if (selectedCalendars.length > 0) {
      const fetchStartDate = needLookback
        ? params.lookbackStart
        : params.activeStart;
      const timeMinIso = new Date(
        zonedMidnightToUtcMs(fetchStartDate, params.timeZone),
      ).toISOString();
      const timeMaxIso = new Date(
        zonedMidnightToUtcMs(addDays(params.activeEnd, 1), params.timeZone),
      ).toISOString();

      const perCalendarResults = await Promise.all(
        selectedCalendars.map(async (cal) => {
          const events = await fetchCalendarEvents(
            fetcher,
            cal.id,
            timeMinIso,
            timeMaxIso,
          );
          return { cal, events };
        }),
      );

      for (const { cal, events } of perCalendarResults) {
        const calendarColor = cal.backgroundColor || DEFAULT_CALENDAR_COLOR;

        for (const ev of events) {
          if (!ev.id || ev.status === "cancelled") continue;
          // Skip all-day events (which only have `date` and no `dateTime`).
          const startIso = ev.start?.dateTime;
          const endIso = ev.end?.dateTime;
          if (!startIso || !endIso) continue;

          const segments = splitEventIntoLocalDays(
            startIso,
            endIso,
            params.timeZone,
          );
          if (segments.length === 0) continue;

          const title = (ev.summary || "").trim() || "(No title)";
          const meetingLink = extractMeetingLink(ev);

          for (const seg of segments) {
            const calendarEvent: CalendarEvent = {
              // Key on stable googleSub (not mutable account._id) so disconnecting
              // and reconnecting the same Google account never duplicates frozen history.
              key: `${account.googleSub}:${cal.id}:${ev.id}:${seg.startMin}`,
              googleEventId: ev.id,
              accountId: account._id,
              accountEmail: account.email,
              calendarId: cal.id,
              calendarName: cal.summary,
              calendarColor,
              title,
              startMin: seg.startMin,
              endMin: seg.endMin,
              meetingLink,
            };

            if (seg.date >= params.activeStart && seg.date <= params.activeEnd) {
              // Never emit active-window updates into already-frozen dates.
              if (params.frozenDates.has(seg.date)) continue;
              if (!activeEventsByDate[seg.date]) {
                activeEventsByDate[seg.date] = [];
              }
              activeEventsByDate[seg.date].push(calendarEvent);
            } else if (
              needLookback &&
              seg.date >= params.lookbackStart &&
              seg.date < params.activeStart
            ) {
              // Allow newly connected accounts' one-time lookback events to merge
              // cleanly into already-frozen dates from earlier accounts.
              if (!lookbackEventsByDate[seg.date]) {
                lookbackEventsByDate[seg.date] = [];
              }
              lookbackEventsByDate[seg.date].push(calendarEvent);
            }
          }
        }
      }
    }

    return {
      kind: "synced",
      accountId: account._id,
      fetchedSelectionVersion,
      lookbackCompleted: needLookback,
      activeEventsByDate,
      lookbackEventsByDate,
    };
  } catch (err) {
    if (err instanceof ReconnectRequiredError) {
      const applied = await ctx.runMutation(
        internal.googleCalendarDb.markAccountError,
        {
          accountId: account._id,
          status: "reconnect_required",
          lastError: err.message,
          syncStartedAt: params.syncStartedAt,
        },
      );
      if (!applied) {
        return { kind: "stale_ignored", accountId: account._id };
      }
      return {
        kind: "reconnect_required",
        accountId: account._id,
        error: err.message,
      };
    }
    const message =
      err instanceof Error ? err.message : "Failed to sync Google Calendar.";
    const applied = await ctx.runMutation(
      internal.googleCalendarDb.markAccountError,
      {
        accountId: account._id,
        status: "connected",
        lastError: message,
        syncStartedAt: params.syncStartedAt,
      },
    );
    if (!applied) {
      return { kind: "stale_ignored", accountId: account._id };
    }
    return {
      kind: "transient_error",
      accountId: account._id,
      error: message,
    };
  }
}

async function runSyncRollingWindow(
  ctx: ActionCtx,
  args: {
    userId: Id<"users">;
    timeZone: string;
    referenceDate?: string;
  },
): Promise<{
  activeStart: string;
  activeEnd: string;
  syncedAccounts: number;
  reconnectRequiredAccounts: number;
  failedAccounts: number;
  updatedActiveDays: number;
  insertedLookbackDays: number;
}> {
  const syncStartedAt = Date.now();
  // Use a single canonical time zone per Meridian account so devices in
  // different time zones cannot prematurely freeze the active week.
  const canonicalTimeZone = await ctx.runMutation(
    internal.googleCalendarDb.getOrInitUserCalendarTimeZone,
    {
      userId: args.userId,
      fallbackTimeZone: isValidTimeZone(args.timeZone) ? args.timeZone : "UTC",
    },
  );
  const referenceDate = todayInTimeZone(canonicalTimeZone);
  const activeStart = getMondayOfWeek(referenceDate);
  const activeEnd = addDays(activeStart, 20); // This week (7d) + next 2 weeks (14d)
  const lookbackStart = addDays(activeStart, -14);

  // 1. Freeze all existing calendarDays strictly before activeStart and collect all frozen dates.
  const frozenDateList = await ctx.runMutation(
    internal.googleCalendarDb.freezePastCalendarDays,
    {
      userId: args.userId,
      beforeDate: activeStart,
    },
  );
  const frozenDates = new Set<string>(frozenDateList);

  // 2. Load all accounts for this user and sync connected ones in parallel.
  const allAccounts = await ctx.runQuery(
    internal.googleCalendarDb.listUserGoogleAccountsInternal,
    { userId: args.userId },
  );
  const connectedAccounts = allAccounts.filter((a) => a.status === "connected");

  const outcomes = await Promise.all(
    connectedAccounts.map((account) =>
      syncSingleAccount(ctx, account, {
        syncStartedAt,
        timeZone: canonicalTimeZone,
        activeStart,
        activeEnd,
        lookbackStart,
        frozenDates,
      }),
    ),
  );

  const syncedAccounts: Array<{
    accountId: Id<"googleAccounts">;
    fetchedSelectionVersion: number;
  }> = [];
  const lookbackCompletedAccountIds: Id<"googleAccounts">[] = [];
  const mergedActiveEvents: Record<string, CalendarEvent[]> = {};
  const mergedLookbackEvents: Record<string, CalendarEvent[]> = {};

  let reconnectRequiredAccounts = 0;
  let failedAccounts = 0;

  for (const outcome of outcomes) {
    if (outcome.kind === "synced") {
      syncedAccounts.push({
        accountId: outcome.accountId,
        fetchedSelectionVersion: outcome.fetchedSelectionVersion,
      });
      if (outcome.lookbackCompleted) {
        lookbackCompletedAccountIds.push(outcome.accountId);
      }
      for (const [date, list] of Object.entries(outcome.activeEventsByDate)) {
        if (!mergedActiveEvents[date]) mergedActiveEvents[date] = [];
        mergedActiveEvents[date].push(...list);
      }
      for (const [date, list] of Object.entries(outcome.lookbackEventsByDate)) {
        if (!mergedLookbackEvents[date]) mergedLookbackEvents[date] = [];
        mergedLookbackEvents[date].push(...list);
      }
    } else if (outcome.kind === "reconnect_required") {
      reconnectRequiredAccounts += 1;
    } else if (outcome.kind === "transient_error") {
      // Transient failure: leave that account's previously cached active-window events untouched.
      failedAccounts += 1;
    }
  }

  // 3. Atomically replace active-window calendarDays rows (never touching frozen rows).
  const committed = await ctx.runMutation(
    internal.googleCalendarDb.commitCalendarSync,
    {
      userId: args.userId,
      syncStartedAt,
      activeStart,
      activeEnd,
      syncedAccounts,
      lookbackCompletedAccountIds,
      activeEventsByDate: mergedActiveEvents,
      lookbackEventsByDate: mergedLookbackEvents,
    },
  );

  return {
    activeStart,
    activeEnd,
    syncedAccounts: syncedAccounts.length,
    reconnectRequiredAccounts,
    failedAccounts,
    updatedActiveDays: committed.updatedActiveDays,
    insertedLookbackDays: committed.insertedLookbackDays,
  };
}

/**
 * Safe client query listing all connected Google Calendar accounts for the
 * logged-in user. Never exposes `encryptedRefreshToken` or `accessToken`.
 */
export const listGoogleAccounts = query({
  args: {},
  returns: v.array(
    v.object({
      id: v.id("googleAccounts"),
      googleSub: v.string(),
      email: v.string(),
      calendars: v.array(vCalendarInfo),
      selectedCalendarIds: v.array(v.string()),
      status: vGoogleAccountStatus,
      initialLookbackDone: v.boolean(),
      lastSyncedAt: v.union(v.number(), v.null()),
      lastError: v.union(v.string(), v.null()),
      updatedAt: v.number(),
    }),
  ),
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) {
      return [];
    }

    const docs = await ctx.db
      .query("googleAccounts")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .collect();

    return docs.map((doc) => ({
      id: doc._id,
      googleSub: doc.googleSub,
      email: doc.email,
      calendars: doc.calendars,
      selectedCalendarIds: doc.selectedCalendarIds,
      status: doc.status,
      initialLookbackDone: doc.initialLookbackDone,
      lastSyncedAt: doc.lastSyncedAt ?? null,
      lastError: doc.lastError ?? null,
      updatedAt: doc.updatedAt,
    }));
  },
});

/**
 * Generates a Google Calendar OAuth URL with a short-lived CSRF state nonce
 * and a client-held secret that must be presented by the initiating
 * authenticated Meridian session to redeem the resulting connection ticket.
 */
export const createGoogleConnectUrl = action({
  args: {
    returnUrl: v.string(),
    loginHint: v.optional(v.string()),
    timeZone: v.optional(v.string()),
    referenceDate: v.optional(v.string()),
  },
  returns: v.object({
    url: v.string(),
    clientSecret: v.string(),
  }),
  handler: async (ctx, args) => {
    const userId = await requireActionUserId(ctx);

    const returnUrl = assertAllowedReturnUrl(args.returnUrl);
    if (args.timeZone !== undefined) {
      assertValidTimeZone(args.timeZone);
    }
    if (args.referenceDate !== undefined) {
      assertValidDateKey(args.referenceDate);
    }

    const { clientId } = getGoogleCalendarCredentials();
    const redirectUri = getGoogleCallbackUri();
    const nonce = generateRandomToken(32);
    const clientSecret = generateRandomToken(32);
    const clientSecretHash = await sha256Hex(clientSecret);

    await ctx.runMutation(internal.googleCalendarDb.createOAuthState, {
      nonce,
      userId,
      clientSecretHash,
      returnUrl,
      timeZone: args.timeZone,
      referenceDate: args.referenceDate,
    });

    const url = new URL(GOOGLE_AUTH_URL);
    url.searchParams.set("client_id", clientId);
    url.searchParams.set("redirect_uri", redirectUri);
    url.searchParams.set("response_type", "code");
    url.searchParams.set("scope", GOOGLE_CALENDAR_SCOPES);
    url.searchParams.set("access_type", "offline");
    url.searchParams.set("prompt", "consent select_account");
    url.searchParams.set("include_granted_scopes", "true");
    url.searchParams.set("state", nonce);
    if (args.loginHint && args.loginHint.trim()) {
      url.searchParams.set("login_hint", args.loginHint.trim());
    }

    return { url: url.toString(), clientSecret };
  },
});

/**
 * Internal action invoked by `convex/http.ts` (`GET /google/callback`) to
 * exchange Google's code and issue a short-lived one-time pending ticket.
 * Never persists the Google account directly — the initiating authenticated
 * client must call `redeemGoogleCalendarTicket` with its clientSecret.
 */
export const completeGoogleConnect = internalAction({
  args: {
    code: v.optional(v.string()),
    state: v.optional(v.string()),
    error: v.optional(v.string()),
  },
  returns: v.object({
    ok: v.boolean(),
    returnUrl: v.union(v.string(), v.null()),
    ticket: v.optional(v.string()),
    error: v.optional(v.string()),
  }),
  handler: async (
    ctx,
    args,
  ): Promise<{
    ok: boolean;
    returnUrl: string | null;
    ticket?: string;
    error?: string;
  }> => {
    if (!args.state) {
      return { ok: false, returnUrl: null, error: "missing_state" };
    }

    const consumed = await ctx.runMutation(
      internal.googleCalendarDb.consumeOAuthState,
      { nonce: args.state },
    );

    if (consumed === null) {
      return { ok: false, returnUrl: null, error: "invalid_state" };
    }
    if (consumed.expired) {
      return {
        ok: false,
        returnUrl: consumed.returnUrl,
        error: "expired_state",
      };
    }
    if (!consumed.clientSecretHash) {
      return {
        ok: false,
        returnUrl: consumed.returnUrl,
        error: "invalid_state",
      };
    }

    if (args.error) {
      return {
        ok: false,
        returnUrl: consumed.returnUrl,
        error: args.error === "access_denied" ? "access_denied" : "oauth_error",
      };
    }
    if (!args.code) {
      return {
        ok: false,
        returnUrl: consumed.returnUrl,
        error: "missing_code",
      };
    }

    try {
      const { clientId, clientSecret } = getGoogleCalendarCredentials();
      const redirectUri = getGoogleCallbackUri();

      // 1. Exchange authorization code for tokens.
      const tokenRes = await fetchWithTimeout(GOOGLE_TOKEN_URL, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "authorization_code",
          code: args.code,
          client_id: clientId,
          client_secret: clientSecret,
          redirect_uri: redirectUri,
        }),
      });

      const tokenText = await tokenRes.text();
      if (!tokenRes.ok) {
        console.error(
          `Google Calendar token exchange failed (${tokenRes.status}): ${tokenText.slice(0, 300)}`,
        );
        return {
          ok: false,
          returnUrl: consumed.returnUrl,
          error: "token_exchange_failed",
        };
      }

      const tokenData = JSON.parse(tokenText) as {
        access_token?: string;
        refresh_token?: string;
        expires_in?: number;
      };

      const accessToken = tokenData.access_token;
      if (!accessToken) {
        return {
          ok: false,
          returnUrl: consumed.returnUrl,
          error: "missing_access_token",
        };
      }

      const expiresInSec =
        typeof tokenData.expires_in === "number" && tokenData.expires_in > 0
          ? tokenData.expires_in
          : 3600;
      const accessTokenExpiresAt = Date.now() + expiresInSec * 1000;

      // 2. Fetch Google userinfo (sub + email).
      const userInfoRes = await fetchWithTimeout(GOOGLE_USERINFO_URL, {
        headers: {
          Authorization: `Bearer ${accessToken}`,
          Accept: "application/json",
        },
      });
      if (!userInfoRes.ok) {
        console.error(
          `Google userinfo request failed (${userInfoRes.status})`,
        );
        return {
          ok: false,
          returnUrl: consumed.returnUrl,
          error: "userinfo_failed",
        };
      }

      const userInfo = (await userInfoRes.json()) as {
        sub?: string;
        email?: string;
      };
      if (!userInfo.sub || !userInfo.email) {
        return {
          ok: false,
          returnUrl: consumed.returnUrl,
          error: "invalid_userinfo",
        };
      }

      // 3. Encrypt refresh & access tokens (preserving existing refresh token on reconnect).
      let encryptedRefreshToken: string;
      if (tokenData.refresh_token) {
        encryptedRefreshToken = await encryptSecret(tokenData.refresh_token);
      } else {
        const existing = await ctx.runQuery(
          internal.googleCalendarDb.getAccountByUserAndSub,
          {
            userId: consumed.userId,
            googleSub: userInfo.sub,
          },
        );
        if (!existing?.encryptedRefreshToken) {
          return {
            ok: false,
            returnUrl: consumed.returnUrl,
            error: "missing_refresh_token",
          };
        }
        encryptedRefreshToken = existing.encryptedRefreshToken;
      }
      const encryptedAccessToken = await encryptSecret(accessToken);

      // 4. Fetch full calendar list.
      const calendars = await fetchGoogleCalendarList(async (url) =>
        fetchWithTimeout(url, {
          headers: {
            Authorization: `Bearer ${accessToken}`,
            Accept: "application/json",
          },
        }),
      );

      // 5. Store short-lived pending ticket for authenticated client redemption.
      const ticket = generateRandomToken(32);
      const ticketHash = await sha256Hex(ticket);
      await ctx.runMutation(
        internal.googleCalendarDb.createPendingConnection,
        {
          ticketHash,
          userId: consumed.userId,
          clientSecretHash: consumed.clientSecretHash,
          googleSub: userInfo.sub,
          email: userInfo.email,
          encryptedRefreshToken,
          encryptedAccessToken,
          accessTokenExpiresAt,
          calendars,
          timeZone: consumed.timeZone,
        },
      );

      return { ok: true, returnUrl: consumed.returnUrl, ticket };
    } catch (err) {
      console.error("completeGoogleConnect failed:", err);
      return {
        ok: false,
        returnUrl: consumed.returnUrl,
        error: "connect_failed",
      };
    }
  },
});

/**
 * Authenticated redemption step for Google Calendar OAuth: verifies both the
 * signed-in Meridian session AND the client-held secret from `createGoogleConnectUrl`
 * before linking the Google account and running the initial sync.
 */
export const redeemGoogleCalendarTicket = action({
  args: {
    ticket: v.string(),
    clientSecret: v.string(),
    timeZone: v.optional(v.string()),
  },
  returns: v.object({
    ok: v.boolean(),
    email: v.string(),
    failedAccounts: v.number(),
  }),
  handler: async (
    ctx,
    args,
  ): Promise<{ ok: boolean; email: string; failedAccounts: number }> => {
    const userId = await requireActionUserId(ctx);
    const ticketHash = await sha256Hex(args.ticket);
    const clientSecretHash = await sha256Hex(args.clientSecret);

    const pending = await ctx.runMutation(
      internal.googleCalendarDb.consumePendingConnection,
      {
        ticketHash,
        userId,
        clientSecretHash,
      },
    );
    if (!pending) {
      throw new ConvexError(
        "Google Calendar connection expired or could not be verified. Please try again.",
      );
    }

    const accessToken = await decryptSecret(pending.encryptedAccessToken);

    await ctx.runMutation(internal.googleCalendarDb.upsertGoogleAccount, {
      userId,
      googleSub: pending.googleSub,
      email: pending.email,
      encryptedRefreshToken: pending.encryptedRefreshToken,
      accessToken,
      accessTokenExpiresAt: pending.accessTokenExpiresAt,
      calendars: pending.calendars,
    });

    const preferredTz =
      (args.timeZone && isValidTimeZone(args.timeZone) ? args.timeZone : null) ??
      (pending.timeZone && isValidTimeZone(pending.timeZone)
        ? pending.timeZone
        : "UTC");

    let failedAccounts = 0;
    try {
      const syncResult = await runSyncRollingWindow(ctx, {
        userId,
        timeZone: preferredTz,
      });
      failedAccounts = syncResult.failedAccounts;
    } catch (syncErr) {
      console.error("Initial Google Calendar sync failed after redeem:", syncErr);
      failedAccounts = 1;
    }

    return { ok: true, email: pending.email, failedAccounts };
  },
});

/**
 * Toggles a single calendar's inclusion in `selectedCalendarIds` on an owned
 * Google account.
 */
export const toggleCalendarSelection = mutation({
  args: {
    accountId: v.id("googleAccounts"),
    calendarId: v.string(),
  },
  returns: v.object({
    selectedCalendarIds: v.array(v.string()),
  }),
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) {
      throw new ConvexError("Unauthenticated");
    }

    const account = await ctx.db.get(args.accountId);
    if (!account || account.userId !== userId) {
      throw new ConvexError("Google account not found.");
    }

    const currentlySelected = account.selectedCalendarIds.includes(
      args.calendarId,
    );
    let nextSelected: string[];
    if (currentlySelected) {
      nextSelected = account.selectedCalendarIds.filter(
        (id) => id !== args.calendarId,
      );
    } else {
      const existsInAccount = account.calendars.some(
        (c) => c.id === args.calendarId,
      );
      if (!existsInAccount) {
        throw new ConvexError("Calendar not found on this Google account.");
      }
      nextSelected = [...account.selectedCalendarIds, args.calendarId];
    }

    const now = Date.now();
    await ctx.db.patch(account._id, {
      selectedCalendarIds: nextSelected,
      selectionVersion: (account.selectionVersion ?? 0) + 1,
      selectionUpdatedAt: now,
      updatedAt: now,
    });

    return { selectedCalendarIds: nextSelected };
  },
});

/**
 * Syncs the rolling window (this week + next 2 weeks, plus a one-time 2-week
 * lookback for newly connected accounts) in the user's local timezone and
 * freezes past weeks strictly before Monday of `referenceDate`'s week.
 */
export const syncRollingWindow = action({
  args: {
    timeZone: v.string(),
    referenceDate: v.optional(v.string()),
  },
  returns: v.object({
    activeStart: v.string(),
    activeEnd: v.string(),
    syncedAccounts: v.number(),
    reconnectRequiredAccounts: v.number(),
    failedAccounts: v.number(),
    updatedActiveDays: v.number(),
    insertedLookbackDays: v.number(),
  }),
  handler: async (ctx, args) => {
    const userId = await requireActionUserId(ctx);
    assertValidTimeZone(args.timeZone);

    return await runSyncRollingWindow(ctx, {
      userId,
      timeZone: args.timeZone,
    });
  },
});

/**
 * Disconnects a Google account: verifies ownership, revokes its Google token
 * best-effort, deletes the `googleAccounts` row, and removes non-frozen events
 * belonging to that account while preserving frozen history.
 */
export const disconnectGoogleAccount = action({
  args: {
    accountId: v.id("googleAccounts"),
  },
  returns: v.object({
    ok: v.boolean(),
  }),
  handler: async (ctx, args) => {
    const userId = await requireActionUserId(ctx);

    const account = await ctx.runQuery(
      internal.googleCalendarDb.getOwnedGoogleAccountInternal,
      {
        userId,
        accountId: args.accountId,
      },
    );
    if (!account) {
      throw new ConvexError("Google account not found.");
    }

    // Best-effort token revocation with Google.
    let tokenToRevoke: string | null = null;
    try {
      tokenToRevoke = await decryptSecret(account.encryptedRefreshToken);
    } catch {
      tokenToRevoke = account.accessToken ?? null;
    }

    if (tokenToRevoke) {
      try {
        await fetchWithTimeout(GOOGLE_REVOKE_URL, {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({ token: tokenToRevoke }),
        });
      } catch (err) {
        console.warn("Best-effort Google token revoke failed:", err);
      }
    }

    await ctx.runMutation(
      internal.googleCalendarDb.deleteGoogleAccountAndPruneActiveEvents,
      {
        userId,
        accountId: args.accountId,
      },
    );

    return { ok: true };
  },
});
