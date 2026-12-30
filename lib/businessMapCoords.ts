import { extractLatLonFromAddress, resolveLatLon } from '@/lib/geoDistance';
import {
  approximateMapAreaBounds,
  isValidMapAreaBounds,
  mapAreaBoundsFromOsmBbox,
  type MapAreaBounds,
  type MapAreaScopeLevel,
} from '@/lib/mapAreaBounds';
import {
  boundsFromRings,
  geoJsonToPolygonRings,
  hasValidAreaRings,
  type MapAreaRing,
} from '@/lib/mapAreaPolygon';

export type { MapAreaRing } from '@/lib/mapAreaPolygon';

export type GeocodedLocationArea = {
  lat: number;
  lon: number;
  bounds: MapAreaBounds;
  rings?: MapAreaRing[];
};

const GEOCODE_CACHE_KEY = 'hanar_business_geocode_cache';
const AREA_BOUNDS_CACHE_KEY = 'hanar_map_area_bounds_cache_v3';
const AREA_BOUNDS_CACHE_MAX = 25;
const AREA_BOUNDS_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
const FAILED_GEOCODE_TTL_MS = 10 * 60 * 1000; // 10 minutes

const inFlightAddressGeocodes = new Map<string, Promise<{ lat: number; lon: number } | null>>();
const addressGeocodeMemoryCache = new Map<string, { lat: number; lon: number }>();
const failedAddressGeocodes = new Map<string, number>();

const inFlightAreaGeocodes = new Map<string, Promise<GeocodedLocationArea | null>>();
const areaGeocodeMemoryCache = new Map<string, { ts: number; area: GeocodedLocationArea }>();

export type GeocodeCache = Record<string, { lat: number; lon: number }>;

function areaCacheKey(query: string, scopeLevel: MapAreaScopeLevel): string {
  return `${scopeLevel}:${query.trim().toLowerCase()}`;
}

export function readCachedLocationArea(
  query: string,
  scopeLevel: MapAreaScopeLevel = 'city'
): GeocodedLocationArea | null {
  const key = areaCacheKey(query, scopeLevel);
  if (!query.trim()) return null;

  const mem = areaGeocodeMemoryCache.get(key);
  if (mem && Date.now() - mem.ts < AREA_BOUNDS_CACHE_TTL_MS) {
    return mem.area;
  }

  if (typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem(AREA_BOUNDS_CACHE_KEY);
    if (!raw) return null;
    const map = JSON.parse(raw) as Record<string, { ts?: number; area?: GeocodedLocationArea }>;
    const entry = map?.[key];
    if (
      entry?.area &&
      typeof entry.ts === 'number' &&
      Date.now() - entry.ts < AREA_BOUNDS_CACHE_TTL_MS &&
      Number.isFinite(entry.area.lat) &&
      Number.isFinite(entry.area.lon) &&
      isValidMapAreaBounds(entry.area.bounds)
    ) {
      areaGeocodeMemoryCache.set(key, { ts: entry.ts, area: entry.area });
      return entry.area;
    }
  } catch {
    /* ignore storage errors */
  }
  return null;
}

export function writeCachedLocationArea(
  query: string,
  scopeLevel: MapAreaScopeLevel,
  area: GeocodedLocationArea
): void {
  const key = areaCacheKey(query, scopeLevel);
  if (!query.trim()) return;

  const now = Date.now();
  areaGeocodeMemoryCache.set(key, { ts: now, area });

  if (typeof window === 'undefined') return;
  try {
    const raw = localStorage.getItem(AREA_BOUNDS_CACHE_KEY);
    const parsed = raw
      ? (JSON.parse(raw) as Record<string, { ts: number; area: GeocodedLocationArea }>)
      : {};
    const next: Record<string, { ts: number; area: GeocodedLocationArea }> = {
      ...parsed,
      [key]: { ts: now, area },
    };
    const entries = Object.entries(next).sort((a, b) => (b[1]?.ts ?? 0) - (a[1]?.ts ?? 0));
    const trimmed = Object.fromEntries(entries.slice(0, AREA_BOUNDS_CACHE_MAX));
    localStorage.setItem(AREA_BOUNDS_CACHE_KEY, JSON.stringify(trimmed));
  } catch {
    /* ignore quota */
  }
}

export type ParsedAddress = {
  street: string;
  city: string;
  state: string;
  zip: string;
  country: string;
};

/** Normalize Supabase address: jsonb object, JSON string, or plain text. */
export function normalizeAddressInput(address: unknown): unknown {
  if (address == null) return null;
  if (typeof address === 'string') {
    const trimmed = address.trim();
    if (!trimmed) return null;
    if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
      try {
        return JSON.parse(trimmed) as unknown;
      } catch {
        return trimmed;
      }
    }
    return trimmed;
  }
  return address;
}

export function parseAddressValue(address: unknown): ParsedAddress {
  const empty = { street: '', city: '', state: '', zip: '', country: '' };
  const normalized = normalizeAddressInput(address);
  if (normalized == null) return empty;
  if (typeof normalized === 'string') return { ...empty, street: normalized };
  if (typeof normalized === 'object' && !Array.isArray(normalized)) {
    const o = normalized as Record<string, unknown>;
    return {
      street:
        [o.street, o.line1, o.line_1, o.address_line1]
          .map((p) => (p == null ? '' : String(p).trim()))
          .find(Boolean) || '',
      city:
        [o.city, o.town, o.locality, o.village]
          .map((p) => (p == null ? '' : String(p).trim()))
          .find(Boolean) || '',
      state:
        [o.state, o.state_code, o.province, o.region]
          .map((p) => (p == null ? '' : String(p).trim()))
          .find(Boolean) || '',
      zip:
        [o.zip, o.postal_code, o.postcode]
          .map((p) => (p == null ? '' : String(p).trim()))
          .find(Boolean) || '',
      country: typeof o.country === 'string' ? o.country.trim() : '',
    };
  }
  return empty;
}

function isValidCoord(lat: number, lon: number): boolean {
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return false;
  if (lat < -90 || lat > 90 || lon < -180 || lon > 180) return false;
  if (lat === 0 && lon === 0) return false;
  return true;
}

export function readGeocodeCache(): GeocodeCache {
  if (typeof window === 'undefined') return {};
  try {
    const raw = sessionStorage.getItem(GEOCODE_CACHE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as GeocodeCache;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function writeGeocodeCache(cache: GeocodeCache) {
  if (typeof window === 'undefined') return;
  try {
    sessionStorage.setItem(GEOCODE_CACHE_KEY, JSON.stringify(cache));
  } catch {
    /* ignore quota */
  }
}

/** Build a geocodable string from common Supabase address shapes. */
export function formatAddressForGeocode(address: unknown): string | null {
  const normalized = normalizeAddressInput(address);
  if (normalized == null) return null;

  if (typeof normalized === 'string') {
    const trimmed = normalized.trim();
    return trimmed.length > 3 ? trimmed : null;
  }

  if (typeof normalized === 'object' && !Array.isArray(normalized)) {
    const a = normalized as Record<string, unknown>;
    const parts = [
      a.street,
      a.line1,
      a.line_1,
      a.address_line1,
      a.address,
      a.full_address,
      a.city ?? a.town ?? a.locality ?? a.village,
      a.state ?? a.state_code ?? a.province ?? a.region,
      a.zip ?? a.postal_code ?? a.postcode,
      a.country,
    ]
      .map((p) => (p == null ? '' : String(p).trim()))
      .filter(Boolean);
    if (parts.length > 0) return parts.join(', ');
  }

  return null;
}

export function resolveBusinessCoords(
  row: { id: string; lat?: number | null; lon?: number | null; address?: unknown },
  cache: GeocodeCache
): { lat: number; lon: number } | null {
  const normalizedAddress = normalizeAddressInput(row.address);
  const direct = resolveLatLon({ lat: row.lat, lon: row.lon }, normalizedAddress ?? row.address);
  if (direct && isValidCoord(direct.lat, direct.lon)) return direct;
  const cached = cache[row.id];
  if (cached && isValidCoord(cached.lat, cached.lon)) return cached;
  return null;
}

/** Approximate Google Maps zoom for a search radius centered on the user. */
export function zoomForRadiusMiles(miles: number): number {
  if (miles <= 5) return 12;
  if (miles <= 10) return 11;
  if (miles <= 20) return 10;
  if (miles <= 40) return 9;
  if (miles <= 60) return 8;
  return 7;
}

export function milesToMeters(miles: number): number {
  return miles * 1609.344;
}

/** Continental US — default map when no location is chosen in the picker. */
export const USA_MAP_CENTER = { lat: 39.8283, lon: -98.5795 };
export const USA_MAP_ZOOM = 4;
export const USA_MAP_BOUNDS = {
  north: 49.5,
  south: 24.4,
  west: -124.8,
  east: -66.9,
};

export type GeocodeLocationHint = {
  city?: string;
  state?: string;
  country?: string;
};

/** Geocode string built only from the business `address` column (edit form / jsonb). */
export function addressGeocodeQueryFromTable(address: unknown): string | null {
  const formatted = formatAddressForGeocode(address);
  if (formatted && formatted.length > 6 && !formatted.startsWith('{')) return formatted;

  const parsed = parseAddressValue(address);
  const parts = [parsed.street, parsed.city, parsed.state, parsed.zip, parsed.country].filter(Boolean);
  if (parts.length >= 2) return parts.join(', ');
  if (parts.length === 1 && parts[0].length > 3) return parts[0];
  return null;
}

/** Legacy: map geocode with optional search-area hint when table address is incomplete. */
export function buildBusinessGeocodeQuery(
  address: unknown,
  locationHint?: GeocodeLocationHint | null,
  businessName?: string
): string | null {
  const fromTable = addressGeocodeQueryFromTable(address);
  if (fromTable) return fromTable;

  const parsed = parseAddressValue(address);
  const parts = [
    parsed.street,
    parsed.city || locationHint?.city,
    parsed.state || locationHint?.state,
    parsed.zip,
    parsed.country || locationHint?.country,
  ].filter(Boolean);
  if (parts.length >= 2) return parts.join(', ');

  const hintParts = [locationHint?.city, locationHint?.state, locationHint?.country].filter(Boolean);
  if (businessName?.trim() && hintParts.length > 0) {
    return `${businessName.trim()}, ${hintParts.join(', ')}`;
  }

  return null;
}

export type AddressWithCoords = Record<string, unknown> & {
  street?: string;
  city?: string;
  state?: string;
  zip?: string;
  country?: string;
  lat?: number;
  lng?: number;
};

/** Geocode a stored address and return DB-ready address + lat/lon columns. */
export async function geocodeStoredBusinessAddress(
  address: unknown
): Promise<{ lat: number; lon: number; address: AddressWithCoords } | null> {
  const query = addressGeocodeQueryFromTable(address);
  if (!query) return null;

  const coords = await geocodeAddressQuery(query);
  if (!coords || !isValidCoord(coords.lat, coords.lon)) return null;

  const normalized = normalizeAddressInput(address);
  const base: Record<string, unknown> =
    normalized && typeof normalized === 'object' && !Array.isArray(normalized)
      ? { ...(normalized as Record<string, unknown>) }
      : typeof normalized === 'string'
        ? { street: normalized }
        : {};

  const addressOut: AddressWithCoords = {
    ...base,
    lat: coords.lat,
    lng: coords.lon,
  };

  return { lat: coords.lat, lon: coords.lon, address: addressOut };
}

export function hasRecentFailedGeocode(query: string): boolean {
  const key = query.trim().toLowerCase();
  const ts = failedAddressGeocodes.get(key);
  if (!ts) return false;
  if (Date.now() - ts >= FAILED_GEOCODE_TTL_MS) {
    failedAddressGeocodes.delete(key);
    return false;
  }
  return true;
}

/**
 * Lightweight point geocode for a business address (does NOT request Nominatim polygons).
 * Deduplicates concurrent requests and caches both hits and recent misses.
 */
export async function geocodeAddressQuery(query: string): Promise<{ lat: number; lon: number } | null> {
  const q = query.trim();
  if (!q) return null;

  const key = q.toLowerCase();
  const memHit = addressGeocodeMemoryCache.get(key);
  if (memHit) return memHit;

  if (hasRecentFailedGeocode(key)) return null;

  const inflight = inFlightAddressGeocodes.get(key);
  if (inflight) return inflight;

  const task = (async (): Promise<{ lat: number; lon: number } | null> => {
    try {
      const googleRes = await fetch(`/api/geocode/forward?query=${encodeURIComponent(q)}`);
      if (googleRes.ok) {
        const google = (await googleRes.json()) as { lat?: number; lon?: number };
        if (
          google.lat != null &&
          google.lon != null &&
          isValidCoord(Number(google.lat), Number(google.lon))
        ) {
          const coords = { lat: Number(google.lat), lon: Number(google.lon) };
          addressGeocodeMemoryCache.set(key, coords);
          return coords;
        }
      }
    } catch {
      /* fall through to lightweight OSM */
    }

    try {
      const res = await fetch(`/api/geocode?query=${encodeURIComponent(q)}&limit=1`);
      if (res.ok) {
        const data = (await res.json()) as NominatimRow[];
        if (Array.isArray(data) && data.length > 0) {
          const lat = parseFloat(String(data[0].lat));
          const lon = parseFloat(String(data[0].lon));
          if (isValidCoord(lat, lon)) {
            const coords = { lat, lon };
            addressGeocodeMemoryCache.set(key, coords);
            return coords;
          }
        }
      }
    } catch {
      /* ignore */
    }

    failedAddressGeocodes.set(key, Date.now());
    return null;
  })().finally(() => {
    inFlightAddressGeocodes.delete(key);
  });

  inFlightAddressGeocodes.set(key, task);
  return task;
}

type NominatimRow = {
  lat?: string;
  lon?: string;
  boundingbox?: string[];
  class?: string;
  type?: string;
  importance?: string | number;
  display_name?: string;
  geojson?: { type?: string; coordinates?: unknown };
  address?: {
    city?: string;
    town?: string;
    village?: string;
    municipality?: string;
    state?: string;
    country?: string;
  };
};

const CITY_PLACE_TYPES = new Set(['city', 'town', 'borough', 'municipality', 'village']);

function cityNameFromQuery(query: string): string {
  return query.split(',')[0]?.trim().toLowerCase() ?? '';
}

function scoreNominatimRow(row: NominatimRow, query: string, scopeLevel: MapAreaScopeLevel): number {
  let score = parseFloat(String(row.importance ?? 0)) || 0;
  const cityHint = cityNameFromQuery(query);
  const rowCity = (
    row.address?.city ||
    row.address?.town ||
    row.address?.village ||
    row.address?.municipality ||
    ''
  )
    .trim()
    .toLowerCase();
  const rowType = (row.type ?? '').toLowerCase();
  const rowClass = (row.class ?? '').toLowerCase();

  if (scopeLevel === 'city') {
    if (rowClass === 'place' && CITY_PLACE_TYPES.has(rowType)) score += 20;
    if (rowClass === 'boundary' && rowType === 'administrative' && row.geojson) score += 16;
    if (row.geojson) score += 6;
    if (cityHint && rowCity === cityHint) score += 14;
    if (cityHint && rowCity.startsWith(cityHint)) score += 6;
    if (rowType === 'county') score -= 12;
    if (rowType === 'state' || rowType === 'country') score -= 20;
    if (rowType === 'postcode') score -= 8;
  } else if (scopeLevel === 'state') {
    if (rowType === 'state' || rowType === 'administrative') score += 12;
    if (rowClass === 'boundary') score += 4;
  } else if (scopeLevel === 'country') {
    if (rowType === 'country' || row.address?.country) score += 12;
  }

  const stateHint = query.toLowerCase().match(/,\s*([a-z]{2})\b/)?.[1];
  if (stateHint) {
    const rowState = row.address?.state?.toLowerCase() ?? '';
    if (rowState === stateHint || rowState.startsWith(stateHint)) score += 8;
    else score -= 6;
  }

  return score;
}

function pickNominatimRow(rows: NominatimRow[], query: string, scopeLevel: MapAreaScopeLevel): NominatimRow | null {
  if (!rows.length) return null;
  return rows.reduce((best, row) =>
    scoreNominatimRow(row, query, scopeLevel) > scoreNominatimRow(best, query, scopeLevel) ? row : best
  );
}

function geocodedAreaFromNominatimRow(
  picked: NominatimRow,
  scopeLevel: MapAreaScopeLevel
): GeocodedLocationArea | null {
  const lat = parseFloat(String(picked.lat));
  const lon = parseFloat(String(picked.lon));
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;

  const center = { lat, lon };
  const rings = scopeLevel === 'city' ? geoJsonToPolygonRings(picked.geojson) : [];
  const ringBounds = hasValidAreaRings(rings) ? boundsFromRings(rings) : null;
  const osmBounds = mapAreaBoundsFromOsmBbox(picked.boundingbox ?? []);
  const bounds = ringBounds ?? osmBounds ?? approximateMapAreaBounds(center, scopeLevel);
  return hasValidAreaRings(rings) ? { lat, lon, bounds, rings } : { lat, lon, bounds };
}

async function geocodeOsmLocationArea(
  query: string,
  scopeLevel: MapAreaScopeLevel,
  withPolygon: boolean
): Promise<GeocodedLocationArea | null> {
  const polygonParam = withPolygon ? '&polygon_geojson=1' : '';
  const res = await fetch(
    `/api/geocode?query=${encodeURIComponent(query)}&limit=8&addressdetails=1${polygonParam}`
  );
  if (!res.ok) return null;
  const data = (await res.json()) as NominatimRow[];
  if (!Array.isArray(data) || data.length === 0) return null;
  const picked = pickNominatimRow(data, query, scopeLevel);
  if (!picked) return null;
  return geocodedAreaFromNominatimRow(picked, scopeLevel);
}

export async function geocodeLocationAreaQuery(
  query: string,
  scopeLevel: MapAreaScopeLevel = 'city'
): Promise<GeocodedLocationArea | null> {
  const q = query.trim();
  if (!q) return null;

  const cached = readCachedLocationArea(q, scopeLevel);
  if (cached) return cached;

  const key = areaCacheKey(q, scopeLevel);
  const inflight = inFlightAreaGeocodes.get(key);
  if (inflight) return inflight;

  const task = (async (): Promise<GeocodedLocationArea | null> => {
    if (scopeLevel === 'city') {
      try {
        const cityBoundary = await geocodeOsmLocationArea(q, scopeLevel, true);
        if (cityBoundary?.rings?.length) {
          writeCachedLocationArea(q, scopeLevel, cityBoundary);
          return cityBoundary;
        }
      } catch {
        /* fall through */
      }
    }

    try {
      const googleRes = await fetch(`/api/geocode/forward?query=${encodeURIComponent(q)}`);
      if (googleRes.ok) {
        const google = (await googleRes.json()) as {
          lat?: number;
          lon?: number;
          bounds?: MapAreaBounds;
        };
        if (google.lat != null && google.lon != null && Number.isFinite(google.lat) && Number.isFinite(google.lon)) {
          const center = { lat: google.lat, lon: google.lon };
          const bounds = isValidMapAreaBounds(google.bounds)
            ? google.bounds
            : approximateMapAreaBounds(center, scopeLevel);
          const area = { ...center, bounds };
          writeCachedLocationArea(q, scopeLevel, area);
          return area;
        }
      }
    } catch {
      /* fall through to OSM */
    }

    try {
      const osmArea = await geocodeOsmLocationArea(q, scopeLevel, scopeLevel === 'city');
      if (osmArea) {
        writeCachedLocationArea(q, scopeLevel, osmArea);
        return osmArea;
      }
    } catch {
      /* ignore */
    }

    return null;
  })().finally(() => {
    inFlightAreaGeocodes.delete(key);
  });

  inFlightAreaGeocodes.set(key, task);
  return task;
}

/** Also try parsing coords embedded only in address JSON (no table columns). */
export function coordsFromAddressOnly(address: unknown): { lat: number; lon: number } | null {
  return extractLatLonFromAddress(address);
}
