export default function TagPopover({
  block,
  tags,
  activeColors,
  theme,
  t,
  hoursStart,
  hoursEnd,
  isVertical = false,
  onAssignTag,
}) {
  if (!block || !tags || tags.length === 0) return null;

  const rangeStartMin = hoursStart * 60;
  const totalMins = Math.max(1, (hoursEnd - hoursStart) * 60);
  const startPct = Math.max(0, ((block.startMin - rangeStartMin) / totalMins) * 100);
  const sizePct = Math.max(0, ((block.endMin - block.startMin) / totalMins) * 100);
  const isLight = theme === "light";
  const anchorPct = Math.min(82, startPct + sizePct);
  const verticalPlaceAbove = startPct + sizePct > 65;

  return (
    <div
      data-tag-popover="true"
      onPointerDown={(e) => {
        e.stopPropagation();
        e.preventDefault();
      }}
      onMouseDown={(e) => {
        e.stopPropagation();
        e.preventDefault();
      }}
      onClick={(e) => e.stopPropagation()}
      style={{
        position: "absolute",
        ...(isVertical
          ? verticalPlaceAbove
            ? { bottom: `calc(${100 - startPct}% + 4px)`, right: "4px", minWidth: "124px" }
            : { top: `calc(${anchorPct}% + 4px)`, right: "4px", minWidth: "124px" }
          : { left: `calc(${anchorPct}% + 4px)`, bottom: "4px", minWidth: "124px" }),
        background: isLight
          ? "rgba(240,232,223,0.97)"
          : t.isInk
            ? "rgba(245,243,240,0.97)"
            : "rgba(30,30,34,0.97)",
        backdropFilter: "blur(12px)",
        borderRadius: "8px",
        boxShadow: isLight ? "0 4px 16px rgba(0,0,0,0.12)" : "0 4px 16px rgba(0,0,0,0.4)",
        padding: "6px",
        zIndex: 25,
        display: "flex",
        flexDirection: "column",
        gap: "2px",
      }}
    >
      {tags.map((tg) => {
        const tagColor = activeColors[tg.colorIndex % activeColors.length];
        const isSelected = block.tagId === tg.id;
        const dotColor = isLight ? tagColor.lightBg : tagColor.bg;
        return (
          <div
            key={tg.id}
            onClick={(e) => {
              e.stopPropagation();
              onAssignTag(block.id, tg.id, tg.colorIndex);
            }}
            style={{
              display: "flex",
              alignItems: "center",
              gap: "8px",
              padding: "5px 10px",
              borderRadius: "6px",
              cursor: "pointer",
              background: "transparent",
              transition: "background 0.1s ease",
            }}
            onMouseEnter={(e) => {
              e.currentTarget.style.background = isLight ? "rgba(0,0,0,0.04)" : "rgba(255,255,255,0.06)";
            }}
            onMouseLeave={(e) => {
              e.currentTarget.style.background = "transparent";
            }}
          >
            <div
              style={{
                width: "10px",
                height: "10px",
                borderRadius: "50%",
                border: `1.5px solid ${dotColor}`,
                background: isSelected ? dotColor : "transparent",
                flexShrink: 0,
                transition: "background 0.1s ease",
              }}
            />
            <span
              style={{
                fontSize: "11px",
                fontFamily: "'DM Sans', sans-serif",
                color: t.blockLabelText,
                whiteSpace: "nowrap",
              }}
            >
              {tg.name}
            </span>
          </div>
        );
      })}
      {block.tagId && (
        <div
          onClick={(e) => {
            e.stopPropagation();
            onAssignTag(block.id, null, null);
          }}
          style={{
            display: "flex",
            alignItems: "center",
            gap: "8px",
            padding: "7px 10px 5px",
            borderRadius: "6px",
            cursor: "pointer",
            borderTop: `1px solid ${t.handleColor}`,
            marginTop: "2px",
          }}
          onMouseEnter={(e) => {
            e.currentTarget.style.background = isLight ? "rgba(0,0,0,0.04)" : "rgba(255,255,255,0.06)";
          }}
          onMouseLeave={(e) => {
            e.currentTarget.style.background = "transparent";
          }}
        >
          <span
            style={{
              fontSize: "11px",
              fontFamily: "'DM Sans', sans-serif",
              color: t.quoteMuted,
              whiteSpace: "nowrap",
            }}
          >
            Remove tag
          </span>
        </div>
      )}
    </div>
  );
}
