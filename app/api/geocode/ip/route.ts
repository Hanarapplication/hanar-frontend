import { NextResponse } from 'next/server';

function clientIp(req: Request): string | null {
  const forwarded = req.headers.get('x-forwarded-for');
  if (forwarded) {
    const ip = forwarded.split(',')[0]?.trim();
    if (ip) return ip;
  }
  const realIp = req.headers.get('x-real-ip')?.trim();
  if (realIp) return realIp;
  return null;
}

function isPrivateOrLocalIp(ip: string): boolean {
  if (ip === '127.0.0.1' || ip === '::1' || ip === 'localhost') return true;
  if (ip.startsWith('10.')) return true;
  if (ip.startsWith('192.168.')) return true;
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(ip)) return true;
  if (ip.startsWith('fe80:') || ip.startsWith('fc') || ip.startsWith('fd')) return true;
  return false;
}

type GeoPayload = {
  lat: number;
  lon: number;
  city?: string;
  state?: string;
  country?: string;
  approximate: true;
};

async function fetchJsonWithTimeout(url: string, timeoutMs = 4500): Promise<any | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      cache: 'no-store',
      signal: controller.signal,
      headers: {
        Accept: 'application/json',
        'User-Agent': 'hanar.net/1.0 (ip-geocode)',
      },
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function tryIpWhoIs(targetIp: string | null): Promise<GeoPayload | null> {
  const url = targetIp
    ? `https://ipwho.is/${encodeURIComponent(targetIp)}`
    : 'https://ipwho.is/';
  const data = await fetchJsonWithTimeout(url);
  if (
    data?.success === true &&
    typeof data.latitude === 'number' &&
    typeof data.longitude === 'number' &&
    Number.isFinite(data.latitude) &&
    Number.isFinite(data.longitude)
  ) {
    return {
      lat: data.latitude,
      lon: data.longitude,
      city: typeof data.city === 'string' ? data.city : undefined,
      state: typeof data.region === 'string' ? data.region : undefined,
      country: typeof data.country === 'string' ? data.country : undefined,
      approximate: true,
    };
  }
  return null;
}

async function tryIpApiCo(targetIp: string | null): Promise<GeoPayload | null> {
  const url = targetIp
    ? `https://ipapi.co/${encodeURIComponent(targetIp)}/json/`
    : 'https://ipapi.co/json/';
  const data = await fetchJsonWithTimeout(url);
  if (
    !data?.error &&
    typeof data?.latitude === 'number' &&
    typeof data?.longitude === 'number' &&
    Number.isFinite(data.latitude) &&
    Number.isFinite(data.longitude)
  ) {
    return {
      lat: data.latitude,
      lon: data.longitude,
      city: typeof data.city === 'string' ? data.city : undefined,
      state: typeof data.region === 'string' ? data.region : undefined,
      country: typeof data.country_name === 'string' ? data.country_name : undefined,
      approximate: true,
    };
  }
  return null;
}

async function tryIpApiCom(targetIp: string | null): Promise<GeoPayload | null> {
  const url = targetIp
    ? `http://ip-api.com/json/${encodeURIComponent(targetIp)}?fields=status,message,lat,lon,city,regionName,country`
    : 'http://ip-api.com/json/?fields=status,message,lat,lon,city,regionName,country';
  const data = await fetchJsonWithTimeout(url);
  if (
    data?.status === 'success' &&
    typeof data.lat === 'number' &&
    typeof data.lon === 'number' &&
    Number.isFinite(data.lat) &&
    Number.isFinite(data.lon)
  ) {
    return {
      lat: data.lat,
      lon: data.lon,
      city: typeof data.city === 'string' ? data.city : undefined,
      state: typeof data.regionName === 'string' ? data.regionName : undefined,
      country: typeof data.country === 'string' ? data.country : undefined,
      approximate: true,
    };
  }
  return null;
}

/** Approximate lat/lon from the visitor's public IP (works on localhost/HTTP when GPS is unavailable). */
export async function GET(req: Request) {
  const ip = clientIp(req);
  const targetIp = ip && !isPrivateOrLocalIp(ip) ? ip : null;

  const providers = [tryIpWhoIs, tryIpApiCo, tryIpApiCom];
  for (const provider of providers) {
    const result = await provider(targetIp);
    if (result) {
      return NextResponse.json(result);
    }
  }

  return NextResponse.json(
    { error: 'geocode_failed', message: 'All IP geolocation providers failed' },
    { status: 502 }
  );
}
