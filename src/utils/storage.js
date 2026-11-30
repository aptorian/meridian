import {
  DARK_VARIANT_KEY,
  DEFAULT_HOURS_END,
  DEFAULT_HOURS_START,
  FROZEN_CALENDAR_KEY,
  HOURS_KEY,
  LAST_CLOUD_USER_KEY,
  MUTE_KEY,
  NOTES_KEY,
  OFFLINE_DIRTY_KEY,
  QUOTE_CATEGORIES_KEY,
  STORAGE_KEY,
  TAGS_KEY,
  THEME_KEY,
} from "../constants/storage";
import { THEMES, VALID_DARK_VARIANTS } from "../constants/themes";
import { sanitizeNoteHtml } from "./sanitize";
import { normalizeBlocksMap } from "./time";

export function readStoredHours() {
  try {
    const raw = JSON.parse(localStorage.getItem(HOURS_KEY) || "null");
    const start = typeof raw?.start === "number" && raw.start >= 0 && raw.start < 24 ? raw.start : DEFAULT_HOURS_START;
    const end = typeof raw?.end === "number" && raw.end > start && raw.end <= 24 ? raw.end : DEFAULT_HOURS_END;
    return { start, end };
  } catch {
    return { start: DEFAULT_HOURS_START, end: DEFAULT_HOURS_END };
  }
}

export function writeStoredHours(start, end) {
  try {
    localStorage.setItem(HOURS_KEY, JSON.stringify({ start, end }));
  } catch {
    // Storage unavailable
  }
}

export function readAllStoredBlocks(legacyHoursStart = DEFAULT_HOURS_START) {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    const normalized = normalizeBlocksMap(parsed, legacyHoursStart);
    return normalized;
  } catch {
    return {};
  }
}

export function writeAllStoredBlocks(blocksByDate) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(blocksByDate));
  } catch {
    // Storage full or unavailable
  }
}

export function parseNotesObject(raw) {
  if (!raw) return {};
  if (typeof raw === "object" && !Array.isArray(raw)) {
    const sanitized = {};
    for (const [k, v] of Object.entries(raw)) {
      if (typeof v === "string") sanitized[k] = sanitizeNoteHtml(v);
    }
    return sanitized;
  }
  if (typeof raw === "string") {
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return parseNotesObject(parsed);
      }
    } catch {
      // Legacy plain HTML string
    }
    return { _general: sanitizeNoteHtml(raw) };
  }
  return {};
}

export function readStoredNotes() {
  try {
    return parseNotesObject(localStorage.getItem(NOTES_KEY));
  } catch {
    return {};
  }
}

export function writeStoredNotes(notesObj) {
  try {
    localStorage.setItem(NOTES_KEY, JSON.stringify(notesObj));
  } catch {
    // Storage unavailable
  }
}

export function readStoredTags() {
  try {
    const saved = JSON.parse(localStorage.getItem(TAGS_KEY) || "null");
    if (Array.isArray(saved)) return saved;
  } catch {
    // ignore
  }
  return [];
}

export function readStoredTheme() {
  try {
    const saved = localStorage.getItem(THEME_KEY);
    if (saved && THEMES[saved]) return saved;
  } catch {
    // ignore
  }
  return "light";
}

export function readStoredDarkVariant() {
  try {
    const saved = localStorage.getItem(DARK_VARIANT_KEY);
    if (saved && VALID_DARK_VARIANTS.has(saved)) return saved;
  } catch {
    // ignore
  }
  return "default";
}

export function readStoredMuted() {
  try {
    return localStorage.getItem(MUTE_KEY) === "true";
  } catch {
    return false;
  }
}

export function readStoredQuoteCategories() {
  try {
    const saved = JSON.parse(localStorage.getItem(QUOTE_CATEGORIES_KEY) || "null");
    if (Array.isArray(saved) && saved.length > 0) return saved;
  } catch {
    // ignore
  }
  return ["stoic"];
}

export function readFrozenCalendarEvents(expectedOwnerId = null) {
  try {
    const raw = JSON.parse(localStorage.getItem(FROZEN_CALENDAR_KEY) || "null");
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
    // New owner-scoped format: { ownerId, days: { [dateStr]: events[] } }
    if ("ownerId" in raw && "days" in raw) {
      if (expectedOwnerId !== null && raw.ownerId !== expectedOwnerId) return {};
      return raw.days && typeof raw.days === "object" && !Array.isArray(raw.days) ? raw.days : {};
    }
    // Legacy unscoped map: only readable offline when no authenticated owner is specified
    if (expectedOwnerId !== null) return {};
    return raw;
  } catch {
    return {};
  }
}

export function writeFrozenCalendarEvents(map, ownerId = null) {
  try {
    localStorage.setItem(FROZEN_CALENDAR_KEY, JSON.stringify({ ownerId, days: map }));
  } catch {
    // ignore
  }
}

export function markOfflineDirty() {
  try {
    localStorage.setItem(OFFLINE_DIRTY_KEY, "1");
  } catch {
    // ignore
  }
}

export function clearOfflineDirty() {
  try {
    localStorage.removeItem(OFFLINE_DIRTY_KEY);
  } catch {
    // ignore
  }
}

export function isOfflineDirty() {
  try {
    return localStorage.getItem(OFFLINE_DIRTY_KEY) === "1";
  } catch {
    return false;
  }
}

export function readLastCloudUserId() {
  try {
    return localStorage.getItem(LAST_CLOUD_USER_KEY) || null;
  } catch {
    return null;
  }
}

export function writeLastCloudUserId(userId) {
  try {
    if (userId) localStorage.setItem(LAST_CLOUD_USER_KEY, userId);
    else localStorage.removeItem(LAST_CLOUD_USER_KEY);
  } catch {
    // ignore
  }
}

export function clearUserLocalData() {
  const keys = [
    STORAGE_KEY,
    NOTES_KEY,
    TAGS_KEY,
    FROZEN_CALENDAR_KEY,
    OFFLINE_DIRTY_KEY,
    LAST_CLOUD_USER_KEY,
    "timeblock-cal-enabled",
    "timeblock-cal-ids",
    "timeblock-cal-provider-token",
    "timeblock-cal-provider-refresh-token",
    "timeblock-cal-connecting",
  ];
  for (const key of keys) {
    try {
      localStorage.removeItem(key);
    } catch {
      // ignore
    }
  }
}
