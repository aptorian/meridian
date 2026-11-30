import DOMPurify from "dompurify";

const ALLOWED_TAGS = [
  "b", "strong", "i", "em", "u", "s", "strike",
  "br", "div", "p", "span",
  "h1", "h2", "h3", "blockquote", "hr",
  "ul", "ol", "li",
  "input",
];

const ALLOWED_ATTR = ["type", "checked", "style"];

// Only allow safe inline style declarations used by the notepad checkboxes/lists
const SAFE_STYLE_PROPS = new Set([
  "text-decoration",
  "opacity",
  "list-style",
  "list-style-type",
  "padding-left",
  "margin-right",
  "cursor",
  "vertical-align",
]);

function filterInlineStyle(rawStyle) {
  if (!rawStyle) return "";
  return rawStyle
    .split(";")
    .map((decl) => decl.trim())
    .filter(Boolean)
    .filter((decl) => {
      const colonIdx = decl.indexOf(":");
      if (colonIdx === -1) return false;
      const prop = decl.slice(0, colonIdx).trim().toLowerCase();
      const val = decl.slice(colonIdx + 1).trim().toLowerCase();
      if (!SAFE_STYLE_PROPS.has(prop)) return false;
      if (val.includes("url(") || val.includes("expression(")) return false;
      return true;
    })
    .join("; ");
}

let hooksInstalled = false;

function ensureHooks() {
  if (hooksInstalled || typeof window === "undefined") return;
  hooksInstalled = true;

  DOMPurify.addHook("uponSanitizeElement", (node) => {
    if (node.nodeName === "INPUT") {
      const type = (node.getAttribute("type") || "").toLowerCase();
      if (type !== "checkbox") {
        node.remove();
      }
    }
  });

  DOMPurify.addHook("afterSanitizeAttributes", (node) => {
    if (node.hasAttribute && node.hasAttribute("style")) {
      const cleaned = filterInlineStyle(node.getAttribute("style"));
      if (cleaned) node.setAttribute("style", cleaned);
      else node.removeAttribute("style");
    }
  });
}

export function sanitizeNoteHtml(html) {
  if (typeof html !== "string" || !html) return "";
  ensureHooks();
  return DOMPurify.sanitize(html, {
    ALLOWED_TAGS,
    ALLOWED_ATTR,
    ALLOW_DATA_ATTR: false,
    ALLOW_ARIA_ATTR: false,
  });
}

export function isSafeHttpUrl(rawUrl) {
  if (typeof rawUrl !== "string" || !rawUrl) return false;
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
}
