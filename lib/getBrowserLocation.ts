export type BrowserLocationErrorCode =
  | 'denied'
  | 'unavailable'
  | 'timeout'
  | 'unsupported'
  | 'insecure';

export type BrowserLocationResult =
  | {
      ok: true;
      lat: number;
      lon: number;
      accuracy?: number;
      approximate?: boolean;
      city?: string;
      state?: string;
      country?: string;
    }
  | { ok: false; code: BrowserLocationErrorCode };

function geolocationErrorCode(error: GeolocationPositionError | null): BrowserLocationErrorCode {
  if (!error) return 'unavailable';
  switch (error.code) {
    case error.PERMISSION_DENIED:
      return 'denied';
    case error.TIMEOUT:
      return 'timeout';
    default:
      return 'unavailable';
  }
}

const LOCATION_ATTEMPTS: PositionOptions[] = [
  { enableHighAccuracy: false, timeout: 25_000, maximumAge: 300_000 },
  { enableHighAccuracy: true, timeout: 30_000, maximumAge: 60_000 },
];

function canUseGps(): boolean {
  return (
    typeof window !== 'undefined' &&
    window.isSecureContext &&
    'geolocation' in navigator &&
    Boolean(navigator.geolocation)
  );
}

/**
 * Request GPS in the same turn as a user click (do not await before calling).
 */
export function requestBrowserLocation(): Promise<BrowserLocationResult> {
  if (!canUseGps()) {
    return Promise.resolve({
      ok: false,
      code: typeof window !== 'undefined' && !window.isSecureContext ? 'insecure' : 'unsupported',
    });
  }

  return new Promise((resolve) => {
    let lastError: GeolocationPositionError | null = null;
    let attemptIndex = 0;

    const tryNext = () => {
      if (attemptIndex >= LOCATION_ATTEMPTS.length) {
        resolve({ ok: false, code: geolocationErrorCode(lastError) });
        return;
      }

      const options = LOCATION_ATTEMPTS[attemptIndex++];
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          const lat = pos.coords.latitude;
          const lon = pos.coords.longitude;
          if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
            tryNext();
            return;
          }
          resolve({ ok: true, lat, lon });
        },
        (err) => {
          lastError = err;
          if (err.code === err.PERMISSION_DENIED) {
            resolve({ ok: false, code: 'denied' });
            return;
          }
          tryNext();
        },
        options
      );
    };

    tryNext();
  });
}

function parseGeoJson(data: any): BrowserLocationResult | null {
  if (!data || typeof data !== 'object') return null;
  if (data.success === false || data.error) return null;
  const rawLat = data.lat ?? data.latitude;
  const rawLon = data.lon ?? data.lng ?? data.longitude;
  const lat = typeof rawLat === 'number' ? rawLat : typeof rawLat === 'string' ? Number(rawLat) : NaN;
  const lon = typeof rawLon === 'number' ? rawLon : typeof rawLon === 'string' ? Number(rawLon) : NaN;
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  return {
    ok: true,
    lat,
    lon,
    approximate: true,
    city: typeof data.city === 'string' ? data.city : undefined,
    state:
      typeof data.state === 'string'
        ? data.state
        : typeof data.region === 'string'
          ? data.region
          : undefined,
    country:
      typeof data.country === 'string'
        ? data.country
        : typeof data.country_name === 'string'
          ? data.country_name
          : undefined,
  };
}

/** Server-side IP geolocation fallback (HTTP / non-GPS), with client-side HTTPS fallback. */
export async function fetchApproximateIpLocation(): Promise<BrowserLocationResult> {
  try {
    const res = await fetch('/api/geocode/ip', { cache: 'no-store' });
    if (res.ok) {
      const parsed = parseGeoJson(await res.json().catch(() => null));
      if (parsed) return parsed;
    }
  } catch (err) {
    console.warn('Server IP geocode failed, trying direct fallback:', err);
  }

  for (const url of ['https://ipwho.is/', 'https://ipapi.co/json/']) {
    try {
      const res = await fetch(url, { cache: 'no-store' });
      if (!res.ok) continue;
      const parsed = parseGeoJson(await res.json().catch(() => null));
      if (parsed) return parsed;
    } catch {
      /* try next */
    }
  }

  return { ok: false, code: 'unavailable' };
}

/**
 * GPS when HTTPS/localhost; otherwise approximate IP location.
 * Call directly from a click handler (starts GPS synchronously when available).
 */
export function requestLocationWithFallback(): Promise<BrowserLocationResult> {
  if (canUseGps()) {
    return requestBrowserLocation().then(async (gps) => {
      if (gps.ok) return gps;
      const approx = await fetchApproximateIpLocation();
      if (approx.ok) return approx;
      return gps;
    });
  }

  return fetchApproximateIpLocation().then((approx) => {
    if (approx.ok) return approx;
    return {
      ok: false,
      code:
        typeof window !== 'undefined' && !window.isSecureContext ? 'insecure' : 'unavailable',
    };
  });
}

function isNativeCapacitor(): boolean {
  if (typeof window === 'undefined') return false;
  const cap = (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor;
  try {
    return Boolean(cap?.isNativePlatform?.());
  } catch {
    return false;
  }
}

const EXACT_LOCATION_OPTIONS: PositionOptions = {
  enableHighAccuracy: true,
  timeout: 15_000,
  maximumAge: 0,
};

function requestExactBrowserPosition(): Promise<BrowserLocationResult> {
  if (!canUseGps()) {
    return Promise.resolve({
      ok: false,
      code: typeof window !== 'undefined' && !window.isSecureContext ? 'insecure' : 'unsupported',
    });
  }

  return new Promise((resolve) => {
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const lat = pos.coords.latitude;
        const lon = pos.coords.longitude;
        if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
          resolve({ ok: false, code: 'unavailable' });
          return;
        }
        resolve({ ok: true, lat, lon, accuracy: pos.coords.accuracy });
      },
      (err) => {
        resolve({ ok: false, code: geolocationErrorCode(err) });
      },
      EXACT_LOCATION_OPTIONS
    );
  });
}

/**
 * Request runtime location permission (when running in the native Capacitor app)
 * and pull the exact high-accuracy GPS position.
 * Call directly from a click handler so browser GPS starts in the same user gesture.
 */
export function requestExactLocation(): Promise<BrowserLocationResult> {
  if (isNativeCapacitor()) {
    return (async () => {
      try {
        const { Geolocation } = await import('@capacitor/geolocation');
        const perm = await Geolocation.checkPermissions();
        const hasAny =
          perm.location === 'granted' || perm.coarseLocation === 'granted';
        if (!hasAny) {
          const requested = await Geolocation.requestPermissions({
            permissions: ['location'],
          });
          if (
            requested.location !== 'granted' &&
            requested.coarseLocation !== 'granted'
          ) {
            return { ok: false, code: 'denied' } as const;
          }
        }
        const pos = await Geolocation.getCurrentPosition(EXACT_LOCATION_OPTIONS);
        const lat = pos.coords.latitude;
        const lon = pos.coords.longitude;
        if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
          return { ok: false, code: 'unavailable' } as const;
        }
        return {
          ok: true,
          lat,
          lon,
          accuracy: pos.coords.accuracy,
        } as const;
      } catch (err) {
        const message = err instanceof Error ? err.message.toLowerCase() : String(err).toLowerCase();
        if (message.includes('denied') || message.includes('permission')) {
          return { ok: false, code: 'denied' } as const;
        }
        if (message.includes('timeout')) {
          return { ok: false, code: 'timeout' } as const;
        }
        return requestExactBrowserPosition();
      }
    })();
  }

  return requestExactBrowserPosition();
}

export function readStoredCoords(keys: string[]): { lat: number; lon: number } | null {
  if (typeof window === 'undefined') return null;
  for (const key of keys) {
    try {
      const raw = localStorage.getItem(key);
      if (!raw) continue;
      const parsed = JSON.parse(raw) as { lat?: number; lon?: number; lng?: number };
      const lat = parsed.lat;
      const lon = parsed.lon ?? parsed.lng;
      if (lat != null && lon != null && Number.isFinite(lat) && Number.isFinite(lon)) {
        return { lat, lon };
      }
    } catch {
      /* try next key */
    }
  }
  return null;
}
