import { NextResponse } from 'next/server';

const GOOGLE_API_KEY =
  process.env.GOOGLE_PLACES_API_KEY ||
  process.env.GOOGLE_MAPS_API_KEY ||
  process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY ||
  '';

const PHOTOS_ENABLED = process.env.GOOGLE_PLACES_PHOTOS_ENABLED !== 'false';
const MAX_WIDTH_PX = 800;

export async function GET(req: Request) {
  try {
    if (!PHOTOS_ENABLED || !GOOGLE_API_KEY) {
      return new NextResponse('Google Places photos disabled', { status: 404 });
    }

    const reqUrl = new URL(req.url);
    const name = (reqUrl.searchParams.get('name') || '').trim();

    // Strict validation: only allow Google Places v1 photo resource names.
    if (!/^places\/[A-Za-z0-9_-]+\/photos\/[A-Za-z0-9_-]+$/.test(name)) {
      return NextResponse.json({ error: 'Invalid photo reference' }, { status: 400 });
    }

    const mediaUrl = `https://places.googleapis.com/v1/${name}/media?maxWidthPx=${MAX_WIDTH_PX}&key=${encodeURIComponent(GOOGLE_API_KEY)}`;
    const res = await fetch(mediaUrl, {
      redirect: 'follow',
      next: { revalidate: 3600 },
    });

    if (!res.ok) {
      return new NextResponse('Photo unavailable', { status: 404 });
    }

    const contentType = res.headers.get('content-type') || 'image/jpeg';
    const body = await res.arrayBuffer();

    return new NextResponse(body, {
      status: 200,
      headers: {
        'Content-Type': contentType,
        // Short-lived caching only (do not permanently re-host Google Places photos).
        'Cache-Control': 'public, max-age=3600, s-maxage=3600',
      },
    });
  } catch (err) {
    console.error('google-photos media proxy error:', err);
    return new NextResponse('Photo error', { status: 500 });
  }
}
