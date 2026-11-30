import { describe, it, expect } from "vitest";
import {
  buildCalendarEventsByDateMap,
  extractMeetingLink,
  mapGoogleEventToLocalDays,
  mergeActiveAndFrozenCalendarDays,
} from "./calendarSync";
import { getRollingSyncWindow } from "./time";

describe("extractMeetingLink", () => {
  it("returns hangoutLink when it is a valid https URL", () => {
    const ev = {
      hangoutLink: "https://meet.google.com/abc-defg-hij",
      conferenceData: {
        entryPoints: [
          { entryPointType: "more", uri: "https://tel.meet/abc-defg-hij?pin=123" },
        ],
      },
    };
    expect(extractMeetingLink(ev)).toBe("https://meet.google.com/abc-defg-hij");
  });

  it("trims whitespace around valid meeting URLs", () => {
    expect(
      extractMeetingLink({ hangoutLink: "  https://meet.google.com/xyz-1234-abc  " })
    ).toBe("https://meet.google.com/xyz-1234-abc");
  });

  it("prefers conferenceData video entryPoints over more regardless of order", () => {
    const ev = {
      conferenceData: {
        entryPoints: [
          { entryPointType: "phone", uri: "tel:+1-555-0100" },
          { entryPointType: "more", uri: "https://example.com/more-info" },
          { entryPointType: "video", uri: "https://zoom.us/j/987654321" },
        ],
      },
    };
    expect(extractMeetingLink(ev)).toBe("https://zoom.us/j/987654321");
  });

  it("falls back to more entryPoint when no valid video entryPoint exists", () => {
    const ev = {
      conferenceData: {
        entryPoints: [
          { entryPointType: "phone", uri: "tel:+1-555-0100" },
          { entryPointType: "video", uri: "sip:room@conference.example.com" },
          { entryPointType: "more", uri: "https://tel.meet/abc-defg-hij?pin=999" },
        ],
      },
    };
    expect(extractMeetingLink(ev)).toBe("https://tel.meet/abc-defg-hij?pin=999");
  });

  it("prefers https over http among multiple video entryPoints", () => {
    const ev = {
      conferenceData: {
        entryPoints: [
          { entryPointType: "video", uri: "http://legacy.meet.example.com/room" },
          { entryPointType: "video", uri: "https://secure.meet.example.com/room" },
        ],
      },
    };
    expect(extractMeetingLink(ev)).toBe("https://secure.meet.example.com/room");
  });

  it("rejects non-http(s) URLs and falls through to safe conference links", () => {
    const unsafeOnly = {
      hangoutLink: "javascript:alert(1)",
      conferenceData: {
        entryPoints: [
          { entryPointType: "video", uri: "data:text/html,<script>alert(1)</script>" },
          { entryPointType: "more", uri: "file:///etc/passwd" },
        ],
      },
    };
    expect(extractMeetingLink(unsafeOnly)).toBeNull();

    const unsafeHangoutWithSafeVideo = {
      hangoutLink: "javascript:void(0)",
      conferenceData: {
        entryPoints: [{ entryPointType: "video", uri: "https://teams.microsoft.com/l/meetup-join/abc" }],
      },
    };
    expect(extractMeetingLink(unsafeHangoutWithSafeVideo)).toBe(
      "https://teams.microsoft.com/l/meetup-join/abc"
    );
  });

  it("returns null for empty, null, or phone-only events", () => {
    expect(extractMeetingLink(null)).toBeNull();
    expect(extractMeetingLink(undefined)).toBeNull();
    expect(extractMeetingLink({})).toBeNull();
    expect(
      extractMeetingLink({
        conferenceData: { entryPoints: [{ entryPointType: "phone", uri: "tel:+15551234567" }] },
      })
    ).toBeNull();
  });
});

describe("mapGoogleEventToLocalDays", () => {
  const baseMeta = {
    accountId: "acct_1",
    accountEmail: "adam@example.com",
    calendarId: "primary",
    calendarName: "Work",
    calendarColor: "#7A9BBF",
  };

  it("maps a timed event deterministically across different IANA timezones", () => {
    // 2026-11-30T01:00:00Z -> 2026-11-30T02:30:00Z
    // In America/New_York (UTC-5): 2026-11-29 20:00 -> 21:30 (1200..1290)
    // In Asia/Tokyo (UTC+9): 2026-11-30 10:00 -> 11:30 (600..690)
    // In Asia/Kolkata (UTC+5:30): 2026-11-30 06:30 -> 08:00 (390..480)
    const rawEvent = {
      id: "evt_tz_1",
      status: "confirmed",
      summary: "Global Sync",
      start: { dateTime: "2026-11-30T01:00:00Z" },
      end: { dateTime: "2026-11-30T02:30:00Z" },
      hangoutLink: "https://meet.google.com/aaa-bbbb-ccc",
      htmlLink: "https://www.google.com/calendar/event?eid=123",
      etag: '"etag-1"',
    };

    const ny = mapGoogleEventToLocalDays(rawEvent, { ...baseMeta, timeZone: "America/New_York" });
    expect(ny).toHaveLength(1);
    expect(ny[0].date).toBe("2026-11-29");
    expect(ny[0].event).toEqual({
      key: "acct_1:primary:evt_tz_1:2026-11-29",
      googleEventId: "evt_tz_1",
      accountId: "acct_1",
      accountEmail: "adam@example.com",
      calendarId: "primary",
      calendarName: "Work",
      calendarColor: "#7A9BBF",
      title: "Global Sync",
      startMin: 1200,
      endMin: 1290,
      meetingLink: "https://meet.google.com/aaa-bbbb-ccc",
      htmlLink: "https://www.google.com/calendar/event?eid=123",
      etag: '"etag-1"',
      status: "confirmed",
    });

    const tokyo = mapGoogleEventToLocalDays(rawEvent, { ...baseMeta, timeZone: "Asia/Tokyo" });
    expect(tokyo).toHaveLength(1);
    expect(tokyo[0].date).toBe("2026-11-30");
    expect(tokyo[0].event.key).toBe("acct_1:primary:evt_tz_1:2026-11-30");
    expect(tokyo[0].event.startMin).toBe(600);
    expect(tokyo[0].event.endMin).toBe(690);

    const kolkata = mapGoogleEventToLocalDays(rawEvent, { ...baseMeta, timeZone: "Asia/Kolkata" });
    expect(kolkata).toHaveLength(1);
    expect(kolkata[0].date).toBe("2026-11-30");
    expect(kolkata[0].event.startMin).toBe(390);
    expect(kolkata[0].event.endMin).toBe(480);
  });

  it("skips all-day events, cancelled events, and invalid timestamps", () => {
    const allDay = {
      id: "evt_allday",
      status: "confirmed",
      summary: "Holiday",
      start: { date: "2026-11-29" },
      end: { date: "2026-11-30" },
    };
    const cancelled = {
      id: "evt_cancelled",
      status: "cancelled",
      summary: "Cancelled Meeting",
      start: { dateTime: "2026-11-29T14:00:00Z" },
      end: { dateTime: "2026-11-29T15:00:00Z" },
    };
    const inverted = {
      id: "evt_bad_range",
      summary: "Backwards",
      start: { dateTime: "2026-11-29T16:00:00Z" },
      end: { dateTime: "2026-11-29T15:00:00Z" },
    };
    const zeroSubMinute = {
      id: "evt_submin",
      summary: "Blink",
      start: { dateTime: "2026-11-29T15:00:00Z" },
      end: { dateTime: "2026-11-29T15:00:30Z" },
    };

    expect(mapGoogleEventToLocalDays(allDay, { ...baseMeta, timeZone: "UTC" })).toEqual([]);
    expect(mapGoogleEventToLocalDays(cancelled, { ...baseMeta, timeZone: "UTC" })).toEqual([]);
    expect(mapGoogleEventToLocalDays(inverted, { ...baseMeta, timeZone: "UTC" })).toEqual([]);
    expect(mapGoogleEventToLocalDays(zeroSubMinute, { ...baseMeta, timeZone: "UTC" })).toEqual([]);
    expect(mapGoogleEventToLocalDays(null, { ...baseMeta, timeZone: "UTC" })).toEqual([]);
    expect(
      mapGoogleEventToLocalDays(
        { start: { dateTime: "2026-11-29T14:00:00Z" }, end: { dateTime: "2026-11-29T15:00:00Z" } },
        { ...baseMeta, timeZone: "UTC" }
      )
    ).toEqual([]);
  });

  it("handles events ending at exact local midnight without emitting a zero-length next-day segment", () => {
    const rawEvent = {
      id: "evt_midnight_end",
      summary: "Late Deploy",
      start: { dateTime: "2026-11-29T22:00:00-05:00" },
      end: { dateTime: "2026-11-30T00:00:00-05:00" },
    };
    const mapped = mapGoogleEventToLocalDays(rawEvent, {
      ...baseMeta,
      timeZone: "America/New_York",
    });

    expect(mapped).toHaveLength(1);
    expect(mapped[0].date).toBe("2026-11-29");
    expect(mapped[0].event.startMin).toBe(1320);
    expect(mapped[0].event.endMin).toBe(1440);
  });

  it("splits overnight events crossing midnight across both local dates with unique keys", () => {
    const rawEvent = {
      id: "evt_overnight",
      summary: "Night Shift",
      start: { dateTime: "2026-11-29T23:00:00-05:00" },
      end: { dateTime: "2026-11-30T02:30:00-05:00" },
    };
    const mapped = mapGoogleEventToLocalDays(rawEvent, {
      ...baseMeta,
      timeZone: "America/New_York",
    });

    expect(mapped).toHaveLength(2);
    expect(mapped[0].date).toBe("2026-11-29");
    expect(mapped[0].event.key).toBe("acct_1:primary:evt_overnight:2026-11-29");
    expect(mapped[0].event.startMin).toBe(1380);
    expect(mapped[0].event.endMin).toBe(1440);

    expect(mapped[1].date).toBe("2026-11-30");
    expect(mapped[1].event.key).toBe("acct_1:primary:evt_overnight:2026-11-30");
    expect(mapped[1].event.startMin).toBe(0);
    expect(mapped[1].event.endMin).toBe(150);
  });

  it("splits multi-day timed events across year boundaries including full middle days", () => {
    const rawEvent = {
      id: "evt_newyear",
      summary: "On-Call Rotation",
      start: { dateTime: "2026-12-31T18:00:00Z" },
      end: { dateTime: "2027-01-02T09:15:00Z" },
    };
    const mapped = mapGoogleEventToLocalDays(rawEvent, {
      ...baseMeta,
      timeZone: "UTC",
    });

    expect(mapped.map((m) => [m.date, m.event.startMin, m.event.endMin])).toEqual([
      ["2026-12-31", 1080, 1440],
      ["2027-01-01", 0, 1440],
      ["2027-01-02", 0, 555],
    ]);
    expect(new Set(mapped.map((m) => m.event.key)).size).toBe(3);
  });

  it("handles DST spring-forward and fall-back transitions cleanly", () => {
    // 2026-03-08 in America/New_York: 02:00 jumps to 03:00 (1 hour elapsed -> 01:30 EST to 03:30 EDT)
    const springEvent = {
      id: "evt_dst_spring",
      summary: "Spring Maintenance",
      start: { dateTime: "2026-03-08T01:30:00-05:00" },
      end: { dateTime: "2026-03-08T03:30:00-04:00" },
    };
    const springMapped = mapGoogleEventToLocalDays(springEvent, {
      ...baseMeta,
      timeZone: "America/New_York",
    });
    expect(springMapped).toHaveLength(1);
    expect(springMapped[0].date).toBe("2026-03-08");
    expect(springMapped[0].event.startMin).toBe(90);
    expect(springMapped[0].event.endMin).toBe(210);

    // 2026-11-01 in America/New_York: 01:45 EDT -> 01:15 EST is 30 real minutes across fallback
    const fallEvent = {
      id: "evt_dst_fall",
      summary: "Fallback Check",
      start: { dateTime: "2026-11-01T01:45:00-04:00" },
      end: { dateTime: "2026-11-01T01:15:00-05:00" },
    };
    const fallMapped = mapGoogleEventToLocalDays(fallEvent, {
      ...baseMeta,
      timeZone: "America/New_York",
    });
    expect(fallMapped).toHaveLength(1);
    expect(fallMapped[0].date).toBe("2026-11-01");
    expect(fallMapped[0].event.startMin).toBe(105);
    expect(fallMapped[0].event.endMin).toBe(135);
  });

  it("applies safe defaults for missing summary, color, and unsafe htmlLink", () => {
    const rawEvent = {
      id: "evt_minimal",
      summary: "   ",
      start: { dateTime: "2026-11-29T10:00:00Z" },
      end: { dateTime: "2026-11-29T11:00:00Z" },
      htmlLink: "javascript:alert(1)",
    };
    const [entry] = mapGoogleEventToLocalDays(rawEvent, {
      accountId: "a1",
      calendarId: "c1",
      timeZone: "UTC",
    });
    expect(entry.event.title).toBe("(No title)");
    expect(entry.event.calendarColor).toBe("#7A9BBF");
    expect(entry.event.htmlLink).toBeNull();
    expect(entry.event.meetingLink).toBeNull();
  });
});

describe("mergeActiveAndFrozenCalendarDays", () => {
  const mkEvent = (id, startMin, endMin, date = "2026-11-25") => ({
    key: `acct:cal:${id}:${date}`,
    googleEventId: id,
    title: `Event ${id}`,
    startMin,
    endMin,
  });

  it("preserves past days as frozen, replaces active window days, and drops post-window days", () => {
    const { activeStart, activeEnd } = getRollingSyncWindow("2026-11-29");
    // activeStart = "2026-11-23", activeEnd = "2026-12-13"

    const existingDays = [
      {
        date: "2026-11-15",
        frozen: true,
        events: [mkEvent("already_frozen", 540, 600, "2026-11-15")],
      },
      {
        // Newly crossed into frozen zone when the week rolled over!
        date: "2026-11-22",
        frozen: false,
        events: [mkEvent("just_froze", 600, 660, "2026-11-22")],
      },
      {
        // Inside active window — should be replaced by incomingActiveDays
        date: "2026-11-24",
        frozen: false,
        events: [mkEvent("stale_active", 540, 600, "2026-11-24")],
      },
      {
        // Inside active window but absent from incoming — should be removed
        date: "2026-11-26",
        frozen: false,
        events: [mkEvent("deleted_event", 720, 780, "2026-11-26")],
      },
      {
        // Strictly after activeEnd — should be dropped from cache
        date: "2026-12-20",
        frozen: false,
        events: [mkEvent("too_far_existing", 540, 600, "2026-12-20")],
      },
    ];

    const incomingActiveDays = [
      {
        // Attempt to overwrite a frozen day — MUST be ignored
        date: "2026-11-22",
        events: [mkEvent("should_not_overwrite", 480, 540, "2026-11-22")],
      },
      {
        date: "2026-11-24",
        events: [mkEvent("fresh_active", 900, 960, "2026-11-24")],
      },
      {
        // Boundary dates activeStart and activeEnd are inclusive
        date: activeStart,
        events: [mkEvent("start_boundary", 480, 540, activeStart)],
      },
      {
        date: activeEnd,
        events: [mkEvent("end_boundary", 600, 660, activeEnd)],
      },
      {
        // Strictly after activeEnd — MUST be dropped
        date: "2026-12-14",
        events: [mkEvent("too_far_incoming", 540, 600, "2026-12-14")],
      },
    ];

    const merged = mergeActiveAndFrozenCalendarDays({
      existingDays,
      incomingActiveDays,
      activeStart,
      activeEnd,
    });

    expect(merged.map((d) => ({ date: d.date, frozen: d.frozen, ids: d.events.map((e) => e.googleEventId) }))).toEqual([
      { date: "2026-11-15", frozen: true, ids: ["already_frozen"] },
      { date: "2026-11-22", frozen: true, ids: ["just_froze"] },
      { date: "2026-11-23", frozen: false, ids: ["start_boundary"] },
      { date: "2026-11-24", frozen: false, ids: ["fresh_active"] },
      { date: "2026-12-13", frozen: false, ids: ["end_boundary"] },
    ]);
  });

  it("keeps frozen history intact even when account is disconnected (empty incomingActiveDays)", () => {
    const existingDays = [
      { date: "2026-11-20", frozen: true, events: [mkEvent("hist", 540, 600, "2026-11-20")] },
      { date: "2026-11-25", frozen: false, events: [mkEvent("active", 540, 600, "2026-11-25")] },
    ];

    const merged = mergeActiveAndFrozenCalendarDays({
      existingDays,
      incomingActiveDays: [],
      activeStart: "2026-11-23",
      activeEnd: "2026-12-13",
    });

    expect(merged).toEqual([
      { date: "2026-11-20", frozen: true, events: [mkEvent("hist", 540, 600, "2026-11-20")] },
    ]);
  });

  it("deduplicates incoming active events by key and sorts them by startMin", () => {
    const evLate = mkEvent("late", 900, 960, "2026-11-25");
    const evEarly = mkEvent("early", 540, 600, "2026-11-25");
    const evMid = mkEvent("mid", 600, 660, "2026-11-25");
    const evEarlyUpdated = { ...evEarly, title: "Event early (updated)" };

    const merged = mergeActiveAndFrozenCalendarDays({
      existingDays: [],
      incomingActiveDays: [
        { date: "2026-11-25", events: [evLate, evEarly] },
        { date: "2026-11-25", events: [evMid, evEarlyUpdated] },
      ],
      activeStart: "2026-11-23",
      activeEnd: "2026-12-13",
    });

    expect(merged).toHaveLength(1);
    expect(merged[0].frozen).toBe(false);
    expect(merged[0].events.map((e) => e.googleEventId)).toEqual(["early", "mid", "late"]);
    expect(merged[0].events[0].title).toBe("Event early (updated)");
  });

  it("does not mutate input existingDays or incomingActiveDays", () => {
    const existing = [
      { date: "2026-11-20", frozen: false, events: [mkEvent("past", 540, 600, "2026-11-20")] },
    ];
    const incoming = [
      { date: "2026-11-25", events: [mkEvent("b", 700, 760, "2026-11-25"), mkEvent("a", 500, 560, "2026-11-25")] },
    ];

    mergeActiveAndFrozenCalendarDays({
      existingDays: existing,
      incomingActiveDays: incoming,
      activeStart: "2026-11-23",
      activeEnd: "2026-12-13",
    });

    expect(existing[0].frozen).toBe(false);
    expect(incoming[0].events[0].googleEventId).toBe("b");
  });
});

describe("buildCalendarEventsByDateMap", () => {
  it("converts an array of calendar day docs into a date-keyed lookup map", () => {
    const ev1 = { key: "k1", title: "Standup", startMin: 540, endMin: 570 };
    const ev2 = { key: "k2", title: "Retro", startMin: 840, endMin: 900 };
    const map = buildCalendarEventsByDateMap([
      { date: "2026-11-20", events: [ev1], frozen: true },
      { date: "2026-11-29", events: [ev2], frozen: false },
    ]);

    expect(map).toEqual({
      "2026-11-20": [ev1],
      "2026-11-29": [ev2],
    });
  });

  it("handles invalid inputs and missing events arrays gracefully", () => {
    expect(buildCalendarEventsByDateMap(null)).toEqual({});
    expect(buildCalendarEventsByDateMap(undefined)).toEqual({});
    expect(
      buildCalendarEventsByDateMap([
        null,
        { date: "", events: [] },
        { date: "2026-11-29", events: null, frozen: false },
      ])
    ).toEqual({
      "2026-11-29": [],
    });
  });
});
