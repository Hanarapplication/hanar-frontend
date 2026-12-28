/**
 * Enrich unclaimed businesses (with google_place_id) using:
 *   1. Google Places Details API v1 (exact match by google_place_id):
 *      - phone (nationalPhoneNumber)
 *      - website (websiteUri)
 *      - description (editorialSummary.text)
 *      - hours (regularOpeningHours.weekdayDescriptions -> { monday: "...", ... })
 *      - isrestaurant / isretail flags
 *   2. Best-effort check of the business's OWN official website (from Google Places):
 *      - public email (mailto: / visible email, junk-filtered)
 *      - official social links (instagram, facebook, tiktok, twitter)
 *
 * Strictly skips any business that has owner_id set (claimed).
 * Keeps moderation_status as-is (on_hold).
 *
 * Usage:
 *   node scripts/enrich-dfw-businesses.mjs --dry-run --limit 10
 *   node scripts/enrich-dfw-businesses.mjs
 */

import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import { createClient } from '@supabase/supabase-js';

dotenv.config({ path: path.resolve(process.cwd(), '.env.local') });
dotenv.config();

const args = process.argv.slice(2);
const DRY_RUN = args.includes('--dry-run');
const limitIdx = args.indexOf('--limit');
const LIMIT = limitIdx !== -1 && args[limitIdx + 1] ? Number(args[limitIdx + 1]) : 0;

const GOOGLE_API_KEY =
  process.env.GOOGLE_PLACES_API_KEY ||
  process.env.GOOGLE_MAPS_API_KEY ||
  process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY ||
  '';
const SUPABASE_URL = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || '';
const SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || '';

if (!GOOGLE_API_KEY || !SUPABASE_URL || !SERVICE_ROLE_KEY) {
  console.error('Missing required env vars (Google API key, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY).');
  process.exit(1);
}

const supabase = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
  auth: { persistSession: false },
});

const EMAIL_BLOCK_SUBSTRINGS = [
  'example.com',
  'domain.com',
  'yourdomain',
  'sentry.io',
  'wixpress.com',
  'wordpress.com',
  'squarespace.com',
  'shopify.com',
  'godaddy.com',
  'cloudflare',
  'gstatic.com',
  'googleapis.com',
  'schema.org',
  'w3.org',
  'noreply',
  'no-reply',
  'donotreply',
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.svg',
  '.webp',
  '.css',
  '.js',
  'email@email',
  'info@example',
  'name@',
  'user@',
];

const SOCIAL_HOSTS = ['instagram.com', 'facebook.com', 'tiktok.com', 'twitter.com', 'x.com', 'yelp.com', 'doordash.com', 'ubereats.com', 'grubhub.com', 'linktr.ee'];

function parseWeekdayDescriptions(descriptions) {
  if (!Array.isArray(descriptions) || descriptions.length === 0) return null;
  const out = {};
  for (const line of descriptions) {
    if (typeof line !== 'string') continue;
    const colonIdx = line.indexOf(':');
    if (colonIdx === -1) continue;
    const day = line.slice(0, colonIdx).trim().toLowerCase();
    const hours = line.slice(colonIdx + 1).trim();
    if (day && hours) {
      out[day] = hours;
    }
  }
  return Object.keys(out).length > 0 ? out : null;
}

function isValidBusinessEmail(raw) {
  const email = (raw || '').trim().toLowerCase().replace(/[.,;:!?)\]]+$/, '');
  if (!email || email.length < 6 || email.length > 100) return false;
  if (!/^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,10}$/.test(email)) return false;
  if (EMAIL_BLOCK_SUBSTRINGS.some((bad) => email.includes(bad))) return false;
  return true;
}

function cleanSocialUrl(raw) {
  try {
    const u = new URL(raw);
    if (!['http:', 'https:'].includes(u.protocol)) return null;
    u.search = '';
    u.hash = '';
    const s = u.toString().replace(/\/+$/, '');
    // Skip generic share/login/policy pages
    const lower = s.toLowerCase();
    if (
      lower.includes('/sharer') ||
      lower.includes('/share') ||
      lower.includes('/intent/') ||
      lower.includes('/tr?') ||
      lower.includes('/plugins/') ||
      lower.includes('/policies') ||
      lower.endsWith('facebook.com') ||
      lower.endsWith('facebook.com/profile.php') ||
      lower.endsWith('-') ||
      lower.endsWith('instagram.com') ||
      lower.endsWith('tiktok.com') ||
      lower.endsWith('twitter.com') ||
      lower.endsWith('x.com')
    ) {
      return null;
    }
    return s;
  } catch {
    return null;
  }
}

async function fetchPlaceDetails(placeId) {
  const url = `https://places.googleapis.com/v1/places/${encodeURIComponent(placeId)}`;
  const res = await fetch(url, {
    headers: {
      'X-Goog-Api-Key': GOOGLE_API_KEY,
      'X-Goog-FieldMask': [
        'id',
        'displayName',
        'nationalPhoneNumber',
        'websiteUri',
        'editorialSummary',
        'regularOpeningHours.weekdayDescriptions',
      ].join(','),
    },
  });
  if (!res.ok) {
    throw new Error(`Places Details HTTP ${res.status}`);
  }
  return await res.json();
}

async function extractFromWebsite(websiteUrl) {
  const result = { email: null, instagram: null, facebook: null, tiktok: null, twitter: null };
  if (!websiteUrl) return result;

  let parsedUrl;
  try {
    parsedUrl = new URL(websiteUrl);
  } catch {
    return result;
  }
  const host = parsedUrl.hostname.toLowerCase();

  // If the "website" is directly a social profile, store it and don't scrape it
  if (host.includes('instagram.com')) {
    result.instagram = cleanSocialUrl(websiteUrl);
    return result;
  }
  if (host.includes('facebook.com')) {
    result.facebook = cleanSocialUrl(websiteUrl);
    return result;
  }
  if (host.includes('tiktok.com')) {
    result.tiktok = cleanSocialUrl(websiteUrl);
    return result;
  }
  if (host.includes('twitter.com') || host === 'x.com' || host.endsWith('.x.com')) {
    result.twitter = cleanSocialUrl(websiteUrl);
    return result;
  }
  if (SOCIAL_HOSTS.some((h) => host.includes(h))) {
    return result;
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 3500);
  try {
    const res = await fetch(websiteUrl, {
      signal: controller.signal,
      redirect: 'follow',
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; HanarDirectoryBot/1.0)',
        Accept: 'text/html,application/xhtml+xml',
      },
    });
    if (!res.ok) return result;
    const ct = (res.headers.get('content-type') || '').toLowerCase();
    if (!ct.includes('text/html')) return result;

    const html = (await res.text()).slice(0, 250000);

    // 1. Prefer explicit mailto: links
    const mailtoMatches = [...html.matchAll(/mailto:([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,10})/gi)];
    for (const m of mailtoMatches) {
      if (isValidBusinessEmail(m[1])) {
        result.email = m[1].toLowerCase();
        break;
      }
    }

    // 2. Fallback: plain text email on homepage
    if (!result.email) {
      const textMatches = html.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,10}/g) || [];
      for (const candidate of textMatches) {
        if (isValidBusinessEmail(candidate)) {
          result.email = candidate.toLowerCase();
          break;
        }
      }
    }

    // 3. Official social links linked from the business's own site
    const ig = html.match(/https?:\/\/(?:www\.)?instagram\.com\/[A-Za-z0-9_.]+/i);
    if (ig) result.instagram = cleanSocialUrl(ig[0]);

    const fb = html.match(/https?:\/\/(?:www\.)?facebook\.com\/(?!sharer|share|tr|plugins|policies)[A-Za-z0-9_.\-/]+/i);
    if (fb) result.facebook = cleanSocialUrl(fb[0]);

    const tt = html.match(/https?:\/\/(?:www\.)?tiktok\.com\/@[A-Za-z0-9_.]+/i);
    if (tt) result.tiktok = cleanSocialUrl(tt[0]);

    const tw = html.match(/https?:\/\/(?:www\.)?(?:twitter|x)\.com\/(?!intent|share|home)[A-Za-z0-9_]+/i);
    if (tw) result.twitter = cleanSocialUrl(tw[0]);
  } catch {
    // Ignore timeouts / blocked sites gracefully
  } finally {
    clearTimeout(timeout);
  }

  return result;
}

async function runWithConcurrency(items, concurrency, fn) {
  let idx = 0;
  async function worker() {
    while (idx < items.length) {
      const current = idx++;
      await fn(items[current], current);
    }
  }
  const workers = Array.from({ length: Math.min(concurrency, items.length) }, () => worker());
  await Promise.all(workers);
}

async function main() {
  console.log('🔎 Loading unclaimed businesses with google_place_id from Supabase...');
  const { data: rows, error } = await supabase
    .from('businesses')
    .select('id, business_name, google_place_id, category, phone, website, email, description, hours, instagram, facebook, tiktok, twitter, isrestaurant, isretail')
    .is('owner_id', null)
    .not('google_place_id', 'is', null)
    .order('created_at', { ascending: true });

  if (error) throw error;

  const allRows = rows || [];
  const onlyUnenriched = args.includes('--only-unenriched')
    ? allRows.filter((r) => !r.phone && !r.hours && !r.website)
    : allRows;
  const targets = LIMIT > 0 ? onlyUnenriched.slice(0, LIMIT) : onlyUnenriched;
  console.log(`Found ${allRows.length} unclaimed businesses (${targets.length} to enrich).${DRY_RUN ? ' (DRY RUN)' : ''}`);

  // Also load preview file if present to avoid unnecessary Place Details misses
  const previewPath = path.resolve(process.cwd(), 'scripts', 'seed-dfw-preview.json');
  const previewMap = new Map();
  if (fs.existsSync(previewPath)) {
    const preview = JSON.parse(fs.readFileSync(previewPath, 'utf8'));
    for (const p of preview) {
      if (p.place_id) previewMap.set(p.place_id, p);
    }
  }

  const stats = {
    processed: 0,
    updated: 0,
    phones: 0,
    websites: 0,
    hours: 0,
    descriptions: 0,
    emails: 0,
    socials: 0,
    errors: 0,
    nameMismatches: [],
  };

  await runWithConcurrency(targets, 6, async (row) => {
    try {
      const details = await fetchPlaceDetails(row.google_place_id);
      const preview = previewMap.get(row.google_place_id);

      const googleName = details.displayName?.text || '';
      if (googleName && row.business_name && googleName.toLowerCase() !== row.business_name.toLowerCase()) {
        stats.nameMismatches.push({ db: row.business_name, google: googleName, id: row.id });
      }

      const phone = details.nationalPhoneNumber || preview?.phone || row.phone || null;
      const website = details.websiteUri || preview?.website || row.website || null;
      const description = details.editorialSummary?.text || row.description || null;
      const hours = parseWeekdayDescriptions(details.regularOpeningHours?.weekdayDescriptions) || row.hours || null;

      // Best-effort email & social links from the business's own official website
      let webInfo = { email: null, instagram: null, facebook: null, tiktok: null, twitter: null };
      if (website) {
        webInfo = await extractFromWebsite(website);
      }

      const updatePayload = {
        updated_at: new Date().toISOString(),
      };

      if (!row.phone && phone) {
        updatePayload.phone = phone;
        stats.phones++;
      }
      if (!row.website && website) {
        updatePayload.website = website;
        stats.websites++;
      }
      if (!row.description && description) {
        updatePayload.description = description;
        stats.descriptions++;
      }
      if (!row.hours && hours) {
        updatePayload.hours = hours;
        stats.hours++;
      }
      if (!row.email && webInfo.email) {
        updatePayload.email = webInfo.email;
        stats.emails++;
      }
      let addedSocial = false;
      if (!row.instagram && webInfo.instagram) {
        updatePayload.instagram = webInfo.instagram;
        addedSocial = true;
      }
      if (!row.facebook && webInfo.facebook) {
        updatePayload.facebook = webInfo.facebook;
        addedSocial = true;
      }
      if (!row.tiktok && webInfo.tiktok) {
        updatePayload.tiktok = webInfo.tiktok;
        addedSocial = true;
      }
      if (!row.twitter && webInfo.twitter) {
        updatePayload.twitter = webInfo.twitter;
        addedSocial = true;
      }
      if (addedSocial) stats.socials++;

      if (row.category === 'Food' && !row.isrestaurant) {
        updatePayload.isrestaurant = true;
      }
      if (row.category === 'Retail' && !row.isretail) {
        updatePayload.isretail = true;
      }

      const hasChanges = Object.keys(updatePayload).length > 1;

      if (DRY_RUN) {
        if (stats.processed < 5) {
          console.log(`   [sample] ${row.business_name}:`, {
            phone: updatePayload.phone ?? row.phone,
            website: updatePayload.website ?? row.website,
            email: updatePayload.email ?? row.email,
            hasHours: Boolean(updatePayload.hours ?? row.hours),
            description: (updatePayload.description ?? row.description)?.slice(0, 60) || null,
            instagram: updatePayload.instagram || null,
            facebook: updatePayload.facebook || null,
          });
        }
      } else if (hasChanges) {
        const { error: upErr } = await supabase
          .from('businesses')
          .update(updatePayload)
          .eq('id', row.id)
          .is('owner_id', null); // extra safety guard
        if (upErr) {
          stats.errors++;
          console.error(`   ✖ Update failed for ${row.business_name}: ${upErr.message}`);
        } else {
          stats.updated++;
        }
      }

      stats.processed++;
      if (stats.processed % 50 === 0) {
        console.log(`   … processed ${stats.processed}/${targets.length} (phones: ${stats.phones}, hours: ${stats.hours}, emails: ${stats.emails})`);
      }
    } catch (err) {
      stats.errors++;
      console.error(`   ✖ Error for ${row.business_name} (${row.google_place_id}):`, err instanceof Error ? err.message : err);
    }
  });

  console.log('\n✅ Enrichment complete:');
  console.log(JSON.stringify({
    processed: stats.processed,
    updated: stats.updated,
    phones_added: stats.phones,
    websites_added: stats.websites,
    hours_added: stats.hours,
    descriptions_added: stats.descriptions,
    emails_added: stats.emails,
    businesses_with_socials_added: stats.socials,
    errors: stats.errors,
    name_mismatches: stats.nameMismatches.length,
  }, null, 2));

  if (stats.nameMismatches.length > 0) {
    console.log('   ⚠ Name mismatches (first 5):', stats.nameMismatches.slice(0, 5));
  }
}

main().catch((err) => {
  console.error('Fatal error:', err);
  process.exit(1);
});
