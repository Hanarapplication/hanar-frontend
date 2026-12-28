import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';

const SUPABASE_URL = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
const SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
const GOOGLE_API_KEY =
  process.env.GOOGLE_PLACES_API_KEY ||
  process.env.GOOGLE_MAPS_API_KEY ||
  process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY ||
  '';

const PHOTOS_ENABLED = process.env.GOOGLE_PLACES_PHOTOS_ENABLED !== 'false';
const MAX_LIMIT = 2;

const supabaseAdmin =
  SUPABASE_URL && SERVICE_ROLE_KEY
    ? createClient(SUPABASE_URL, SERVICE_ROLE_KEY, { auth: { persistSession: false } })
    : null;

export interface GooglePlacePhotoItem {
  url: string;
  attribution: string;
  authorUri: string | null;
}

type RouteContext = { params: Promise<{ id: string }> };

export async function GET(req: Request, context: RouteContext) {
  try {
    if (!PHOTOS_ENABLED || !GOOGLE_API_KEY || !supabaseAdmin) {
      return NextResponse.json(
        { photos: [] as GooglePlacePhotoItem[], disabled: !PHOTOS_ENABLED },
        { headers: { 'Cache-Control': 'public, max-age=300, s-maxage=300' } }
      );
    }

    const { id } = await context.params;
    const businessId = (id || '').trim();
    if (!businessId) {
      return NextResponse.json({ error: 'Missing business id' }, { status: 400 });
    }

    const reqUrl = new URL(req.url);
    const requestedLimit = Number(reqUrl.searchParams.get('limit') || MAX_LIMIT);
    const limit = Math.max(1, Math.min(MAX_LIMIT, Number.isFinite(requestedLimit) ? requestedLimit : MAX_LIMIT));

    const { data: business, error } = await supabaseAdmin
      .from('businesses')
      .select('id, owner_id, google_place_id, images')
      .eq('id', businessId)
      .maybeSingle();

    if (error || !business) {
      return NextResponse.json({ photos: [] }, { status: 404 });
    }

    // Never override claimed businesses with Google Places fallback photos.
    if (business.owner_id || !business.google_place_id) {
      return NextResponse.json({ photos: [] });
    }

    const existingCount = Array.isArray(business.images) ? business.images.filter(Boolean).length : 0;
    const needed = Math.min(limit, Math.max(0, MAX_LIMIT - existingCount));
    if (needed <= 0) {
      return NextResponse.json({ photos: [] });
    }

    const placeRes = await fetch(
      `https://places.googleapis.com/v1/places/${encodeURIComponent(business.google_place_id)}`,
      {
        headers: {
          'X-Goog-Api-Key': GOOGLE_API_KEY,
          'X-Goog-FieldMask': 'photos',
        },
        next: { revalidate: 3600 },
      }
    );

    if (!placeRes.ok) {
      return NextResponse.json(
        { photos: [] },
        { headers: { 'Cache-Control': 'public, max-age=300, s-maxage=300' } }
      );
    }

    const placeData = (await placeRes.json()) as {
      photos?: Array<{
        name?: string;
        authorAttributions?: Array<{ displayName?: string; uri?: string }>;
      }>;
    };

    const rawPhotos = Array.isArray(placeData.photos) ? placeData.photos : [];
    const photos: GooglePlacePhotoItem[] = [];

    for (const p of rawPhotos) {
      if (photos.length >= needed) break;
      if (!p.name || !p.name.startsWith('places/')) continue;
      const author = p.authorAttributions?.[0];
      photos.push({
        url: `/api/businesses/${encodeURIComponent(business.id)}/google-photos/media?name=${encodeURIComponent(p.name)}`,
        attribution: author?.displayName ? `Photo by ${author.displayName} (Google)` : 'Photo via Google',
        authorUri: author?.uri || null,
      });
    }

    return NextResponse.json(
      { photos },
      {
        headers: {
          'Cache-Control': 'public, max-age=3600, s-maxage=3600',
        },
      }
    );
  } catch (err) {
    console.error('google-photos route error:', err);
    return NextResponse.json({ photos: [] }, { status: 200 });
  }
}
