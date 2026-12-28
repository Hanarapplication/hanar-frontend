export const MAP_RANDOM_FREE_LIMIT = 50;
const GRID_SIZE = 6;

/**
 * Selects up to `limit` businesses randomly while spreading them across
 * different geographic parts (grid cells) of the candidates' bounding box.
 *
 * Uses caller-provided per-id random scores so the selection is:
 * - Fresh and random on every page mount (every free-tier business has a chance)
 * - Stable across re-renders / zoom / geocode updates within a single page visit
 */
export function selectRandomSpreadBusinesses<T extends { id: string; lat: number; lon: number }>(
  candidates: T[],
  limit: number,
  getBusinessScore: (id: string) => number,
  getCellScore: (cellKey: string) => number
): T[] {
  if (limit <= 0 || candidates.length === 0) return [];
  if (candidates.length <= limit) {
    return [...candidates].sort((a, b) => getBusinessScore(a.id) - getBusinessScore(b.id));
  }

  let minLat = Infinity;
  let maxLat = -Infinity;
  let minLon = Infinity;
  let maxLon = -Infinity;
  for (const item of candidates) {
    if (item.lat < minLat) minLat = item.lat;
    if (item.lat > maxLat) maxLat = item.lat;
    if (item.lon < minLon) minLon = item.lon;
    if (item.lon > maxLon) maxLon = item.lon;
  }

  const latSpan = maxLat - minLat;
  const lonSpan = maxLon - minLon;

  // If all businesses share the exact same coordinate, take a random subset.
  if (latSpan === 0 && lonSpan === 0) {
    return [...candidates]
      .sort((a, b) => getBusinessScore(a.id) - getBusinessScore(b.id))
      .slice(0, limit);
  }

  // Group free-tier businesses into spatial grid cells across the city/area.
  const buckets = new Map<string, T[]>();
  for (const item of candidates) {
    const row =
      latSpan > 0
        ? Math.min(GRID_SIZE - 1, Math.floor(((item.lat - minLat) / latSpan) * GRID_SIZE))
        : 0;
    const col =
      lonSpan > 0
        ? Math.min(GRID_SIZE - 1, Math.floor(((item.lon - minLon) / lonSpan) * GRID_SIZE))
        : 0;
    const key = `${row}:${col}`;
    const bucket = buckets.get(key);
    if (bucket) {
      bucket.push(item);
    } else {
      buckets.set(key, [item]);
    }
  }

  // Randomize cell traversal order and randomize businesses inside each cell.
  const orderedCells = Array.from(buckets.entries())
    .sort(([aKey], [bKey]) => getCellScore(aKey) - getCellScore(bKey))
    .map(([, items]) =>
      [...items].sort((a, b) => getBusinessScore(a.id) - getBusinessScore(b.id))
    );

  // Round-robin pick 1 random business from each cell until we reach `limit`.
  const picked: T[] = [];
  let depth = 0;
  while (picked.length < limit) {
    let addedInRound = false;
    for (const cell of orderedCells) {
      if (depth < cell.length) {
        picked.push(cell[depth]);
        addedInRound = true;
        if (picked.length >= limit) break;
      }
    }
    if (!addedInRound) break;
    depth += 1;
  }

  return picked;
}
