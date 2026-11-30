import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import {
  DARK_VARIANT_KEY,
  DEFAULT_HOURS_END,
  DEFAULT_HOURS_START,
  FROZEN_CALENDAR_KEY,
  HOURS_KEY,
  MUTE_KEY,
  NOTES_KEY,
  QUOTE_CATEGORIES_KEY,
  STORAGE_KEY,
  TAGS_KEY,
  THEME_KEY,
} from "../constants/storage";
import {
  clearOfflineDirty,
  clearUserLocalData,
  isOfflineDirty,
  markOfflineDirty,
  parseNotesObject,
  readAllStoredBlocks,
  readFrozenCalendarEvents,
  readLastCloudUserId,
  readStoredDarkVariant,
  readStoredHours,
  readStoredMuted,
  readStoredNotes,
  readStoredQuoteCategories,
  readStoredTags,
  readStoredTheme,
  writeAllStoredBlocks,
  writeFrozenCalendarEvents,
  writeLastCloudUserId,
  writeStoredHours,
  writeStoredNotes,
} from "./storage";
import { todayStr } from "./time";

describe("storage utilities", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe("hours persistence", () => {
    it("returns defaults when storage is empty or corrupted", () => {
      expect(readStoredHours()).toEqual({ start: DEFAULT_HOURS_START, end: DEFAULT_HOURS_END });

      localStorage.setItem(HOURS_KEY, "{not-json");
      expect(readStoredHours()).toEqual({ start: DEFAULT_HOURS_START, end: DEFAULT_HOURS_END });
    });

    it("round-trips valid hours and rejects out-of-range or inverted values", () => {
      writeStoredHours(7, 21);
      expect(readStoredHours()).toEqual({ start: 7, end: 21 });

      // Inverted range: end <= start falls back to default end
      localStorage.setItem(HOURS_KEY, JSON.stringify({ start: 10, end: 8 }));
      expect(readStoredHours()).toEqual({ start: 10, end: DEFAULT_HOURS_END });

      // Out-of-bounds start and end
      localStorage.setItem(HOURS_KEY, JSON.stringify({ start: -1, end: 25 }));
      expect(readStoredHours()).toEqual({ start: DEFAULT_HOURS_START, end: DEFAULT_HOURS_END });
    });

    it("handles localStorage errors gracefully", () => {
      vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
        throw new Error("QuotaExceededError");
      });
      expect(() => writeStoredHours(8, 20)).not.toThrow();

      vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
        throw new Error("SecurityError");
      });
      expect(readStoredHours()).toEqual({ start: DEFAULT_HOURS_START, end: DEFAULT_HOURS_END });
    });
  });

  describe("blocks persistence & legacy migration", () => {
    it("returns empty object when missing or corrupted", () => {
      expect(readAllStoredBlocks()).toEqual({});
      localStorage.setItem(STORAGE_KEY, "bad-json");
      expect(readAllStoredBlocks()).toEqual({});
    });

    it("migrates legacy slot-based blocks and flat arrays cleanly", () => {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify([{ id: "legacy-1", title: "Writing", startSlot: 4, endSlot: 8, colorIndex: 1 }])
      );
      const migrated = readAllStoredBlocks(6);
      const today = todayStr();
      expect(migrated[today]).toHaveLength(1);
      expect(migrated[today][0].startMin).toBe(420);
      expect(migrated[today][0].endMin).toBe(480);
      expect(migrated[today][0].title).toBe("Writing");
    });

    it("round-trips normalized minute-based blocks without shifting on hoursStart change", () => {
      const blocksByDate = {
        "2026-11-29": [
          {
            id: "blk-1",
            title: "Deep Work",
            startMin: 540,
            endMin: 660,
            colorIndex: 3,
            tagId: "tag-1",
            googleEventId: null,
            googleCalendarId: null,
            googleAccountId: null,
            googleEtag: null,
            updatedAt: 1700000000000,
          },
        ],
      };
      writeAllStoredBlocks(blocksByDate);
      const loaded = readAllStoredBlocks(9);
      expect(loaded["2026-11-29"][0].startMin).toBe(540);
      expect(loaded["2026-11-29"][0].endMin).toBe(660);
      expect(loaded["2026-11-29"][0].tagId).toBe("tag-1");
    });
  });

  describe("notes parsing & sanitization", () => {
    it("sanitizes HTML strings in note objects and skips non-string entries", () => {
      const parsed = parseNotesObject({
        _general: '<div>Hello</div><script>alert("xss")</script>',
        blk1: '<b onclick="steal()">Bold</b>',
        invalid: 123,
      });
      expect(parsed._general).toContain("<div>Hello</div>");
      expect(parsed._general).not.toContain("<script");
      expect(parsed.blk1).toContain("<b>Bold</b>");
      expect(parsed.blk1).not.toContain("onclick");
      expect(parsed.invalid).toBeUndefined();
    });

    it("migrates legacy plain HTML string into _general and parses JSON-encoded objects", () => {
      const fromLegacy = parseNotesObject('<p>Legacy note</p><img src="x" onerror="alert(1)" />');
      expect(fromLegacy._general).toContain("<p>Legacy note</p>");
      expect(fromLegacy._general).not.toContain("onerror");

      const fromJson = parseNotesObject(JSON.stringify({ _general: "<i>Italics</i>" }));
      expect(fromJson).toEqual({ _general: "<i>Italics</i>" });

      expect(parseNotesObject(null)).toEqual({});
      expect(parseNotesObject([])).toEqual({});
    });

    it("round-trips notes through localStorage", () => {
      writeStoredNotes({ _general: "<p>Plan the week</p>" });
      expect(readStoredNotes()).toEqual({ _general: "<p>Plan the week</p>" });
    });
  });

  describe("tags, theme, dark variant, muted, and quote categories", () => {
    it("reads stored tags with safe array fallback", () => {
      expect(readStoredTags()).toEqual([]);
      localStorage.setItem(TAGS_KEY, JSON.stringify({ not: "an array" }));
      expect(readStoredTags()).toEqual([]);

      const tags = [{ id: "t1", name: "Focus", colorIndex: 2 }];
      localStorage.setItem(TAGS_KEY, JSON.stringify(tags));
      expect(readStoredTags()).toEqual(tags);
    });

    it("reads stored theme and dark variant with validation", () => {
      expect(readStoredTheme()).toBe("light");
      localStorage.setItem(THEME_KEY, "nonexistent");
      expect(readStoredTheme()).toBe("light");
      localStorage.setItem(THEME_KEY, "dark");
      expect(readStoredTheme()).toBe("dark");

      expect(readStoredDarkVariant()).toBe("default");
      localStorage.setItem(DARK_VARIANT_KEY, "invalidVariant");
      expect(readStoredDarkVariant()).toBe("default");
      localStorage.setItem(DARK_VARIANT_KEY, "coolMineral");
      expect(readStoredDarkVariant()).toBe("coolMineral");
    });

    it("reads muted flag strictly", () => {
      expect(readStoredMuted()).toBe(false);
      localStorage.setItem(MUTE_KEY, "false");
      expect(readStoredMuted()).toBe(false);
      localStorage.setItem(MUTE_KEY, "true");
      expect(readStoredMuted()).toBe(true);
    });

    it("reads quote categories and defaults to stoic when empty or invalid", () => {
      expect(readStoredQuoteCategories()).toEqual(["stoic"]);
      localStorage.setItem(QUOTE_CATEGORIES_KEY, JSON.stringify([]));
      expect(readStoredQuoteCategories()).toEqual(["stoic"]);
      localStorage.setItem(QUOTE_CATEGORIES_KEY, "corrupt");
      expect(readStoredQuoteCategories()).toEqual(["stoic"]);

      localStorage.setItem(QUOTE_CATEGORIES_KEY, JSON.stringify(["stoic", "zen"]));
      expect(readStoredQuoteCategories()).toEqual(["stoic", "zen"]);
    });
  });

  describe("frozen calendar events & clearUserLocalData", () => {
    it("round-trips frozen calendar event maps and rejects arrays or corrupt JSON", () => {
      expect(readFrozenCalendarEvents()).toEqual({});
      localStorage.setItem(FROZEN_CALENDAR_KEY, "[]");
      expect(readFrozenCalendarEvents()).toEqual({});
      localStorage.setItem(FROZEN_CALENDAR_KEY, "{broken");
      expect(readFrozenCalendarEvents()).toEqual({});

      const frozen = {
        "2026-11-20": [{ key: "sub:c:1:540", title: "Past Sync", startMin: 540, endMin: 600 }],
      };
      writeFrozenCalendarEvents(frozen, "user_a");
      expect(readFrozenCalendarEvents("user_a")).toEqual(frozen);
      expect(readFrozenCalendarEvents("user_b")).toEqual({});

      markOfflineDirty();
      writeLastCloudUserId("user_a");
      expect(isOfflineDirty()).toBe(true);
      expect(readLastCloudUserId()).toBe("user_a");
      clearOfflineDirty();
      expect(isOfflineDirty()).toBe(false);
    });

    it("clears all user data and legacy calendar keys while keeping local UI preferences", () => {
      localStorage.setItem(STORAGE_KEY, "{}");
      localStorage.setItem(NOTES_KEY, "{}");
      localStorage.setItem(TAGS_KEY, "[]");
      localStorage.setItem(FROZEN_CALENDAR_KEY, "{}");
      localStorage.setItem("timeblock-cal-enabled", "true");
      localStorage.setItem("timeblock-cal-ids", '["primary"]');
      localStorage.setItem("timeblock-cal-provider-token", "tok");
      localStorage.setItem("timeblock-cal-provider-refresh-token", "ref");
      localStorage.setItem("timeblock-cal-connecting", "true");

      // UI preferences should survive logout/reset
      localStorage.setItem(THEME_KEY, "dark");
      localStorage.setItem(HOURS_KEY, JSON.stringify({ start: 7, end: 21 }));
      localStorage.setItem(MUTE_KEY, "true");

      clearUserLocalData();

      expect(localStorage.getItem(STORAGE_KEY)).toBeNull();
      expect(localStorage.getItem(NOTES_KEY)).toBeNull();
      expect(localStorage.getItem(TAGS_KEY)).toBeNull();
      expect(localStorage.getItem(FROZEN_CALENDAR_KEY)).toBeNull();
      expect(localStorage.getItem("timeblock-cal-enabled")).toBeNull();
      expect(localStorage.getItem("timeblock-cal-ids")).toBeNull();
      expect(localStorage.getItem("timeblock-cal-provider-token")).toBeNull();
      expect(localStorage.getItem("timeblock-cal-provider-refresh-token")).toBeNull();
      expect(localStorage.getItem("timeblock-cal-connecting")).toBeNull();

      expect(localStorage.getItem(THEME_KEY)).toBe("dark");
      expect(localStorage.getItem(HOURS_KEY)).toBe(JSON.stringify({ start: 7, end: 21 }));
      expect(localStorage.getItem(MUTE_KEY)).toBe("true");
    });
  });
});
