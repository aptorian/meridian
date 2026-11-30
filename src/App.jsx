import { useState, useEffect, useRef, useCallback, useMemo } from "react";
import {
  DARK_VARIANT_KEY,
  MUTE_KEY,
  QUOTE_CATEGORIES_KEY,
  TAGS_KEY,
  THEME_KEY,
  isElectron,
} from "./constants/storage";
import { getActiveColors, getActiveTheme } from "./constants/themes";
import { useBlockEditing } from "./hooks/useBlockEditing";
import { isSafeHttpUrl } from "./utils/sanitize";
import {
  readAllStoredBlocks,
  readStoredDarkVariant,
  readStoredHours,
  readStoredMuted,
  readStoredNotes,
  readStoredQuoteCategories,
  readStoredTags,
  readStoredTheme,
  writeAllStoredBlocks,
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

export default function Meridian() {
  const [today, setToday] = useState(() => todayStr());
  const [selectedDate, setSelectedDate] = useState(() => todayStr());
  const [hours, setHours] = useState(() => readStoredHours());
  const [blocksByDate, setBlocksByDate] = useState(() => readAllStoredBlocks(readStoredHours().start));
  const [notesByColumn, setNotesByColumn] = useState(() => readStoredNotes());
  const [notesVersion, setNotesVersion] = useState(0);
  const [tags, setTags] = useState(() => readStoredTags());
  const [theme, setTheme] = useState(() => readStoredTheme());
  const [darkVariant, setDarkVariant] = useState(() => readStoredDarkVariant());
  const [isMuted, setIsMuted] = useState(() => readStoredMuted());
  const [quoteCategories, setQuoteCategories] = useState(() => readStoredQuoteCategories());

  const [isLocked, setIsLocked] = useState(true);
  const [showSettings, setShowSettings] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [updateInfo, setUpdateInfo] = useState(null);
  const [isVertical, setIsVertical] = useState(
    () => typeof window !== "undefined" && window.matchMedia("(max-width: 700px)").matches
  );

  const lastUsedTagRef = useRef(null);

  const t = useMemo(() => getActiveTheme(theme, darkVariant), [theme, darkVariant]);
  const activeColors = useMemo(() => getActiveColors(theme, darkVariant), [theme, darkVariant]);
  const blocks = useMemo(() => blocksByDate[selectedDate] || [], [blocksByDate, selectedDate]);
  const isToday = selectedDate === today;

  // Midnight rollover: keep `today` fresh if desktop app stays open overnight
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

  // Responsive horizontal / vertical layout listener
  useEffect(() => {
    const mq = window.matchMedia("(max-width: 700px)");
    const handler = (e) => setIsVertical(e.matches);
    mq.addEventListener("change", handler);
    return () => mq.removeEventListener("change", handler);
  }, []);

  // Electron update notifications (properly unsubscribed on unmount)
  useEffect(() => {
    if (!isElectron || !window.electronAPI?.onUpdateAvailable) return undefined;
    return window.electronAPI.onUpdateAvailable((info) => setUpdateInfo(info));
  }, []);

  // Persist theme & sync CSS custom properties for notepad styling + favicon
  useEffect(() => {
    try {
      localStorage.setItem(THEME_KEY, theme);
    } catch {
      // ignore
    }
    document.body.style.backgroundColor = t.bgLocked;
    document.body.style.color = t.noteText;
    const root = document.documentElement;
    root.style.setProperty("--m-note-placeholder", t.notePlaceholder);
    root.style.setProperty("--m-note-border", t.noteBorder);
    root.style.setProperty("--m-note-text", t.noteText);
    root.style.setProperty("--m-bg-locked", t.bgLocked);
    const fav = document.getElementById("favicon");
    if (fav) fav.href = theme === "dark" ? "./favicon-dark.svg" : "./favicon-light.svg";
  }, [theme, t]);

  useEffect(() => {
    try {
      localStorage.setItem(DARK_VARIANT_KEY, darkVariant);
    } catch {
      // ignore
    }
  }, [darkVariant]);

  useEffect(() => {
    try {
      localStorage.setItem(MUTE_KEY, String(isMuted));
    } catch {
      // ignore
    }
  }, [isMuted]);

  useEffect(() => {
    try {
      localStorage.setItem(TAGS_KEY, JSON.stringify(tags));
    } catch {
      // ignore
    }
  }, [tags]);

  useEffect(() => {
    try {
      localStorage.setItem(QUOTE_CATEGORIES_KEY, JSON.stringify(quoteCategories));
    } catch {
      // ignore
    }
  }, [quoteCategories]);

  // Unified date-scoped block update (persists to localStorage only on commit)
  const setDateBlocks = useCallback((dateStr, updaterOrBlocks, shouldPersist = false) => {
    setBlocksByDate((prev) => {
      const current = prev[dateStr] || [];
      const nextDay = typeof updaterOrBlocks === "function" ? updaterOrBlocks(current) : updaterOrBlocks;
      const nextAll = { ...prev, [dateStr]: nextDay };
      if (shouldPersist) {
        writeAllStoredBlocks(nextAll);
      }
      return nextAll;
    });
  }, []);

  const setCurrentBlocks = useCallback(
    (updater) => {
      setDateBlocks(selectedDate, updater, false);
    },
    [selectedDate, setDateBlocks]
  );

  const commitCurrentBlocks = useCallback(
    (nextBlocks) => {
      setDateBlocks(selectedDate, nextBlocks, true);
    },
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

  const handleSaveNoteColumn = useCallback((columnKey, cleanHtml) => {
    setNotesByColumn((prev) => {
      if (prev[columnKey] === cleanHtml) return prev;
      const next = { ...prev, [columnKey]: cleanHtml };
      writeStoredNotes(next);
      return next;
    });
  }, []);

  const handleChangeHours = useCallback((start, end) => {
    if (start >= end || start < 0 || end > 24) return;
    setHours({ start, end });
    writeStoredHours(start, end);
  }, []);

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
      // Migrate _general notes to the first tag created
      if (tags.length === 0) {
        setNotesByColumn((prev) => {
          if (!prev._general) return prev;
          const next = { ...prev, [newTagId]: prev._general };
          writeStoredNotes(next);
          setNotesVersion((v) => v + 1);
          return next;
        });
      }
      setTags((prev) => [...prev, { id: newTagId, name, colorIndex }]);
    },
    [activeColors.length, tags]
  );

  const handleChangeTagColor = useCallback((tagId, colorIndex) => {
    setTags((prev) => prev.map((tg) => (tg.id === tagId ? { ...tg, colorIndex } : tg)));
  }, []);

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
      // Clear tag across ALL dates (not just the currently viewed day!)
      setBlocksByDate((prev) => {
        const next = {};
        for (const [dateStr, dayList] of Object.entries(prev)) {
          next[dateStr] = dayList.map((b) =>
            b.tagId === tagId ? { ...b, tagId: null, colorIndex: fallbackColor, updatedAt: Date.now() } : b
          );
        }
        writeAllStoredBlocks(next);
        return next;
      });
      setTags((prev) => prev.filter((tg) => tg.id !== tagId));
    },
    [tags]
  );

  const handleToggleQuoteCategory = useCallback((cat) => {
    setQuoteCategories((prev) => {
      const next = prev.includes(cat) ? prev.filter((c) => c !== cat) : [...prev, cat];
      return next.length === 0 ? prev : next;
    });
  }, []);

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
        onCycleTheme={() => setTheme((prev) => (prev === "light" ? "dark" : prev === "dark" ? "ink" : "light"))}
        onToggleSettings={() => setShowSettings((prev) => !prev)}
        isMuted={isMuted}
        onToggleMute={() => setIsMuted((p) => !p)}
        onNavigateDate={navigateDate}
        t={t}
      />

      {/* Update banner (Electron only) */}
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
          calendarEvents={[]}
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

      {/* Quote (desktop only) */}
      {!isVertical && <QuoteBar selectedDate={selectedDate} quoteCategories={quoteCategories} t={t} />}

      {/* Notepad area (desktop only) */}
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

      {/* Upcoming days drawer (desktop only) */}
      {!isVertical && (
        <UpcomingDrawer
          open={drawerOpen}
          onToggle={(val) => setDrawerOpen((prev) => (typeof val === "boolean" ? val : !prev))}
          today={today}
          blocksByDate={blocksByDate}
          calendarEventsByDate={{}}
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
        onSetDarkVariant={setDarkVariant}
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
        backendConfigured={false}
        user={null}
      />
    </div>
  );
}
