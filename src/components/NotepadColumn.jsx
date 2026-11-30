import { useEffect, useMemo, useRef, useState, useCallback } from "react";
import { sanitizeNoteHtml } from "../utils/sanitize";
import { playKeySound } from "../utils/sound";

const SLASH_COMMAND_LIST = [
  { key: "1", label: "Heading 1" },
  { key: "2", label: "Heading 2" },
  { key: "3", label: "Heading 3" },
  { key: "todo", label: "Checkbox list" },
  { key: "bullet", label: "Bullet list" },
  { key: "number", label: "Numbered list" },
  { key: "quote", label: "Blockquote" },
  { key: "divider", label: "Horizontal rule" },
];

export default function NotepadColumn({
  theme: t,
  columnKey,
  initialHtml,
  notesVersion,
  onSaveColumn,
  isMuted,
}) {
  const editorRef = useRef(null);
  const saveTimerRef = useRef(null);
  const checkboxModeRef = useRef(false);
  const isDirtyRef = useRef(false);
  const hasLoadedRef = useRef(false);
  const deferredRemoteHtmlRef = useRef(null);
  const [slashMenu, setSlashMenu] = useState(null);
  const slashRangeRef = useRef(null);
  const latestOnSaveRef = useRef(onSaveColumn);
  useEffect(() => {
    latestOnSaveRef.current = onSaveColumn;
  }, [onSaveColumn]);

  const flushSave = useCallback(() => {
    if (saveTimerRef.current) {
      clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    if (!isDirtyRef.current || !editorRef.current) return;
    isDirtyRef.current = false;
    const cleanHtml = sanitizeNoteHtml(editorRef.current.innerHTML);
    latestOnSaveRef.current?.(columnKey, cleanHtml);
  }, [columnKey]);

  const scheduleSave = useCallback(() => {
    isDirtyRef.current = true;
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    saveTimerRef.current = setTimeout(() => {
      saveTimerRef.current = null;
      if (!isDirtyRef.current || !editorRef.current) return;
      isDirtyRef.current = false;
      const cleanHtml = sanitizeNoteHtml(editorRef.current.innerHTML);
      latestOnSaveRef.current?.(columnKey, cleanHtml);
    }, 500);
  }, [columnKey]);

  // Flush pending notes on unmount and page close so last keystrokes are never lost
  useEffect(() => {
    const onBeforeUnload = () => {
      if (saveTimerRef.current) flushSave();
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => {
      window.removeEventListener("beforeunload", onBeforeUnload);
      if (saveTimerRef.current) flushSave();
    };
  }, [flushSave]);

  const styleNestedLists = useCallback(() => {
    if (!editorRef.current) return;
    editorRef.current.querySelectorAll("ul").forEach((ul) => {
      if (ul.querySelector(':scope > li > input[type="checkbox"]')) {
        ul.style.listStyle = "none";
        return;
      }
      const parentUl = ul.parentElement?.closest("ul");
      if (parentUl && !parentUl.querySelector(':scope > li > input[type="checkbox"]')) {
        ul.style.listStyleType = "circle";
      }
    });
    editorRef.current.querySelectorAll("ol").forEach((ol) => {
      const parentOl = ol.parentElement?.closest("ol");
      ol.style.listStyleType = parentOl ? "lower-alpha" : "decimal";
    });
  }, []);

  const applyHtmlToEditor = useCallback(
    (rawHtml) => {
      const el = editorRef.current;
      if (!el) return;
      const clean = sanitizeNoteHtml(rawHtml || "");
      if (el.innerHTML !== clean) {
        el.innerHTML = clean;
      }
      el.querySelectorAll('input[type="checkbox"]').forEach((cb) => {
        cb.style.cursor = "pointer";
        const line = cb.parentElement;
        if (line) {
          line.style.listStyleType = "none";
          if (cb.hasAttribute("checked")) {
            cb.checked = true;
            line.style.textDecoration = "line-through";
            line.style.opacity = "0.5";
          } else {
            cb.checked = false;
            line.style.textDecoration = "none";
            line.style.opacity = "1";
          }
        }
      });
      styleNestedLists();
    },
    [styleNestedLists]
  );

  // Load sanitized content when column changes or remote cloud update arrives
  useEffect(() => {
    const el = editorRef.current;
    if (!el) return;
    if (document.activeElement === el && (isDirtyRef.current || hasLoadedRef.current)) {
      // Defer ANY remote DOM update (including empty clears) while user has focus; apply on blur if clean
      deferredRemoteHtmlRef.current = initialHtml || "";
      return;
    }
    hasLoadedRef.current = true;
    deferredRemoteHtmlRef.current = null;
    applyHtmlToEditor(initialHtml || "");
  }, [initialHtml, notesVersion, columnKey, applyHtmlToEditor]);

  const addCheckboxToLi = useCallback((li) => {
    if (li.querySelector('input[type="checkbox"]')) return;
    const cb = document.createElement("input");
    cb.type = "checkbox";
    cb.style.cssText = "margin-right:10px;cursor:pointer;vertical-align:middle;";
    li.insertBefore(cb, li.firstChild);
  }, []);

  const syncCheckboxMode = useCallback(() => {
    const sel = window.getSelection();
    if (!sel?.anchorNode || !editorRef.current?.contains(sel.anchorNode)) {
      checkboxModeRef.current = false;
      return;
    }
    const li =
      sel.anchorNode.nodeType === 3
        ? sel.anchorNode.parentElement?.closest("li")
        : sel.anchorNode.closest?.("li");
    checkboxModeRef.current = li ? !!li.querySelector('input[type="checkbox"]') : false;
  }, []);

  const toggleCheckboxList = useCallback(() => {
    const sel = window.getSelection();
    if (!sel?.anchorNode) return;
    const li =
      sel.anchorNode.nodeType === 3
        ? sel.anchorNode.parentElement?.closest("li")
        : sel.anchorNode.closest?.("li");

    if (li && li.querySelector('input[type="checkbox"]')) {
      const ul = li.closest("ul");
      if (ul) {
        ul.querySelectorAll('input[type="checkbox"]').forEach((cb) => cb.remove());
        ul.style.listStyle = "disc";
        ul.style.paddingLeft = "24px";
        ul.querySelectorAll("li").forEach((item) => {
          item.style.textDecoration = "none";
          item.style.opacity = "1";
        });
      }
      checkboxModeRef.current = false;
    } else if (li && li.closest("ul")) {
      const ul = li.closest("ul");
      ul.querySelectorAll("li").forEach((item) => {
        addCheckboxToLi(item);
        item.style.listStyleType = "none";
      });
      ul.style.listStyle = "none";
      ul.style.paddingLeft = "20px";
      checkboxModeRef.current = true;
    } else {
      document.execCommand("insertUnorderedList");
      requestAnimationFrame(() => {
        const sel2 = window.getSelection();
        if (!sel2?.anchorNode) return;
        const newLi =
          sel2.anchorNode.nodeType === 3
            ? sel2.anchorNode.parentElement?.closest("li")
            : sel2.anchorNode.closest?.("li");
        if (newLi) {
          const ul = newLi.closest("ul");
          if (ul) {
            ul.querySelectorAll("li").forEach((item) => {
              addCheckboxToLi(item);
              item.style.listStyleType = "none";
            });
            ul.style.listStyle = "none";
            ul.style.paddingLeft = "20px";
          }
          const cb = newLi.querySelector('input[type="checkbox"]');
          if (cb) {
            const range = document.createRange();
            range.setStartAfter(cb);
            range.collapse(true);
            sel2.removeAllRanges();
            sel2.addRange(range);
          }
        }
        checkboxModeRef.current = true;
      });
    }
  }, [addCheckboxToLi]);

  function runSlashAction(key) {
    switch (key) {
      case "1":
        document.execCommand("formatBlock", false, "h1");
        break;
      case "2":
        document.execCommand("formatBlock", false, "h2");
        break;
      case "3":
        document.execCommand("formatBlock", false, "h3");
        break;
      case "todo":
        toggleCheckboxList();
        break;
      case "bullet":
        document.execCommand("insertUnorderedList");
        break;
      case "number":
        document.execCommand("insertOrderedList");
        break;
      case "quote":
        document.execCommand("formatBlock", false, "blockquote");
        break;
      case "divider":
        document.execCommand("insertHorizontalRule");
        break;
      default:
        break;
    }
  }

  function getCaretPosition() {
    const sel = window.getSelection();
    if (!sel?.rangeCount) return null;
    const range = sel.getRangeAt(0).cloneRange();
    range.collapse(true);
    const rect = range.getClientRects()[0];
    if (!rect && editorRef.current) {
      const editorRect = editorRef.current.getBoundingClientRect();
      return { top: editorRect.top + 20, left: editorRect.left + 16 };
    }
    return rect ? { top: rect.bottom, left: rect.left } : null;
  }

  function executeSlashCommand(cmd) {
    const sel = window.getSelection();
    if (sel?.rangeCount && slashRangeRef.current) {
      const range = document.createRange();
      range.setStart(slashRangeRef.current.startContainer, slashRangeRef.current.startOffset);
      const currentRange = sel.getRangeAt(0);
      range.setEnd(currentRange.endContainer, currentRange.endOffset);
      sel.removeAllRanges();
      sel.addRange(range);
      document.execCommand("delete");
    }
    runSlashAction(cmd.key);
    setSlashMenu(null);
    slashRangeRef.current = null;
    scheduleSave();
    requestAnimationFrame(syncCheckboxMode);
    editorRef.current?.focus();
  }

  // Native delegated checkbox listener — React 19's onChange does not fire for
  // imperatively inserted <input type="checkbox"> nodes inside contentEditable.
  useEffect(() => {
    const el = editorRef.current;
    if (!el) return undefined;
    const onNativeChange = (e) => {
      const target = e.target;
      if (!(target instanceof HTMLInputElement) || target.type !== "checkbox") return;
      const line = target.parentElement;
      if (target.checked) {
        target.setAttribute("checked", "");
        if (line) {
          line.style.textDecoration = "line-through";
          line.style.opacity = "0.5";
        }
      } else {
        target.removeAttribute("checked");
        if (line) {
          line.style.textDecoration = "none";
          line.style.opacity = "1";
        }
      }
      scheduleSave();
    };
    el.addEventListener("change", onNativeChange);
    return () => el.removeEventListener("change", onNativeChange);
  }, [scheduleSave]);

  // Sanitize pasted HTML so clipboard payloads can never inject scripts/styles
  function handlePaste(e) {
    const html = e.clipboardData?.getData("text/html");
    const plain = e.clipboardData?.getData("text/plain");
    if (html) {
      e.preventDefault();
      const clean = sanitizeNoteHtml(html);
      document.execCommand("insertHTML", false, clean);
      scheduleSave();
    } else if (plain != null) {
      e.preventDefault();
      document.execCommand("insertText", false, plain);
      scheduleSave();
    }
  }

  function handleKeyDown(e) {
    const k = e.key;
    if (["Shift", "Control", "Alt", "Meta", "CapsLock"].includes(k)) return;

    if (k === "Tab" && !e.metaKey && !e.ctrlKey) {
      const sel = window.getSelection();
      const li =
        sel?.anchorNode?.nodeType === 3
          ? sel.anchorNode.parentElement?.closest("li")
          : sel?.anchorNode?.closest?.("li");
      if (li) {
        e.preventDefault();
        const isCheckbox = !!li.querySelector('input[type="checkbox"]');
        document.execCommand(e.shiftKey ? "outdent" : "indent");
        requestAnimationFrame(() => {
          if (isCheckbox) {
            let rootUl = li.closest("ul");
            while (rootUl?.parentElement?.closest("ul")) {
              rootUl = rootUl.parentElement.closest("ul");
            }
            if (rootUl) {
              rootUl.querySelectorAll("li").forEach((item) => {
                addCheckboxToLi(item);
                item.style.listStyleType = "none";
              });
              rootUl.style.listStyle = "none";
              rootUl.style.paddingLeft = "20px";
              rootUl.querySelectorAll("ul").forEach((nested) => {
                nested.style.listStyle = "none";
                nested.style.paddingLeft = "20px";
              });
            }
          }
          styleNestedLists();
          scheduleSave();
          syncCheckboxMode();
        });
        return;
      }
      return;
    }

    if (slashMenu) {
      const filtered = SLASH_COMMAND_LIST.filter(
        (cmd) =>
          !slashMenu.filter ||
          cmd.key.startsWith(slashMenu.filter) ||
          cmd.label.toLowerCase().includes(slashMenu.filter)
      );
      if (k === "ArrowDown") {
        e.preventDefault();
        setSlashMenu((prev) => ({
          ...prev,
          selectedIndex: Math.min((prev?.selectedIndex ?? -1) + 1, filtered.length - 1),
        }));
        return;
      }
      if (k === "ArrowUp") {
        e.preventDefault();
        setSlashMenu((prev) => ({
          ...prev,
          selectedIndex: Math.max((prev?.selectedIndex ?? 0) - 1, 0),
        }));
        return;
      }
      if (k === "Enter" || k === "Tab") {
        e.preventDefault();
        const idx = slashMenu.selectedIndex ?? 0;
        if (filtered[idx]) executeSlashCommand(filtered[idx]);
        return;
      }
      if (k === "Escape") {
        e.preventDefault();
        setSlashMenu(null);
        slashRangeRef.current = null;
        return;
      }
      if (k === "Backspace" && (!slashMenu.filter || slashMenu.filter.length === 0)) {
        setSlashMenu(null);
        slashRangeRef.current = null;
      }
      if (k === " ") {
        setSlashMenu(null);
        slashRangeRef.current = null;
      }
    }

    if (e.metaKey || e.ctrlKey) {
      if (k === "b" || k === "i") {
        e.preventDefault();
        document.execCommand(k === "b" ? "bold" : "italic");
        scheduleSave();
        return;
      }
      if (e.shiftKey && k === "7") {
        e.preventDefault();
        document.execCommand("insertOrderedList");
        scheduleSave();
        return;
      }
      if (e.shiftKey && k === "8") {
        e.preventDefault();
        document.execCommand("insertUnorderedList");
        scheduleSave();
        return;
      }
      if (e.shiftKey && k === "9") {
        e.preventDefault();
        toggleCheckboxList();
        scheduleSave();
        return;
      }
      return;
    }

    if (k === "Enter" && checkboxModeRef.current) {
      requestAnimationFrame(() => {
        const sel = window.getSelection();
        if (!sel?.anchorNode) return;
        const newLi =
          sel.anchorNode.nodeType === 3
            ? sel.anchorNode.parentElement?.closest("li")
            : sel.anchorNode.closest?.("li");
        if (newLi && !newLi.querySelector('input[type="checkbox"]')) {
          addCheckboxToLi(newLi);
          const ul = newLi.closest("ul");
          if (ul) {
            ul.style.listStyle = "none";
            ul.style.paddingLeft = "20px";
          }
          const cb = newLi.querySelector('input[type="checkbox"]');
          if (cb) {
            const range = document.createRange();
            range.setStartAfter(cb);
            range.collapse(true);
            sel.removeAllRanges();
            sel.addRange(range);
          }
        }
        scheduleSave();
        syncCheckboxMode();
      });
    }

    // Markdown list shortcuts ("- ", "1. ", "[] ")
    if (k === " ") {
      const sel = window.getSelection();
      if (sel?.anchorNode?.nodeType === 3) {
        const textNode = sel.anchorNode;
        const beforeSpace = textNode.textContent.substring(0, sel.anchorOffset);
        const parentEl = textNode.parentElement;
        const isInList = parentEl?.closest("li") || parentEl?.closest("ul") || parentEl?.closest("ol");
        if (!isInList && (beforeSpace === "-" || beforeSpace === "1." || beforeSpace === "[]")) {
          e.preventDefault();
          const r = document.createRange();
          r.setStart(textNode, 0);
          r.setEnd(textNode, sel.anchorOffset);
          sel.removeAllRanges();
          sel.addRange(r);
          document.execCommand("delete");
          if (beforeSpace === "-") document.execCommand("insertUnorderedList");
          else if (beforeSpace === "1.") document.execCommand("insertOrderedList");
          else toggleCheckboxList();
          scheduleSave();
          requestAnimationFrame(syncCheckboxMode);
          playKeySound("space", isMuted);
          return;
        }
      }
    }

    if (k === "Enter") playKeySound("enter", isMuted);
    else if (k === "Backspace" || k === "Delete") playKeySound("delete", isMuted);
    else if (k === " ") playKeySound("space", isMuted);
    else playKeySound("key2", isMuted);
  }

  const filteredSlashCommands = useMemo(() => {
    if (!slashMenu) return [];
    return SLASH_COMMAND_LIST.filter(
      (cmd) =>
        !slashMenu.filter ||
        cmd.key.startsWith(slashMenu.filter) ||
        cmd.label.toLowerCase().includes(slashMenu.filter)
    );
  }, [slashMenu]);

  return (
    <div style={{ display: "flex", flexDirection: "column", flex: 1, minHeight: 0, position: "relative" }}>
      <div
        ref={editorRef}
        className="meridian-notepad"
        contentEditable
        suppressContentEditableWarning
        onPaste={handlePaste}
        onInput={() => {
          scheduleSave();
          syncCheckboxMode();
          const sel = window.getSelection();
          if (sel?.anchorNode?.nodeType === 3) {
            const text = sel.anchorNode.textContent;
            const offset = sel.anchorOffset;
            const before = text.substring(0, offset);
            const slashIdx = before.lastIndexOf("/");
            if (slashIdx !== -1 && (slashIdx === 0 || before[slashIdx - 1] === " " || before[slashIdx - 1] === "\n")) {
              const filter = before.substring(slashIdx + 1).toLowerCase();
              const pos = getCaretPosition();
              if (pos) {
                slashRangeRef.current = { startContainer: sel.anchorNode, startOffset: slashIdx };
                const matches = SLASH_COMMAND_LIST.filter(
                  (cmd) => !filter || cmd.key.startsWith(filter) || cmd.label.toLowerCase().includes(filter)
                );
                if (matches.length > 0) {
                  const editorRect = editorRef.current?.getBoundingClientRect();
                  setSlashMenu({
                    top: pos.top - (editorRect?.top || 0) + 4,
                    left: pos.left - (editorRect?.left || 0),
                    filter,
                    selectedIndex: 0,
                  });
                } else {
                  setSlashMenu(null);
                  slashRangeRef.current = null;
                }
              }
            } else if (slashMenu) {
              setSlashMenu(null);
              slashRangeRef.current = null;
            }
          }
        }}
        onKeyDown={handleKeyDown}
        onMouseUp={syncCheckboxMode}
        onBlur={() => {
          if (isDirtyRef.current) {
            flushSave();
            deferredRemoteHtmlRef.current = null;
          } else if (deferredRemoteHtmlRef.current !== null) {
            const pending = deferredRemoteHtmlRef.current;
            deferredRemoteHtmlRef.current = null;
            applyHtmlToEditor(pending);
          }
        }}
        data-placeholder=""
        style={{
          flex: 1,
          outline: "none",
          fontFamily: "'DM Sans', sans-serif",
          fontSize: "14px",
          lineHeight: 1.6,
          color: t.noteText,
          background: t.noteBg,
          borderRadius: "8px",
          padding: "12px 16px",
          overflowY: "auto",
          whiteSpace: "pre-wrap",
          wordBreak: "break-word",
          transition: "color 0.5s ease, background 0.5s ease",
          minHeight: "60px",
        }}
      />

      {slashMenu && filteredSlashCommands.length > 0 && (
        <div
          style={{
            position: "absolute",
            top: slashMenu.top + 4,
            left: Math.min(slashMenu.left, 200),
            background: t.bgLocked,
            border: t.timelineBorder,
            borderRadius: "8px",
            padding: "4px 0",
            zIndex: 50,
            boxShadow: "0 4px 16px rgba(0,0,0,0.15)",
            minWidth: "160px",
            fontFamily: "'DM Sans', sans-serif",
          }}
        >
          {filteredSlashCommands.map((cmd, i) => (
            <div
              key={cmd.key}
              onMouseDown={(e) => {
                e.preventDefault();
                executeSlashCommand(cmd);
              }}
              style={{
                padding: "6px 12px",
                fontSize: "13px",
                color: t.noteText,
                cursor: "pointer",
                background: i === (slashMenu.selectedIndex ?? 0) ? t.toggleHoverBg : "transparent",
                display: "flex",
                alignItems: "center",
                gap: "8px",
              }}
              onMouseEnter={() => setSlashMenu((prev) => (prev ? { ...prev, selectedIndex: i } : prev))}
            >
              <span style={{ color: t.quoteMuted, fontSize: "11px", minWidth: "28px" }}>/{cmd.key}</span>
              <span>{cmd.label}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
