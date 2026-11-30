import { ConvexError } from "convex/values";

export const DATE_KEY_RE = /^\d{4}-\d{2}-\d{2}$/;

export type ZonedDateParts = {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  date: string;
  minuteOfDay: number;
};

export type LocalDaySegment = {
  date: string;
  startMin: number;
  endMin: number;
};

export function assertValidDateKey(dateStr: string): void {
  if (!DATE_KEY_RE.test(dateStr)) {
    throw new ConvexError(
      `Invalid date "${dateStr}". Expected YYYY-MM-DD format.`,
    );
  }
  const { year, month, day } = parseDateKey(dateStr);
  const check = new Date(Date.UTC(year, month - 1, day));
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() + 1 !== month ||
    check.getUTCDate() !== day
  ) {
    throw new ConvexError(`Invalid calendar date "${dateStr}".`);
  }
}

export function isValidTimeZone(timeZone: string): boolean {
  if (!timeZone || typeof timeZone !== "string") return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone });
    return true;
  } catch {
    return false;
  }
}

export function assertValidTimeZone(timeZone: string): void {
  if (!isValidTimeZone(timeZone)) {
    throw new ConvexError(`Invalid IANA time zone "${timeZone}".`);
  }
}

export function parseDateKey(dateStr: string): {
  year: number;
  month: number;
  day: number;
} {
  const [y, m, d] = dateStr.split("-").map(Number);
  return { year: y, month: m, day: d };
}

export function formatDateKey(
  year: number,
  month: number,
  day: number,
): string {
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

export function addDays(dateStr: string, deltaDays: number): string {
  const { year, month, day } = parseDateKey(dateStr);
  const utc = new Date(Date.UTC(year, month - 1, day + deltaDays));
  return formatDateKey(
    utc.getUTCFullYear(),
    utc.getUTCMonth() + 1,
    utc.getUTCDate(),
  );
}

/**
 * Returns the ISO-week Monday (`YYYY-MM-DD`) containing `dateStr`.
 */
export function getMondayOfWeek(dateStr: string): string {
  const { year, month, day } = parseDateKey(dateStr);
  const dow = new Date(Date.UTC(year, month - 1, day)).getUTCDay(); // 0=Sun..6=Sat
  const daysSinceMonday = (dow + 6) % 7;
  return addDays(dateStr, -daysSinceMonday);
}

export function enumerateDates(startDate: string, endDate: string): string[] {
  const out: string[] = [];
  let cur = startDate;
  for (let i = 0; i < 400 && cur <= endDate; i += 1) {
    out.push(cur);
    cur = addDays(cur, 1);
  }
  return out;
}

const formatterCache = new Map<string, Intl.DateTimeFormat>();

function getPartsFormatter(timeZone: string): Intl.DateTimeFormat {
  let fmt = formatterCache.get(timeZone);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat("en-US", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    });
    formatterCache.set(timeZone, fmt);
  }
  return fmt;
}

export function utcMsToZonedParts(
  utcMs: number,
  timeZone: string,
): ZonedDateParts {
  const parts = getPartsFormatter(timeZone).formatToParts(new Date(utcMs));
  let year = 0;
  let month = 1;
  let day = 1;
  let hour = 0;
  let minute = 0;
  let second = 0;

  for (const part of parts) {
    switch (part.type) {
      case "year":
        year = Number(part.value);
        break;
      case "month":
        month = Number(part.value);
        break;
      case "day":
        day = Number(part.value);
        break;
      case "hour":
        hour = Number(part.value);
        if (hour === 24) hour = 0;
        break;
      case "minute":
        minute = Number(part.value);
        break;
      case "second":
        second = Number(part.value);
        break;
    }
  }

  return {
    year,
    month,
    day,
    hour,
    minute,
    second,
    date: formatDateKey(year, month, day),
    minuteOfDay: hour * 60 + minute,
  };
}

/**
 * Converts `dateStr 00:00:00` in the given IANA `timeZone` to UTC epoch ms
 * using 2-pass offset convergence (accurate across DST transitions).
 */
export function zonedMidnightToUtcMs(
  dateStr: string,
  timeZone: string,
): number {
  const { year, month, day } = parseDateKey(dateStr);
  const targetAsUtc = Date.UTC(year, month - 1, day, 0, 0, 0);

  const offsetAt = (utcMs: number): number => {
    const p = utcMsToZonedParts(utcMs, timeZone);
    const zonedAsUtc = Date.UTC(
      p.year,
      p.month - 1,
      p.day,
      p.hour,
      p.minute,
      p.second,
    );
    return zonedAsUtc - utcMs;
  };

  const pass1 = targetAsUtc - offsetAt(targetAsUtc);
  const pass2 = targetAsUtc - offsetAt(pass1);
  return pass2;
}

export function todayInTimeZone(timeZone: string): string {
  return utcMsToZonedParts(Date.now(), timeZone).date;
}

function clampMinute(value: number): number {
  return Math.max(0, Math.min(1440, Math.round(value)));
}

/**
 * Splits a timed event (`startIso`..`endIso`) into per-day `[startMin, endMin]`
 * segments in `timeZone`, cleanly clamping midnight crossings to `[0, 1440]`.
 */
export function splitEventIntoLocalDays(
  startIso: string,
  endIso: string,
  timeZone: string,
): LocalDaySegment[] {
  const startMs = Date.parse(startIso);
  const endMs = Date.parse(endIso);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) {
    return [];
  }

  const startParts = utcMsToZonedParts(startMs, timeZone);
  const endInclusiveParts = utcMsToZonedParts(endMs - 1, timeZone);
  const endExactParts = utcMsToZonedParts(endMs, timeZone);

  const segments: LocalDaySegment[] = [];
  let curDate = startParts.date;
  const maxDays = 62;

  for (let i = 0; i < maxDays && curDate <= endInclusiveParts.date; i += 1) {
    const startMin =
      curDate === startParts.date ? clampMinute(startParts.minuteOfDay) : 0;

    let endMin: number;
    if (curDate < endInclusiveParts.date) {
      endMin = 1440;
    } else if (endExactParts.date > curDate) {
      endMin = 1440;
    } else {
      const roundedEnd =
        endExactParts.minuteOfDay + (endExactParts.second > 0 ? 1 : 0);
      endMin = clampMinute(roundedEnd);
      // On DST fall-back days, a timed event crossing the repeated hour
      // (e.g., 01:45 EDT -> 01:15 EST) has wall-clock endMin <= startMin even
      // though endMs > startMs. Derive its display end from actual duration.
      if (
        curDate === startParts.date &&
        curDate === endInclusiveParts.date &&
        endMin <= startMin &&
        endMs - startMs >= 60_000
      ) {
        endMin = clampMinute(startMin + Math.round((endMs - startMs) / 60_000));
      }
    }

    if (endMin > startMin) {
      segments.push({ date: curDate, startMin, endMin });
    }
    curDate = addDays(curDate, 1);
  }

  return segments;
}
