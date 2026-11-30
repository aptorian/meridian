import { useState, useEffect, useRef, useCallback } from "react";
import { SLOT_MINUTES } from "../constants/storage";
import { blocksOverlap, findEmptyRange, generateBlockId, getNextColor } from "../utils/time";

/**
 * Shared block-editing hook used by BOTH the main timeline and the Upcoming Drawer.
 * - Uses Pointer events (works identically on mouse and touchscreens).
 * - Uses Math.floor for slot click/hover hit-testing (fixes grid-line click offset).
 * - Commits persisted changes (`onCommitBlocks`) only on gesture end, title commit,
 *   delete, or tag change — preventing localStorage/cloud thrashing during drag frames.
 */
export function useBlockEditing({
  blocks,
  setBlocks,
  onCommitChange,
  hoursStart,
  hoursEnd,
  isLocked,
  isVertical = false,
  tags = [],
  lastUsedTagRef,
  blockSelector = "[data-block]",
}) {
  const [editingBlockId, setEditingBlockId] = useState(null);
  const [hoveredMin, setHoveredMin] = useState(null);
  const [tagPopoverBlockId, setTagPopoverBlockId] = useState(null);
  const [activeGesture, setActiveGesture] = useState(null); // { type: "resize"|"reorder", blockId, ... }

  const timelineRef = useRef(null);
  const inputRef = useRef(null);
  const lastGestureEndRef = useRef(0);
  const gestureChangedRef = useRef(false);
  const latestBlocksRef = useRef(blocks);
  const latestOnCommitRef = useRef(onCommitChange);
  useEffect(() => {
    latestBlocksRef.current = blocks;
  }, [blocks]);
  useEffect(() => {
    latestOnCommitRef.current = onCommitChange;
  }, [onCommitChange]);

  const rangeStartMin = hoursStart * 60;
  const rangeEndMin = hoursEnd * 60;
  const totalSlots = (rangeEndMin - rangeStartMin) / SLOT_MINUTES;

  const getMinFromPointer = useCallback(
    (clientX, clientY, mode = "floor") => {
      const el = timelineRef.current;
      if (!el) return rangeStartMin;
      const rect = el.getBoundingClientRect();
      const ratio = isVertical
        ? (clientY - rect.top) / Math.max(1, rect.height)
        : (clientX - rect.left) / Math.max(1, rect.width);
      const rawSlot = ratio * totalSlots;
      const snappedSlot = mode === "round" ? Math.round(rawSlot) : Math.floor(rawSlot);
      const clampedSlot = Math.max(0, Math.min(totalSlots - 1, snappedSlot));
      return rangeStartMin + clampedSlot * SLOT_MINUTES;
    },
    [isVertical, rangeStartMin, totalSlots]
  );

  // Focus title input when entering edit mode
  useEffect(() => {
    if (editingBlockId && inputRef.current) {
      inputRef.current.focus();
    }
  }, [editingBlockId]);

  // Close tag popover on click outside or lock
  useEffect(() => {
    if (!tagPopoverBlockId) return;
    function onDown(e) {
      if (e.target.closest?.("[data-tag-popover]") || e.target.closest?.(".tag-dot-trigger")) return;
      setTagPopoverBlockId(null);
    }
    window.addEventListener("pointerdown", onDown);
    return () => window.removeEventListener("pointerdown", onDown);
  }, [tagPopoverBlockId]);

  const effectiveTagPopoverBlockId = isLocked ? null : tagPopoverBlockId;
  const effectiveEditingBlockId = isLocked ? null : editingBlockId;
  const effectiveHoveredMin = isLocked || activeGesture ? null : hoveredMin;

  // Handle pointer move/up/cancel for active resize or reorder gesture
  useEffect(() => {
    if (!activeGesture) return;

    function onPointerMove(e) {
      const pointerMin = getMinFromPointer(e.clientX, e.clientY, "floor");
      setBlocks((prev) => {
        const target = prev.find((b) => b.id === activeGesture.blockId);
        if (!target) return prev;

        let nextStart = target.startMin;
        let nextEnd = target.endMin;

        if (activeGesture.type === "resize") {
          const adjustedMin = pointerMin - activeGesture.offsetMin;
          if (activeGesture.edge === "left") {
            const candidate = Math.max(rangeStartMin, Math.min(adjustedMin, target.endMin - SLOT_MINUTES));
            if (candidate !== target.startMin && !blocksOverlap(prev, candidate, target.endMin, target.id)) {
              nextStart = candidate;
            }
          } else {
            const candidate = Math.min(rangeEndMin, Math.max(adjustedMin + SLOT_MINUTES, target.startMin + SLOT_MINUTES));
            if (candidate !== target.endMin && !blocksOverlap(prev, target.startMin, candidate, target.id)) {
              nextEnd = candidate;
            }
          }
        } else if (activeGesture.type === "reorder") {
          const duration = target.endMin - target.startMin;
          let candidate = pointerMin - activeGesture.offsetMin;
          candidate = Math.max(rangeStartMin, Math.min(rangeEndMin - duration, candidate));
          if (candidate !== target.startMin && !blocksOverlap(prev, candidate, candidate + duration, target.id)) {
            nextStart = candidate;
            nextEnd = candidate + duration;
          }
        }

        if (nextStart === target.startMin && nextEnd === target.endMin) {
          return prev;
        }
        gestureChangedRef.current = true;
        const now = Date.now();
        return prev.map((b) =>
          b.id === target.id ? { ...b, startMin: nextStart, endMin: nextEnd, updatedAt: now } : b
        );
      });
    }

    function onPointerUp() {
      lastGestureEndRef.current = performance.now();
      const gestureBlockId = activeGesture.blockId;
      const didChange = gestureChangedRef.current;
      gestureChangedRef.current = false;
      setActiveGesture(null);
      if (didChange && latestOnCommitRef.current) {
        const updatedBlock = latestBlocksRef.current.find((b) => b.id === gestureBlockId);
        latestOnCommitRef.current(latestBlocksRef.current, { type: "upsert", block: updatedBlock });
      }
    }

    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("pointercancel", onPointerUp);
    return () => {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointercancel", onPointerUp);
    };
  }, [activeGesture, getMinFromPointer, rangeEndMin, rangeStartMin, setBlocks]);

  const handleTimelineClick = useCallback(
    (e) => {
      if (isLocked || activeGesture) return;
      if (performance.now() - lastGestureEndRef.current < 200) return;
      if (e.target.closest?.(blockSelector) || e.target.closest?.("[data-cal-event]")) return;

      const clickMin = getMinFromPointer(e.clientX, e.clientY, "floor");
      const empty = findEmptyRange(latestBlocksRef.current, clickMin, rangeStartMin, rangeEndMin);
      if (!empty) return;

      const id = generateBlockId();
      const defaultTagId =
        lastUsedTagRef?.current && tags.some((tg) => tg.id === lastUsedTagRef.current)
          ? lastUsedTagRef.current
          : tags.length > 0
            ? tags[0].id
            : null;
      const tagColor = defaultTagId ? tags.find((tg) => tg.id === defaultTagId)?.colorIndex : undefined;

      const newBlock = {
        id,
        title: "",
        startMin: empty.startMin,
        endMin: empty.endMin,
        colorIndex: tagColor != null ? tagColor : getNextColor(latestBlocksRef.current),
        tagId: defaultTagId,
        googleEventId: null,
        googleCalendarId: null,
        googleAccountId: null,
        googleEtag: null,
        updatedAt: Date.now(),
      };
      setBlocks((prev) => [...prev, newBlock]);
      setEditingBlockId(id);
    },
    [activeGesture, blockSelector, getMinFromPointer, isLocked, lastUsedTagRef, rangeEndMin, rangeStartMin, setBlocks, tags]
  );

  const handleTimelinePointerMove = useCallback(
    (e) => {
      if (isLocked || activeGesture) return;
      if (e.target.closest?.(blockSelector) || e.target.closest?.("[data-cal-event]")) {
        setHoveredMin(null);
        return;
      }
      const pointerMin = getMinFromPointer(e.clientX, e.clientY, "floor");
      const occupied = blocksOverlap(latestBlocksRef.current, pointerMin, pointerMin + SLOT_MINUTES);
      setHoveredMin(occupied ? null : pointerMin);
    },
    [activeGesture, blockSelector, getMinFromPointer, isLocked]
  );

  const handleTimelinePointerLeave = useCallback(() => {
    setHoveredMin(null);
  }, []);

  const startResize = useCallback(
    (e, blockId, edge) => {
      if (isLocked) return;
      e.stopPropagation();
      e.preventDefault();
      const block = latestBlocksRef.current.find((b) => b.id === blockId);
      if (!block) return;
      const pointerMin = getMinFromPointer(e.clientX, e.clientY, "floor");
      const offsetMin = edge === "right" ? pointerMin - (block.endMin - SLOT_MINUTES) : pointerMin - block.startMin;
      gestureChangedRef.current = false;
      setActiveGesture({ type: "resize", blockId, edge, offsetMin });
    },
    [getMinFromPointer, isLocked]
  );

  const startReorder = useCallback(
    (e, blockId) => {
      if (isLocked) return;
      if (e.button != null && e.button !== 0) return;
      e.preventDefault();
      const block = latestBlocksRef.current.find((b) => b.id === blockId);
      if (!block) return;
      const pointerMin = getMinFromPointer(e.clientX, e.clientY, "floor");
      gestureChangedRef.current = false;
      setActiveGesture({ type: "reorder", blockId, offsetMin: pointerMin - block.startMin });
    },
    [getMinFromPointer, isLocked]
  );

  const deleteBlock = useCallback(
    (id) => {
      const removed = latestBlocksRef.current.find((b) => b.id === id);
      const next = latestBlocksRef.current.filter((b) => b.id !== id);
      setBlocks(next);
      setEditingBlockId((cur) => (cur === id ? null : cur));
      setTagPopoverBlockId((cur) => (cur === id ? null : cur));
      if (removed && onCommitChange) {
        onCommitChange(next, { type: "delete", block: removed });
      }
    },
    [onCommitChange, setBlocks]
  );

  const updateBlockTitle = useCallback(
    (id, title) => {
      setBlocks((prev) =>
        prev.map((b) => (b.id === id ? { ...b, title, updatedAt: Date.now() } : b))
      );
    },
    [setBlocks]
  );

  const commitBlockTitle = useCallback(
    (id) => {
      const block = latestBlocksRef.current.find((b) => b.id === id);
      if (!block) {
        setEditingBlockId((cur) => (cur === id ? null : cur));
        return;
      }
      const trimmed = block.title.trim();
      if (!trimmed) {
        deleteBlock(id);
        return;
      }
      const next = latestBlocksRef.current.map((b) =>
        b.id === id ? { ...b, title: trimmed, updatedAt: Date.now() } : b
      );
      setBlocks(next);
      setEditingBlockId((cur) => (cur === id ? null : cur));
      if (onCommitChange) {
        const committed = next.find((b) => b.id === id);
        onCommitChange(next, { type: "upsert", block: committed });
      }
    },
    [deleteBlock, onCommitChange, setBlocks]
  );

  const assignBlockTag = useCallback(
    (blockId, tagId, colorIndex) => {
      if (tagId && lastUsedTagRef) lastUsedTagRef.current = tagId;
      const next = latestBlocksRef.current.map((b) =>
        b.id === blockId
          ? {
              ...b,
              tagId,
              colorIndex: colorIndex != null ? colorIndex : b.colorIndex,
              updatedAt: Date.now(),
            }
          : b
      );
      setBlocks(next);
      setTagPopoverBlockId(null);
      if (onCommitChange) {
        const updated = next.find((b) => b.id === blockId);
        onCommitChange(next, { type: "upsert", block: updated });
      }
    },
    [lastUsedTagRef, onCommitChange, setBlocks]
  );

  const resetInteraction = useCallback(() => {
    setEditingBlockId(null);
    setHoveredMin(null);
    setTagPopoverBlockId(null);
    setActiveGesture(null);
  }, []);

  const setTimelineEl = useCallback((el) => {
    timelineRef.current = el;
  }, []);

  const setInputEl = useCallback((el) => {
    inputRef.current = el;
  }, []);

  return {
    setTimelineEl,
    setInputEl,
    editingBlockId: effectiveEditingBlockId,
    setEditingBlockId,
    hoveredMin: effectiveHoveredMin,
    tagPopoverBlockId: effectiveTagPopoverBlockId,
    setTagPopoverBlockId,
    activeGesture,
    isDragging: !!activeGesture,
    handleTimelineClick,
    handleTimelinePointerMove,
    handleTimelinePointerLeave,
    startResize,
    startReorder,
    deleteBlock,
    updateBlockTitle,
    commitBlockTitle,
    assignBlockTag,
    resetInteraction,
  };
}
