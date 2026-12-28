export const MAP_RANDOM_FREE_RATIO = 0.7;
const GRID_SIZE = 6;
const ROTATION_STORAGE_KEY = 'hanar_map_free_rotation_seen_v1';

/**
 * Returns the number of free-tier businesses to display on the map (70%).
 * Returns 0 when there are no candidates, and at least 1 when there is >= 1.
 */
export function getRandomFreeMapLimit(totalCandidates: number): number {
  if (totalCandidates <= 0) return 0;
  return Math.max(1, Math.min(totalCandidates, Math.round(totalCandidates * MAP_RANDOM_FREE_RATIO)));
}

/**
 * Reads the set of free-tier business IDs shown in the previous map visit
 * so the next visit can rotate the previously hidden 30% in first.
 */
export function loadLastShownFreeMapIds(): Set<string> {
  if (typeof window === 'undefined') return new Set();
  try {
    const raw = window.localStorage.getItem(ROTATION_STORAGE_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return new Set();
    return new Set(parsed.filter((id): id is string => typeof id === 'string'));
  } catch {
    return new Set();
  }
}

/**
 * Persists the free-tier business IDs shown during the current map visit.
 */
export function saveLastShownFreeMapIds(ids: string[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(ROTATION_STORAGE_KEY, JSON.stringify(ids));
  } catch {
    // Ignore storage quota or private-browsing errors.
  }
}

/**
 * Selects up to `limit` businesses randomly while spreading them across
 * different geographic parts (grid cells) of the candidates' bounding box.
 *
 * When `lastShownIds` is provided, businesses that were NOT shown in the
 * previous visit are prioritized within each cell so the hidden 30% rotate
 * in fairly on the next visit while staying random and geographically spread.
 *
 * Uses caller-provided per-id random scores so the selection is:
 * - Fresh and random on every page mount (every free-tier business rotates in)
 * - Stable across re-renders / zoom / geocode updates within a single page visit
 */
export function selectRandomSpreadBusinesses<T extends { id: string; lat: number; lon: number }>(
  candidates: T[],
  limit: number,
  getBusinessScore: (id: string) => number,
  getCellScore: (cellKey: string) => number,
  lastShownIds?: ReadonlySet<string>
): T[] {
  if (limit <= 0 || candidates.length === 0) return [];

  const compareBusinesses = (a: T, b: T): number => {
    if (lastShownIds && lastShownIds.size > 0) {
      const aSeen = lastShownIds.has(a.id) ? 1 : 0;
      const bSeen = lastShownIds.has(b.id) ? 1 : 0;
      if (aSeen !== bSeen) return aSeen - bSeen;
    }
    return getBusinessScore(a.id) - getBusinessScore(b.id);
  };

  if (candidates.length <= limit) {
    return [...candidates].sort(compareBusinesses);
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

  // If all businesses share the exact same coordinate, take a random rotated subset.
  if (latSpan === 0 && lonSpan === 0) {
    return [...candidates].sort(compareBusinesses).slice(0, limit);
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

  // Randomize cell traversal order and prioritize previously hidden businesses inside each cell.
  const orderedCells = Array.from(buckets.entries())
    .sort(([aKey], [bKey]) => getCellScore(aKey) - getCellScore(bKey))
    .map(([, items]) => [...items].sort(compareBusinesses));

  // Round-robin pick 1 business from each cell until we reach `limit`.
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
