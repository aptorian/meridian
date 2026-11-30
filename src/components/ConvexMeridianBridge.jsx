import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useAction, useMutation, useQuery } from "convex/react";
import { useAuthActions } from "@convex-dev/auth/react";
import { useOauth, useSignInWithGoogle } from "@convex-dev/auth/methods/google/react";
import { convexApi } from "../convexApi";
import {
  CALENDAR_OAUTH_SECRET_KEY,
  DEFAULT_HOURS_END,
  DEFAULT_HOURS_START,
  isElectron,
} from "../constants/storage";
import {
  clearOfflineDirty,
  clearUserLocalData,
  isOfflineDirty,
  readAllStoredBlocks,
  readLastCloudUserId,
  readStoredDarkVariant,
  readStoredHours,
  readStoredMuted,
  readStoredNotes,
  readStoredQuoteCategories,
  readStoredTags,
  readStoredTheme,
  writeLastCloudUserId,
} from "../utils/storage";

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

function getWebRedirectUrl() {
  return `${window.location.origin}${window.location.pathname}`;
}

function readCurrentLocalSettings() {
  const hours = readStoredHours();
  return {
    theme: readStoredTheme(),
    darkVariant: readStoredDarkVariant(),
    hoursStart: hours.start,
    hoursEnd: hours.end,
    muted: readStoredMuted(),
    quoteCategories: readStoredQuoteCategories(),
    tags: readStoredTags(),
  };
}

function hasNonDefaultSettings(settings) {
  if (settings.theme !== "light") return true;
  if (settings.darkVariant !== "default") return true;
  if (settings.hoursStart !== DEFAULT_HOURS_START || settings.hoursEnd !== DEFAULT_HOURS_END) return true;
  if (settings.muted) return true;
  if (settings.tags.length > 0) return true;
  if (settings.quoteCategories.length !== 1 || settings.quoteCategories[0] !== "stoic") return true;
  return false;
}

function readLocalMigrationSnapshot() {
  const settings = readCurrentLocalSettings();
  const localBlocks = readAllStoredBlocks(settings.hoursStart);
  const localNotes = readStoredNotes();
  const hasLocalContent =
    Object.values(localBlocks).some((arr) => arr.length > 0) ||
    Object.values(localNotes).some((html) => html && html.trim().length > 0) ||
    hasNonDefaultSettings(settings);

  if (!hasLocalContent) return null;

  const cleanBlocksByDate = {};
  for (const [dateStr, dayList] of Object.entries(localBlocks)) {
    cleanBlocksByDate[dateStr] = dayList.map((b) => ({
      id: b.id,
      title: b.title,
      startMin: b.startMin,
      endMin: b.endMin,
      colorIndex: b.colorIndex,
      tagId: b.tagId ?? null,
      updatedAt: typeof b.updatedAt === "number" && Number.isFinite(b.updatedAt) ? b.updatedAt : 0,
    }));
  }

  return {
    settings,
    blocksByDate: cleanBlocksByDate,
    notesByColumn: localNotes,
  };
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
  const upsertBlockMutation = useMutation(convexApi.planner.upsertBlock);
  const deleteBlockMutation = useMutation(convexApi.planner.deleteBlock);
  const upsertNoteColumnMutation = useMutation(convexApi.planner.upsertNoteColumn);
  const upsertSettingsMutation = useMutation(convexApi.planner.upsertSettings);
  const deleteTagEverywhereMutation = useMutation(convexApi.planner.deleteTagEverywhere);
  const importLocalSnapshotMutation = useMutation(convexApi.planner.importLocalSnapshot);

  const createGoogleConnectUrlAction = useAction(convexApi.googleCalendar.createGoogleConnectUrl);
  const redeemGoogleCalendarTicketAction = useAction(convexApi.googleCalendar.redeemGoogleCalendarTicket);
  const toggleCalendarSelectionMutation = useMutation(convexApi.googleCalendar.toggleCalendarSelection);
  const syncRollingWindowAction = useAction(convexApi.googleCalendar.syncRollingWindow);
  const disconnectGoogleAccountAction = useAction(convexApi.googleCalendar.disconnectGoogleAccount);

  const [importResolvedForUser, setImportResolvedForUser] = useState(null);
  const [importRetryCount, setImportRetryCount] = useState(0);

  const [authError, setAuthError] = useState(null);
  const [syncStatus, setSyncStatus] = useState("idle"); // "idle" | "saving" | "error"
  const [calendarSyncStatus, setCalendarSyncStatus] = useState("idle"); // "idle" | "syncing" | "error"
  const [pendingWebCalendarTicket, setPendingWebCalendarTicket] = useState(() => {
    if (typeof window === "undefined") return null;
    return new URL(window.location.href).searchParams.get("calendar_ticket");
  });
  const [calendarError, setCalendarError] = useState(() => {
    if (typeof window === "undefined") return null;
    const calErr = new URL(window.location.href).searchParams.get("calendar_error");
    return calErr ? formatCalendarCallbackError(calErr) : null;
  });
  const [openSettingsInitially] = useState(() => {
    if (typeof window === "undefined") return false;
    const params = new URL(window.location.href).searchParams;
    return params.has("calendar_ticket") || params.has("calendar_connected") || params.has("calendar_error");
  });

  const importInFlightForUserRef = useRef(null);
  const ticketRedeemInFlightRef = useRef(null);
  const lastCalendarSyncRef = useRef(0);
  const activeSyncInFlightRef = useRef(false);
  const pendingForceSyncRef = useRef(false);
  const plannerSettingsRef = useRef(null);
  useEffect(() => {
    plannerSettingsRef.current = plannerState?.settings ?? null;
  }, [plannerState?.settings]);

  const userId = viewer?.id || null;

  // Clean web callback query params (?calendar_ticket=... / ?calendar_error=...) once on mount
  useEffect(() => {
    if (typeof window === "undefined") return;
    const url = new URL(window.location.href);
    if (
      !url.searchParams.has("calendar_ticket") &&
      !url.searchParams.has("calendar_connected") &&
      !url.searchParams.has("calendar_error")
    ) {
      return;
    }
    url.searchParams.delete("calendar_ticket");
    url.searchParams.delete("calendar_connected");
    url.searchParams.delete("calendar_error");
    window.history.replaceState({}, "", url.pathname + url.search + url.hash);
  }, []);

  // Redeem pending web Google Calendar OAuth ticket once authenticated
  useEffect(() => {
    if (!userId || !pendingWebCalendarTicket) return;
    if (ticketRedeemInFlightRef.current === pendingWebCalendarTicket) return;
    ticketRedeemInFlightRef.current = pendingWebCalendarTicket;

    let clientSecret = null;
    try {
      clientSecret = sessionStorage.getItem(CALENDAR_OAUTH_SECRET_KEY);
      sessionStorage.removeItem(CALENDAR_OAUTH_SECRET_KEY);
    } catch {
      clientSecret = null;
    }

    const ticket = pendingWebCalendarTicket;
    if (!clientSecret) {
      Promise.resolve().then(() => {
        setPendingWebCalendarTicket(null);
        setCalendarError("Calendar connection session could not be verified. Please connect again from this browser tab.");
      });
      return;
    }

    Promise.resolve()
      .then(() => {
        setCalendarSyncStatus("syncing");
        setCalendarError(null);
        return redeemGoogleCalendarTicketAction({
          ticket,
          clientSecret,
          timeZone: getLocalTimeZone(),
        });
      })
      .then((res) => {
        lastCalendarSyncRef.current = Date.now();
        if (res?.failedAccounts > 0) {
          setCalendarSyncStatus("error");
          setCalendarError("Google account connected, but initial calendar sync encountered an error. Click Sync now to retry.");
        } else {
          setCalendarSyncStatus("idle");
        }
      })
      .catch((err) => {
        setCalendarSyncStatus("error");
        setCalendarError(err?.message || "Could not finish connecting Google Calendar. Please try again.");
      })
      .finally(() => {
        setPendingWebCalendarTicket(null);
      });
  }, [pendingWebCalendarTicket, redeemGoogleCalendarTicketAction, userId]);

  // Safe merge-import of local offline data on sign-in.
  // - If a DIFFERENT account's cached local data exists on this device, ALWAYS clear it first
  //   so Account A's blocks/notes/tags can NEVER be uploaded into Account B (even if offline edits occurred).
  // - Only import when this is a first sign-in on this device (!lastCloudUserId) or the SAME user
  //   made offline edits (lastCloudUserId === userId && dirtyOffline).
  // - Never enable cloud-to-local mirroring until import actually succeeds (keeps local edits intact on failure).
  useEffect(() => {
    if (!userId || plannerState === undefined || plannerState === null) return;
    if (importResolvedForUser === userId || importInFlightForUserRef.current === userId) return;

    const lastCloudUserId = readLastCloudUserId();
    const dirtyOffline = isOfflineDirty();
    const isDifferentAccount = Boolean(lastCloudUserId) && lastCloudUserId !== userId;

    if (isDifferentAccount) {
      clearUserLocalData();
      writeLastCloudUserId(userId);
      importInFlightForUserRef.current = userId;
      Promise.resolve().then(() => {
        setImportResolvedForUser(userId);
      });
      return;
    }

    const isCloudBrandNew =
      plannerState.settings === null &&
      Object.keys(plannerState.blocksByDate || {}).length === 0 &&
      Object.keys(plannerState.notesByColumn || {}).length === 0;

    const shouldConsiderImport = !lastCloudUserId || dirtyOffline || isCloudBrandNew;
    const freshLocalSnapshot = shouldConsiderImport ? readLocalMigrationSnapshot() : null;

    if (!freshLocalSnapshot) {
      writeLastCloudUserId(userId);
      clearOfflineDirty();
      importInFlightForUserRef.current = userId;
      Promise.resolve().then(() => {
        setImportResolvedForUser(userId);
      });
      return;
    }

    importInFlightForUserRef.current = userId;
    importLocalSnapshotMutation(freshLocalSnapshot)
      .then(() => {
        writeLastCloudUserId(userId);
        clearOfflineDirty();
        setSyncStatus("idle");
        setImportResolvedForUser(userId);
      })
      .catch((err) => {
        console.error("Failed to import local snapshot:", err);
        setSyncStatus("error");
        importInFlightForUserRef.current = null;
        if (importRetryCount < 2) {
          setTimeout(() => setImportRetryCount((c) => c + 1), 1500);
        }
        // Keep canMirrorCloudToLocal = false when import fails so un-imported
        // offline edits in localStorage are never overwritten by cloud mirror.
      });
  }, [userId, plannerState, importResolvedForUser, importRetryCount, importLocalSnapshotMutation]);

  // Retry failed local-snapshot import automatically when returning online or refocusing
  useEffect(() => {
    if (!userId || importResolvedForUser === userId || importRetryCount < 2) return undefined;
    const triggerRetry = () => {
      if (importInFlightForUserRef.current === userId) return;
      setImportRetryCount(0);
    };
    window.addEventListener("online", triggerRetry);
    window.addEventListener("focus", triggerRetry);
    return () => {
      window.removeEventListener("online", triggerRetry);
      window.removeEventListener("focus", triggerRetry);
    };
  }, [userId, importResolvedForUser, importRetryCount]);

  const canMirrorCloudToLocal = Boolean(userId && plannerState && importResolvedForUser === userId);

  const runCalendarSync = useCallback(
    async ({ force = false } = {}) => {
      if (!userId) return;
      if (activeSyncInFlightRef.current) {
        if (force) pendingForceSyncRef.current = true;
        return;
      }
      const now = Date.now();
      if (!force && now - lastCalendarSyncRef.current < 2 * 60 * 1000) return;

      activeSyncInFlightRef.current = true;
      setCalendarSyncStatus("syncing");
      setCalendarError(null);
      let attempts = 0;
      try {
        while (attempts < 4) {
          attempts += 1;
          pendingForceSyncRef.current = false;
          lastCalendarSyncRef.current = Date.now();
          let result;
          try {
            result = await syncRollingWindowAction({
              timeZone: getLocalTimeZone(),
            });
          } catch (err) {
            if (pendingForceSyncRef.current && attempts < 4) {
              continue;
            }
            throw err;
          }

          if (result?.failedAccounts > 0) {
            setCalendarSyncStatus("error");
            setCalendarError(
              result.failedAccounts === 1
                ? "1 Google account failed to sync. Check account details below or retry."
                : `${result.failedAccounts} Google accounts failed to sync. Check details below or retry.`
            );
          } else if (result?.reconnectRequiredAccounts > 0) {
            setCalendarSyncStatus("error");
            setCalendarError("One or more Google accounts need to be reconnected.");
          } else {
            setCalendarSyncStatus("idle");
            setCalendarError(null);
          }

          if (!pendingForceSyncRef.current) break;
        }
      } catch (err) {
        setCalendarSyncStatus("error");
        setCalendarError(err?.message || "Calendar sync failed. Please try again.");
      } finally {
        activeSyncInFlightRef.current = false;
      }
    },
    [syncRollingWindowAction, userId]
  );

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
              const errCode = cb?.params?.convexAuthError || cb?.params?.error || cb?.error;
              setAuthError(
                errCode === "access_denied"
                  ? "Google sign-in was cancelled."
                  : errCode || "Google sign-in did not complete."
              );
            }
            return;
          }
          // @convex-dev/auth v2.1.0 returns `convexAuthCode` (fallback to `code` defensively)
          const code = cb.params?.convexAuthCode || cb.params?.code;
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

      const result = await webGoogleSignIn({ redirectTo: getWebRedirectUrl() });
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
    setImportResolvedForUser(null);
    setImportRetryCount(0);
    importInFlightForUserRef.current = null;
    lastCalendarSyncRef.current = 0;
    pendingForceSyncRef.current = false;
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

        if (isElectron && window.electronAPI?.prepareLoopbackAuth) {
          const { sessionId, redirectUri } = await window.electronAPI.prepareLoopbackAuth();
          try {
            const { url, clientSecret } = await createGoogleConnectUrlAction({
              returnUrl: redirectUri,
              loginHint: loginHint || undefined,
              timeZone,
            });
            const cb = await window.electronAPI.waitLoopbackAuth(sessionId, url);
            if (!cb?.ok) {
              if (!cb?.cancelled) {
                setCalendarError(
                  formatCalendarCallbackError(cb?.params?.calendar_error || cb?.error || "connect_failed")
                );
              }
              return;
            }
            const ticket = cb.params?.calendar_ticket;
            if (!ticket) {
              setCalendarError("No calendar verification ticket returned. Please try again.");
              return;
            }
            setCalendarSyncStatus("syncing");
            const res = await redeemGoogleCalendarTicketAction({
              ticket,
              clientSecret,
              timeZone,
            });
            lastCalendarSyncRef.current = Date.now();
            if (res?.failedAccounts > 0) {
              setCalendarSyncStatus("error");
              setCalendarError("Google account connected, but initial sync encountered an error. Click Sync now to retry.");
            } else {
              setCalendarSyncStatus("idle");
            }
          } catch (innerErr) {
            await window.electronAPI.cancelLoopbackAuth?.(sessionId);
            throw innerErr;
          }
          return;
        }

        const { url, clientSecret } = await createGoogleConnectUrlAction({
          returnUrl: getWebRedirectUrl(),
          loginHint: loginHint || undefined,
          timeZone,
        });
        try {
          sessionStorage.setItem(CALENDAR_OAUTH_SECRET_KEY, clientSecret);
        } catch {
          // If sessionStorage is blocked, redemption will cleanly ask user to retry
        }
        window.location.href = url;
      } catch (err) {
        setCalendarSyncStatus("error");
        setCalendarError(err?.message || "Could not start Google Calendar connection.");
      }
    },
    [createGoogleConnectUrlAction, redeemGoogleCalendarTicketAction]
  );

  const handleToggleCalendarSelection = useCallback(
    async (accountId, calendarId) => {
      if (!accountId) return;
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
      if (!accountId) return;
      setCalendarError(null);
      try {
        await disconnectGoogleAccountAction({ accountId });
      } catch (err) {
        setCalendarError(err?.message || "Could not remove Google account.");
      }
    },
    [disconnectGoogleAccountAction]
  );

  // Atomic per-block mutations so concurrent edits to different blocks on the same day never clobber each other
  const persistBlockChange = useCallback(
    async (dateStr, blocks, change) => {
      if (!userId) return true;
      setSyncStatus("saving");
      try {
        if (change?.type === "upsert" && change.block) {
          const b = change.block;
          await upsertBlockMutation({
            date: dateStr,
            block: {
              id: b.id,
              title: b.title,
              startMin: b.startMin,
              endMin: b.endMin,
              colorIndex: b.colorIndex,
              tagId: b.tagId ?? null,
              updatedAt: b.updatedAt || Date.now(),
            },
          });
        } else if (change?.type === "delete" && change.block?.id) {
          await deleteBlockMutation({
            date: dateStr,
            blockId: change.block.id,
          });
        } else {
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
        }
        setSyncStatus("idle");
        return true;
      } catch (err) {
        console.error("Failed to sync block change:", err);
        setSyncStatus("error");
        return false;
      }
    },
    [deleteBlockMutation, upsertBlockMutation, upsertDayBlocksMutation, userId]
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
        // If cloud has no settings row yet, seed with current local settings so
        // toggling a single field (like mute) never resets local theme/hours/quotes.
        const fullPatch = plannerSettingsRef.current ? patch : { ...readCurrentLocalSettings(), ...patch };
        await upsertSettingsMutation(fullPatch);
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

  const onRefreshCalendars = useCallback(() => runCalendarSync({ force: true }), [runCalendarSync]);
  const effectiveAuthError = authError || formatOAuthError(flowError);

  const cloudProps = useMemo(
    () => ({
      backendConfigured: true,
      user: viewer ?? null,
      canMirrorCloudToLocal,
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
      onRefreshCalendars,
      onDisconnectGoogleAccount: handleDisconnectGoogleAccount,
      persistBlockChange,
      persistNoteColumn,
      persistSettings,
      persistDeleteTag,
    }),
    [
      viewer,
      canMirrorCloudToLocal,
      plannerState,
      googleAccounts,
      effectiveAuthError,
      syncStatus,
      calendarSyncStatus,
      calendarError,
      openSettingsInitially,
      handleSignIn,
      handleSignOut,
      handleConnectGoogleAccount,
      handleToggleCalendarSelection,
      onRefreshCalendars,
      handleDisconnectGoogleAccount,
      persistBlockChange,
      persistNoteColumn,
      persistSettings,
      persistDeleteTag,
    ]
  );

  return renderApp(cloudProps);
}
