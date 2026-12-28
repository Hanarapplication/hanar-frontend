/**
 * Fetch real immigrant-owned-community businesses in DFW (Texas) from Google Places API
 * and insert them into public.businesses as unclaimed + on_hold for admin approval.
 *
 * Usage:
 *   node scripts/seed-businesses-google-places.mjs --dry-run
 *   node scripts/seed-businesses-google-places.mjs --limit 250
 *   node scripts/seed-businesses-google-places.mjs --limit 250 --communities arab,iranian,european_russian,asian,indian
 *   node scripts/seed-businesses-google-places.mjs --from-preview scripts/seed-dfw-preview.json
 *
 * Env vars required (from .env.local):
 *   GOOGLE_PLACES_API_KEY or GOOGLE_MAPS_API_KEY or NEXT_PUBLIC_GOOGLE_MAPS_API_KEY
 *   NEXT_PUBLIC_SUPABASE_URL (or SUPABASE_URL)
 *   SUPABASE_SERVICE_ROLE_KEY (only required when not using --dry-run)
 */

import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import { createClient } from '@supabase/supabase-js';

dotenv.config({ path: path.resolve(process.cwd(), '.env.local') });
dotenv.config();

const args = process.argv.slice(2);
const hasFlag = (flag) => args.includes(flag);
const getArg = (flag, fallback) => {
  const idx = args.indexOf(flag);
  if (idx === -1 || idx + 1 >= args.length) return fallback;
  return args[idx + 1];
};

const DRY_RUN = hasFlag('--dry-run');
const METRO = getArg('--metro', 'dfw').toLowerCase();
const LIMIT = Number(getArg('--limit', '500')) || 500;
const PER_QUERY_LIMIT = Number(getArg('--per-query', '20')) || 20;
const PREVIEW_OUT = getArg('--out', path.join('scripts', `seed-${METRO}-preview.json`));
const FROM_PREVIEW = getArg('--from-preview', '');
const COMMUNITIES_FILTER = getArg('--communities', '')
  .split(',')
  .map((s) => s.trim().toLowerCase())
  .filter(Boolean);

const GOOGLE_API_KEY =
  process.env.GOOGLE_PLACES_API_KEY ||
  process.env.GOOGLE_MAPS_API_KEY ||
  process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY ||
  '';

const SUPABASE_URL = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || '';
const SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || '';

const METRO_CONFIG = {
  dfw: {
    center: { latitude: 32.8998, longitude: -97.0403 },
    radius: 50000.0,
    queries: {
      arab: [
        'Arab grocery store Dallas Richardson TX',
        'Middle Eastern restaurant Richardson TX',
        'Lebanese restaurant Dallas Plano TX',
        'Halal supermarket Richardson Garland TX',
        'Syrian Iraqi bakery restaurant DFW TX',
        'Yemeni coffee shop Dallas Richardson Plano TX',
        'Mediterranean halal market Irving Arlington TX',
        'Middle Eastern restaurant Fort Worth Arlington TX',
        'Palestinian Jordanian restaurant DFW TX',
        'Halal meat market Plano Frisco TX',
      ],
      iranian: [
        'Persian restaurant Dallas Plano TX',
        'Iranian supermarket grocery Richardson Plano TX',
        'Persian bakery sweets Richardson Dallas TX',
        'Persian kabob restaurant Plano Frisco TX',
        'Iranian restaurant Richardson TX',
        'Persian grocery market Dallas Carrollton TX',
        'Persian restaurant Fort Worth Arlington TX',
        'Iranian cafe ice cream Richardson Plano TX',
      ],
      european_russian: [
        'Russian grocery store Dallas Plano Richardson TX',
        'Eastern European market Dallas Plano TX',
        'Ukrainian restaurant bakery Dallas DFW TX',
        'Polish deli market Dallas Fort Worth TX',
        'Balkan Bosnian restaurant bakery DFW TX',
        'Turkish market bakery Richardson Plano TX',
        'German bakery butcher restaurant DFW TX',
        'Greek Mediterranean grocery bakery Dallas TX',
        'Italian deli market Dallas Fort Worth TX',
        'European bakery cafe Plano Frisco TX',
      ],
      asian: [
        'Asian supermarket grocery Richardson Plano Carrollton TX',
        'Korean market bakery Carrollton Plano TX',
        'Vietnamese restaurant pho Garland Richardson Arlington TX',
        'Chinese restaurant dim sum Plano Richardson TX',
        'Japanese market ramen Plano Carrollton Dallas TX',
        'Thai restaurant Dallas Plano Irving TX',
        'Filipino grocery bakery Irving Carrollton TX',
        'Taiwanese bakery tea cafe Carrollton Plano TX',
      ],
      indian: [
        'Indian grocery store Irving Frisco Plano TX',
        'Indian restaurant Irving Richardson Frisco TX',
        'Pakistani halal restaurant Irving Richardson TX',
        'Indian sweets bakery Irving Plano TX',
        'South Indian restaurant Frisco Plano Irving TX',
        'Bangladeshi grocery market Dallas Garland TX',
        'Nepali restaurant Irving Dallas TX',
        'Indian restaurant Fort Worth Arlington TX',
      ],
    },
  },
  houston: {
    center: { latitude: 29.7604, longitude: -95.3698 },
    radius: 50000.0,
    queries: {
      arab: [
        'Arab grocery store Houston TX',
        'Middle Eastern restaurant Houston TX',
        'Lebanese restaurant Houston Galleria TX',
        'Halal supermarket Houston Sugar Land TX',
        'Syrian Iraqi bakery restaurant Houston TX',
        'Yemeni coffee shop Houston Katy TX',
        'Mediterranean halal market Katy Sugar Land TX',
        'Palestinian Jordanian restaurant Houston TX',
        'Halal meat market Houston Spring Cypress TX',
      ],
      iranian: [
        'Persian restaurant Houston Galleria TX',
        'Iranian supermarket grocery Houston TX',
        'Persian bakery sweets Houston Westheimer TX',
        'Persian kabob restaurant Houston Katy TX',
        'Iranian restaurant Sugar Land Houston TX',
        'Persian grocery market Houston Woodlands TX',
        'Iranian cafe ice cream Houston TX',
      ],
      european_russian: [
        'Russian grocery store Houston TX',
        'Eastern European market Houston TX',
        'Ukrainian restaurant bakery Houston TX',
        'Polish deli market Houston TX',
        'Balkan Bosnian restaurant bakery Houston TX',
        'Turkish market bakery Houston TX',
        'German bakery butcher restaurant Houston TX',
        'Greek Mediterranean grocery bakery Houston TX',
        'Italian deli market Houston TX',
        'European bakery cafe Houston Sugar Land TX',
      ],
      asian: [
        'Asian supermarket grocery Bellaire Chinatown Houston TX',
        'Korean market bakery Houston Spring Branch TX',
        'Vietnamese restaurant pho Bellaire Houston TX',
        'Chinese restaurant dim sum Bellaire Sugar Land TX',
        'Japanese market ramen Houston Katy TX',
        'Thai restaurant Houston Sugar Land TX',
        'Filipino grocery bakery Houston Pearland TX',
        'Taiwanese bakery tea cafe Bellaire Katy TX',
      ],
      indian: [
        'Indian grocery store Sugar Land Katy Houston TX',
        'Indian restaurant Hillcroft Sugar Land Houston TX',
        'Pakistani halal restaurant Hillcroft Houston Sugar Land TX',
        'Indian sweets bakery Hillcroft Sugar Land TX',
        'South Indian restaurant Sugar Land Katy Houston TX',
        'Bangladeshi grocery market Houston TX',
        'Nepali restaurant Houston TX',
        'Indian restaurant Pearland Woodlands Houston TX',
      ],
    },
  },
};

const ACTIVE_METRO = METRO_CONFIG[METRO] || METRO_CONFIG.dfw;
const COMMUNITY_QUERIES = ACTIVE_METRO.queries;

// Exclude obvious large national/corporate chains.
const CHAIN_BLOCKLIST = [
  'mcdonald',
  'burger king',
  'wendy\'s',
  'taco bell',
  'kfc',
  'popeyes',
  'chick-fil-a',
  'chipotle',
  'starbucks',
  'dunkin',
  'panera',
  'subway',
  'domino\'s',
  'pizza hut',
  'papa john',
  'little caesars',
  'walmart',
  'target',
  'kroger',
  'costco',
  'sam\'s club',
  'whole foods',
  'trader joe',
  'aldi',
  'tom thumb',
  'heb ',
  'h-e-b',
  'panda express',
  'p.f. chang',
  'olive garden',
  'carrabba',
  'maggiano',
  'cava ',
  'zoe\'s kitchen',
  'noodles & company',
  'buffalo wild wings',
  'chili\'s',
  'applebee',
  'ihop',
  'denny\'s',
  'waffle house',
  '7-eleven',
  'quiktrip',
  'cvs ',
  'walgreens',
  'petco',
  'petsmart',
];

const FREE_PLAN_DEFAULTS = {
  max_gallery_images: 1,
  max_menu_items: 0,
  max_retail_items: 0,
  max_car_listings: 0,
  allow_social_links: false,
  allow_whatsapp: false,
  allow_promoted: false,
  allow_reviews: false,
  allow_qr: false,
};

function isBlockedChain(name) {
  const lower = (name || '').toLowerCase();
  return CHAIN_BLOCKLIST.some((term) => lower.includes(term));
}

function slugify(input) {
  return (input || '')
    .toLowerCase()
    .trim()
    .replace(/&/g, 'and')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 50);
}

/** Mirror of utils/googlePlacesImport.ts */
function googleTypesToHanarCategory(types = []) {
  const lower = types.map((t) => (t || '').toLowerCase());

  if (lower.some((t) => ['supermarket', 'grocery_or_supermarket', 'grocery', 'asian_grocery_store', 'market'].includes(t)))
    return { category: 'Retail', subcategory: 'Grocery Store' };
  if (lower.some((t) => ['bakery'].includes(t)))
    return { category: 'Food', subcategory: 'Bakery' };
  if (lower.some((t) => ['cafe', 'coffee_shop', 'tea_house'].includes(t)))
    return { category: 'Food', subcategory: 'Cafe / Coffee Shop' };
  if (lower.some((t) => ['bar', 'night_club'].includes(t)))
    return { category: 'Food', subcategory: 'Bar / Lounge' };
  if (lower.some((t) => ['meal_delivery', 'meal_takeaway', 'fast_food_restaurant'].includes(t)))
    return { category: 'Food', subcategory: 'Fast Food' };
  if (lower.some((t) => t === 'restaurant' || t.endsWith('_restaurant') || t === 'food'))
    return { category: 'Food', subcategory: 'Restaurant' };
  if (lower.some((t) => ['butcher_shop'].includes(t)))
    return { category: 'Retail', subcategory: 'Grocery Store' };
  if (lower.some((t) => ['barber_shop'].includes(t)))
    return { category: 'Services', subcategory: 'Barber Shop' };
  if (lower.some((t) => ['hair_care', 'hair_salon'].includes(t)))
    return { category: 'Services', subcategory: 'Hair Salon' };
  if (lower.some((t) => ['beauty_salon'].includes(t)))
    return { category: 'Services', subcategory: 'Nail Salon' };
  if (lower.some((t) => ['spa'].includes(t)))
    return { category: 'Health', subcategory: 'Spa / Wellness Center' };
  if (lower.some((t) => ['car_repair', 'car_service'].includes(t)))
    return { category: 'Services', subcategory: 'Auto Repair' };
  if (lower.some((t) => ['clothing_store', 'shoe_store', 'jewelry_store', 'store', 'shopping_mall', 'convenience_store'].includes(t)))
    return { category: 'Retail', subcategory: 'Other Retail Store' };

  return { category: 'Services', subcategory: 'Other Services' };
}

/** Mirror of utils/googlePlacesImport.ts */
function parseFormattedAddress(formattedAddress) {
  if (!formattedAddress || typeof formattedAddress !== 'string') return null;
  const parts = formattedAddress.split(',').map((p) => p.trim());
  if (parts.length < 2) {
    return { street: formattedAddress, city: '', state: '', zip: '', country: '' };
  }
  const country = parts[parts.length - 1] || '';
  const stateZip = parts[parts.length - 2] || '';
  const stateZipMatch = stateZip.match(/^([A-Za-z\s]+)\s*(\d{5}(?:-\d{4})?)?$/);
  const state = stateZipMatch ? (stateZipMatch[1] || '').trim() : stateZip;
  const zip = stateZipMatch?.[2] || '';
  const city = parts[parts.length - 3] || '';
  const street = parts.slice(0, Math.max(0, parts.length - 3)).join(', ') || '';
  return { street, city, state, zip, country };
}

async function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

let apiMode = 'new'; // 'new' (Places API v1) or 'legacy'

async function searchPlacesNew(query) {
  const res = await fetch('https://places.googleapis.com/v1/places:searchText', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Goog-Api-Key': GOOGLE_API_KEY,
      'X-Goog-FieldMask': [
        'places.id',
        'places.displayName',
        'places.formattedAddress',
        'places.location',
        'places.types',
        'places.rating',
        'places.userRatingCount',
        'places.businessStatus',
        'places.nationalPhoneNumber',
        'places.websiteUri',
      ].join(','),
    },
    body: JSON.stringify({
      textQuery: query,
      languageCode: 'en',
      maxResultCount: Math.min(20, PER_QUERY_LIMIT),
      locationBias: {
        circle: {
          center: ACTIVE_METRO.center,
          radius: ACTIVE_METRO.radius,
        },
      },
    }),
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Places v1 HTTP ${res.status}: ${errText.slice(0, 300)}`);
  }

  const data = await res.json();
  const places = Array.isArray(data.places) ? data.places : [];
  return places.map((p) => ({
    place_id: p.id || '',
    name: p.displayName?.text || '',
    formatted_address: p.formattedAddress || '',
    lat: p.location?.latitude ?? null,
    lon: p.location?.longitude ?? null,
    types: Array.isArray(p.types) ? p.types : [],
    rating: typeof p.rating === 'number' ? p.rating : null,
    user_ratings_total: typeof p.userRatingCount === 'number' ? p.userRatingCount : null,
    business_status: p.businessStatus || 'OPERATIONAL',
    phone: p.nationalPhoneNumber || null,
    website: p.websiteUri || null,
  }));
}

async function searchPlacesLegacy(query) {
  const url = new URL('https://maps.googleapis.com/maps/api/place/textsearch/json');
  url.searchParams.set('query', query);
  url.searchParams.set('location', `${ACTIVE_METRO.center.latitude},${ACTIVE_METRO.center.longitude}`);
  url.searchParams.set('radius', String(Math.round(ACTIVE_METRO.radius)));
  url.searchParams.set('key', GOOGLE_API_KEY);

  const res = await fetch(url.toString());
  if (!res.ok) {
    throw new Error(`Places legacy HTTP ${res.status}`);
  }
  const data = await res.json();
  if (data.status !== 'OK' && data.status !== 'ZERO_RESULTS') {
    throw new Error(`Places legacy status ${data.status}: ${data.error_message || ''}`);
  }
  const results = Array.isArray(data.results) ? data.results.slice(0, PER_QUERY_LIMIT) : [];
  return results.map((r) => ({
    place_id: r.place_id || '',
    name: r.name || '',
    formatted_address: r.formatted_address || '',
    lat: r.geometry?.location?.lat ?? null,
    lon: r.geometry?.location?.lng ?? null,
    types: Array.isArray(r.types) ? r.types : [],
    rating: typeof r.rating === 'number' ? r.rating : null,
    user_ratings_total: typeof r.user_ratings_total === 'number' ? r.user_ratings_total : null,
    business_status: r.business_status || 'OPERATIONAL',
    phone: null,
    website: null,
  }));
}

async function searchPlaces(query) {
  if (apiMode === 'new') {
    try {
      return await searchPlacesNew(query);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('403') || msg.includes('SERVICE_DISABLED') || msg.includes('not been used') || msg.includes('PERMISSION_DENIED')) {
        console.warn(`⚠️  Places API (New) unavailable (${msg.split('\n')[0]}). Falling back to legacy Text Search API...`);
        apiMode = 'legacy';
        return await searchPlacesLegacy(query);
      }
      throw err;
    }
  }
  return await searchPlacesLegacy(query);
}

async function generateUniqueSlug(supabase, baseName, cityOrZip, usedSlugs) {
  const base = slugify(baseName) || 'business';
  const suffix = (cityOrZip || '').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 15);
  const baseWithLoc = suffix ? `${base}-${suffix}` : base;
  let candidate = baseWithLoc.slice(0, 50);

  for (let i = 0; i < 25; i++) {
    if (!usedSlugs.has(candidate)) {
      const { data } = await supabase
        .from('businesses')
        .select('slug')
        .eq('slug', candidate)
        .maybeSingle();
      if (!data) {
        usedSlugs.add(candidate);
        return candidate;
      }
    }
    candidate = `${baseWithLoc}-${Math.floor(Math.random() * 10000)}`.slice(0, 50);
  }
  candidate = `${baseWithLoc}-${Date.now().toString().slice(-4)}`.slice(0, 50);
  usedSlugs.add(candidate);
  return candidate;
}

async function collectFromGooglePlaces() {
  if (!GOOGLE_API_KEY) {
    throw new Error('Missing Google Maps/Places API key in env (.env.local).');
  }

  const communities =
    COMMUNITIES_FILTER.length > 0
      ? Object.keys(COMMUNITY_QUERIES).filter((c) => COMMUNITIES_FILTER.includes(c))
      : Object.keys(COMMUNITY_QUERIES);

  if (communities.length === 0) {
    throw new Error(`No valid communities matched: ${COMMUNITIES_FILTER.join(', ')}`);
  }

  const seenPlaceIds = new Set();
  const candidates = [];

  for (const community of communities) {
    const queries = COMMUNITY_QUERIES[community];
    console.log(`\n🔎 Searching community: ${community} (${queries.length} queries)...`);

    for (const query of queries) {
      if (candidates.length >= LIMIT) break;
      try {
        const results = await searchPlaces(query);
        let addedForQuery = 0;

        for (const p of results) {
          if (candidates.length >= LIMIT) break;
          if (!p.place_id || !p.name) continue;
          if (seenPlaceIds.has(p.place_id)) continue;
          if (p.business_status === 'CLOSED_PERMANENTLY') continue;
          if (isBlockedChain(p.name)) continue;

          // Keep only Texas results (avoid stray out-of-state matches)
          const addr = parseFormattedAddress(p.formatted_address);
          if (addr?.state && !addr.state.toUpperCase().startsWith('TX')) continue;

          seenPlaceIds.add(p.place_id);
          const { category, subcategory } = googleTypesToHanarCategory(p.types);

          candidates.push({
            place_id: p.place_id,
            name: p.name.trim(),
            formatted_address: p.formatted_address,
            address: addr,
            lat: p.lat,
            lon: p.lon,
            types: p.types,
            category,
            subcategory,
            rating: p.rating,
            user_ratings_total: p.user_ratings_total,
            community_hint: community,
            matched_query: query,
            phone: p.phone,
            website: p.website,
          });
          addedForQuery++;
        }

        console.log(`   • "${query}" → +${addedForQuery} unique (total: ${candidates.length})`);
        await sleep(200);
      } catch (err) {
        console.error(`   ✖ Failed query "${query}":`, err instanceof Error ? err.message : err);
      }
    }
  }

  return candidates;
}

async function importIntoSupabase(candidates) {
  if (!SUPABASE_URL || !SERVICE_ROLE_KEY) {
    throw new Error('Missing SUPABASE_URL/NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY.');
  }

  const supabase = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
    auth: { persistSession: false },
  });

  // Pre-fetch existing google_place_ids for fast dedupe
  const placeIds = candidates.map((c) => c.place_id);
  const existingSet = new Set();
  for (let i = 0; i < placeIds.length; i += 100) {
    const chunk = placeIds.slice(i, i + 100);
    const { data, error } = await supabase
      .from('businesses')
      .select('google_place_id')
      .in('google_place_id', chunk);
    if (error) {
      throw new Error(`Supabase dedupe check failed: ${error.message}`);
    }
    for (const row of data || []) {
      if (row.google_place_id) existingSet.add(row.google_place_id);
    }
  }

  const usedSlugs = new Set();
  let imported = 0;
  let skippedExisting = 0;
  let errors = [];

  for (const c of candidates) {
    if (existingSet.has(c.place_id)) {
      skippedExisting++;
      continue;
    }

    const cityOrZip = c.address?.city || c.address?.zip || 'dfw';
    const slug = await generateUniqueSlug(supabase, c.name, cityOrZip, usedSlugs);

    const insertPayload = {
      business_name: c.name,
      slug,
      owner_id: null,
      google_place_id: c.place_id,
      google_rating: c.rating,
      google_user_ratings_total: c.user_ratings_total,
      address: c.address,
      lat: c.lat,
      lon: c.lon,
      category: c.category || null,
      subcategory: c.subcategory || null,
      status: 'unclaimed',
      lifecycle_status: 'unclaimed',
      moderation_status: 'on_hold',
      is_archived: false,
      plan: 'free',
      ...FREE_PLAN_DEFAULTS,
    };

    const { data: inserted, error } = await supabase
      .from('businesses')
      .insert(insertPayload)
      .select('id')
      .single();

    if (error) {
      errors.push({ place_id: c.place_id, name: c.name, error: error.message });
      continue;
    }

    if (inserted?.id) {
      const { error: planErr } = await supabase.rpc('apply_business_plan', {
        p_business_id: inserted.id,
        p_plan: 'free',
        p_years: 1,
      });
      if (planErr) {
        console.warn(`   ⚠ apply_business_plan failed for ${c.name}: ${planErr.message}`);
      }
    }

    imported++;
    if (imported % 25 === 0) {
      console.log(`   … inserted ${imported} businesses (on_hold)`);
    }
  }

  return { imported, skippedExisting, errors };
}

function printSummary(candidates) {
  const byCommunity = {};
  const byCategory = {};
  const byCity = {};

  for (const c of candidates) {
    byCommunity[c.community_hint] = (byCommunity[c.community_hint] || 0) + 1;
    byCategory[c.category] = (byCategory[c.category] || 0) + 1;
    const city = c.address?.city || 'Unknown';
    byCity[city] = (byCity[city] || 0) + 1;
  }

  console.log('\n📊 Summary:');
  console.log('   Total unique real businesses:', candidates.length);
  console.log('   By community:', byCommunity);
  console.log('   By category:', byCategory);
  console.log(
    '   Top cities:',
    Object.entries(byCity)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 10)
      .map(([k, v]) => `${k}: ${v}`)
      .join(', ')
  );
}

async function main() {
  let candidates;

  if (FROM_PREVIEW) {
    const filePath = path.resolve(process.cwd(), FROM_PREVIEW);
    console.log(`📄 Loading preview file: ${filePath}`);
    candidates = JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } else {
    candidates = await collectFromGooglePlaces();
    const outPath = path.resolve(process.cwd(), PREVIEW_OUT);
    fs.writeFileSync(outPath, JSON.stringify(candidates, null, 2), 'utf8');
    console.log(`\n💾 Saved preview to ${outPath}`);
  }

  printSummary(candidates);

  if (DRY_RUN) {
    console.log('\n✅ Dry run complete. No database changes made.');
    console.log('   Review the preview file, then run:');
    console.log(`   node scripts/seed-businesses-google-places.mjs --from-preview ${PREVIEW_OUT}`);
    return;
  }

  console.log('\n⬆️  Importing into Supabase as unclaimed + on_hold...');
  const result = await importIntoSupabase(candidates);
  console.log('\n✅ Import complete:');
  console.log(`   Imported (on_hold): ${result.imported}`);
  console.log(`   Skipped (already in DB): ${result.skippedExisting}`);
  console.log(`   Errors: ${result.errors.length}`);
  if (result.errors.length > 0) {
    console.log('   First 5 errors:', result.errors.slice(0, 5));
  }
}

main().catch((err) => {
  console.error('Fatal error:', err);
  process.exit(1);
});
