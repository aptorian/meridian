import { isSafeHttpUrl } from "./sanitize";

const DEFAULT_CALENDAR_COLOR = "#7A9BBF";
const MINUTES_PER_DAY = 24 * 60;
const MAX_EVENT_SPAN_DAYS = 400;

const formatterCache = new Map();

function normalizeSafeUrl(rawUrl) {
  if (typeof rawUrl !== "string") return null;
  const trimmed = rawUrl.trim();
  return isSafeHttpUrl(trimmed) ? trimmed : null;
}

function pickBestSafeUrl(urls) {
  let firstHttp = null;
  for (const raw of urls) {
    const safe = normalizeSafeUrl(raw);
    if (!safe) continue;
    if (safe.toLowerCase().startsWith("https://")) return safe;
    if (!firstHttp) firstHttp = safe;
  }
  return firstHttp;
}

function getZonedFormatter(timeZone) {
  const key = typeof timeZone === "string" && timeZone.trim() ? timeZone.trim() : "UTC";
  if (formatterCache.has(key)) return formatterCache.get(key);

  let formatter;
  try {
    formatter = new Intl.DateTimeFormat("en-US", {
      timeZone: key,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    });
  } catch {
    if (formatterCache.has("UTC")) return formatterCache.get("UTC");
    formatter = new Intl.DateTimeFormat("en-US", {
      timeZone: "UTC",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    });
    formatterCache.set("UTC", formatter);
    return formatter;
  }

  formatterCache.set(key, formatter);
  return formatter;
}

function getZonedDateAndMinutes(timestampMs, timeZone) {
  const formatter = getZonedFormatter(timeZone);
  const parts = formatter.formatToParts(new Date(timestampMs));
  let year = "";
  let month = "";
  let day = "";
  let hour = 0;
  let minute = 0;

  for (const part of parts) {
    if (part.type === "year") year = part.value;
    else if (part.type === "month") month = part.value;
    else if (part.type === "day") day = part.value;
    else if (part.type === "hour") hour = Number(part.value);
    else if (part.type === "minute") minute = Number(part.value);
  }

  // Defensive guard: some ICU builds may emit "24" for midnight even under h23
  const normalizedHour = hour === 24 ? 0 : hour;
  const date = `${year.padStart(4, "0")}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`;
  const minutes = normalizedHour * 60 + minute;
  return { date, minutes };
}

function addUtcDays(dateStr, deltaDays) {
  const [y, m, d] = dateStr.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  const yyyy = String(dt.getUTCFullYear()).padStart(4, "0");
  const mm = String(dt.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(dt.getUTCDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

function normalizeDaysInput(daysInput) {
  if (!daysInput) return [];
  if (Array.isArray(daysInput)) {
    return daysInput
      .filter((day) => day && typeof day === "object" && typeof day.date === "string" && day.date.length > 0)
      .map((day) => ({
        date: day.date,
        events: Array.isArray(day.events) ? day.events : [],
        frozen: Boolean(day.frozen),
      }));
  }
  if (typeof daysInput === "object") {
    return Object.entries(daysInput)
      .filter(([date]) => typeof date === "string" && date.length > 0)
      .map(([date, events]) => ({
        date,
        events: Array.isArray(events) ? events : [],
        frozen: false,
      }));
  }
  return [];
}

function dedupeAndSortEvents(events) {
  if (!Array.isArray(events) || events.length === 0) return [];
  const byKey = new Map();
  for (const ev of events) {
    if (!ev || typeof ev !== "object") continue;
    const dedupeKey =
      ev.key ||
      `${ev.accountId || ""}:${ev.calendarId || ""}:${ev.googleEventId || ""}:${ev.startMin ?? ""}:${ev.endMin ?? ""}`;
    byKey.set(dedupeKey, ev);
  }
  return Array.from(byKey.values()).sort(
    (a, b) =>
      (a.startMin ?? 0) - (b.startMin ?? 0) ||
      (a.endMin ?? 0) - (b.endMin ?? 0) ||
      String(a.key || "").localeCompare(String(b.key || ""))
  );
}

/**
 * Safely extracts the best http(s) video join URL from a Google Calendar event.
 * Checks `hangoutLink`, then `conferenceData.entryPoints` preferring `video` over `more`,
 * rejecting non-http(s) URLs.
 */
export function extractMeetingLink(event) {
  if (!event || typeof event !== "object") return null;

  const hangout = normalizeSafeUrl(event.hangoutLink);
  if (hangout) return hangout;

  const entryPoints = event.conferenceData?.entryPoints;
  if (!Array.isArray(entryPoints) || entryPoints.length === 0) return null;

  const videoUris = entryPoints
    .filter((ep) => ep?.entryPointType === "video")
    .map((ep) => ep?.uri);
  const videoLink = pickBestSafeUrl(videoUris);
  if (videoLink) return videoLink;

  const moreUris = entryPoints
    .filter((ep) => ep?.entryPointType === "more")
    .map((ep) => ep?.uri);
  return pickBestSafeUrl(moreUris);
}

/**
 * Converts a timed Google Calendar event into an array of `{ date, event }` entries
 * projected into the given IANA `timeZone`, splitting midnight-crossing events across
 * each covered local date.
 */
export function mapGoogleEventToLocalDays(
  rawEvent,
  {
    accountId = "",
    accountEmail = "",
    calendarId = "",
    calendarName = "",
    calendarColor = DEFAULT_CALENDAR_COLOR,
    timeZone,
  } = {}
) {
  if (!rawEvent || typeof rawEvent !== "object") return [];
  if (rawEvent.status === "cancelled") return [];
  if (rawEvent.id == null || String(rawEvent.id).trim() === "") return [];

  const startDateTime = rawEvent.start?.dateTime;
  const endDateTime = rawEvent.end?.dateTime;
  if (typeof startDateTime !== "string" || typeof endDateTime !== "string") {
    // Skip all-day events (`start.date` / `end.date`) or malformed timestamps
    return [];
  }

  const startMs = Date.parse(startDateTime);
  const endMs = Date.parse(endDateTime);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) {
    return [];
  }

  const resolvedTimeZone =
    typeof timeZone === "string" && timeZone.trim()
      ? timeZone.trim()
      : Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";

  const startLocal = getZonedDateAndMinutes(startMs, resolvedTimeZone);
  const endLocal = getZonedDateAndMinutes(endMs, resolvedTimeZone);
  if (endLocal.date < startLocal.date) return [];

  const googleEventId = String(rawEvent.id);
  const title =
    typeof rawEvent.summary === "string" && rawEvent.summary.trim()
      ? rawEvent.summary.trim()
      : "(No title)";
  const meetingLink = extractMeetingLink(rawEvent);
  const htmlLink = normalizeSafeUrl(rawEvent.htmlLink);
  const resolvedColor = calendarColor || DEFAULT_CALENDAR_COLOR;
  const status = rawEvent.status || "confirmed";
  const etag = rawEvent.etag ?? null;

  const entries = [];
  let curDate = startLocal.date;
  let daysVisited = 0;

  while (curDate <= endLocal.date && daysVisited < MAX_EVENT_SPAN_DAYS) {
    const isStartDay = curDate === startLocal.date;
    const isEndDay = curDate === endLocal.date;

    let segStart = isStartDay ? startLocal.minutes : 0;
    let segEnd = isEndDay ? endLocal.minutes : MINUTES_PER_DAY;

    // Handle DST fall-back repeated hour on the same local date where wall-clock end <= start
    if (isStartDay && isEndDay && segEnd <= segStart && endMs - startMs >= 60_000) {
      segEnd = segStart + Math.round((endMs - startMs) / 60_000);
    }

    segStart = Math.max(0, Math.min(MINUTES_PER_DAY, segStart));
    segEnd = Math.max(0, Math.min(MINUTES_PER_DAY, segEnd));

    if (segEnd > segStart) {
      entries.push({
        date: curDate,
        event: {
          key: `${accountId}:${calendarId}:${googleEventId}:${curDate}`,
          googleEventId,
          accountId,
          accountEmail,
          calendarId,
          calendarName,
          calendarColor: resolvedColor,
          title,
          startMin: segStart,
          endMin: segEnd,
          meetingLink,
          htmlLink,
          etag,
          status,
        },
      });
    }

    curDate = addUtcDays(curDate, 1);
    daysVisited += 1;
  }

  return entries;
}

/**
 * Implements Meridian's rolling-window freeze rule:
 * - Existing days strictly before `activeStart` are preserved unchanged and marked `frozen: true`.
 * - Days within `[activeStart, activeEnd]` are replaced by `incomingActiveDays` (`frozen: false`),
 *   deduplicated by `key` and sorted by `startMin`.
 * - Days strictly after `activeEnd` are dropped.
 */
export function mergeActiveAndFrozenCalendarDays({
  existingDays = [],
  incomingActiveDays = [],
  activeStart,
  activeEnd,
} = {}) {
  const existing = normalizeDaysInput(existingDays);
  const incoming = normalizeDaysInput(incomingActiveDays);

  const frozenByDate = new Map();
  for (const day of existing) {
    if (activeStart && day.date < activeStart) {
      if (!frozenByDate.has(day.date)) {
        frozenByDate.set(day.date, {
          date: day.date,
          events: [...day.events],
          frozen: true,
        });
      }
    }
  }

  const activeEventsByDate = new Map();
  for (const day of incoming) {
    if (activeStart && day.date < activeStart) continue;
    if (activeEnd && day.date > activeEnd) continue;
    if (!activeEventsByDate.has(day.date)) {
      activeEventsByDate.set(day.date, []);
    }
    activeEventsByDate.get(day.date).push(...day.events);
  }

  const merged = [...frozenByDate.values()];
  for (const [date, events] of activeEventsByDate.entries()) {
    merged.push({
      date,
      events: dedupeAndSortEvents(events),
      frozen: false,
    });
  }

  merged.sort((a, b) => a.date.localeCompare(b.date));
  return merged;
}

/**
 * Converts an array of `{ date, events, frozen }` day docs into `{ [date]: events }`
 * for fast lookup in Timeline and UpcomingDrawer.
 */
export function buildCalendarEventsByDateMap(calendarDaysArray) {
  if (!Array.isArray(calendarDaysArray)) return {};
  const map = {};
  for (const doc of calendarDaysArray) {
    if (!doc || typeof doc !== "object" || typeof doc.date !== "string" || !doc.date) continue;
    map[doc.date] = Array.isArray(doc.events) ? [...doc.events] : [];
  }
  return map;
}
