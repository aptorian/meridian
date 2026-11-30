import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import { UPCOMING_DAYS_COUNT } from "../constants/storage";
import { useBlockEditing } from "../hooks/useBlockEditing";
import { addDays, blockDurationHours, formatTime, parseDateStr } from "../utils/time";
import Timeline from "./Timeline";

function UpcomingMiniBar({ blocks, calendarEvents = [], hoursStart, hoursEnd, activeColors, isInk, t }) {
  const rangeStartMin = hoursStart * 60;
  const totalMins = Math.max(1, (hoursEnd - hoursStart) * 60);

  return (
    <div
      style={{
        position: "relative",
        height: 20,
        borderRadius: 5,
        background: t.isInk ? "rgba(0,0,0,0.04)" : "rgba(128,128,128,0.06)",
        overflow: "hidden",
        transition: "background 0.3s ease",
      }}
    >
      {calendarEvents.map((ev, i) => {
        const start = Math.max(rangeStartMin, ev.startMin);
        const end = Math.min(hoursEnd * 60, ev.endMin);
        if (end <= start) return null;
        const left = ((start - rangeStartMin) / totalMins) * 100;
        const width = ((end - start) / totalMins) * 100;
        const color = isInk ? "#666666" : ev.calendarColor || "#7A9BBF";
        return (
          <div
            key={ev.key || ev.googleEventId || i}
            style={{
              position: "absolute",
              left: `${left}%`,
              width: `${Math.max(width, 1)}%`,
              top: 3,
              bottom: 3,
              borderRadius: 3,
              background: isInk ? "rgba(0,0,0,0.06)" : `${color}30`,
              borderTop: `1px dashed ${color}75`,
              borderRight: `1px dashed ${color}75`,
              borderBottom: `1px dashed ${color}75`,
              borderLeft: `2px solid ${color}`,
              boxSizing: "border-box",
            }}
          />
        );
      })}
      {blocks.map((b, i) => {
        const start = Math.max(rangeStartMin, b.startMin);
        const end = Math.min(hoursEnd * 60, b.endMin);
        if (end <= start) return null;
        const left = ((start - rangeStartMin) / totalMins) * 100;
        const width = ((end - start) / totalMins) * 100;
        const color = isInk
          ? i % 2 === 0
            ? t.inkBlockA || "#e0e0e0"
            : t.inkBlockB || "#d0d0d0"
          : activeColors[b.colorIndex % activeColors.length]?.bg || "#888";
        return (
          <div
            key={b.id || i}
            style={{
              position: "absolute",
              left: `${left}%`,
              width: `${Math.max(width, 1)}%`,
              top: 3,
              bottom: 3,
              borderRadius: 3,
              background: color,
              opacity: 0.8,
              transition: "background 0.3s ease",
            }}
          />
        );
      })}
    </div>
  );
}

function ExpandedDayTimeline({
  dateStr,
  blocks,
  calendarEvents,
  onSetDateBlocks,
  hoursStart,
  hoursEnd,
  isLocked,
  theme,
  t,
  activeColors,
  tags,
  lastUsedTagRef,
}) {
  const setBlocks = useCallback(
    (updater) => {
      onSetDateBlocks(dateStr, updater, false);
    },
    [dateStr, onSetDateBlocks]
  );

  const onCommitChange = useCallback(
    (nextBlocks, change) => {
      onSetDateBlocks(dateStr, nextBlocks, true, change);
    },
    [dateStr, onSetDateBlocks]
  );

  const editing = useBlockEditing({
    blocks,
    setBlocks,
    onCommitChange,
    hoursStart,
    hoursEnd,
    isLocked,
    isVertical: false,
    tags,
    lastUsedTagRef,
    blockSelector: "[data-drawer-block]",
  });

  return (
    <Timeline
      blocks={blocks}
      calendarEvents={calendarEvents}
      hoursStart={hoursStart}
      hoursEnd={hoursEnd}
      isLocked={isLocked}
      isVertical={false}
      isToday={false}
      compact={true}
      theme={theme}
      t={t}
      activeColors={activeColors}
      tags={tags}
      editing={editing}
      emptyHint={isLocked ? "No blocks planned" : "click to add a block"}
    />
  );
}

export default function UpcomingDrawer({
  open,
  onToggle,
  today,
  blocksByDate,
  calendarEventsByDate = {},
  onSetDateBlocks,
  hoursStart,
  hoursEnd,
  theme,
  t,
  activeColors,
  isLocked,
  tags,
  lastUsedTagRef,
}) {
  const [expandedIndex, setExpandedIndex] = useState(null);
  const [dragDelta, setDragDelta] = useState(0);
  const dragCleanupRef = useRef(null);

  // Close drawer on Escape
  useEffect(() => {
    if (!open) return;
    const handleKey = (e) => {
      if (e.key === "Escape") {
        onToggle(false);
        setExpandedIndex(null);
      }
    };
    document.addEventListener("keydown", handleKey);
    return () => document.removeEventListener("keydown", handleKey);
  }, [open, onToggle]);

  const wasDraggedRef = useRef(false);

  // Clean up any active drag listener on unmount
  useEffect(() => {
    return () => {
      if (dragCleanupRef.current) dragCleanupRef.current();
    };
  }, []);

  const handleDragStart = useCallback(
    (e) => {
      if (e.button != null && e.button !== 0) return;
      e.preventDefault();
      const startY = e.clientY;
      let moved = false;
      wasDraggedRef.current = false;

      const onMove = (ev) => {
        const delta = ev.clientY - startY;
        if (Math.abs(delta) > 4) moved = true;
        setDragDelta(delta);
      };
      const cleanup = () => {
        document.removeEventListener("pointermove", onMove);
        document.removeEventListener("pointerup", onEnd);
        document.removeEventListener("pointercancel", onEnd);
        dragCleanupRef.current = null;
      };
      const onEnd = (ev) => {
        const delta = ev.clientY - startY;
        if (moved) {
          wasDraggedRef.current = true;
          if (open && delta > 40) {
            onToggle(false);
            setExpandedIndex(null);
          } else if (!open && delta < -40) {
            onToggle(true);
          }
        }
        setDragDelta(0);
        cleanup();
      };

      dragCleanupRef.current = cleanup;
      document.addEventListener("pointermove", onMove);
      document.addEventListener("pointerup", onEnd);
      document.addEventListener("pointercancel", onEnd);
    },
    [open, onToggle]
  );

  const days = useMemo(() => {
    return Array.from({ length: UPCOMING_DAYS_COUNT }, (_, i) => {
      const dateStr = addDays(today, i + 1);
      const d = parseDateStr(dateStr);
      const dayBlocks = Array.isArray(blocksByDate[dateStr]) ? blocksByDate[dateStr] : [];
      const dayEvents = Array.isArray(calendarEventsByDate[dateStr]) ? calendarEventsByDate[dateStr] : [];
      const totalHrs = dayBlocks.reduce((s, b) => s + blockDurationHours(b), 0);
      return {
        dateStr,
        label: i === 0 ? "Tomorrow" : d.toLocaleDateString("en-US", { weekday: "long" }),
        detail: d.toLocaleDateString("en-US", { weekday: "long", month: "short", day: "numeric" }),
        blocks: dayBlocks,
        calendarEvents: dayEvents,
        totalHours: totalHrs,
      };
    });
  }, [today, blocksByDate, calendarEventsByDate]);

  const isLight = theme === "light";
  const handleHeight = 46;
  const bodyHeight = 400;
  const totalBlockCount = days.reduce((s, d) => s + d.blocks.length, 0);
  const totalPlannedHours = days.reduce((s, d) => s + d.totalHours, 0);
  const plannedDays = days.filter((d) => d.blocks.length > 0).length;

  const drawerBg = isLight ? "rgba(237,231,220,0.88)" : t.isInk ? "rgba(250,250,250,0.88)" : "rgba(30,30,36,0.88)";
  const handleBg = isLight ? "rgba(180,165,140,0.12)" : t.isInk ? "rgba(0,0,0,0.03)" : "rgba(255,255,255,0.04)";
  const handleBorder = isLight ? "rgba(180,165,140,0.22)" : t.isInk ? "rgba(0,0,0,0.1)" : "rgba(255,255,255,0.08)";
  const pillColor = isLight ? "rgba(150,130,105,0.25)" : t.isInk ? "rgba(0,0,0,0.2)" : "rgba(255,255,255,0.15)";
  const labelColor = isLight ? "rgba(120,100,80,0.5)" : t.isInk ? "rgba(0,0,0,0.4)" : "rgba(255,255,255,0.4)";
  const faintColor = isLight ? "rgba(120,100,80,0.3)" : t.isInk ? "rgba(0,0,0,0.3)" : "rgba(255,255,255,0.2)";
  const cardBg = isLight ? "rgba(255,255,255,0.55)" : t.isInk ? "rgba(0,0,0,0.02)" : "rgba(255,255,255,0.04)";
  const cardHoverBg = isLight ? "rgba(255,255,255,0.8)" : t.isInk ? "rgba(0,0,0,0.04)" : "rgba(255,255,255,0.07)";
  const cardBorder = isLight ? "rgba(120,100,80,0.07)" : t.isInk ? "rgba(0,0,0,0.08)" : "rgba(255,255,255,0.05)";
  const activeBorder = isLight ? "rgba(120,100,80,0.18)" : t.isInk ? "rgba(0,0,0,0.15)" : "rgba(255,255,255,0.14)";
  const activeShadow = isLight ? "0 4px 16px rgba(0,0,0,0.06)" : "0 4px 16px rgba(0,0,0,0.2)";
  const badgeBg = activeColors[4]?.bg || "#7BACA8";

  return (
    <div
      style={{
        position: "absolute",
        bottom: 0,
        left: 0,
        right: 0,
        height: bodyHeight + handleHeight,
        transform: open ? `translateY(${Math.max(0, dragDelta)}px)` : `translateY(${bodyHeight}px)`,
        transition: dragDelta !== 0 ? "none" : "transform 0.5s cubic-bezier(0.4, 0, 0.2, 1)",
        zIndex: 20,
      }}
    >
      {/* Drawer handle */}
      <div
        onPointerDown={handleDragStart}
        onClick={(e) => {
          e.stopPropagation();
          if (wasDraggedRef.current) {
            wasDraggedRef.current = false;
            return;
          }
          onToggle(!open);
          if (open) setExpandedIndex(null);
        }}
        style={{
          background: handleBg,
          backdropFilter: "blur(24px)",
          WebkitBackdropFilter: "blur(24px)",
          borderTop: `1px solid ${handleBorder}`,
          borderRadius: "14px 14px 0 0",
          padding: "8px 28px 6px",
          cursor: "ns-resize",
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          userSelect: "none",
          height: handleHeight,
          opacity: isLocked ? 0.3 : 1,
          transition: "background 0.3s ease, border-color 0.3s ease, opacity 0.4s ease",
          touchAction: "none",
        }}
      >
        <div style={{ flex: 1, display: "flex", justifyContent: "flex-start" }}>
          <div style={{ width: 28, height: 3.5, borderRadius: 2, background: pillColor }} />
        </div>
        <div
          style={{
            fontSize: 11.5,
            color: labelColor,
            fontWeight: 500,
            letterSpacing: 0.8,
            textTransform: "uppercase",
            display: "flex",
            alignItems: "center",
            gap: 8,
          }}
        >
          {!open && totalBlockCount > 0 && (
            <span
              style={{
                background: badgeBg,
                color: "rgba(255,255,255,0.9)",
                fontSize: 9,
                fontWeight: 600,
                padding: "1px 6px",
                borderRadius: 8,
                letterSpacing: 0,
                textTransform: "none",
              }}
            >
              {totalBlockCount} block{totalBlockCount !== 1 ? "s" : ""}
            </span>
          )}
        </div>
        <div style={{ flex: 1, display: "flex", justifyContent: "flex-end" }}>
          <div
            style={{
              transition: "transform 0.4s cubic-bezier(0.4, 0, 0.2, 1)",
              transform: open ? "rotate(180deg)" : "rotate(0deg)",
              color: faintColor,
              fontSize: 11,
            }}
          >
            ▲
          </div>
        </div>
      </div>

      {/* Drawer body (only render day cards when open) */}
      <div
        style={{
          background: drawerBg,
          backdropFilter: "blur(24px)",
          WebkitBackdropFilter: "blur(24px)",
          height: bodyHeight,
          overflowY: "auto",
          overflowX: "hidden",
          padding: "6px 24px 28px",
          transition: "background 0.3s ease",
        }}
      >
        {open && (
          <>
            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              {days.map((day, i) => {
                const expanded = expandedIndex === i;
                const isEmpty = day.blocks.length === 0 && day.calendarEvents.length === 0;
                const dotColor = isEmpty
                  ? faintColor
                  : day.totalHours > 6
                    ? activeColors[0]?.bg || "#8BA4B8"
                    : day.totalHours > 3
                      ? activeColors[4]?.bg || "#7BACA8"
                      : activeColors[3]?.bg || "#9DBF9E";

                return (
                  <div
                    key={day.dateStr}
                    style={{
                      background: expanded ? cardHoverBg : cardBg,
                      borderRadius: 12,
                      border: `1px solid ${expanded ? activeBorder : cardBorder}`,
                      padding: expanded ? "14px 16px 16px" : "11px 16px",
                      transition: "all 0.3s cubic-bezier(0.4, 0, 0.2, 1)",
                      boxShadow: expanded ? activeShadow : "none",
                    }}
                  >
                    {/* Header */}
                    <button
                      type="button"
                      aria-expanded={expanded}
                      onClick={(e) => {
                        e.stopPropagation();
                        setExpandedIndex((prev) => (prev === i ? null : i));
                      }}
                      style={{
                        width: "100%",
                        border: "none",
                        background: "transparent",
                        padding: 0,
                        fontFamily: "inherit",
                        textAlign: "left",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        marginBottom: expanded ? 10 : isEmpty ? 0 : 8,
                        cursor: "pointer",
                      }}
                    >
                      <span style={{ display: "flex", alignItems: "baseline", gap: 8 }}>
                        <span
                          style={{
                            display: "inline-block",
                            width: 5,
                            height: 5,
                            borderRadius: "50%",
                            background: dotColor,
                            flexShrink: 0,
                          }}
                        />
                        <span style={{ fontSize: 13, fontWeight: 600, color: t.noteText || t.inputText }}>
                          {day.label}
                        </span>
                        <span style={{ fontSize: 11, color: faintColor }}>{day.detail}</span>
                      </span>
                      <span style={{ display: "flex", alignItems: "center", gap: 8 }}>
                        <span style={{ fontSize: 10, color: faintColor, fontStyle: isEmpty ? "italic" : "normal" }}>
                          {isEmpty
                            ? "No blocks yet"
                            : [
                                day.blocks.length > 0
                                  ? `${day.blocks.length} block${day.blocks.length !== 1 ? "s" : ""} · ${day.totalHours.toFixed(1)}h`
                                  : null,
                                day.calendarEvents.length > 0
                                  ? `${day.calendarEvents.length} event${day.calendarEvents.length !== 1 ? "s" : ""}`
                                  : null,
                              ]
                                .filter(Boolean)
                                .join(" · ")}
                        </span>
                        <span
                          style={{
                            display: "inline-block",
                            transition: "transform 0.25s ease",
                            transform: expanded ? "rotate(90deg)" : "rotate(0deg)",
                            color: faintColor,
                            fontSize: 10,
                          }}
                        >
                          ›
                        </span>
                      </span>
                    </button>

                    {/* Collapsed mini bar */}
                    {!expanded && !isEmpty && (
                      <div
                        onClick={(e) => {
                          e.stopPropagation();
                          setExpandedIndex(i);
                        }}
                        style={{ cursor: "pointer" }}
                      >
                        <UpcomingMiniBar
                          blocks={day.blocks}
                          calendarEvents={day.calendarEvents}
                          hoursStart={hoursStart}
                          hoursEnd={hoursEnd}
                          activeColors={activeColors}
                          isInk={t.isInk}
                          t={t}
                        />
                      </div>
                    )}

                    {/* Expanded interactive timeline */}
                    {expanded && (
                      <div
                        onClick={(e) => e.stopPropagation()}
                        style={{ animation: "drawerCardSlideIn 0.3s cubic-bezier(0.4, 0, 0.2, 1)" }}
                      >
                        <ExpandedDayTimeline
                          dateStr={day.dateStr}
                          blocks={day.blocks}
                          calendarEvents={day.calendarEvents}
                          onSetDateBlocks={onSetDateBlocks}
                          hoursStart={hoursStart}
                          hoursEnd={hoursEnd}
                          isLocked={isLocked}
                          theme={theme}
                          t={t}
                          activeColors={activeColors}
                          tags={tags}
                          lastUsedTagRef={lastUsedTagRef}
                        />

                        {/* Summary list */}
                        {day.blocks.length > 0 && (
                          <div style={{ marginTop: 10 }}>
                            {day.blocks.map((b, bi) => {
                              const color = t.isInk
                                ? bi % 2 === 0
                                  ? t.inkBlockA || "#e0e0e0"
                                  : t.inkBlockB || "#d0d0d0"
                                : activeColors[b.colorIndex % activeColors.length]?.bg || "#888";
                              return (
                                <div
                                  key={b.id || bi}
                                  style={{
                                    display: "flex",
                                    alignItems: "center",
                                    gap: 8,
                                    padding: "6px 2px",
                                    borderBottom: bi < day.blocks.length - 1 ? `1px solid ${cardBorder}` : "none",
                                  }}
                                >
                                  <div style={{ width: 7, height: 7, borderRadius: "50%", background: color, flexShrink: 0 }} />
                                  <span style={{ fontSize: 11.5, color: t.noteText || t.inputText, flex: 1, fontWeight: 450 }}>
                                    {b.title || "Untitled"}
                                  </span>
                                  <span style={{ fontSize: 10, color: faintColor, fontVariantNumeric: "tabular-nums" }}>
                                    {formatTime(b.startMin)} – {formatTime(b.endMin)}
                                  </span>
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            {/* Bottom summary */}
            <div style={{ marginTop: 16, textAlign: "center", padding: "10px 0", borderTop: `1px solid ${cardBorder}` }}>
              <span style={{ fontSize: 10, color: faintColor, letterSpacing: 0.3 }}>
                {plannedDays} of {days.length} days planned · {totalPlannedHours.toFixed(0)}h total
              </span>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
