/**
 * One-time enrichment script to pull official logo_url and up to 2 gallery images
 * (og:image / twitter:image) from each unclaimed business's own official website.
 *
 * - Strictly skips claimed businesses (owner_id IS NOT NULL)
 * - Strictly skips businesses that already have >= 2 images
 * - Skips social-only links (instagram, facebook, tiktok, doordash, etc.)
 * - Validates each candidate URL returns HTTP 200 and an image/* content-type
 *   (skipping SVGs, tiny favicons, data URIs, and obvious placeholder names)
 *
 * Usage:
 *   node scripts/enrich-website-images.mjs --dry-run --limit 10
 *   node scripts/enrich-website-images.mjs
 */

import path from 'node:path';
import dotenv from 'dotenv';
import { createClient } from '@supabase/supabase-js';

dotenv.config({ path: path.resolve(process.cwd(), '.env.local') });
dotenv.config();

const args = process.argv.slice(2);
const DRY_RUN = args.includes('--dry-run');
const limitIdx = args.indexOf('--limit');
const LIMIT = limitIdx !== -1 && args[limitIdx + 1] ? Number(args[limitIdx + 1]) : 0;

const SUPABASE_URL = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || '';
const SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || '';

if (!SUPABASE_URL || !SERVICE_ROLE_KEY) {
  console.error('Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY.');
  process.exit(1);
}

const supabase = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
  auth: { persistSession: false },
});

const SKIP_HOSTS = [
  'instagram.com',
  'facebook.com',
  'tiktok.com',
  'twitter.com',
  'x.com',
  'yelp.com',
  'doordash.com',
  'ubereats.com',
  'grubhub.com',
  'toasttab.com',
  'linktr.ee',
  'google.com',
  'maps.google.com',
  'g.page',
];

const BAD_IMAGE_SUBSTRINGS = [
  'favicon',
  'sprite',
  'pixel',
  'tracking',
  'analytics',
  '1x1',
  'blank',
  'spacer',
  'placeholder',
  'default-og',
  'no-image',
  'wixstatic.com/media/11062b', // generic wix template
  '.svg',
  '.ico',
  'data:image',
];

function resolveAbsoluteUrl(raw, baseUrl) {
  if (!raw || typeof raw !== 'string') return null;
  const cleaned = raw.trim().replace(/&amp;/g, '&');
  if (!cleaned || cleaned.startsWith('data:')) return null;
  try {
    const u = new URL(cleaned, baseUrl);
    if (!['http:', 'https:'].includes(u.protocol)) return null;
    return u.toString();
  } catch {
    return null;
  }
}

function isCandidateImage(url) {
  if (!url) return false;
  const lower = url.toLowerCase();
  if (BAD_IMAGE_SUBSTRINGS.some((bad) => lower.includes(bad))) return false;
  return true;
}

function extractMetaUrls(html, baseUrl) {
  const gallery = [];
  const seen = new Set();

  const add = (raw) => {
    const abs = resolveAbsoluteUrl(raw, baseUrl);
    if (!abs || !isCandidateImage(abs) || seen.has(abs)) return;
    seen.add(abs);
    gallery.push(abs);
  };

  // og:image / og:image:secure_url / twitter:image
  const metaRegex = /<meta\s+[^>]*?(?:property|name)=["'](og:image|og:image:secure_url|twitter:image|twitter:image:src)["'][^>]*?content=["']([^"']+)["'][^>]*?>/gi;
  const metaRegexRev = /<meta\s+[^>]*?content=["']([^"']+)["'][^>]*?(?:property|name)=["'](og:image|og:image:secure_url|twitter:image|twitter:image:src)["'][^>]*?>/gi;

  for (const m of html.matchAll(metaRegex)) add(m[2]);
  for (const m of html.matchAll(metaRegexRev)) add(m[1]);

  // apple-touch-icon as logo candidate (higher res than favicon)
  let logo = null;
  const iconMatch = html.match(/<link\s+[^>]*?rel=["'][^"']*apple-touch-icon[^"']*["'][^>]*?href=["']([^"']+)["']/i)
    || html.match(/<link\s+[^>]*?href=["']([^"']+)["'][^>]*?rel=["'][^"']*apple-touch-icon[^"']*["']/i);
  if (iconMatch) {
    const abs = resolveAbsoluteUrl(iconMatch[1], baseUrl);
    if (abs && !abs.toLowerCase().includes('.svg') && !abs.toLowerCase().includes('data:image')) {
      logo = abs;
    }
  }

  return { gallery: gallery.slice(0, 4), logo };
}

async function verifyImageUrl(url, minBytes = 4000) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 3500);
  try {
    const res = await fetch(url, {
      method: 'HEAD',
      redirect: 'follow',
      signal: controller.signal,
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; HanarDirectoryBot/1.0)' },
    });
    if (!res.ok) return false;
    const ct = (res.headers.get('content-type') || '').toLowerCase();
    if (!ct.startsWith('image/') || ct.includes('svg') || ct.includes('icon')) return false;
    const lenHeader = res.headers.get('content-length');
    if (lenHeader && Number(lenHeader) > 0 && Number(lenHeader) < minBytes) return false;
    return true;
  } catch {
    return false;
  } finally {
    clearTimeout(timeout);
  }
}

async function scrapeWebsiteImages(websiteUrl) {
  let parsed;
  try {
    parsed = new URL(websiteUrl);
  } catch {
    return { images: [], logo_url: null };
  }
  const host = parsed.hostname.toLowerCase();
  if (SKIP_HOSTS.some((h) => host.includes(h))) {
    return { images: [], logo_url: null };
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 4500);
  try {
    const res = await fetch(websiteUrl, {
      signal: controller.signal,
      redirect: 'follow',
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; HanarDirectoryBot/1.0)',
        Accept: 'text/html,application/xhtml+xml',
      },
    });
    if (!res.ok) return { images: [], logo_url: null };
    const ct = (res.headers.get('content-type') || '').toLowerCase();
    if (!ct.includes('text/html')) return { images: [], logo_url: null };

    const finalUrl = res.url || websiteUrl;
    const html = (await res.text()).slice(0, 200000);
    const { gallery, logo } = extractMetaUrls(html, finalUrl);

    const verifiedImages = [];
    for (const candidate of gallery) {
      if (verifiedImages.length >= 2) break;
      if (await verifyImageUrl(candidate, 5000)) {
        verifiedImages.push(candidate);
      }
    }

    let verifiedLogo = null;
    if (logo && (await verifyImageUrl(logo, 1500))) {
      verifiedLogo = logo;
    }

    return { images: verifiedImages, logo_url: verifiedLogo };
  } catch {
    return { images: [], logo_url: null };
  } finally {
    clearTimeout(timeout);
  }
}

async function runWithConcurrency(items, concurrency, fn) {
  let idx = 0;
  async function worker() {
    while (idx < items.length) {
      const current = idx++;
      await fn(items[current], current);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, () => worker()));
}

async function main() {
  console.log('🔎 Loading unclaimed businesses with websites from Supabase...');
  const { data: rows, error } = await supabase
    .from('businesses')
    .select('id, business_name, website, images, logo_url')
    .is('owner_id', null)
    .not('website', 'is', null)
    .order('created_at', { ascending: true });

  if (error) throw error;

  const needImages = (rows || []).filter((r) => {
    const existingCount = Array.isArray(r.images) ? r.images.length : 0;
    return existingCount < 2 || !r.logo_url;
  });

  const targets = LIMIT > 0 ? needImages.slice(0, LIMIT) : needImages;
  console.log(`Found ${targets.length} unclaimed businesses to check for website images.${DRY_RUN ? ' (DRY RUN)' : ''}`);

  const stats = {
    processed: 0,
    updated: 0,
    with_images: 0,
    with_logo: 0,
    total_images_added: 0,
    errors: 0,
  };

  await runWithConcurrency(targets, 10, async (row) => {
    try {
      const found = await scrapeWebsiteImages(row.website);
      const existingImages = Array.isArray(row.images) ? row.images.filter(Boolean) : [];
      const mergedImages = [...existingImages];
      for (const img of found.images) {
        if (mergedImages.length >= 2) break;
        if (!mergedImages.includes(img)) mergedImages.push(img);
      }

      const updatePayload = {};
      if (mergedImages.length > existingImages.length) {
        updatePayload.images = mergedImages;
        stats.with_images++;
        stats.total_images_added += mergedImages.length - existingImages.length;
      }
      if (!row.logo_url && found.logo_url) {
        updatePayload.logo_url = found.logo_url;
        stats.with_logo++;
      }

      if (Object.keys(updatePayload).length > 0) {
        updatePayload.updated_at = new Date().toISOString();
        if (DRY_RUN) {
          console.log(`   [sample] ${row.business_name}:`, updatePayload);
        } else {
          const { error: upErr } = await supabase
            .from('businesses')
            .update(updatePayload)
            .eq('id', row.id)
            .is('owner_id', null);
          if (upErr) {
            stats.errors++;
            console.error(`   ✖ Update failed for ${row.business_name}: ${upErr.message}`);
          } else {
            stats.updated++;
          }
        }
      }
    } catch {
      stats.errors++;
    } finally {
      stats.processed++;
      if (stats.processed % 100 === 0) {
        console.log(`   … processed ${stats.processed}/${targets.length} (images: ${stats.with_images}, logos: ${stats.with_logo})`);
      }
    }
  });

  console.log('\n✅ Website image enrichment complete:');
  console.log(JSON.stringify(stats, null, 2));
}

main().catch((err) => {
  console.error('Fatal error:', err);
  process.exit(1);
});
