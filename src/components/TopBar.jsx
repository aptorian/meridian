import { useState, useEffect, useRef, useCallback } from "react";
import { isElectron, isMacElectron, isWinElectron } from "../constants/storage";
import { addDays, blockDurationHours, formatDateStr, todayStr } from "../utils/time";

function PadlockButton({ isLocked, onToggleLock, t }) {
  const [longPressProgress, setLongPressProgress] = useState(0);
  const [mouseMoving, setMouseMoving] = useState(false);
  const animRef = useRef(null);
  const idleTimerRef = useRef(null);

  // Track pointer movement only when locked (avoids unnecessary renders while editing)
  useEffect(() => {
    if (!isLocked) return undefined;
    function handleMove() {
      setMouseMoving((prev) => (prev ? prev : true));
      if (idleTimerRef.current) clearTimeout(idleTimerRef.current);
      idleTimerRef.current = setTimeout(() => setMouseMoving(false), 2000);
    }
    document.addEventListener("pointermove", handleMove, { passive: true });
    return () => {
      document.removeEventListener("pointermove", handleMove);
      if (idleTimerRef.current) clearTimeout(idleTimerRef.current);
      setMouseMoving(false);
    };
  }, [isLocked]);

  useEffect(() => {
    return () => {
      if (animRef.current) cancelAnimationFrame(animRef.current);
    };
  }, []);

  const endLongPress = useCallback(() => {
    if (animRef.current) {
      cancelAnimationFrame(animRef.current);
      animRef.current = null;
    }
    setLongPressProgress(0);
  }, []);

  const startLongPress = useCallback(
    (e) => {
      if (e.button != null && e.button !== 0) return;
      e.preventDefault();
      if (animRef.current) cancelAnimationFrame(animRef.current);
      const start = performance.now();
      const duration = isLocked ? 1020 : 194;
      function tick(now) {
        const progress = Math.min((now - start) / duration, 1);
        setLongPressProgress(progress);
        if (progress >= 1) {
          animRef.current = null;
          setLongPressProgress(0);
          onToggleLock();
          return;
        }
        animRef.current = requestAnimationFrame(tick);
      }
      animRef.current = requestAnimationFrame(tick);
    },
    [isLocked, onToggleLock]
  );

  return (
    <div
      role="button"
      tabIndex={0}
      aria-label={isLocked ? "Hold to unlock editing" : "Hold to lock"}
      title={isLocked ? "Hold to unlock" : "Hold to lock"}
      onPointerDown={startLongPress}
      onPointerUp={endLongPress}
      onPointerLeave={endLongPress}
      onPointerCancel={endLongPress}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onToggleLock();
        }
      }}
      style={{
        position: "relative",
        width: 36,
        height: 36,
        cursor: "pointer",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        opacity: isLocked ? (mouseMoving ? 0.6 : 0.15) : 1,
        transition: "opacity 0.6s ease",
        touchAction: "none",
      }}
    >
      <svg width="36" height="36" style={{ position: "absolute", top: 0, left: 0, transform: "rotate(-90deg)" }}>
        <circle
          cx="18"
          cy="18"
          r="15"
          fill="none"
          stroke={longPressProgress > 0 ? (isLocked ? t.progressRingLocked : t.progressRingUnlocked) : "transparent"}
          strokeWidth="2"
          strokeDasharray={`${longPressProgress * 94.25} 94.25`}
          style={{ transition: longPressProgress === 0 ? "stroke 0.2s" : "none" }}
        />
      </svg>
      <svg
        width="18"
        height="18"
        viewBox="0 0 24 24"
        fill="none"
        stroke={isLocked ? t.lockStrokeLocked : t.lockStrokeUnlocked}
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        style={{ transition: "stroke 0.3s", position: "relative", zIndex: 1 }}
      >
        {isLocked ? (
          <>
            <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
            <path d="M7 11V7a5 5 0 0 1 10 0v4" />
          </>
        ) : (
          <>
            <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
            <path d="M7 11V7a5 5 0 0 1 9.9-1" />
          </>
        )}
      </svg>
    </div>
  );
}

export default function TopBar({
  selectedDate,
  today,
  blocks,
  isLocked,
  onToggleLock,
  theme,
  onCycleTheme,
  onToggleSettings,
  isMuted,
  onToggleMute,
  onNavigateDate,
  t,
}) {
  const isToday = selectedDate === today;
  const totalHours = blocks.reduce((sum, b) => sum + blockDurationHours(b), 0);

  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        paddingTop: isMacElectron ? 14 : isElectron ? 6 : 12,
        paddingBottom: isElectron ? 6 : 12,
        paddingLeft: isMacElectron ? 96 : 24,
        paddingRight: isWinElectron ? 0 : 24,
        flexShrink: 0,
        WebkitAppRegion: isElectron ? "drag" : undefined,
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: "8px", WebkitAppRegion: "no-drag" }}>
        <div
          onClick={() => onNavigateDate(addDays(selectedDate, -1))}
          style={{
            width: 24,
            height: 24,
            cursor: "pointer",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            borderRadius: "50%",
            fontSize: "14px",
            color: isLocked ? t.dateText : t.dateTextEdit,
            transition: "background 0.2s, color 0.5s ease",
          }}
          onMouseEnter={(e) => {
            e.currentTarget.style.background = t.toggleHoverBg;
          }}
          onMouseLeave={(e) => {
            e.currentTarget.style.background = "transparent";
          }}
        >
          ‹
        </div>
        <div
          style={{
            color: isLocked ? t.dateText : t.dateTextEdit,
            fontSize: "13px",
            fontFamily: "'DM Sans', sans-serif",
            fontWeight: 300,
            letterSpacing: "0.5px",
            transition: "color 0.5s ease",
            textAlign: "center",
            whiteSpace: "nowrap",
          }}
        >
          {formatDateStr(selectedDate)}
          {blocks.length > 0 && (
            <span style={{ fontSize: "11px", opacity: 0.4, marginLeft: "8px", letterSpacing: "0" }}>
              {blocks.length} block{blocks.length !== 1 ? "s" : ""} · {totalHours.toFixed(1)}h
            </span>
          )}
        </div>
        <div
          onClick={() => onNavigateDate(addDays(selectedDate, 1))}
          style={{
            width: 24,
            height: 24,
            cursor: "pointer",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            borderRadius: "50%",
            fontSize: "14px",
            color: isLocked ? t.dateText : t.dateTextEdit,
            transition: "background 0.2s, color 0.5s ease",
          }}
          onMouseEnter={(e) => {
            e.currentTarget.style.background = t.toggleHoverBg;
          }}
          onMouseLeave={(e) => {
            e.currentTarget.style.background = "transparent";
          }}
        >
          ›
        </div>
        {!isToday && (
          <div
            onClick={() => onNavigateDate(todayStr())}
            style={{
              padding: "2px 10px",
              borderRadius: "12px",
              fontSize: "11px",
              fontFamily: "'DM Sans', sans-serif",
              color: t.noteText,
              background: t.toggleHoverBg,
              cursor: "pointer",
              fontWeight: 400,
              transition: "opacity 0.2s",
            }}
            onMouseEnter={(e) => {
              e.currentTarget.style.opacity = "0.7";
            }}
            onMouseLeave={(e) => {
              e.currentTarget.style.opacity = "1";
            }}
          >
            Today
          </div>
        )}
      </div>

      {/* Right-side controls */}
      <div style={{ display: "flex", alignItems: "center", WebkitAppRegion: "no-drag" }}>
        <div style={{ display: "flex", alignItems: "center", gap: "8px", marginRight: isWinElectron ? 8 : 0 }}>
          {/* Theme toggle — collapses when locked */}
          <div
            onClick={onCycleTheme}
            title="Switch theme"
            style={{
              width: isLocked ? 0 : 32,
              height: 32,
              cursor: "pointer",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              borderRadius: "50%",
              transition: "width 0.3s ease, opacity 0.3s ease, background 0.3s ease",
              opacity: isLocked ? 0 : 1,
              overflow: "hidden",
              pointerEvents: isLocked ? "none" : "auto",
            }}
            onMouseEnter={(e) => {
              if (!isLocked) e.currentTarget.style.background = t.toggleHoverBg;
            }}
            onMouseLeave={(e) => {
              e.currentTarget.style.background = "transparent";
            }}
          >
            <svg
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke={t.toggleIcon}
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              style={{ transition: "stroke 0.5s ease", flexShrink: 0 }}
            >
              {theme === "light" ? (
                <>
                  <circle cx="12" cy="12" r="5" />
                  <line x1="12" y1="1" x2="12" y2="3" />
                  <line x1="12" y1="21" x2="12" y2="23" />
                  <line x1="4.22" y1="4.22" x2="5.64" y2="5.64" />
                  <line x1="18.36" y1="18.36" x2="19.78" y2="19.78" />
                  <line x1="1" y1="12" x2="3" y2="12" />
                  <line x1="21" y1="12" x2="23" y2="12" />
                  <line x1="4.22" y1="19.78" x2="5.64" y2="18.36" />
                  <line x1="18.36" y1="5.64" x2="19.78" y2="4.22" />
                </>
              ) : theme === "dark" ? (
                <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
              ) : (
                <path d="M12 2C12 2 8 9 8 13a4 4 0 0 0 8 0c0-4-4-11-4-11z" style={{ transform: "translateY(2px)" }} />
              )}
            </svg>
          </div>

          {/* Settings gear */}
          <div
            onClick={onToggleSettings}
            title="Settings"
            style={{
              width: isLocked ? 0 : 32,
              height: 32,
              cursor: "pointer",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              borderRadius: "50%",
              transition: "width 0.3s ease, opacity 0.3s ease, background 0.3s ease",
              opacity: isLocked ? 0 : 1,
              overflow: "hidden",
              pointerEvents: isLocked ? "none" : "auto",
            }}
            onMouseEnter={(e) => {
              if (!isLocked) e.currentTarget.style.background = t.toggleHoverBg;
            }}
            onMouseLeave={(e) => {
              e.currentTarget.style.background = "transparent";
            }}
          >
            <svg
              width="15"
              height="15"
              viewBox="0 0 24 24"
              fill="none"
              stroke={t.toggleIcon}
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              style={{ transition: "stroke 0.5s ease", flexShrink: 0 }}
            >
              <circle cx="12" cy="12" r="3" />
              <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
            </svg>
          </div>

          {/* Mute toggle */}
          <div
            onClick={(e) => {
              e.stopPropagation();
              onToggleMute();
            }}
            title={isMuted ? "Unmute sounds" : "Mute sounds"}
            style={{
              width: isLocked ? 0 : 32,
              height: 32,
              cursor: "pointer",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              borderRadius: "50%",
              transition: "width 0.3s ease, opacity 0.3s ease, background 0.3s ease",
              opacity: isLocked ? 0 : 1,
              overflow: "hidden",
              pointerEvents: isLocked ? "none" : "auto",
            }}
            onMouseEnter={(e) => {
              if (!isLocked) e.currentTarget.style.background = t.toggleHoverBg;
            }}
            onMouseLeave={(e) => {
              e.currentTarget.style.background = "transparent";
            }}
          >
            <svg
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              stroke={t.toggleIcon}
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              style={{ transition: "stroke 0.5s ease", flexShrink: 0 }}
            >
              {isMuted ? (
                <>
                  <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
                  <line x1="23" y1="9" x2="17" y2="15" />
                  <line x1="17" y1="9" x2="23" y2="15" />
                </>
              ) : (
                <>
                  <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
                  <path d="M19.07 4.93a10 10 0 0 1 0 14.14" />
                  <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
                </>
              )}
            </svg>
          </div>

          <PadlockButton isLocked={isLocked} onToggleLock={onToggleLock} t={t} />
        </div>

        {/* Windows Electron custom window controls */}
        {isWinElectron && (
          <div style={{ display: "flex", alignItems: "stretch" }}>
            <div
              onClick={() => window.electronAPI.minimize()}
              style={{
                width: 46,
                height: 34,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                cursor: "pointer",
                transition: "background 0.15s",
              }}
              onMouseEnter={(e) => {
                e.currentTarget.style.background = t.toggleHoverBg;
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.background = "transparent";
              }}
            >
              <svg width="10" height="1" viewBox="0 0 10 1">
                <line x1="0" y1="0.5" x2="10" y2="0.5" stroke={t.toggleIcon} strokeWidth="1" />
              </svg>
            </div>
            <div
              onClick={() => window.electronAPI.maximize()}
              style={{
                width: 46,
                height: 34,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                cursor: "pointer",
                transition: "background 0.15s",
              }}
              onMouseEnter={(e) => {
                e.currentTarget.style.background = t.toggleHoverBg;
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.background = "transparent";
              }}
            >
              <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke={t.toggleIcon} strokeWidth="1">
                <rect x="0.5" y="0.5" width="9" height="9" />
              </svg>
            </div>
            <div
              onClick={() => window.electronAPI.close()}
              style={{
                width: 46,
                height: 34,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                cursor: "pointer",
                transition: "background 0.15s",
              }}
              onMouseEnter={(e) => {
                e.currentTarget.style.background = "#e81123";
                const svg = e.currentTarget.querySelector("svg");
                if (svg) svg.style.stroke = "#fff";
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.background = "transparent";
                const svg = e.currentTarget.querySelector("svg");
                if (svg) svg.style.stroke = t.toggleIcon;
              }}
            >
              <svg width="10" height="10" viewBox="0 0 10 10" stroke={t.toggleIcon} strokeWidth="1.2" style={{ transition: "stroke 0.15s" }}>
                <line x1="0" y1="0" x2="10" y2="10" />
                <line x1="10" y1="0" x2="0" y2="10" />
              </svg>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
