import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useAction, useMutation, useQuery } from "convex/react";
import { useAuthActions } from "@convex-dev/auth/react";
import { useOauth, useSignInWithGoogle } from "@convex-dev/auth/methods/google/react";
import { convexApi } from "../convexApi";
import { isElectron } from "../constants/storage";
import {
  clearUserLocalData,
  readAllStoredBlocks,
  readStoredDarkVariant,
  readStoredHours,
  readStoredMuted,
  readStoredNotes,
  readStoredQuoteCategories,
  readStoredTags,
  readStoredTheme,
} from "../utils/storage";
import { todayStr } from "../utils/time";

function formatOAuthError(err) {
  if (!err) return null;
  if (typeof err === "string") return err;
  if (err.error === "ACCESS_DENIED") return "Google sign-in was cancelled.";
  if (err.error === "EXPIRED") return "Sign-in link expired. Please try again.";
  if (err.error === "INVALID_FLOW") return "Sign-in session was reset. Please try again.";
  return err.message || "Sign-in did not complete. Please try again.";
}

function formatCalendarCallbackError(code) {
  switch (code) {
    case "access_denied":
      return "Google Calendar permission was cancelled.";
    case "expired_state":
    case "invalid_state":
      return "Calendar connection session expired. Please try again.";
    case "missing_refresh_token":
      return "Google did not return offline access. Please reconnect and allow calendar access.";
    default:
      return `Could not connect Google Calendar (${code}). Please try again.`;
  }
}

function getLocalTimeZone() {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

/**
 * Connects Meridian to live Convex queries, mutations, Convex Auth,
 * and multi-account Google Calendar sync.
 * Must only be rendered inside <ConvexAuthProvider>.
 */
export default function ConvexMeridianBridge({ renderApp }) {
  const viewer = useQuery(convexApi.planner.getViewer);
  const plannerState = useQuery(convexApi.planner.getPlannerState);
  const googleAccounts = useQuery(convexApi.googleCalendar.listGoogleAccounts);

  const authActions = useAuthActions();
  const { signIn: webGoogleSignIn } = useSignInWithGoogle({
    startSignInWithGoogle: convexApi.auth.startSignInWithGoogle,
    completeSignInWithGoogle: convexApi.auth.completeSignInWithGoogle,
  });
  const { flowError } = useOauth();

  const startGoogleSignInMutation = useMutation(convexApi.auth.startSignInWithGoogle);
  const completeGoogleSignInMutation = useMutation(convexApi.auth.completeSignInWithGoogle);
  const upsertDayBlocksMutation = useMutation(convexApi.planner.upsertDayBlocks);
  const upsertNoteColumnMutation = useMutation(convexApi.planner.upsertNoteColumn);
  const upsertSettingsMutation = useMutation(convexApi.planner.upsertSettings);
  const deleteTagEverywhereMutation = useMutation(convexApi.planner.deleteTagEverywhere);
  const importLocalSnapshotMutation = useMutation(convexApi.planner.importLocalSnapshot);

  const createGoogleConnectUrlAction = useAction(convexApi.googleCalendar.createGoogleConnectUrl);
  const toggleCalendarSelectionMutation = useMutation(convexApi.googleCalendar.toggleCalendarSelection);
  const syncRollingWindowAction = useAction(convexApi.googleCalendar.syncRollingWindow);
  const disconnectGoogleAccountAction = useAction(convexApi.googleCalendar.disconnectGoogleAccount);

  const [authError, setAuthError] = useState(null);
  const [syncStatus, setSyncStatus] = useState("idle"); // "idle" | "saving" | "error"
  const [calendarSyncStatus, setCalendarSyncStatus] = useState("idle"); // "idle" | "syncing" | "error"
  const [calendarError, setCalendarError] = useState(() => {
    if (typeof window === "undefined") return null;
    const calErr = new URL(window.location.href).searchParams.get("calendar_error");
    return calErr ? formatCalendarCallbackError(calErr) : null;
  });
  const [openSettingsInitially] = useState(() => {
    if (typeof window === "undefined") return false;
    const params = new URL(window.location.href).searchParams;
    return params.has("calendar_connected") || params.has("calendar_error");
  });

  const importedUsersRef = useRef(new Set());
  const lastCalendarSyncRef = useRef(0);
  const activeSyncInFlightRef = useRef(false);

  const userId = viewer?.id || null;

  // Clean web callback query params (?calendar_connected=1 / ?calendar_error=...) once on mount
  useEffect(() => {
    if (typeof window === "undefined") return;
    const url = new URL(window.location.href);
    if (!url.searchParams.has("calendar_connected") && !url.searchParams.has("calendar_error")) return;
    url.searchParams.delete("calendar_connected");
    url.searchParams.delete("calendar_error");
    window.history.replaceState({}, "", url.pathname + url.search + url.hash);
  }, []);

  // Safe one-time import of local offline data when a user signs into a brand-new cloud account.
  // Never overwrites existing cloud data because `importLocalSnapshot` is strictly insert-only.
  useEffect(() => {
    if (!userId || plannerState === undefined || plannerState === null) return;
    if (importedUsersRef.current.has(userId)) return;
    importedUsersRef.current.add(userId);

    const isCloudBrandNew =
      plannerState.settings === null &&
      Object.keys(plannerState.blocksByDate || {}).length === 0 &&
      Object.keys(plannerState.notesByColumn || {}).length === 0;
    if (!isCloudBrandNew) return;

    const hours = readStoredHours();
    const localBlocks = readAllStoredBlocks(hours.start);
    const localNotes = readStoredNotes();
    const localTags = readStoredTags();
    const hasLocalContent =
      Object.values(localBlocks).some((arr) => arr.length > 0) ||
      Object.values(localNotes).some((html) => html && html.trim().length > 0) ||
      localTags.length > 0;
    if (!hasLocalContent) return;

    // Strip any legacy client-only fields before uploading
    const cleanBlocksByDate = {};
    for (const [dateStr, dayList] of Object.entries(localBlocks)) {
      cleanBlocksByDate[dateStr] = dayList.map((b) => ({
        id: b.id,
        title: b.title,
        startMin: b.startMin,
        endMin: b.endMin,
        colorIndex: b.colorIndex,
        tagId: b.tagId ?? null,
        updatedAt: b.updatedAt || Date.now(),
      }));
    }

    importLocalSnapshotMutation({
      settings: {
        theme: readStoredTheme(),
        darkVariant: readStoredDarkVariant(),
        hoursStart: hours.start,
        hoursEnd: hours.end,
        muted: readStoredMuted(),
        quoteCategories: readStoredQuoteCategories(),
        tags: localTags,
      },
      blocksByDate: cleanBlocksByDate,
      notesByColumn: localNotes,
    }).catch((err) => {
      console.error("Failed to import local snapshot:", err);
    });
  }, [userId, plannerState, importLocalSnapshotMutation]);

  const runCalendarSync = useCallback(
    async ({ force = false } = {}) => {
      if (!userId || activeSyncInFlightRef.current) return;
      const now = Date.now();
      if (!force && now - lastCalendarSyncRef.current < 2 * 60 * 1000) return;
      activeSyncInFlightRef.current = true;
      lastCalendarSyncRef.current = now;
      setCalendarSyncStatus("syncing");
      setCalendarError(null);
      try {
        await syncRollingWindowAction({
          timeZone: getLocalTimeZone(),
          referenceDate: todayStr(),
        });
        setCalendarSyncStatus("idle");
      } catch (err) {
        setCalendarSyncStatus("error");
        setCalendarError(err?.message || "Calendar sync failed. Please try again.");
      } finally {
        activeSyncInFlightRef.current = false;
      }
    },
    [syncRollingWindowAction, userId]
  );

  // Periodic + focus calendar sync when connected accounts exist
  const connectedAccountCount = useMemo(
    () => (googleAccounts || []).filter((a) => a.status === "connected").length,
    [googleAccounts]
  );

  useEffect(() => {
    if (!userId || connectedAccountCount === 0) return undefined;
    runCalendarSync({ force: false });

    const intervalId = setInterval(() => {
      runCalendarSync({ force: true });
    }, 5 * 60 * 1000);

    const onFocus = () => {
      runCalendarSync({ force: false });
    };
    window.addEventListener("focus", onFocus);
    return () => {
      clearInterval(intervalId);
      window.removeEventListener("focus", onFocus);
    };
  }, [userId, connectedAccountCount, runCalendarSync]);

  // Google sign-in (Web redirect or Electron RFC 8252 loopback)
  const handleSignIn = useCallback(async () => {
    setAuthError(null);
    try {
      if (isElectron && window.electronAPI?.prepareLoopbackAuth) {
        const { sessionId, redirectUri } = await window.electronAPI.prepareLoopbackAuth();
        try {
          const { redirect, state } = await startGoogleSignInMutation({ redirectTo: redirectUri });
          const cb = await window.electronAPI.waitLoopbackAuth(sessionId, redirect);
          if (!cb?.ok) {
            if (!cb?.cancelled) {
              setAuthError(cb?.error || "Google sign-in did not complete.");
            }
            return;
          }
          const code = cb.params?.code;
          if (!code) {
            setAuthError("No sign-in code returned from Google.");
            return;
          }
          const redeemed = await completeGoogleSignInMutation({ code, state });
          if (!redeemed || redeemed.status === "error" || !redeemed.tokens) {
            setAuthError("Sign-in verification expired. Please try again.");
            return;
          }
          await authActions.setSession(redeemed.tokens);
        } catch (innerErr) {
          await window.electronAPI.cancelLoopbackAuth?.(sessionId);
          throw innerErr;
        }
        return;
      }

      const result = await webGoogleSignIn({ redirectTo: window.location.origin });
      if (result?.status === "error") {
        setAuthError(formatOAuthError(result.userError));
      }
    } catch (err) {
      setAuthError(err?.message || "Could not start Google sign-in.");
    }
  }, [authActions, completeGoogleSignInMutation, startGoogleSignInMutation, webGoogleSignIn]);

  const handleSignOut = useCallback(async () => {
    setAuthError(null);
    setCalendarError(null);
    try {
      await authActions.signOut();
    } finally {
      clearUserLocalData();
    }
  }, [authActions]);

  // Connect (or reconnect) an additional Google account for Calendar sync
  const handleConnectGoogleAccount = useCallback(
    async (loginHint) => {
      setCalendarError(null);
      try {
        const timeZone = getLocalTimeZone();
        const referenceDate = todayStr();

        if (isElectron && window.electronAPI?.prepareLoopbackAuth) {
          const { sessionId, redirectUri } = await window.electronAPI.prepareLoopbackAuth();
          try {
            const { url } = await createGoogleConnectUrlAction({
              returnUrl: redirectUri,
              loginHint: loginHint || undefined,
              timeZone,
              referenceDate,
            });
            const cb = await window.electronAPI.waitLoopbackAuth(sessionId, url);
            if (!cb?.ok) {
              if (!cb?.cancelled) {
                setCalendarError(formatCalendarCallbackError(cb?.params?.calendar_error || cb?.error || "connect_failed"));
              }
              return;
            }
            // Convex HTTP callback already saved the account & ran initial sync;
            // live queries will refresh automatically.
            lastCalendarSyncRef.current = Date.now();
          } catch (innerErr) {
            await window.electronAPI.cancelLoopbackAuth?.(sessionId);
            throw innerErr;
          }
          return;
        }

        const { url } = await createGoogleConnectUrlAction({
          returnUrl: window.location.origin,
          loginHint: loginHint || undefined,
          timeZone,
          referenceDate,
        });
        window.location.href = url;
      } catch (err) {
        setCalendarError(err?.message || "Could not start Google Calendar connection.");
      }
    },
    [createGoogleConnectUrlAction]
  );

  const handleToggleCalendarSelection = useCallback(
    async (accountId, calendarId) => {
      setCalendarError(null);
      try {
        await toggleCalendarSelectionMutation({ accountId, calendarId });
        await runCalendarSync({ force: true });
      } catch (err) {
        setCalendarError(err?.message || "Could not update calendar selection.");
      }
    },
    [runCalendarSync, toggleCalendarSelectionMutation]
  );

  const handleDisconnectGoogleAccount = useCallback(
    async (accountId) => {
      setCalendarError(null);
      try {
        await disconnectGoogleAccountAction({ accountId });
      } catch (err) {
        setCalendarError(err?.message || "Could not remove Google account.");
      }
    },
    [disconnectGoogleAccountAction]
  );

  const persistDayBlocks = useCallback(
    async (dateStr, blocks) => {
      if (!userId) return;
      setSyncStatus("saving");
      try {
        await upsertDayBlocksMutation({
          date: dateStr,
          blocks: blocks.map((b) => ({
            id: b.id,
            title: b.title,
            startMin: b.startMin,
            endMin: b.endMin,
            colorIndex: b.colorIndex,
            tagId: b.tagId ?? null,
            updatedAt: b.updatedAt || Date.now(),
          })),
        });
        setSyncStatus("idle");
      } catch (err) {
        console.error("Failed to sync day blocks:", err);
        setSyncStatus("error");
      }
    },
    [upsertDayBlocksMutation, userId]
  );

  const persistNoteColumn = useCallback(
    async (columnKey, html) => {
      if (!userId) return;
      setSyncStatus("saving");
      try {
        await upsertNoteColumnMutation({ columnKey, html });
        setSyncStatus("idle");
      } catch (err) {
        console.error("Failed to sync note column:", err);
        setSyncStatus("error");
      }
    },
    [upsertNoteColumnMutation, userId]
  );

  const persistSettings = useCallback(
    async (patch) => {
      if (!userId) return;
      setSyncStatus("saving");
      try {
        await upsertSettingsMutation(patch);
        setSyncStatus("idle");
      } catch (err) {
        console.error("Failed to sync settings:", err);
        setSyncStatus("error");
      }
    },
    [upsertSettingsMutation, userId]
  );

  const persistDeleteTag = useCallback(
    async (tagId) => {
      if (!userId) return;
      setSyncStatus("saving");
      try {
        await deleteTagEverywhereMutation({ tagId });
        setSyncStatus("idle");
      } catch (err) {
        console.error("Failed to delete tag in cloud:", err);
        setSyncStatus("error");
      }
    },
    [deleteTagEverywhereMutation, userId]
  );

  const effectiveAuthError = authError || formatOAuthError(flowError);

  return renderApp({
    backendConfigured: true,
    user: viewer ?? null,
    isHydrated: viewer !== undefined && (viewer === null || plannerState !== undefined),
    cloudState: plannerState ?? null,
    googleAccounts: googleAccounts ?? [],
    authError: effectiveAuthError,
    syncStatus,
    calendarSyncStatus,
    calendarError,
    openSettingsInitially,
    onSignIn: handleSignIn,
    onSignOut: handleSignOut,
    onConnectGoogleAccount: handleConnectGoogleAccount,
    onToggleCalendarSelection: handleToggleCalendarSelection,
    onRefreshCalendars: () => runCalendarSync({ force: true }),
    onDisconnectGoogleAccount: handleDisconnectGoogleAccount,
    persistDayBlocks,
    persistNoteColumn,
    persistSettings,
    persistDeleteTag,
  });
}
