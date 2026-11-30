import { describe, it, expect } from "vitest";
import { computeLaneLayout } from "./lanes";

describe("computeLaneLayout", () => {
  it("clusters overlaps so an overlap in the morning does not shrink afternoon blocks", () => {
    const layout = computeLaneLayout([
      { id: "morning-a", startMin: 540, endMin: 600 },
      { id: "morning-b", startMin: 570, endMin: 630 },
      { id: "afternoon", startMin: 840, endMin: 900 },
    ]);

    expect(layout["morning-a"]).toEqual({ laneIndex: 0, totalLanes: 2 });
    expect(layout["morning-b"]).toEqual({ laneIndex: 1, totalLanes: 2 });
    expect(layout["afternoon"]).toEqual({ laneIndex: 0, totalLanes: 1 });
  });

  it("handles back-to-back non-overlapping items in a single lane", () => {
    const layout = computeLaneLayout([
      { id: "a", startMin: 540, endMin: 600 },
      { id: "b", startMin: 600, endMin: 660 },
    ]);
    expect(layout["a"]).toEqual({ laneIndex: 0, totalLanes: 1 });
    expect(layout["b"]).toEqual({ laneIndex: 0, totalLanes: 1 });
  });
});
