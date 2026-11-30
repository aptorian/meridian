/**
 * Computes side-by-side lane layout for overlapping timeline items (blocks + calendar events).
 * Clusters items into overlapping connected components so an overlap at 9am does NOT shrink
 * an unrelated block at 3pm.
 *
 * Each item must have: `{ id: string, startMin: number, endMin: number }`.
 * Returns `{ [id]: { laneIndex, totalLanes } }`.
 */
export function computeLaneLayout(items) {
  if (!items || items.length === 0) return {};

  const sorted = [...items].sort(
    (a, b) => a.startMin - b.startMin || (b.endMin - b.startMin) - (a.endMin - a.startMin)
  );

  // Split into connected overlap clusters
  const clusters = [];
  let currentCluster = [];
  let clusterMaxEnd = -Infinity;

  for (const item of sorted) {
    if (currentCluster.length === 0 || item.startMin < clusterMaxEnd) {
      currentCluster.push(item);
      if (item.endMin > clusterMaxEnd) clusterMaxEnd = item.endMin;
    } else {
      clusters.push(currentCluster);
      currentCluster = [item];
      clusterMaxEnd = item.endMin;
    }
  }
  if (currentCluster.length > 0) clusters.push(currentCluster);

  const result = {};
  for (const cluster of clusters) {
    const lanes = [];
    for (const item of cluster) {
      let placed = false;
      for (let i = 0; i < lanes.length; i++) {
        if (lanes[i][lanes[i].length - 1].endMin <= item.startMin) {
          lanes[i].push(item);
          placed = true;
          break;
        }
      }
      if (!placed) lanes.push([item]);
    }
    const totalLanes = lanes.length;
    lanes.forEach((lane, laneIndex) => {
      lane.forEach((item) => {
        result[item.id] = { laneIndex, totalLanes };
      });
    });
  }

  return result;
}

export function getLaneStyle(laneLayout, laneKey, isVertical) {
  const info = laneLayout[laneKey];
  if (!info || info.totalLanes <= 1) return {};
  const pct = 100 / info.totalLanes;
  const offset = pct * info.laneIndex;
  if (isVertical) {
    return { left: `${offset}%`, width: `${pct}%`, right: "auto" };
  }
  return { top: `${offset}%`, height: `${pct}%`, bottom: "auto" };
}
