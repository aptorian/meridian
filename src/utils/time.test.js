import { describe, it, expect } from "vitest";
import {
  addDays,
  blocksOverlap,
  findEmptyRange,
  formatTime,
  getRollingSyncWindow,
  isDateFrozen,
  isDateInActiveSyncWindow,
  normalizeBlock,
  normalizeBlocksMap,
  startOfWeekStr,
} from "./time";

describe("time utilities", () => {
  it("formats minutes from midnight cleanly", () => {
    expect(formatTime(0)).toBe("12am");
    expect(formatTime(6 * 60)).toBe("6am");
    expect(formatTime(9 * 60 + 30)).toBe("9:30am");
    expect(formatTime(12 * 60)).toBe("12pm");
    expect(formatTime(15 * 60 + 15)).toBe("3:15pm");
    expect(formatTime(24 * 60)).toBe("12am");
  });

  it("migrates legacy slot-based blocks to absolute clock minutes without shifting on hoursStart change", () => {
    const legacy = { id: "1", title: "Deep Work", startSlot: 8, endSlot: 16, colorIndex: 2, tagId: null };
    // With legacy hoursStart = 6, slot 8 = 8:00am (480), slot 16 = 10:00am (600)
    const migrated = normalizeBlock(legacy, 6);
    expect(migrated.startMin).toBe(480);
    expect(migrated.endMin).toBe(600);
    expect(migrated.title).toBe("Deep Work");

    // Re-normalizing with a different hoursStart keeps exact clock times!
    const again = normalizeBlock(migrated, 8);
    expect(again.startMin).toBe(480);
    expect(again.endMin).toBe(600);
  });

  it("normalizes both flat array and date-keyed maps", () => {
    const map = normalizeBlocksMap({
      "2026-11-29": [{ id: "a", title: "Focus", startSlot: 4, endSlot: 8, colorIndex: 1 }],
    }, 6);
    expect(map["2026-11-29"]).toHaveLength(1);
    expect(map["2026-11-29"][0].startMin).toBe(420);
    expect(map["2026-11-29"][0].endMin).toBe(480);
  });

  it("computes rolling active sync window and freezes previous weeks", () => {
    // 2026-11-29 is a Sunday -> ISO week starts Monday 2026-11-23
    expect(startOfWeekStr("2026-11-29")).toBe("2026-11-23");
    const win = getRollingSyncWindow("2026-11-29");
    expect(win.activeStart).toBe("2026-11-23");
    expect(win.activeEnd).toBe("2026-12-13"); // 3 full weeks (Mon Nov 23 -> Sun Dec 13)
    expect(win.lookbackStart).toBe("2026-11-09"); // 2 weeks prior

    expect(isDateInActiveSyncWindow("2026-11-23", "2026-11-29")).toBe(true);
    expect(isDateInActiveSyncWindow("2026-12-13", "2026-11-29")).toBe(true);
    expect(isDateInActiveSyncWindow("2026-11-22", "2026-11-29")).toBe(false);
    expect(isDateFrozen("2026-11-22", "2026-11-29")).toBe(true);
    expect(isDateFrozen("2026-11-23", "2026-11-29")).toBe(false);
  });

  it("finds empty ranges up to 60 minutes without overlapping existing blocks", () => {
    const blocks = [{ id: "1", startMin: 540, endMin: 600 }]; // 9:00-10:00
    expect(findEmptyRange(blocks, 540, 360, 1320)).toBeNull();
    expect(findEmptyRange(blocks, 510, 360, 1320)).toEqual({ startMin: 510, endMin: 540 });
    expect(findEmptyRange(blocks, 600, 360, 1320)).toEqual({ startMin: 600, endMin: 660 });
    expect(blocksOverlap(blocks, 585, 615)).toBe(true);
    expect(blocksOverlap(blocks, 600, 660)).toBe(false);
    expect(addDays("2026-11-29", 2)).toBe("2026-12-01");
  });
});
