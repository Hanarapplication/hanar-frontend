import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { createClient } from '@supabase/supabase-js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(__dirname, '..');

function loadEnvLocal() {
  const envPath = path.join(root, '.env.local');
  if (!fs.existsSync(envPath)) return;
  const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq === -1) continue;
    const key = trimmed.slice(0, eq).trim();
    let val = trimmed.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (!process.env[key]) process.env[key] = val;
  }
}

loadEnvLocal();

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!supabaseUrl || !serviceRoleKey) {
  console.error('Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY in .env.local');
  process.exit(1);
}

const supabase = createClient(supabaseUrl, serviceRoleKey);

const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
const batchFiles = args.filter((a) => !a.startsWith('--'));

if (batchFiles.length === 0) {
  console.error('Usage: node scripts/delete-seed-batches.mjs [--dry-run] <batch1.json> ...');
  process.exit(1);
}

async function run() {
  const seedData = JSON.parse(fs.readFileSync(path.join(root, 'public/data/community_seed.json'), 'utf8'));
  const seedProfiles = seedData.profiles;

  // Map username -> user_id
  const { data: profileRows, error: pErr } = await supabase
    .from('profiles')
    .select('id, username')
    .like('username', 'seed_%');
  if (pErr) throw new Error(`Failed to load seed profiles: ${pErr.message}`);

  const idByIdx = new Array(seedProfiles.length);
  for (const row of profileRows ?? []) {
    const m = row.username?.match(/^seed_(\d+)$/);
    if (!m) continue;
    const idx = Number(m[1]) - 1;
    if (idx >= 0 && idx < seedProfiles.length) idByIdx[idx] = row.id;
  }

  const allSeedIds = idByIdx.filter(Boolean);

  // Build set of target keys from batch files
  const targetKeys = new Set();
  for (const rel of batchFiles) {
    const posts = JSON.parse(fs.readFileSync(path.join(root, rel), 'utf8'));
    for (const p of posts) {
      const uid = idByIdx[p.authorIndex];
      if (!uid) continue;
      targetKeys.add(`${uid}|${(p.title || '').trim()}|${(p.body || '').trim()}`);
    }
  }
  console.log(`Target unique post keys from ${batchFiles.length} file(s): ${targetKeys.size}`);

  // Fetch all community_posts authored by seed users (paginate in case >1000)
  const matchedPostIds = [];
  let from = 0;
  const pageSize = 1000;
  while (true) {
    const { data, error } = await supabase
      .from('community_posts')
      .select('id, user_id, title, body')
      .in('user_id', allSeedIds)
      .range(from, from + pageSize - 1);
    if (error) throw new Error(`Failed to fetch posts: ${error.message}`);
    if (!data || data.length === 0) break;
    for (const row of data) {
      const key = `${row.user_id}|${(row.title || '').trim()}|${(row.body || '').trim()}`;
      if (targetKeys.has(key)) matchedPostIds.push(row.id);
    }
    if (data.length < pageSize) break;
    from += pageSize;
  }

  console.log(`Matched posts in DB: ${matchedPostIds.length}`);
  if (matchedPostIds.length === 0 || dryRun) {
    console.log(dryRun ? 'Dry run complete. Nothing deleted.' : 'Nothing to delete.');
    return;
  }

  // Delete in chunks
  const chunkSize = 50;
  let totalCommentsDeleted = 0;
  let totalPostLikesDeleted = 0;
  let totalCommentLikesDeleted = 0;
  let totalPostsDeleted = 0;

  for (let i = 0; i < matchedPostIds.length; i += chunkSize) {
    const ids = matchedPostIds.slice(i, i + chunkSize);

    // Fetch comments for these posts
    const { data: comments, error: cFetchErr } = await supabase
      .from('community_comments')
      .select('id')
      .in('post_id', ids);
    if (cFetchErr) throw new Error(`Failed to fetch comments: ${cFetchErr.message}`);
    const commentIds = (comments ?? []).map((c) => c.id);

    if (commentIds.length > 0) {
      const { error: clErr, count: clCount } = await supabase
        .from('community_comment_likes')
        .delete({ count: 'exact' })
        .in('comment_id', commentIds);
      if (clErr) throw new Error(`Failed to delete comment likes: ${clErr.message}`);
      totalCommentLikesDeleted += clCount ?? 0;

      const { error: cDelErr, count: cCount } = await supabase
        .from('community_comments')
        .delete({ count: 'exact' })
        .in('id', commentIds);
      if (cDelErr) throw new Error(`Failed to delete comments: ${cDelErr.message}`);
      totalCommentsDeleted += cCount ?? 0;
    }

    const { error: plErr, count: plCount } = await supabase
      .from('community_post_likes')
      .delete({ count: 'exact' })
      .in('post_id', ids);
    if (plErr) throw new Error(`Failed to delete post likes: ${plErr.message}`);
    totalPostLikesDeleted += plCount ?? 0;

    const { error: pDelErr, count: pCount } = await supabase
      .from('community_posts')
      .delete({ count: 'exact' })
      .in('id', ids);
    if (pDelErr) throw new Error(`Failed to delete posts: ${pDelErr.message}`);
    totalPostsDeleted += pCount ?? 0;
  }

  console.log(
    `DELETED: ${totalPostsDeleted} posts | ${totalCommentsDeleted} comments | ${totalPostLikesDeleted} post likes | ${totalCommentLikesDeleted} comment likes`
  );
}

run().catch((err) => {
  console.error('Delete failed:', err);
  process.exit(1);
});
