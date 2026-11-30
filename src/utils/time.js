import { DEFAULT_HOURS_START, SLOT_MINUTES } from "../constants/storage";
import { COLORS } from "../constants/themes";

export function generateBlockId() {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `blk_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

export function todayStr(now = new Date()) {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

export function parseDateStr(dateStr) {
  const [y, m, d] = dateStr.split("-").map(Number);
  return new Date(y, m - 1, d);
}

export function formatDateStr(dateStr) {
  const date = parseDateStr(dateStr);
  return date.toLocaleDateString("en-US", {
    weekday: "long",
    month: "long",
    day: "numeric",
    year: "numeric",
  });
}

export function addDays(dateStr, n) {
  const date = parseDateStr(dateStr);
  date.setDate(date.getDate() + n);
  return todayStr(date);
}

/**
 * Returns the Monday (YYYY-MM-DD) of the ISO week containing `dateStr`.
 */
export function startOfWeekStr(dateStr) {
  const date = parseDateStr(dateStr);
  const day = date.getDay(); // 0 = Sun, 1 = Mon, ...
  const diffToMonday = day === 0 ? -6 : 1 - day;
  date.setDate(date.getDate() + diffToMonday);
  return todayStr(date);
}

/**
 * Rolling active Google Calendar sync window:
 * - Active live sync: Monday of current week through +20 days (this week + next 2 weeks = 3 full weeks).
 * - Initial lookback on connect: 14 days before Monday of current week.
 * - Any date strictly before `activeStart` is "frozen" (stored in Meridian history, never polled/pushed to Google).
 */
export function getRollingSyncWindow(referenceDateStr = todayStr()) {
  const activeStart = startOfWeekStr(referenceDateStr);
  const activeEnd = addDays(activeStart, 20); // 3 weeks: Mon..Sun x 3
  const lookbackStart = addDays(activeStart, -14);
  return { activeStart, activeEnd, lookbackStart };
}

export function isDateInActiveSyncWindow(dateStr, referenceDateStr = todayStr()) {
  const { activeStart, activeEnd } = getRollingSyncWindow(referenceDateStr);
  return dateStr >= activeStart && dateStr <= activeEnd;
}

export function isDateFrozen(dateStr, referenceDateStr = todayStr()) {
  const { activeStart } = getRollingSyncWindow(referenceDateStr);
  return dateStr < activeStart;
}

export function formatTime(totalMinutes) {
  const clamped = Math.max(0, Math.min(24 * 60, Math.round(totalMinutes)));
  const h = Math.floor(clamped / 60) % 24;
  const m = clamped % 60;
  const suffix = h >= 12 && clamped < 24 * 60 ? "pm" : "am";
  const display = h > 12 ? h - 12 : h === 0 ? 12 : h;
  return m === 0 ? `${display}${suffix}` : `${display}:${m.toString().padStart(2, "0")}${suffix}`;
}

export function slotToMinutes(slot, hoursStart) {
  return hoursStart * 60 + slot * SLOT_MINUTES;
}

export function minutesToSlot(minutes, hoursStart) {
  return (minutes - hoursStart * 60) / SLOT_MINUTES;
}

/**
 * Convert local YYYY-MM-DD + minutes-from-midnight to an ISO 8601 string with local timezone offset.
 * Example: "2026-11-29", 540 -> "2026-11-29T09:00:00-05:00"
 */
export function dateAndMinutesToLocalISO(dateStr, minutes) {
  const [y, m, d] = dateStr.split("-").map(Number);
  const h = Math.floor(minutes / 60);
  const min = minutes % 60;
  const dt = new Date(y, m - 1, d, h, min, 0, 0);
  const offsetMins = -dt.getTimezoneOffset();
  const sign = offsetMins >= 0 ? "+" : "-";
  const absOff = Math.abs(offsetMins);
  const offH = String(Math.floor(absOff / 60)).padStart(2, "0");
  const offM = String(absOff % 60).padStart(2, "0");
  const pad = (n) => String(n).padStart(2, "0");
  return `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}T${pad(dt.getHours())}:${pad(dt.getMinutes())}:00${sign}${offH}:${offM}`;
}

export function getLocalDayBoundsISO(dateStr) {
  return {
    timeMin: dateAndMinutesToLocalISO(dateStr, 0),
    timeMax: dateAndMinutesToLocalISO(addDays(dateStr, 1), 0),
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
  };
}

/**
 * Normalizes a block to absolute clock-time minutes (`startMin`, `endMin`).
 * Seamlessly migrates legacy `{ startSlot, endSlot }` blocks using the provided `legacyHoursStart`.
 */
export function normalizeBlock(block, legacyHoursStart = DEFAULT_HOURS_START) {
  if (!block || typeof block !== "object") return null;
  let startMin = block.startMin;
  let endMin = block.endMin;

  if (typeof startMin !== "number" || typeof endMin !== "number") {
    if (typeof block.startSlot === "number" && typeof block.endSlot === "number") {
      startMin = legacyHoursStart * 60 + block.startSlot * SLOT_MINUTES;
      endMin = legacyHoursStart * 60 + block.endSlot * SLOT_MINUTES;
    } else {
      return null;
    }
  }

  startMin = Math.max(0, Math.min(24 * 60 - SLOT_MINUTES, Math.round(startMin / SLOT_MINUTES) * SLOT_MINUTES));
  endMin = Math.max(startMin + SLOT_MINUTES, Math.min(24 * 60, Math.round(endMin / SLOT_MINUTES) * SLOT_MINUTES));

  return {
    id: String(block.id || generateBlockId()),
    title: typeof block.title === "string" ? block.title : "",
    startMin,
    endMin,
    colorIndex: typeof block.colorIndex === "number" ? block.colorIndex : 0,
    tagId: block.tagId ?? null,
    googleEventId: block.googleEventId ?? null,
    googleCalendarId: block.googleCalendarId ?? null,
    googleAccountId: block.googleAccountId ?? null,
    googleEtag: block.googleEtag ?? null,
    updatedAt: typeof block.updatedAt === "number" ? block.updatedAt : 0,
  };
}

export function normalizeDayBlocks(blocks, legacyHoursStart = DEFAULT_HOURS_START) {
  if (!Array.isArray(blocks)) return [];
  return blocks.map((b) => normalizeBlock(b, legacyHoursStart)).filter(Boolean);
}

export function normalizeBlocksMap(rawMap, legacyHoursStart = DEFAULT_HOURS_START) {
  if (!rawMap) return {};
  if (Array.isArray(rawMap)) {
    return { [todayStr()]: normalizeDayBlocks(rawMap, legacyHoursStart) };
  }
  if (typeof rawMap !== "object") return {};
  const result = {};
  for (const [dateStr, dayBlocks] of Object.entries(rawMap)) {
    if (Array.isArray(dayBlocks)) {
      result[dateStr] = normalizeDayBlocks(dayBlocks, legacyHoursStart);
    }
  }
  return result;
}

export function getNextColor(blocks) {
  const usedColors = new Set(blocks.map((b) => b.colorIndex));
  for (let i = 0; i < COLORS.length; i++) {
    if (!usedColors.has(i)) return i;
  }
  return blocks.length % COLORS.length;
}

export function blocksOverlap(blocks, startMin, endMin, excludeId = null) {
  return blocks.some(
    (b) => b.id !== excludeId && startMin < b.endMin && endMin > b.startMin
  );
}

/**
 * Finds an empty interval starting at `clickMin` (aligned to SLOT_MINUTES) up to 60 minutes long,
 * bounded by `[rangeStartMin, rangeEndMin]`.
 */
export function findEmptyRange(blocks, clickMin, rangeStartMin, rangeEndMin) {
  if (clickMin < rangeStartMin || clickMin >= rangeEndMin) return null;
  if (blocksOverlap(blocks, clickMin, clickMin + SLOT_MINUTES)) return null;

  let endMin = clickMin + SLOT_MINUTES;
  const maxEnd = Math.min(rangeEndMin, clickMin + 4 * SLOT_MINUTES);
  while (endMin < maxEnd && !blocksOverlap(blocks, clickMin, endMin + SLOT_MINUTES)) {
    endMin += SLOT_MINUTES;
  }
  return { startMin: clickMin, endMin };
}

export function blockDurationHours(block) {
  return (block.endMin - block.startMin) / 60;
}
