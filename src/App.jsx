import { useState, useEffect, useRef, useCallback, useMemo } from "react";
import {
  DARK_VARIANT_KEY,
  MUTE_KEY,
  QUOTE_CATEGORIES_KEY,
  TAGS_KEY,
  THEME_KEY,
  isElectron,
} from "./constants/storage";
import { THEMES, VALID_DARK_VARIANTS, getActiveColors, getActiveTheme } from "./constants/themes";
import { useBlockEditing } from "./hooks/useBlockEditing";
import { isSafeHttpUrl, sanitizeNoteHtml } from "./utils/sanitize";
import {
  markOfflineDirty,
  readAllStoredBlocks,
  readFrozenCalendarEvents,
  readStoredDarkVariant,
  readStoredHours,
  readStoredMuted,
  readStoredNotes,
  readStoredQuoteCategories,
  readStoredTags,
  readStoredTheme,
  writeAllStoredBlocks,
  writeFrozenCalendarEvents,
  writeStoredHours,
  writeStoredNotes,
} from "./utils/storage";
import { todayStr } from "./utils/time";
import TopBar from "./components/TopBar";
import Timeline from "./components/Timeline";
import QuoteBar from "./components/QuoteBar";
import NotepadArea from "./components/NotepadArea";
import UpcomingDrawer from "./components/UpcomingDrawer";
import SettingsPanel from "./components/SettingsPanel";
import ConvexMeridianBridge from "./components/ConvexMeridianBridge";

const OFFLINE_CLOUD = {
  backendConfigured: false,
  user: null,
  canMirrorCloudToLocal: false,
  cloudState: null,
  googleAccounts: [],
  authError: null,
  syncStatus: "idle",
  calendarSyncStatus: "idle",
  calendarError: null,
  openSettingsInitially: false,
  onSignIn: () => {},
  onSignOut: () => {},
  onConnectGoogleAccount: () => {},
  onToggleCalendarSelection: () => {},
  onRefreshCalendars: () => {},
  onDisconnectGoogleAccount: () => {},
  persistBlockChange: () => {},
  persistNoteColumn: () => {},
  persistSettings: () => {},
  persistDeleteTag: () => {},
};

function MeridianApp({ cloud }) {
  const [today, setToday] = useState(() => todayStr());
  const [selectedDate, setSelectedDate] = useState(() => todayStr());

  // Local state (authoritative offline; serves as optimistic draft layer when signed into Convex)
  const [localHours, setLocalHours] = useState(() => readStoredHours());
  const [localBlocksByDate, setLocalBlocksByDate] = useState(() =>
    readAllStoredBlocks(readStoredHours().start)
  );
  // In-flight drag/edit drafts per date so 60fps gestures never wait on Convex round-trips
  const [draftBlocksByDate, setDraftBlocksByDate] = useState({});
  const [localNotesByColumn, setLocalNotesByColumn] = useState(() => readStoredNotes());
  const [localNotesVersion, setLocalNotesVersion] = useState(0);
  const [localTags, setLocalTags] = useState(() => readStoredTags());
  const [localTheme, setLocalTheme] = useState(() => readStoredTheme());
  const [localDarkVariant, setLocalDarkVariant] = useState(() => readStoredDarkVariant());
  const [localMuted, setLocalMuted] = useState(() => readStoredMuted());
  const [localQuoteCategories, setLocalQuoteCategories] = useState(() => readStoredQuoteCategories());
  const [localFrozenCalendar, setLocalFrozenCalendar] = useState(() => readFrozenCalendarEvents());

  const [isLocked, setIsLocked] = useState(true);
  const [showSettings, setShowSettings] = useState(() => !!cloud.openSettingsInitially);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [updateInfo, setUpdateInfo] = useState(null);
  const [isVertical, setIsVertical] = useState(
    () => typeof window !== "undefined" && window.matchMedia("(max-width: 700px)").matches
  );

  const lastUsedTagRef = useRef(null);

  const isCloudActive = Boolean(cloud.user && cloud.cloudState && cloud.canMirrorCloudToLocal);
  const remoteSettings = isCloudActive ? cloud.cloudState.settings : null;

  // Derived active state: live Convex data when signed in, localStorage state when offline
  const theme = remoteSettings?.theme && THEMES[remoteSettings.theme] ? remoteSettings.theme : localTheme;
  const darkVariant =
    remoteSettings?.darkVariant && VALID_DARK_VARIANTS.has(remoteSettings.darkVariant)
      ? remoteSettings.darkVariant
      : localDarkVariant;
  const hours = useMemo(() => {
    if (
      remoteSettings &&
      typeof remoteSettings.hoursStart === "number" &&
      typeof remoteSettings.hoursEnd === "number"
    ) {
      return { start: remoteSettings.hoursStart, end: remoteSettings.hoursEnd };
    }
    return localHours;
  }, [localHours, remoteSettings]);
  const isMuted = typeof remoteSettings?.muted === "boolean" ? remoteSettings.muted : localMuted;
  const quoteCategories =
    Array.isArray(remoteSettings?.quoteCategories) && remoteSettings.quoteCategories.length > 0
      ? remoteSettings.quoteCategories
      : localQuoteCategories;
  const tags = useMemo(
    () => (isCloudActive ? (Array.isArray(remoteSettings?.tags) ? remoteSettings.tags : []) : localTags),
    [isCloudActive, localTags, remoteSettings]
  );

  const currentOwnerId = cloud.user?.id || null;

  const blocksByDate = useMemo(() => {
    const base = isCloudActive && cloud.cloudState.blocksByDate ? cloud.cloudState.blocksByDate : localBlocksByDate;
    const draftKeys = Object.keys(draftBlocksByDate);
    if (draftKeys.length === 0) return base;
    let merged = null;
    for (const dateStr of draftKeys) {
      const entry = draftBlocksByDate[dateStr];
      if (!entry || entry.ownerId !== currentOwnerId) continue;
      if (!merged) merged = { ...base };
      merged[dateStr] = entry.blocks;
    }
    return merged || base;
  }, [cloud.cloudState, currentOwnerId, draftBlocksByDate, isCloudActive, localBlocksByDate]);

  const notesByColumn = useMemo(() => {
    if (!isCloudActive || !cloud.cloudState.notesByColumn) return localNotesByColumn;
    const sanitized = {};
    for (const [k, v] of Object.entries(cloud.cloudState.notesByColumn)) {
      sanitized[k] = sanitizeNoteHtml(v);
    }
    return sanitized;
  }, [cloud.cloudState, isCloudActive, localNotesByColumn]);

  const notesVersion = useMemo(() => {
    if (!isCloudActive) return localNotesVersion;
    const keys = Object.keys(notesByColumn).sort();
    let len = localNotesVersion;
    for (const k of keys) len += (notesByColumn[k] || "").length;
    return len;
  }, [isCloudActive, localNotesVersion, notesByColumn]);

  const calendarEventsByDate = useMemo(() => {
    // When signed in, read strictly from the authenticated user's Convex calendarDays
    // so cached frozen events from a prior session can never bleed across accounts.
    if (isCloudActive) {
      const remoteDays = cloud.cloudState?.calendarDays;
      const map = {};
      if (remoteDays && typeof remoteDays === "object") {
        for (const [dateStr, dayDoc] of Object.entries(remoteDays)) {
          if (Array.isArray(dayDoc?.events)) {
            map[dateStr] = dayDoc.events;
          }
        }
      }
      return map;
    }
    return currentOwnerId ? {} : localFrozenCalendar;
  }, [cloud.cloudState?.calendarDays, currentOwnerId, isCloudActive, localFrozenCalendar]);

  // Mirror live cloud data into localStorage cache (pure external-system side effect, no setState)
  useEffect(() => {
    if (!isCloudActive) return;
    if (cloud.cloudState.blocksByDate) writeAllStoredBlocks(cloud.cloudState.blocksByDate);
    writeStoredNotes(notesByColumn);
    writeStoredHours(hours.start, hours.end);
    const remoteDays = cloud.cloudState.calendarDays;
    if (remoteDays && typeof remoteDays === "object") {
      const frozenOnly = {};
      for (const [dateStr, dayDoc] of Object.entries(remoteDays)) {
        if (dayDoc?.frozen && Array.isArray(dayDoc.events)) {
          frozenOnly[dateStr] = dayDoc.events;
        }
      }
      if (Object.keys(frozenOnly).length > 0) {
        writeFrozenCalendarEvents(frozenOnly, currentOwnerId);
      }
    }
  }, [cloud.cloudState, currentOwnerId, hours.end, hours.start, isCloudActive, notesByColumn]);

  const t = useMemo(() => getActiveTheme(theme, darkVariant), [theme, darkVariant]);
  const activeColors = useMemo(() => getActiveColors(theme, darkVariant), [theme, darkVariant]);
  const blocks = useMemo(() => blocksByDate[selectedDate] || [], [blocksByDate, selectedDate]);
  const selectedDayCalendarEvents = useMemo(
    () => calendarEventsByDate[selectedDate] || [],
    [calendarEventsByDate, selectedDate]
  );
  const isToday = selectedDate === today;

  // Midnight rollover
  useEffect(() => {
    const id = setInterval(() => {
      const current = todayStr();
      setToday((prev) => {
        if (prev !== current) {
          setSelectedDate((sel) => (sel === prev ? current : sel));
          return current;
        }
        return prev;
      });
    }, 60 * 1000);
    return () => clearInterval(id);
  }, []);

  // Responsive layout
  useEffect(() => {
    const mq = window.matchMedia("(max-width: 700px)");
    const handler = (e) => setIsVertical(e.matches);
    mq.addEventListener("change", handler);
    return () => mq.removeEventListener("change", handler);
  }, []);

  // Electron update notifications
  useEffect(() => {
    if (!isElectron || !window.electronAPI?.onUpdateAvailable) return undefined;
    return window.electronAPI.onUpdateAvailable((info) => setUpdateInfo(info));
  }, []);

  // Theme side effects (body bg, CSS custom properties, relative favicon)
  useEffect(() => {
    try { localStorage.setItem(THEME_KEY, theme); } catch { /* ignore */ }
    document.body.style.backgroundColor = t.bgLocked;
    document.body.style.color = t.noteText;
    const root = document.documentElement;
    root.style.colorScheme = theme === "dark" ? "dark" : "light";
    root.style.setProperty("--m-note-placeholder", t.notePlaceholder);
    root.style.setProperty("--m-note-border", t.noteBorder);
    root.style.setProperty("--m-note-text", t.noteText);
    root.style.setProperty("--m-bg-locked", t.bgLocked);
    const fav = document.getElementById("favicon");
    if (fav) fav.href = theme === "dark" ? "./favicon-dark.svg" : "./favicon-light.svg";
  }, [theme, t]);

  useEffect(() => {
    try { localStorage.setItem(DARK_VARIANT_KEY, darkVariant); } catch { /* ignore */ }
  }, [darkVariant]);
  useEffect(() => {
    try { localStorage.setItem(MUTE_KEY, String(isMuted)); } catch { /* ignore */ }
  }, [isMuted]);
  useEffect(() => {
    try { localStorage.setItem(TAGS_KEY, JSON.stringify(tags)); } catch { /* ignore */ }
  }, [tags]);
  useEffect(() => {
    try { localStorage.setItem(QUOTE_CATEGORIES_KEY, JSON.stringify(quoteCategories)); } catch { /* ignore */ }
  }, [quoteCategories]);

  // Unified date-scoped block update (versioned drafts survive import handoffs & never get cleared by stale saves)
  const blocksByDateRef = useRef(blocksByDate);
  const draftBlocksByDateRef = useRef(draftBlocksByDate);
  const draftVersionRef = useRef(0);
  useEffect(() => {
    blocksByDateRef.current = blocksByDate;
  }, [blocksByDate]);
  useEffect(() => {
    draftBlocksByDateRef.current = draftBlocksByDate;
  }, [draftBlocksByDate]);

  const setDateBlocks = useCallback(
    (dateStr, updaterOrBlocks, shouldPersist = false, change = null) => {
      const current = blocksByDateRef.current[dateStr] || [];
      const nextDay = typeof updaterOrBlocks === "function" ? updaterOrBlocks(current) : updaterOrBlocks;
      if (!shouldPersist && nextDay === current) {
        return;
      }
      const version = ++draftVersionRef.current;
      const existingDraft = draftBlocksByDateRef.current[dateStr];
      const priorFailedOnSameOwner = Boolean(
        existingDraft && existingDraft.ownerId === currentOwnerId && existingDraft.hasFailedSave
      );

      if (!shouldPersist) {
        setDraftBlocksByDate((prev) => ({
          ...prev,
          [dateStr]: {
            ownerId: currentOwnerId,
            version,
            blocks: nextDay,
            hasFailedSave: priorFailedOnSameOwner,
          },
        }));
        if (!isCloudActive) {
          setLocalBlocksByDate((prev) => ({ ...prev, [dateStr]: nextDay }));
        }
        return;
      }

      const nextAll = { ...blocksByDateRef.current, [dateStr]: nextDay };
      writeAllStoredBlocks(nextAll);
      setLocalBlocksByDate(nextAll);

      if (cloud.user) {
        // If an earlier save on this day failed, send the full day array so
        // previously failed edits are persisted together with this save.
        const effectiveChange = priorFailedOnSameOwner ? null : change;
        setDraftBlocksByDate((prev) => ({
          ...prev,
          [dateStr]: {
            ownerId: currentOwnerId,
            version,
            blocks: nextDay,
            hasFailedSave: priorFailedOnSameOwner,
          },
        }));
        Promise.resolve(cloud.persistBlockChange(dateStr, nextDay, effectiveChange)).then((ok) => {
          if (ok === false) {
            setDraftBlocksByDate((prev) => {
              const cur = prev[dateStr];
              if (!cur || cur.ownerId !== currentOwnerId) return prev;
              // Mark failed regardless of version so an overlapping save on the
              // same day cannot silently drop this failed edit.
              return { ...prev, [dateStr]: { ...cur, hasFailedSave: true } };
            });
            return;
          }
          setDraftBlocksByDate((prev) => {
            const cur = prev[dateStr];
            if (!cur || cur.version !== version) return prev;
            if (cur.hasFailedSave && effectiveChange !== null) return prev;
            const copy = { ...prev };
            delete copy[dateStr];
            return copy;
          });
        });
      } else {
        markOfflineDirty();
        setDraftBlocksByDate((prev) => {
          if (!prev[dateStr]) return prev;
          const copy = { ...prev };
          delete copy[dateStr];
          return copy;
        });
      }
    },
    [cloud, currentOwnerId, isCloudActive]
  );

  const setCurrentBlocks = useCallback(
    (updater) => setDateBlocks(selectedDate, updater, false),
    [selectedDate, setDateBlocks]
  );

  const commitCurrentBlocks = useCallback(
    (nextBlocks, change) => setDateBlocks(selectedDate, nextBlocks, true, change),
    [selectedDate, setDateBlocks]
  );

  const mainEditing = useBlockEditing({
    blocks,
    setBlocks: setCurrentBlocks,
    onCommitChange: commitCurrentBlocks,
    hoursStart: hours.start,
    hoursEnd: hours.end,
    isLocked,
    isVertical,
    tags,
    lastUsedTagRef,
    blockSelector: "[data-block]",
  });

  const navigateDate = useCallback(
    (dateStr) => {
      setSelectedDate(dateStr);
      mainEditing.resetInteraction();
    },
    [mainEditing]
  );

  const handleSignOut = useCallback(async () => {
    await cloud.onSignOut();
    setLocalBlocksByDate({});
    setDraftBlocksByDate({});
    setLocalNotesByColumn({});
    setLocalTags([]);
    setLocalFrozenCalendar({});
    setLocalNotesVersion((v) => v + 1);
  }, [cloud]);

  const handleSaveNoteColumn = useCallback(
    (columnKey, cleanHtml) => {
      setLocalNotesByColumn((prev) => {
        if (prev[columnKey] === cleanHtml) return prev;
        const next = { ...prev, [columnKey]: cleanHtml };
        writeStoredNotes(next);
        if (!cloud.user) markOfflineDirty();
        return next;
      });
      cloud.persistNoteColumn(columnKey, cleanHtml);
    },
    [cloud]
  );

  const handleCycleTheme = useCallback(() => {
    const next = theme === "light" ? "dark" : theme === "dark" ? "ink" : "light";
    setLocalTheme(next);
    if (!cloud.user) markOfflineDirty();
    cloud.persistSettings({ theme: next });
  }, [cloud, theme]);

  const handleSetDarkVariant = useCallback(
    (variant) => {
      setLocalDarkVariant(variant);
      if (!cloud.user) markOfflineDirty();
      cloud.persistSettings({ darkVariant: variant });
    },
    [cloud]
  );

  const handleToggleMute = useCallback(() => {
    const next = !isMuted;
    setLocalMuted(next);
    if (!cloud.user) markOfflineDirty();
    cloud.persistSettings({ muted: next });
  }, [cloud, isMuted]);

  const handleChangeHours = useCallback(
    (start, end) => {
      if (start >= end || start < 0 || end > 24) return;
      setLocalHours({ start, end });
      writeStoredHours(start, end);
      if (!cloud.user) markOfflineDirty();
      cloud.persistSettings({ hoursStart: start, hoursEnd: end });
    },
    [cloud]
  );

  const handleAddTag = useCallback(
    (name) => {
      const usedColors = new Set(tags.map((tg) => tg.colorIndex));
      let colorIndex = tags.length % activeColors.length;
      for (let i = 0; i < activeColors.length; i++) {
        if (!usedColors.has(i)) {
          colorIndex = i;
          break;
        }
      }
      const newTagId = `tag_${Date.now()}`;
      if (tags.length === 0 && notesByColumn._general) {
        const migratedHtml = notesByColumn._general;
        setLocalNotesByColumn((prev) => {
          const next = { ...prev, [newTagId]: migratedHtml };
          writeStoredNotes(next);
          return next;
        });
        setLocalNotesVersion((v) => v + 1);
        cloud.persistNoteColumn(newTagId, migratedHtml);
      }
      const nextTags = [...tags, { id: newTagId, name, colorIndex }];
      setLocalTags(nextTags);
      if (!cloud.user) markOfflineDirty();
      cloud.persistSettings({ tags: nextTags });
    },
    [activeColors.length, cloud, notesByColumn._general, tags]
  );

  const handleChangeTagColor = useCallback(
    (tagId, colorIndex) => {
      const nextTags = tags.map((tg) => (tg.id === tagId ? { ...tg, colorIndex } : tg));
      setLocalTags(nextTags);
      if (!cloud.user) markOfflineDirty();
      cloud.persistSettings({ tags: nextTags });
    },
    [cloud, tags]
  );

  const countBlocksWithTag = useCallback(
    (tagId) => {
      let count = 0;
      for (const dayList of Object.values(blocksByDate)) {
        for (const b of dayList) {
          if (b.tagId === tagId) count++;
        }
      }
      return count;
    },
    [blocksByDate]
  );

  const handleDeleteTag = useCallback(
    (tagId) => {
      const target = tags.find((tg) => tg.id === tagId);
      const fallbackColor = target ? target.colorIndex : 0;
      const now = Date.now();
      const stripTag = (dayList) =>
        dayList.map((b) => (b.tagId === tagId ? { ...b, tagId: null, colorIndex: fallbackColor, updatedAt: now } : b));
      const nextAll = {};
      for (const [dateStr, dayList] of Object.entries(blocksByDateRef.current)) {
        nextAll[dateStr] = stripTag(dayList);
      }
      setLocalBlocksByDate(nextAll);
      setDraftBlocksByDate((prev) => {
        const keys = Object.keys(prev);
        if (keys.length === 0) return prev;
        const nextDrafts = {};
        for (const k of keys) {
          nextDrafts[k] = { ...prev[k], blocks: stripTag(prev[k].blocks) };
        }
        return nextDrafts;
      });
      writeAllStoredBlocks(nextAll);
      setLocalTags((prev) => prev.filter((tg) => tg.id !== tagId));
      if (!cloud.user) markOfflineDirty();
      cloud.persistDeleteTag(tagId);
    },
    [cloud, tags]
  );

  const handleToggleQuoteCategory = useCallback(
    (cat) => {
      const next = quoteCategories.includes(cat)
        ? quoteCategories.filter((c) => c !== cat)
        : [...quoteCategories, cat];
      if (next.length === 0) return;
      setLocalQuoteCategories(next);
      if (!cloud.user) markOfflineDirty();
      cloud.persistSettings({ quoteCategories: next });
    },
    [cloud, quoteCategories]
  );

  return (
    <div
      style={{
        width: "100vw",
        height: "100vh",
        position: "relative",
        background: isLocked ? t.bgLocked : t.bgEdit,
        display: "flex",
        flexDirection: "column",
        fontFamily: "'DM Sans', -apple-system, BlinkMacSystemFont, sans-serif",
        overflow: "hidden",
        transition: "background 0.5s ease",
        userSelect: "none",
      }}
    >
      <TopBar
        selectedDate={selectedDate}
        today={today}
        blocks={blocks}
        isLocked={isLocked}
        onToggleLock={() => {
          setIsLocked((prev) => !prev);
          mainEditing.resetInteraction();
        }}
        theme={theme}
        onCycleTheme={handleCycleTheme}
        onToggleSettings={() => setShowSettings((prev) => !prev)}
        isMuted={isMuted}
        onToggleMute={handleToggleMute}
        onNavigateDate={navigateDate}
        t={t}
      />

      {updateInfo && (
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            gap: "8px",
            padding: "6px 16px",
            fontSize: "11px",
            fontFamily: "'DM Sans', sans-serif",
            background: t.toggleHoverBg,
            color: t.noteText,
            flexShrink: 0,
          }}
        >
          <span>Meridian v{updateInfo.version} is available</span>
          {isSafeHttpUrl(updateInfo.url) && (
            <a
              href={updateInfo.url}
              target="_blank"
              rel="noopener noreferrer"
              style={{ color: t.noteText, fontWeight: 600, textDecoration: "underline", cursor: "pointer" }}
            >
              Download
            </a>
          )}
          <span onClick={() => setUpdateInfo(null)} style={{ cursor: "pointer", opacity: 0.5, marginLeft: "4px" }}>
            ✕
          </span>
        </div>
      )}

      {/* Main timeline */}
      <div
        style={{
          padding: isVertical ? "0 16px 0" : "0 24px 0",
          display: "flex",
          flexDirection: "column",
          flexShrink: isVertical ? 1 : 0,
          ...(isVertical ? { flex: 1, minHeight: 0, overflow: "hidden" } : {}),
        }}
      >
        <Timeline
          blocks={blocks}
          calendarEvents={selectedDayCalendarEvents}
          hoursStart={hours.start}
          hoursEnd={hours.end}
          isLocked={isLocked}
          isVertical={isVertical}
          isToday={isToday}
          compact={false}
          theme={theme}
          t={t}
          activeColors={activeColors}
          tags={tags}
          editing={mainEditing}
        />

        {!isVertical && (
          <div
            style={{
              textAlign: "center",
              marginTop: "6px",
              fontSize: "11px",
              fontFamily: "'DM Sans', sans-serif",
              fontWeight: 300,
              color: t.hintText,
              height: "16px",
              transition: "opacity 0.5s ease",
              opacity: isLocked ? 0 : 1,
            }}
          >
            click empty space to add · double-click to rename · drag edges to resize
          </div>
        )}
      </div>

      {!isVertical && <QuoteBar selectedDate={selectedDate} quoteCategories={quoteCategories} t={t} />}

      {!isVertical && (
        <div
          style={{
            flex: 1,
            display: "flex",
            flexDirection: "column",
            padding: "0 24px 16px",
            minHeight: 0,
            maxWidth: tags.length <= 2 ? "700px" : `${tags.length * 340}px`,
            width: "100%",
            margin: "0 auto",
            overflow: "hidden",
            transition: "max-width 0.3s ease",
          }}
        >
          <div style={{ borderTop: `1px solid ${t.noteBorder}`, marginBottom: "8px", transition: "border-color 0.5s ease" }} />
          <NotepadArea
            theme={t}
            tags={tags}
            activeColors={activeColors}
            blocks={blocks}
            notesByColumn={notesByColumn}
            notesVersion={notesVersion}
            onSaveColumn={handleSaveNoteColumn}
            isMuted={isMuted}
          />
        </div>
      )}

      {!isVertical && (
        <UpcomingDrawer
          open={drawerOpen}
          onToggle={(val) => setDrawerOpen((prev) => (typeof val === "boolean" ? val : !prev))}
          today={today}
          blocksByDate={blocksByDate}
          calendarEventsByDate={calendarEventsByDate}
          onSetDateBlocks={setDateBlocks}
          hoursStart={hours.start}
          hoursEnd={hours.end}
          theme={theme}
          t={t}
          activeColors={activeColors}
          isLocked={isLocked}
          tags={tags}
          lastUsedTagRef={lastUsedTagRef}
        />
      )}

      <SettingsPanel
        open={showSettings}
        onClose={() => setShowSettings(false)}
        theme={theme}
        t={t}
        darkVariant={darkVariant}
        onSetDarkVariant={handleSetDarkVariant}
        hoursStart={hours.start}
        hoursEnd={hours.end}
        onChangeHours={handleChangeHours}
        tags={tags}
        activeColors={activeColors}
        onAddTag={handleAddTag}
        onChangeTagColor={handleChangeTagColor}
        onDeleteTag={handleDeleteTag}
        countBlocksWithTag={countBlocksWithTag}
        quoteCategories={quoteCategories}
        onToggleQuoteCategory={handleToggleQuoteCategory}
        backendConfigured={cloud.backendConfigured}
        user={cloud.user}
        authError={cloud.authError}
        onSignIn={cloud.onSignIn}
        onSignOut={handleSignOut}
        syncStatus={cloud.syncStatus}
        googleAccounts={cloud.googleAccounts}
        calendarSyncStatus={cloud.calendarSyncStatus}
        calendarError={cloud.calendarError}
        onConnectGoogleAccount={cloud.onConnectGoogleAccount}
        onToggleCalendarSelection={cloud.onToggleCalendarSelection}
        onRefreshCalendars={cloud.onRefreshCalendars}
        onDisconnectGoogleAccount={cloud.onDisconnectGoogleAccount}
      />
    </div>
  );
}

export default function App({ backendConfigured = false }) {
  if (!backendConfigured) {
    return <MeridianApp cloud={OFFLINE_CLOUD} />;
  }
  return <ConvexMeridianBridge renderApp={(cloud) => <MeridianApp key={cloud.user?.id || "anon"} cloud={cloud} />} />;
}
