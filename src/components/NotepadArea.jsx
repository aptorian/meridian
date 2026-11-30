import { useMemo } from "react";
import { blockDurationHours } from "../utils/time";
import NotepadColumn from "./NotepadColumn";

export default function NotepadArea({
  theme: t,
  tags,
  activeColors,
  blocks = [],
  notesByColumn,
  notesVersion,
  onSaveColumn,
  isMuted,
}) {
  const columns = useMemo(() => {
    if (tags.length === 0) return [{ key: "_general", name: "General", colorIndex: null }];
    return tags.map((tg) => ({ key: tg.id, name: tg.name, colorIndex: tg.colorIndex }));
  }, [tags]);

  const tagStats = useMemo(() => {
    const stats = {};
    blocks.forEach((b) => {
      const key = b.tagId || "_untagged";
      stats[key] = (stats[key] || 0) + blockDurationHours(b);
    });
    return stats;
  }, [blocks]);

  if (columns.length === 1 && columns[0].key === "_general") {
    return (
      <div style={{ display: "flex", flexDirection: "column", flex: 1, minHeight: 0 }}>
        <NotepadColumn
          theme={t}
          columnKey="_general"
          initialHtml={notesByColumn._general || ""}
          notesVersion={notesVersion}
          onSaveColumn={onSaveColumn}
          isMuted={isMuted}
        />
      </div>
    );
  }

  return (
    <div style={{ display: "flex", gap: "8px", flex: 1, minHeight: 0 }}>
      {columns.map((col) => {
        const colColor = col.colorIndex != null ? activeColors[col.colorIndex % activeColors.length] : null;
        return (
          <div
            key={col.key}
            style={{
              flex: 1,
              display: "flex",
              flexDirection: "column",
              minHeight: 0,
              minWidth: 0,
            }}
          >
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: "6px",
                padding: "4px 4px 6px",
                fontSize: "11px",
                fontFamily: "'DM Sans', sans-serif",
                color: t.quoteMuted,
              }}
            >
              {colColor && (
                <div
                  style={{
                    width: "8px",
                    height: "8px",
                    borderRadius: "50%",
                    background: colColor.bg,
                    flexShrink: 0,
                  }}
                />
              )}
              {col.name}
              {tagStats[col.key] > 0 && (
                <span style={{ opacity: 0.4, fontWeight: 300 }}>{tagStats[col.key].toFixed(1)}h</span>
              )}
            </div>
            <NotepadColumn
              theme={t}
              columnKey={col.key}
              initialHtml={notesByColumn[col.key] || ""}
              notesVersion={notesVersion}
              onSaveColumn={onSaveColumn}
              isMuted={isMuted}
            />
          </div>
        );
      })}
    </div>
  );
}
