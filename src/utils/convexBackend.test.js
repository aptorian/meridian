import process from "node:process";
import { describe, it, expect, afterEach } from "vitest";
import {
  addDays,
  enumerateDates,
  getMondayOfWeek,
  splitEventIntoLocalDays,
  zonedMidnightToUtcMs,
} from "../../convex/calendarTime.ts";
import {
  assertAllowedReturnUrl,
  getAllowedRedirectOrigins,
  isAllowedReturnUrl,
} from "../../convex/redirectPolicy.ts";

describe("convex/calendarTime", () => {
  it("computes ISO week Monday across midweek, Sunday, and month boundaries", () => {
    expect(getMondayOfWeek("2026-11-30")).toBe("2026-11-30"); // Monday
    expect(getMondayOfWeek("2026-12-03")).toBe("2026-11-30"); // Thursday
    expect(getMondayOfWeek("2026-12-06")).toBe("2026-11-30"); // Sunday
    expect(getMondayOfWeek("2026-11-29")).toBe("2026-11-23"); // Prior Sunday
  });

  it("enumerates rolling window dates accurately", () => {
    const start = "2026-11-30";
    const end = addDays(start, 20);
    expect(end).toBe("2026-12-20");
    expect(enumerateDates(start, end)).toHaveLength(21);
  });

  it("splits normal single-day and midnight-crossing events in local time zone", () => {
    const single = splitEventIntoLocalDays(
      "2026-11-30T13:30:00Z", // 8:30am EST
      "2026-11-30T14:00:00Z", // 9:00am EST
      "America/Toronto"
    );
    expect(single).toEqual([{ date: "2026-11-30", startMin: 510, endMin: 540 }]);

    const overnight = splitEventIntoLocalDays(
      "2026-11-30T23:00:00-05:00",
      "2026-12-01T01:30:00-05:00",
      "America/Toronto"
    );
    expect(overnight).toEqual([
      { date: "2026-11-30", startMin: 1380, endMin: 1440 },
      { date: "2026-12-01", startMin: 0, endMin: 90 },
    ]);
  });

  it("preserves timed events crossing DST fall-back repeated hour", () => {
    // 2026-11-01 in America/Toronto: 01:45 EDT -> 01:15 EST (30 real minutes)
    const fallback30m = splitEventIntoLocalDays(
      "2026-11-01T01:45:00-04:00",
      "2026-11-01T01:15:00-05:00",
      "America/Toronto"
    );
    expect(fallback30m).toEqual([{ date: "2026-11-01", startMin: 105, endMin: 135 }]);

    // Exact same wall-clock hour repeated: 01:30 EDT -> 01:30 EST (60 real minutes)
    const fallback60m = splitEventIntoLocalDays(
      "2026-11-01T01:30:00-04:00",
      "2026-11-01T01:30:00-05:00",
      "America/Toronto"
    );
    expect(fallback60m).toEqual([{ date: "2026-11-01", startMin: 90, endMin: 150 }]);
  });

  it("converges zonedMidnightToUtcMs accurately across DST transitions", () => {
    const estMidnight = zonedMidnightToUtcMs("2026-11-30", "America/Toronto");
    expect(new Date(estMidnight).toISOString()).toBe("2026-11-30T05:00:00.000Z");

    const edtMidnight = zonedMidnightToUtcMs("2026-07-15", "America/Toronto");
    expect(new Date(edtMidnight).toISOString()).toBe("2026-07-15T04:00:00.000Z");
  });
});

describe("convex/redirectPolicy", () => {
  const originalSiteUrl = process.env.SITE_URL;

  afterEach(() => {
    if (originalSiteUrl === undefined) delete process.env.SITE_URL;
    else process.env.SITE_URL = originalSiteUrl;
  });

  it("allows configured SITE_URL origins, subpath callbacks, and Electron RFC 8252 loopback", () => {
    process.env.SITE_URL = "https://meridian.aptorian.com, http://notch:5173";
    expect(getAllowedRedirectOrigins()).toContain("https://meridian.aptorian.com");
    expect(getAllowedRedirectOrigins()).toContain("http://notch:5173");

    expect(isAllowedReturnUrl("https://meridian.aptorian.com/")).toBe(true);
    expect(isAllowedReturnUrl("https://meridian.aptorian.com/subpath/")).toBe(true);
    expect(isAllowedReturnUrl("http://127.0.0.1:43210/callback")).toBe(true);
    expect(assertAllowedReturnUrl("http://notch:5173/")).toBe("http://notch:5173/");
  });

  it("rejects untrusted origins, credentials in URLs, and non-callback loopback paths", () => {
    process.env.SITE_URL = "https://meridian.aptorian.com";
    expect(isAllowedReturnUrl("https://evil.example.com/")).toBe(false);
    expect(isAllowedReturnUrl("https://user:pass@meridian.aptorian.com/")).toBe(false);
    expect(isAllowedReturnUrl("http://127.0.0.1:43210/other")).toBe(false);
    expect(isAllowedReturnUrl("http://127.0.0.1:80/callback")).toBe(false);
    expect(() => assertAllowedReturnUrl("javascript:alert(1)")).toThrow();
  });
});
