import { isSafeHttpUrl } from "../utils/sanitize";
import { formatTime } from "../utils/time";

function formatDuration(mins) {
  const safe = Math.max(0, Math.round(mins));
  const h = Math.floor(safe / 60);
  const m = safe % 60;
  if (h === 0) return `${m}m`;
  if (m === 0) return `${h}h`;
  return `${h}h ${m}m`;
}

export default function CalendarEventPopover({
  event,
  hoursStart,
  hoursEnd,
  isVertical = false,
  compact = false,
  theme,
  t,
  onOpenMeetingLink,
  onMouseEnter,
  onMouseLeave,
  onFocus,
  onBlur,
  onClose,
}) {
  if (!event) return null;

  const rangeStartMin = hoursStart * 60;
  const rangeEndMin = hoursEnd * 60;
  const totalMins = Math.max(1, rangeEndMin - rangeStartMin);
  const clampedStart = Math.max(rangeStartMin, event.startMin);
  const clampedEnd = Math.min(rangeEndMin, event.endMin);
  const startPct = ((clampedStart - rangeStartMin) / totalMins) * 100;
  const sizePct = Math.max(0, ((clampedEnd - clampedStart) / totalMins) * 100);
  const endPct = Math.min(100, startPct + sizePct);
  const centerPct = startPct + sizePct / 2;

  const isLight = theme === "light";
  const accentColor = t.isInk ? "#555555" : event.calendarColor || "#7A9BBF";
  const hasLink = isSafeHttpUrl(event.meetingLink);
  const durationLabel = formatDuration(event.endMin - event.startMin);
  const showAccountEmail =
    event.accountEmail &&
    event.calendarName &&
    event.accountEmail.toLowerCase() !== event.calendarName.toLowerCase();
  const secondaryTextColor = isLight || t.isInk ? t.timeRangeText : "rgba(255,255,255,0.68)";

  let positionStyle;
  if (isVertical) {
    // Flip above whenever the event ends in the lower half so tall popovers
    // never clip past the vertical timeline container's bottom edge.
    const placeAbove = endPct > 55;
    if (placeAbove && startPct >= 30) {
      positionStyle = { bottom: `calc(${100 - startPct}% + 6px)`, left: "8px", right: "8px" };
    } else if (placeAbove) {
      positionStyle = { top: "8px", left: "8px", right: "8px" };
    } else {
      positionStyle = { top: `calc(${Math.min(55, endPct)}% + 6px)`, left: "8px", right: "8px" };
    }
  } else if (centerPct < 22) {
    positionStyle = { top: "calc(100% + 8px)", left: "0px" };
  } else if (centerPct > 78) {
    positionStyle = { top: "calc(100% + 8px)", right: "0px" };
  } else {
    positionStyle = { top: "calc(100% + 8px)", left: `${centerPct}%`, transform: "translateX(-50%)" };
  }

  return (
    <div
      data-cal-popover="true"
      role="dialog"
      aria-label={event.title}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
      onFocus={onFocus}
      onBlur={onBlur}
      onPointerDown={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      style={{
        position: "absolute",
        ...positionStyle,
        minWidth: isVertical ? undefined : compact ? "185px" : "220px",
        maxWidth: isVertical ? undefined : compact ? "min(250px, calc(100vw - 48px))" : "min(290px, calc(100vw - 32px))",
        background: isLight
          ? "rgba(246,240,233,0.98)"
          : t.isInk
            ? "rgba(250,250,250,0.98)"
            : "rgba(26,26,32,0.97)",
        backdropFilter: "blur(12px)",
        border: isLight || t.isInk ? "1px solid rgba(0,0,0,0.12)" : "1px solid rgba(255,255,255,0.14)",
        borderRadius: "10px",
        boxShadow: isLight || t.isInk ? "0 8px 24px rgba(0,0,0,0.14)" : "0 10px 28px rgba(0,0,0,0.5)",
        padding: "10px 12px",
        zIndex: 30,
        display: "flex",
        flexDirection: "column",
        gap: "6px",
        textAlign: "left",
      }}
    >
      {/* Calendar source header */}
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px" }}>
        <div style={{ display: "flex", alignItems: "center", gap: "6px", minWidth: 0 }}>
          <span
            style={{
              width: "8px",
              height: "8px",
              borderRadius: "50%",
              background: accentColor,
              flexShrink: 0,
            }}
          />
          <span
            style={{
              fontSize: "10.5px",
              fontFamily: "'DM Sans', sans-serif",
              color: secondaryTextColor,
              whiteSpace: "nowrap",
              overflow: "hidden",
              textOverflow: "ellipsis",
            }}
          >
            {event.calendarName || "Google Calendar"}
          </span>
        </div>
        <span
          style={{
            fontSize: "9.5px",
            fontFamily: "'DM Sans', sans-serif",
            color: secondaryTextColor,
            flexShrink: 0,
            padding: "1px 5px",
            borderRadius: "4px",
            background: isLight || t.isInk ? "rgba(0,0,0,0.06)" : "rgba(255,255,255,0.09)",
          }}
        >
          Google
        </span>
      </div>

      {/* Full event title */}
      <div
        style={{
          fontSize: "13px",
          fontFamily: "'Outfit', sans-serif",
          fontWeight: 500,
          color: t.blockLabelText,
          lineHeight: 1.3,
          wordBreak: "break-word",
        }}
      >
        {event.title || "(No title)"}
      </div>

      {/* Exact time & duration */}
      <div
        style={{
          fontSize: "11px",
          fontFamily: "'DM Sans', sans-serif",
          color: secondaryTextColor,
        }}
      >
        {formatTime(event.startMin)} – {formatTime(event.endMin)} · {durationLabel}
      </div>

      {showAccountEmail && (
        <div
          style={{
            fontSize: "10.5px",
            fontFamily: "'DM Sans', sans-serif",
            color: secondaryTextColor,
            whiteSpace: "nowrap",
            overflow: "hidden",
            textOverflow: "ellipsis",
          }}
        >
          {event.accountEmail}
        </div>
      )}

      {/* Join meeting CTA */}
      {hasLink && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onOpenMeetingLink(event.meetingLink);
            onClose?.();
          }}
          style={{
            marginTop: "2px",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            gap: "6px",
            width: "100%",
            padding: "6px 10px",
            borderRadius: "6px",
            border: `1px solid ${accentColor}66`,
            background: t.isInk ? "rgba(0,0,0,0.06)" : `${accentColor}26`,
            color: t.blockLabelText,
            fontSize: "11.5px",
            fontFamily: "'DM Sans', sans-serif",
            fontWeight: 500,
            cursor: "pointer",
          }}
        >
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <polygon points="23 7 16 12 23 17 23 7" />
            <rect x="1" y="5" width="15" height="14" rx="2" ry="2" />
          </svg>
          Join meeting
        </button>
      )}
    </div>
  );
}
