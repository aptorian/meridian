import { useMemo, useState } from "react";
import { QUOTE_CATEGORIES } from "../constants/quotes";

export default function QuoteBar({ selectedDate, quoteCategories, t }) {
  const [overrideState, setOverrideState] = useState({ date: selectedDate, index: null });

  const mergedQuotes = useMemo(
    () => quoteCategories.flatMap((cat) => QUOTE_CATEGORIES[cat] || []),
    [quoteCategories]
  );

  const defaultIndex = useMemo(() => {
    let hash = 0;
    for (let i = 0; i < selectedDate.length; i++) {
      hash = (hash << 5) - hash + selectedDate.charCodeAt(i);
      hash |= 0;
    }
    return Math.abs(hash) % Math.max(1, mergedQuotes.length);
  }, [selectedDate, mergedQuotes.length]);

  if (mergedQuotes.length === 0) return null;

  const activeOverride = overrideState.date === selectedDate ? overrideState.index : null;
  const quote = mergedQuotes[(activeOverride != null ? activeOverride : defaultIndex) % mergedQuotes.length];

  return (
    <div
      onClick={() => {
        if (mergedQuotes.length <= 1) return;
        const current = activeOverride != null ? activeOverride : defaultIndex;
        let next;
        do {
          next = Math.floor(Math.random() * mergedQuotes.length);
        } while (next === current);
        setOverrideState({ date: selectedDate, index: next });
      }}
      title="Click for another quote"
      style={{
        textAlign: "center",
        padding: "20px 40px 12px",
        flexShrink: 0,
        cursor: "pointer",
      }}
    >
      <div
        style={{
          fontFamily: "'DM Sans', sans-serif",
          fontStyle: "normal",
          fontSize: "13px",
          fontWeight: 300,
          color: t.quoteMuted,
          lineHeight: 1.5,
          margin: "0 auto",
          transition: "color 0.5s ease",
        }}
      >
        &ldquo;{quote.text}&rdquo;
      </div>
      <div
        style={{
          fontFamily: "'DM Sans', sans-serif",
          fontSize: "11px",
          color: t.quoteMuted,
          marginTop: "6px",
          fontWeight: 300,
          opacity: 0.7,
          transition: "color 0.5s ease",
        }}
      >
        — {quote.author}
      </div>
    </div>
  );
}
