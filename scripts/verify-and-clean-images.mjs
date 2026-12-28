/**
 * Verify all stored external logo_url and images[] on unclaimed businesses
 * using a real browser-like GET request (with Referer + Accept: image/*).
 *
 * - Attempts to upgrade http:// -> https:// if the https URL works
 * - Removes any URL that fails, times out, blocks hotlinking (403/401),
 *   or does not return an image/* content-type
 * - Never touches claimed businesses (owner_id IS NOT NULL)
 */

import path from 'node:path';
import dotenv from 'dotenv';
import { createClient } from '@supabase/supabase-js';

dotenv.config({ path: path.resolve(process.cwd(), '.env.local') });
dotenv.config();

const SUPABASE_URL = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || '';
const SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
const supabase = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
  auth: { persistSession: false },
});

async function checkImage(url) {
  if (!url || typeof url !== 'string') return null;
  const trimmed = url.trim();
  if (!trimmed.startsWith('http://') && !trimmed.startsWith('https://')) {
    // Keep relative/storage paths untouched
    return trimmed;
  }

  const candidates = trimmed.startsWith('http://')
    ? [trimmed.replace(/^http:\/\//i, 'https://')]
    : [trimmed];

  for (const candidate of candidates) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 4500);
    try {
      const res = await fetch(candidate, {
        method: 'GET',
        redirect: 'follow',
        signal: controller.signal,
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
          Referer: 'https://www.hanar.net/',
          Accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
        },
      });
      if (!res.ok) continue;
      const ct = (res.headers.get('content-type') || '').toLowerCase();
      if (!ct.startsWith('image/') || ct.includes('svg') || ct.includes('icon')) continue;
      // Read a small chunk to make sure it's not empty
      const reader = res.body?.getReader?.();
      let bytes = 0;
      if (reader) {
        const first = await reader.read();
        bytes = first.value ? first.value.byteLength : 0;
        await reader.cancel().catch(() => {});
      }
      if (bytes === 0) continue;
      return candidate;
    } catch {
      continue;
    } finally {
      clearTimeout(timeout);
    }
  }
  return null;
}

async function runWithConcurrency(items, concurrency, fn) {
  let idx = 0;
  async function worker() {
    while (idx < items.length) {
      const cur = idx++;
      await fn(items[cur], cur);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, () => worker()));
}

async function main() {
  const { data: rows, error } = await supabase
    .from('businesses')
    .select('id, business_name, logo_url, images')
    .is('owner_id', null)
    .not('google_place_id', 'is', null);

  if (error) throw error;

  const targets = (rows || []).filter(
    (r) => r.logo_url || (Array.isArray(r.images) && r.images.length > 0)
  );
  console.log(`Checking ${targets.length} unclaimed businesses with external images/logos...`);

  const stats = {
    checked: 0,
    updated: 0,
    images_kept: 0,
    images_removed: 0,
    images_upgraded_https: 0,
    logos_kept: 0,
    logos_removed: 0,
    logos_upgraded_https: 0,
  };

  await runWithConcurrency(targets, 12, async (row) => {
    const update = {};

    // Check logo_url
    if (row.logo_url) {
      const checked = await checkImage(row.logo_url);
      if (!checked) {
        update.logo_url = null;
        stats.logos_removed++;
      } else {
        stats.logos_kept++;
        if (checked !== row.logo_url) {
          update.logo_url = checked;
          stats.logos_upgraded_https++;
        }
      }
    }

    // Check images[]
    if (Array.isArray(row.images) && row.images.length > 0) {
      const nextImages = [];
      let changed = false;
      for (const img of row.images) {
        const checked = await checkImage(img);
        if (!checked) {
          stats.images_removed++;
          changed = true;
        } else {
          stats.images_kept++;
          nextImages.push(checked);
          if (checked !== img) {
            stats.images_upgraded_https++;
            changed = true;
          }
        }
      }
      if (changed) {
        update.images = nextImages;
      }
    }

    if (Object.keys(update).length > 0) {
      update.updated_at = new Date().toISOString();
      const { error: upErr } = await supabase
        .from('businesses')
        .update(update)
        .eq('id', row.id)
        .is('owner_id', null);
      if (!upErr) stats.updated++;
    }

    stats.checked++;
    if (stats.checked % 100 === 0) {
      console.log(`   … checked ${stats.checked}/${targets.length} (removed imgs: ${stats.images_removed}, removed logos: ${stats.logos_removed})`);
    }
  });

  console.log('\n✅ Verification & cleanup complete:');
  console.log(JSON.stringify(stats, null, 2));
}

main().catch((err) => {
  console.error('Fatal error:', err);
  process.exit(1);
});
