import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { SLOT_MINUTES, isElectron } from "../constants/storage";
import { computeLaneLayout, getLaneStyle } from "../utils/lanes";
import { isSafeHttpUrl } from "../utils/sanitize";
import { formatTime } from "../utils/time";
import CalendarEventPopover from "./CalendarEventPopover";
import TagPopover from "./TagPopover";

function getCurrentTimePct(hoursStart, hoursEnd) {
  const now = new Date();
  const mins = now.getHours() * 60 + now.getMinutes();
  const totalMins = Math.max(1, (hoursEnd - hoursStart) * 60);
  return ((mins - hoursStart * 60) / totalMins) * 100;
}

function CurrentTimeMarker({ hoursStart, hoursEnd, isLocked, isVertical, t }) {
  const [pct, setPct] = useState(() => getCurrentTimePct(hoursStart, hoursEnd));

  useEffect(() => {
    const update = () => setPct(getCurrentTimePct(hoursStart, hoursEnd));
    update();
    const id = setInterval(update, 30000);
    return () => clearInterval(id);
  }, [hoursStart, hoursEnd]);

  if (pct <= 0 || pct >= 100) return null;

  return (
    <div
      style={{
        position: "absolute",
        ...(isVertical
          ? { top: `${pct}%`, left: 0, right: 0, height: "2px" }
          : { left: `${pct}%`, top: 0, bottom: 0, width: "2px" }),
        background: isLocked ? t.timeMarkerLocked : t.timeMarkerEdit,
        zIndex: 15,
        pointerEvents: "none",
        transition: "background 0.5s ease",
      }}
    >
      <div
        style={{
          position: "absolute",
          ...(isVertical ? { left: "-3px", top: "-4px" } : { top: "-3px", left: "-4px" }),
          width: "10px",
          height: "10px",
          borderRadius: "50%",
          background: isLocked ? t.timeMarkerDotLocked : t.timeMarkerDotEdit,
          boxShadow: isLocked ? t.timeMarkerGlow : "none",
          transition: "all 0.5s ease",
        }}
      />
    </div>
  );
}

function openMeetingLink(url) {
  if (!isSafeHttpUrl(url)) return;
  if (isElectron && window.electronAPI?.openExternal) {
    window.electronAPI.openExternal(url);
  } else {
    window.open(url, "_blank", "noopener,noreferrer");
  }
}

function stableHashInt(str) {
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    hash = (hash * 31 + str.charCodeAt(i)) | 0;
  }
  return Math.abs(hash);
}

/**
 * Unified interactive timeline used by BOTH the main day view and the Upcoming Drawer.
 */
export default function Timeline({
  blocks,
  calendarEvents = [],
  hoursStart,
  hoursEnd,
  isLocked,
  isVertical = false,
  isToday = false,
  compact = false,
  theme,
  t,
  activeColors,
  tags,
  editing,
  emptyHint = null,
}) {
  const {
    setTimelineEl,
    setInputEl,
    editingBlockId,
    setEditingBlockId,
    hoveredMin,
    tagPopoverBlockId,
    setTagPopoverBlockId,
    activeGesture,
    isDragging,
    handleTimelineClick,
    handleTimelinePointerMove,
    handleTimelinePointerLeave,
    startResize,
    startReorder,
    deleteBlock,
    updateBlockTitle,
    commitBlockTitle,
    assignBlockTag,
  } = editing;
  const [timelineEl, setLocalTimelineEl] = useState(null);
  const [timelineWidth, setTimelineWidth] = useState(1000);
  const [hoveredCalKey, setHoveredCalKey] = useState(null);
  const [pinnedCalKey, setPinnedCalKey] = useState(null);
  const [focusedCalKey, setFocusedCalKey] = useState(null);
  const calCloseTimerRef = useRef(null);

  const clearCalCloseTimer = useCallback(() => {
    if (calCloseTimerRef.current !== null) {
      clearTimeout(calCloseTimerRef.current);
      calCloseTimerRef.current = null;
    }
  }, []);

  const scheduleCalHoverClose = useCallback(() => {
    clearCalCloseTimer();
    calCloseTimerRef.current = setTimeout(() => {
      setHoveredCalKey(null);
      calCloseTimerRef.current = null;
    }, 140);
  }, [clearCalCloseTimer]);

  const closeCalPopover = useCallback(() => {
    clearCalCloseTimer();
    setHoveredCalKey(null);
    setPinnedCalKey(null);
  }, [clearCalCloseTimer]);

  useEffect(() => clearCalCloseTimer, [clearCalCloseTimer]);

  useEffect(() => {
    if (!pinnedCalKey) return undefined;
    const handlePointerDown = (e) => {
      if (e.target.closest?.("[data-cal-popover]") || e.target.closest?.("[data-cal-event]")) return;
      setPinnedCalKey(null);
    };
    const handleKeyDown = (e) => {
      if (e.key === "Escape") setPinnedCalKey(null);
    };
    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [pinnedCalKey]);

  const attachTimelineRef = (el) => {
    setTimelineEl(el);
    setLocalTimelineEl(el);
  };

  const rangeStartMin = hoursStart * 60;
  const rangeEndMin = hoursEnd * 60;
  const totalMins = Math.max(SLOT_MINUTES, rangeEndMin - rangeStartMin);
  const totalHours = hoursEnd - hoursStart;

  useEffect(() => {
    if (!timelineEl || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(([entry]) => setTimelineWidth(entry.contentRect.width));
    ro.observe(timelineEl);
    return () => ro.disconnect();
  }, [timelineEl]);

  const hourLabels = useMemo(() => {
    const labels = [];
    for (let h = hoursStart; h <= hoursEnd; h++) {
      const pct = ((h - hoursStart) / totalHours) * 100;
      const label = h === 0 || h === 24 ? "12am" : h < 12 ? `${h}am` : h === 12 ? "12pm" : `${h - 12}pm`;
      labels.push({ pct, label, hour: h });
    }
    return labels;
  }, [hoursStart, hoursEnd, totalHours]);

  // Visible blocks & calendar events clamped for display without mutating stored times
  const visibleBlocks = useMemo(
    () => blocks.filter((b) => b.endMin > rangeStartMin && b.startMin < rangeEndMin),
    [blocks, rangeEndMin, rangeStartMin]
  );

  const visibleCalEvents = useMemo(
    () => calendarEvents.filter((ev) => ev.endMin > rangeStartMin && ev.startMin < rangeEndMin),
    [calendarEvents, rangeEndMin, rangeStartMin]
  );

  const laneLayout = useMemo(() => {
    const allItems = [
      ...visibleBlocks.map((b) => ({ id: `block_${b.id}`, startMin: b.startMin, endMin: b.endMin })),
      ...visibleCalEvents.map((ev) => ({
        id: `cal_${ev.key || `${ev.accountId || ""}:${ev.calendarId || ""}:${ev.googleEventId}`}`,
        startMin: ev.startMin,
        endMin: ev.endMin,
      })),
    ];
    return computeLaneLayout(allItems);
  }, [visibleBlocks, visibleCalEvents]);

  const blockAttr = compact ? { "data-drawer-block": "true" } : { "data-block": "true" };
  const activePopoverBlock = tagPopoverBlockId ? blocks.find((b) => b.id === tagPopoverBlockId) : null;
  const effectiveCalKey = isDragging || editingBlockId || tagPopoverBlockId ? null : pinnedCalKey || hoveredCalKey;
  const activeCalEvent = useMemo(() => {
    if (!effectiveCalKey) return null;
    return (
      visibleCalEvents.find(
        (ev) => (ev.key || `${ev.accountId || ""}:${ev.calendarId || ""}:${ev.googleEventId}`) === effectiveCalKey
      ) || null
    );
  }, [effectiveCalKey, visibleCalEvents]);

  return (
    <div
      style={{
        display: "flex",
        flexDirection: isVertical ? "row" : "column",
        flexShrink: isVertical ? 1 : 0,
        ...(isVertical ? { flex: 1, minHeight: 0, overflow: "hidden" } : {}),
      }}
    >
      {/* Horizontal hour labels */}
      {!isVertical && (
        <div
          style={{
            position: "relative",
            height: compact ? "15px" : "20px",
            flexShrink: 0,
            marginBottom: compact ? "3px" : "4px",
          }}
        >
          {hourLabels.map(({ pct, label, hour }) => (
            <div
              key={hour}
              style={{
                position: "absolute",
                left: `${pct}%`,
                transform: "translateX(-50%)",
                fontSize: compact ? "9px" : "10px",
                fontFamily: "'DM Sans', sans-serif",
                fontWeight: 300,
                color: isLocked ? t.hourLabel : t.hourLabelEdit,
                transition: "color 0.5s ease",
                whiteSpace: "nowrap",
              }}
            >
              {label}
            </div>
          ))}
        </div>
      )}

      {/* Vertical hour labels */}
      {isVertical && (
        <div style={{ position: "relative", width: "36px", flexShrink: 0, marginRight: "4px" }}>
          {hourLabels.map(({ pct, label, hour }) => (
            <div
              key={hour}
              style={{
                position: "absolute",
                top: `${pct}%`,
                transform: "translateY(-50%)",
                fontSize: "10px",
                fontFamily: "'DM Sans', sans-serif",
                fontWeight: 300,
                color: isLocked ? t.hourLabel : t.hourLabelEdit,
                transition: "color 0.5s ease",
                whiteSpace: "nowrap",
                right: 0,
                textAlign: "right",
              }}
            >
              {label}
            </div>
          ))}
        </div>
      )}

      {/* Interactive timeline surface */}
      <div
        ref={attachTimelineRef}
        onClick={handleTimelineClick}
        onPointerMove={handleTimelinePointerMove}
        onPointerLeave={handleTimelinePointerLeave}
        style={{
          position: "relative",
          ...(isVertical ? { flex: 1, width: "100%", minHeight: 0 } : { height: "80px" }),
          borderRadius: isLocked ? "12px" : compact ? "9px" : "8px",
          background: isLocked ? "transparent" : t.timelineBg,
          border: isLocked ? "none" : t.timelineBorder,
          cursor: !isLocked ? "pointer" : "default",
          transition: "all 0.5s ease",
          overflow: tagPopoverBlockId || activeCalEvent ? "visible" : "hidden",
          touchAction: isLocked ? "auto" : "none",
        }}
      >
        {/* Hour grid lines (edit mode) */}
        {!isLocked &&
          hourLabels
            .filter(({ hour }) => !compact || (hour > hoursStart && hour < hoursEnd))
            .map(({ pct, hour }) => (
              <div
                key={`grid-${hour}`}
                style={{
                  position: "absolute",
                  ...(isVertical
                    ? { top: `${pct}%`, left: 0, right: 0, height: "1px", borderTop: t.gridLineBorder, background: t.gridLineBg }
                    : { left: `${pct}%`, top: 0, bottom: 0, width: "1px", borderLeft: compact ? "none" : t.gridLineBorder, background: t.gridLineBg }),
                  pointerEvents: "none",
                }}
              />
            ))}

        {/* Hover "+" slot indicator */}
        {!isLocked && hoveredMin != null && !editingBlockId && (
          <div
            style={{
              position: "absolute",
              ...(isVertical
                ? { top: `${((hoveredMin - rangeStartMin) / totalMins) * 100}%`, left: "50%", transform: "translate(-50%, 0)" }
                : { left: `${((hoveredMin - rangeStartMin) / totalMins) * 100}%`, top: "50%", transform: "translate(0, -50%)" }),
              width: compact ? `${(SLOT_MINUTES / totalMins) * 100}%` : "28px",
              height: compact ? "100%" : "28px",
              borderRadius: compact ? "4px" : "50%",
              background: t.hoverIndicatorBg,
              border: compact ? "none" : t.hoverIndicatorBorder,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              color: t.hoverPlus,
              fontSize: compact ? "14px" : "16px",
              fontWeight: 300,
              pointerEvents: "none",
              zIndex: 10,
            }}
          >
            +
          </div>
        )}

        {/* Read-only Google Calendar events */}
        {visibleCalEvents.map((ev) => {
          const evKey = ev.key || `${ev.accountId || ""}:${ev.calendarId || ""}:${ev.googleEventId}`;
          const clampedStart = Math.max(rangeStartMin, ev.startMin);
          const clampedEnd = Math.min(rangeEndMin, ev.endMin);
          const posPct = ((clampedStart - rangeStartMin) / totalMins) * 100;
          const sizePct = ((clampedEnd - clampedStart) / totalMins) * 100;
          const calLane = getLaneStyle(laneLayout, `cal_${evKey}`, isVertical);
          const accentColor = t.isInk ? "#666666" : ev.calendarColor || "#7A9BBF";
          const hasLink = isSafeHttpUrl(ev.meetingLink);
          const isActiveCal = effectiveCalKey === evKey;
          const pixelWidth = (sizePct / 100) * timelineWidth;
          const isUltraNarrow = !isVertical && !compact && pixelWidth < 34;
          const isMediumWide = !isVertical && !compact && pixelWidth >= 72;
          const showTimeRange = (!isVertical && !compact && pixelWidth >= 110) || (isVertical && sizePct >= 7);
          const showVideoBadge = hasLink && (isVertical || (!compact && pixelWidth >= 34));
          const titleText = ev.title || "(No title)";

          const baseBg = t.isInk
            ? isActiveCal
              ? "rgba(0,0,0,0.085)"
              : "rgba(0,0,0,0.045)"
            : theme === "light"
              ? isActiveCal
                ? `${accentColor}38`
                : `${accentColor}26`
              : isActiveCal
                ? `${accentColor}30`
                : `${accentColor}1e`;

          const dashedSide = `1px dashed ${accentColor}66`;
          const accentStripe = `3px solid ${accentColor}`;

          return (
            <Fragment key={evKey}>
              <div
                data-cal-event="true"
                tabIndex={0}
                role="button"
                aria-label={`${titleText}, ${formatTime(ev.startMin)} to ${formatTime(ev.endMin)}${ev.calendarName ? `, ${ev.calendarName}` : ""}`}
                onMouseEnter={() => {
                  clearCalCloseTimer();
                  setHoveredCalKey(evKey);
                }}
                onMouseLeave={scheduleCalHoverClose}
                onFocus={() => {
                  clearCalCloseTimer();
                  setHoveredCalKey(evKey);
                  setFocusedCalKey(evKey);
                }}
                onBlur={() => {
                  setFocusedCalKey((prev) => (prev === evKey ? null : prev));
                  scheduleCalHoverClose();
                }}
                onPointerDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation();
                  clearCalCloseTimer();
                  setPinnedCalKey((prev) => (prev === evKey ? null : evKey));
                }}
                onDoubleClick={(e) => {
                  e.stopPropagation();
                  if (hasLink) openMeetingLink(ev.meetingLink);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    e.stopPropagation();
                    setPinnedCalKey((prev) => (prev === evKey ? null : evKey));
                  } else if (e.key === "Escape") {
                    closeCalPopover();
                  }
                }}
                style={{
                  position: "absolute",
                  ...(isVertical
                    ? { top: `${posPct}%`, height: `${sizePct}%`, left: "4px", right: "4px" }
                    : { left: `${posPct}%`, width: `${sizePct}%`, top: "4px", bottom: "4px" }),
                  ...calLane,
                  background: baseBg,
                  borderTop: isVertical ? accentStripe : dashedSide,
                  borderLeft: isVertical ? dashedSide : accentStripe,
                  borderRight: dashedSide,
                  borderBottom: dashedSide,
                  borderRadius: "6px",
                  display: "flex",
                  flexDirection: "column",
                  alignItems: isUltraNarrow ? "center" : "flex-start",
                  justifyContent: "center",
                  padding: isUltraNarrow
                    ? "4px 1px"
                    : compact
                      ? "2px 5px"
                      : isMediumWide
                        ? "5px 8px 5px 7px"
                        : "4px 5px 4px 6px",
                  zIndex: isActiveCal ? 12 : 1,
                  cursor: "pointer",
                  overflow: "hidden",
                  boxSizing: "border-box",
                  outline: "none",
                  boxShadow: focusedCalKey === evKey ? `0 0 0 2px ${accentColor}` : "none",
                  transition: "background 0.15s ease, box-shadow 0.15s ease",
                }}
              >
                <span
                  style={
                    isUltraNarrow
                      ? {
                          fontSize: "9.5px",
                          fontFamily: "'Outfit', sans-serif",
                          fontWeight: 500,
                          color: t.blockLabelText,
                          writingMode: "vertical-rl",
                          textOrientation: "mixed",
                          whiteSpace: "nowrap",
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                          maxHeight: "100%",
                          lineHeight: 1.1,
                        }
                      : {
                          fontSize: compact ? "10px" : isMediumWide ? "11.5px" : "10px",
                          fontFamily: "'Outfit', sans-serif",
                          fontWeight: 500,
                          color: t.blockLabelText,
                          lineHeight: 1.18,
                          display: "-webkit-box",
                          WebkitLineClamp: compact ? 2 : isMediumWide ? 2 : 3,
                          WebkitBoxOrient: "vertical",
                          overflow: "hidden",
                          wordBreak: "break-word",
                          paddingRight: showVideoBadge ? "13px" : 0,
                          maxWidth: "100%",
                        }
                  }
                >
                  {titleText}
                </span>
                {showTimeRange && (
                  <span
                    style={{
                      marginTop: "2px",
                      fontSize: "9px",
                      fontFamily: "'DM Sans', sans-serif",
                      color: t.timeRangeText,
                      whiteSpace: "nowrap",
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                      maxWidth: "100%",
                    }}
                  >
                    {formatTime(ev.startMin)} – {formatTime(ev.endMin)}
                  </span>
                )}
                {showVideoBadge && (
                  <span
                    title="Join meeting"
                    onClick={(e) => {
                      e.stopPropagation();
                      openMeetingLink(ev.meetingLink);
                    }}
                    style={{
                      position: "absolute",
                      top: "4px",
                      right: "4px",
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "center",
                      color: accentColor,
                      opacity: 0.9,
                    }}
                  >
                    <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2">
                      <polygon points="23 7 16 12 23 17 23 7" />
                      <rect x="1" y="5" width="15" height="14" rx="2" ry="2" />
                    </svg>
                  </span>
                )}
              </div>
              {isActiveCal && (
                <CalendarEventPopover
                  event={ev}
                  hoursStart={hoursStart}
                  hoursEnd={hoursEnd}
                  isVertical={isVertical}
                  compact={compact}
                  theme={theme}
                  t={t}
                  onOpenMeetingLink={openMeetingLink}
                  onMouseEnter={clearCalCloseTimer}
                  onMouseLeave={scheduleCalHoverClose}
                  onFocus={clearCalCloseTimer}
                  onBlur={scheduleCalHoverClose}
                  onClose={closeCalPopover}
                />
              )}
            </Fragment>
          );
        })}

        {/* Meridian time blocks */}
        {visibleBlocks.map((block) => {
          const clampedStart = Math.max(rangeStartMin, block.startMin);
          const clampedEnd = Math.min(rangeEndMin, block.endMin);
          const posPct = ((clampedStart - rangeStartMin) / totalMins) * 100;
          const sizePct = ((clampedEnd - clampedStart) / totalMins) * 100;
          const blockTag = block.tagId ? tags.find((tg) => tg.id === block.tagId) : null;
          const effectiveColorIndex = blockTag ? blockTag.colorIndex : block.colorIndex;
          const color = activeColors[effectiveColorIndex % activeColors.length] || activeColors[0];
          const blockBg = t.isInk
            ? stableHashInt(block.id) % 2 === 0
              ? t.inkBlockA
              : t.inkBlockB
            : theme === "light"
              ? color.lightBg
              : color.bg;
          const isEditing = editingBlockId === block.id;
          const pixelWidth = (sizePct / 100) * timelineWidth;
          const isNarrow = pixelWidth < 80;
          const shouldRotateText = !compact && isNarrow && block.title.length > 5;
          const blockLane = getLaneStyle(laneLayout, `block_${block.id}`, isVertical);

          return (
            <div
              key={block.id}
              {...blockAttr}
              onPointerDown={(e) => {
                if (!isLocked && !e.target.closest?.("[data-resize]") && !e.target.closest?.("input") && !e.target.closest?.("[data-hover-show]")) {
                  e.stopPropagation();
                  startReorder(e, block.id);
                }
              }}
              onDoubleClick={(e) => {
                if (!isLocked) {
                  e.stopPropagation();
                  setEditingBlockId(block.id);
                }
              }}
              style={{
                position: "absolute",
                ...(isVertical
                  ? {
                      top: `${posPct}%`,
                      height: `${sizePct}%`,
                      left: isLocked ? "4px" : "6px",
                      right: isLocked ? "4px" : "6px",
                    }
                  : {
                      left: `${posPct}%`,
                      width: `${sizePct}%`,
                      top: isLocked ? "4px" : compact ? "5px" : "6px",
                      bottom: isLocked ? "4px" : compact ? "5px" : "6px",
                    }),
                ...blockLane,
                background: isLocked
                  ? t.isInk || theme === "dark"
                    ? blockBg
                    : `linear-gradient(135deg, ${blockBg}dd, ${blockBg}aa)`
                  : `${blockBg}cc`,
                borderRadius: isLocked ? "10px" : compact ? "7px" : "6px",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                cursor: isLocked ? "default" : "grab",
                transition: isDragging ? "none" : "all 0.3s ease",
                boxShadow: isLocked
                  ? t.isInk || theme === "dark"
                    ? "none"
                    : `0 2px 12px ${blockBg}33, inset 0 1px 0 ${t.blockInsetHighlight}`
                  : theme === "dark"
                    ? "none"
                    : t.blockEditShadow,
                zIndex: activeGesture?.blockId === block.id ? 20 : isEditing ? 15 : 2,
                overflow: isEditing ? "visible" : "hidden",
                touchAction: isLocked ? "auto" : "none",
              }}
            >
              {/* Resize handles */}
              {!isLocked && !isEditing && (
                <>
                  <div
                    data-resize="left"
                    onPointerDown={(e) => startResize(e, block.id, "left")}
                    style={{
                      position: "absolute",
                      ...(isVertical
                        ? { top: 0, left: 0, right: 0, height: "10px", cursor: "ns-resize" }
                        : { left: 0, top: 0, bottom: 0, width: "10px", cursor: "ew-resize" }),
                      background: "transparent",
                      zIndex: 6,
                    }}
                  >
                    <div
                      style={{
                        position: "absolute",
                        ...(isVertical
                          ? { top: "2px", left: "50%", transform: "translateX(-50%)", height: "3px", width: "20px" }
                          : { left: "2px", top: "50%", transform: "translateY(-50%)", width: "3px", height: "20px" }),
                        borderRadius: "2px",
                        background: t.handleColor,
                      }}
                    />
                  </div>
                  <div
                    data-resize="right"
                    onPointerDown={(e) => startResize(e, block.id, "right")}
                    style={{
                      position: "absolute",
                      ...(isVertical
                        ? { bottom: 0, left: 0, right: 0, height: "10px", cursor: "ns-resize" }
                        : { right: 0, top: 0, bottom: 0, width: "10px", cursor: "ew-resize" }),
                      background: "transparent",
                      zIndex: 6,
                    }}
                  >
                    <div
                      style={{
                        position: "absolute",
                        ...(isVertical
                          ? { bottom: "2px", left: "50%", transform: "translateX(-50%)", height: "3px", width: "20px" }
                          : { right: "2px", top: "50%", transform: "translateY(-50%)", width: "3px", height: "20px" }),
                        borderRadius: "2px",
                        background: t.handleColor,
                      }}
                    />
                  </div>
                </>
              )}

              {/* Delete button */}
              {!isLocked && !isEditing && (
                <div
                  data-hover-show="true"
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    deleteBlock(block.id);
                  }}
                  style={{
                    position: "absolute",
                    top: "3px",
                    right: "3px",
                    width: compact ? "14px" : "16px",
                    height: compact ? "14px" : "16px",
                    borderRadius: "50%",
                    background: t.deleteBtnBg,
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    cursor: "pointer",
                    fontSize: compact ? "9px" : "10px",
                    color: t.deleteX,
                    opacity: 0,
                    zIndex: 4,
                    transition: "opacity 0.15s ease",
                  }}
                >
                  ×
                </div>
              )}

              {/* Title / inline input */}
              {isEditing ? (
                <input
                  ref={setInputEl}
                  value={block.title}
                  placeholder="New Block"
                  onChange={(e) => updateBlockTitle(block.id, e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      commitBlockTitle(block.id);
                    } else if (e.key === "Escape") {
                      e.preventDefault();
                      if (!block.title.trim()) deleteBlock(block.id);
                      else commitBlockTitle(block.id);
                    }
                  }}
                  onBlur={(e) => {
                    if (
                      e.relatedTarget?.closest?.("[data-block]") ||
                      e.relatedTarget?.closest?.("[data-drawer-block]") ||
                      e.relatedTarget?.closest?.("[data-tag-popover]")
                    ) {
                      return;
                    }
                    setTimeout(() => commitBlockTitle(block.id), 0);
                  }}
                  onPointerDown={(e) => e.stopPropagation()}
                  onMouseDown={(e) => e.stopPropagation()}
                  onClick={(e) => e.stopPropagation()}
                  style={{
                    position: compact ? "relative" : "absolute",
                    ...(compact ? {} : { top: 0, bottom: 0, left: "50%", transform: "translateX(-50%)", minWidth: isNarrow ? "160px" : "100%" }),
                    width: "100%",
                    background: "transparent",
                    border: "none",
                    outline: "none",
                    borderRadius: "6px",
                    color: t.inputText,
                    fontSize: compact ? (sizePct < 6 ? "8.5px" : "10.5px") : isNarrow ? "10px" : "13px",
                    fontFamily: "'Outfit', sans-serif",
                    fontWeight: 500,
                    textAlign: "center",
                    caretColor: t.caretColor,
                    zIndex: 5,
                    padding: "0 4px",
                  }}
                />
              ) : (
                <div
                  style={{
                    display: "flex",
                    flexDirection: "column",
                    alignItems: "center",
                    gap: "1px",
                    pointerEvents: "none",
                    overflow: "hidden",
                    maxWidth: "100%",
                  }}
                >
                  <span
                    style={{
                      color: t.blockLabelText,
                      fontSize: compact
                        ? sizePct < 6
                          ? "8.5px"
                          : "10.5px"
                        : isNarrow
                          ? "9px"
                          : isLocked
                            ? "14px"
                            : "12px",
                      fontFamily: "'Outfit', sans-serif",
                      fontWeight: isLocked ? 400 : 500,
                      letterSpacing: isLocked && !compact ? "0.3px" : "0",
                      whiteSpace: compact ? "nowrap" : "normal",
                      wordBreak: "break-word",
                      textOverflow: "ellipsis",
                      lineHeight: "1.2",
                      overflow: "hidden",
                      padding: compact ? "0 4px" : "0 8px",
                      maxWidth: "100%",
                      textAlign: "center",
                      transition: "all 0.3s ease",
                      writingMode: !isVertical && shouldRotateText ? "vertical-rl" : "horizontal-tb",
                    }}
                  >
                    {block.title || "Untitled"}
                  </span>
                  {blockTag && !isNarrow && (!compact || sizePct >= 8) && (
                    <span
                      style={{
                        fontSize: compact ? "8px" : "9px",
                        fontFamily: "'DM Sans', sans-serif",
                        color: t.timeRangeText,
                        whiteSpace: "nowrap",
                        writingMode: !isVertical && shouldRotateText ? "vertical-rl" : "horizontal-tb",
                      }}
                    >
                      {blockTag.name}
                    </span>
                  )}
                </div>
              )}

              {/* Time range label (edit mode) */}
              {!isLocked && !isEditing && (!isNarrow || (compact && sizePct >= 5)) && (
                <div
                  style={{
                    position: "absolute",
                    bottom: compact ? "2px" : "4px",
                    left: "50%",
                    transform: "translateX(-50%)",
                    fontSize: compact ? "7.5px" : "9px",
                    fontFamily: "'DM Sans', sans-serif",
                    color: t.timeRangeText,
                    whiteSpace: "nowrap",
                    opacity: compact ? 0.7 : 1,
                    pointerEvents: "none",
                  }}
                >
                  {formatTime(block.startMin)} – {formatTime(block.endMin)}
                </div>
              )}

              {/* Tag dot trigger */}
              {!isLocked && tags.length > 0 && (
                <div
                  data-hover-show="true"
                  data-keep-visible={isEditing || tagPopoverBlockId === block.id ? "true" : "false"}
                  className="tag-dot-trigger"
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    e.preventDefault();
                  }}
                  onMouseDown={(e) => {
                    e.stopPropagation();
                    e.preventDefault();
                  }}
                  onClick={(e) => {
                    e.stopPropagation();
                    setTagPopoverBlockId((prev) => (prev === block.id ? null : block.id));
                  }}
                  style={{
                    position: "absolute",
                    ...(isVertical ? { bottom: "10px", right: "4px" } : { bottom: compact ? "2px" : "4px", right: compact ? "2px" : "4px" }),
                    width: compact ? "13px" : "16px",
                    height: compact ? "13px" : "16px",
                    borderRadius: "50%",
                    background: blockTag ? (theme === "light" ? color.lightBg : color.bg) : t.handleColor,
                    border:
                      tagPopoverBlockId === block.id
                        ? `2px solid ${t.blockLabelText}`
                        : `1.5px solid ${t.handleColor}`,
                    cursor: "pointer",
                    opacity: isEditing || tagPopoverBlockId === block.id ? 1 : 0,
                    transition: "opacity 0.15s ease",
                    zIndex: 7,
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    fontSize: compact ? "8px" : "10px",
                    color: t.blockLabelText,
                    lineHeight: 1,
                  }}
                >
                  #
                </div>
              )}
            </div>
          );
        })}

        {/* Shared tag popover rendered at timeline level */}
        {activePopoverBlock && !isLocked && (
          <TagPopover
            block={activePopoverBlock}
            tags={tags}
            activeColors={activeColors}
            theme={theme}
            t={t}
            hoursStart={hoursStart}
            hoursEnd={hoursEnd}
            isVertical={isVertical}
            onAssignTag={assignBlockTag}
          />
        )}

        {/* Current time marker (isolated component so 30s tick never re-renders parent) */}
        {isToday && (
          <CurrentTimeMarker hoursStart={hoursStart} hoursEnd={hoursEnd} isLocked={isLocked} isVertical={isVertical} t={t} />
        )}

        {/* Optional empty state hint (used by drawer) */}
        {emptyHint && visibleBlocks.length === 0 && visibleCalEvents.length === 0 && (
          <div
            style={{
              position: "absolute",
              inset: 0,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              pointerEvents: "none",
            }}
          >
            <span style={{ fontSize: 11, color: t.quoteMuted, opacity: isLocked ? 0.4 : 0.6 }}>{emptyHint}</span>
          </div>
        )}
      </div>
    </div>
  );
}
