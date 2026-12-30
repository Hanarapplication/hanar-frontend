import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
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
const SEED_EMAIL_DOMAIN = 'seed.local';
const SEED_PASSWORD = 'SeedLocal1!';

const DEFAULT_BATCHES = [
  'public/data/community_seed_batch7_usa_immigration.json',
  'public/data/community_seed_batch8_canada_newcomers.json',
  'public/data/community_seed_batch9_europe_immigration.json',
  'public/data/community_seed_batch10_cultural_community.json',
];

async function loadAuthUsersByEmail() {
  const map = new Map();
  let page = 1;
  const perPage = 1000;
  while (true) {
    const { data, error } = await supabase.auth.admin.listUsers({ page, perPage });
    if (error) throw new Error(`Failed to list auth users: ${error.message}`);
    for (const u of data?.users ?? []) {
      if (u.email) map.set(u.email.toLowerCase(), u.id);
    }
    if (!data?.users?.length || data.users.length < perPage) break;
    page += 1;
  }
  return map;
}

async function ensureSeedUser(profile, existingUsersByEmail) {
  const email = `${profile.username}@${SEED_EMAIL_DOMAIN}`;
  let userId = existingUsersByEmail.get(email.toLowerCase());

  if (!userId) {
    const { data: authUser, error: createError } = await supabase.auth.admin.createUser({
      email,
      password: SEED_PASSWORD,
      email_confirm: true,
      user_metadata: { display_name: profile.displayName, seed: true },
    });

    if (authUser?.user?.id) {
      userId = authUser.user.id;
    } else if (
      createError?.message?.includes('already been registered') ||
      (createError?.message?.toLowerCase().includes('already exists') ?? false)
    ) {
      const refreshed = await loadAuthUsersByEmail();
      for (const [k, v] of refreshed.entries()) existingUsersByEmail.set(k, v);
      userId = existingUsersByEmail.get(email.toLowerCase());
      if (!userId) {
        throw new Error(`Seed user ${profile.username} exists but could not be found`);
      }
    } else {
      throw new Error(`Failed to create seed user ${profile.username}: ${createError?.message ?? 'unknown'}`);
    }
    existingUsersByEmail.set(email.toLowerCase(), userId);
  }

  const { error: profileError } = await supabase
    .from('profiles')
    .upsert({ id: userId, username: profile.username }, { onConflict: 'id' });
  if (profileError) {
    console.warn(`Profile upsert warning (${profile.username}):`, profileError.message);
  }

  const { error: regError } = await supabase.from('registeredaccounts').upsert(
    {
      user_id: userId,
      username: profile.username,
      email,
      full_name: profile.displayName,
      business: false,
      organization: false,
    },
    { onConflict: 'user_id' }
  );
  if (regError) {
    console.warn(`Registeredaccounts upsert warning (${profile.username}):`, regError.message);
  }

  return userId;
}

async function ensureAllProfiles(seedProfiles) {
  const profileIds = new Array(seedProfiles.length);
  const { data: rows, error } = await supabase
    .from('profiles')
    .select('id, username')
    .like('username', 'seed_%');
  if (error) throw new Error(`Failed to load seed profiles: ${error.message}`);

  for (const row of rows ?? []) {
    const m = row.username?.match(/^seed_(\d+)$/);
    if (!m) continue;
    const idx = Number(m[1]) - 1;
    if (idx >= 0 && idx < seedProfiles.length) profileIds[idx] = row.id;
  }

  const missing = [];
  for (let i = 0; i < seedProfiles.length; i++) {
    if (!profileIds[i]) missing.push(i);
  }

  console.log(`Existing seed profiles found: ${seedProfiles.length - missing.length}/${seedProfiles.length}`);
  if (missing.length > 0) {
    console.log(`Creating ${missing.length} missing seed profiles...`);
    const existingUsersByEmail = await loadAuthUsersByEmail();
    for (const idx of missing) {
      profileIds[idx] = await ensureSeedUser(seedProfiles[idx], existingUsersByEmail);
    }
    console.log(`Created ${missing.length} seed profiles.`);
  }
  return profileIds;
}

async function run() {
  const batchFiles = process.argv.slice(2).length ? process.argv.slice(2) : DEFAULT_BATCHES;
  const seedData = JSON.parse(fs.readFileSync(path.join(root, 'public/data/community_seed.json'), 'utf8'));
  const seedProfiles = seedData.profiles;

  // 1) Ensure all 250 profiles exist
  const profileIds = await ensureAllProfiles(seedProfiles);
  const allProfileIds = profileIds.filter(Boolean);

  // 2) Load existing posts for duplicate detection
  const { data: existingPosts, error: existingErr } = await supabase
    .from('community_posts')
    .select('user_id, title, body')
    .in('user_id', allProfileIds);
  if (existingErr) throw new Error(`Failed to load existing posts: ${existingErr.message}`);

  const existingKeys = new Set(
    (existingPosts || []).map((r) => `${r.user_id}|${(r.title || '').trim()}|${(r.body || '').trim()}`)
  );

  // 3) Insert each batch
  let totalPosts = 0;
  let totalSkipped = 0;
  let totalComments = 0;
  let totalPostLikes = 0;
  let totalCommentLikes = 0;

  for (const rel of batchFiles) {
    const filePath = path.join(root, rel);
    const posts = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    let batchPosts = 0;
    let batchSkipped = 0;
    let batchComments = 0;
    let batchPostLikes = 0;
    let batchCommentLikes = 0;

    // Slight timestamp spread so home feed shows a natural recent mix
    const baseMs = Date.now();
    for (let i = 0; i < posts.length; i++) {
      const p = posts[i];
      const authorId = profileIds[p.authorIndex];
      const authorProfile = seedProfiles[p.authorIndex];
      if (!authorId || !authorProfile) {
        throw new Error(`Missing profile for authorIndex ${p.authorIndex} in ${rel} post #${i + 1}`);
      }

      const title = p.title.trim();
      const body = p.body.trim();
      const dupKey = `${authorId}|${title}|${body}`;
      if (existingKeys.has(dupKey)) {
        batchSkipped++;
        continue;
      }
      existingKeys.add(dupKey);

      const createdAt = new Date(baseMs - i * 45_000).toISOString();
      const postId = crypto.randomUUID();

      const { error: postErr } = await supabase.from('community_posts').insert({
        id: postId,
        title,
        body,
        author: authorProfile.displayName ?? authorProfile.username,
        username: authorProfile.username,
        user_id: authorId,
        org_id: null,
        author_type: null,
        language: p.language || 'en',
        tags: Array.isArray(p.tags) ? p.tags : [],
        image: typeof p.image === 'string' && p.image.trim() ? p.image.trim() : null,
        video: typeof p.video === 'string' && p.video.trim() ? p.video.trim() : null,
        likes_post: 0,
        visibility: 'community',
        deleted: false,
        created_at: createdAt,
      });
      if (postErr) throw new Error(`Post insert error (${rel} #${i + 1}): ${postErr.message}`);
      batchPosts++;

      // Insert comments
      const commentIds = [];
      for (let ci = 0; ci < (p.comments || []).length; ci++) {
        const c = p.comments[ci];
        const cAuthorId = profileIds[c.authorIndex];
        const cAuthorProfile = seedProfiles[c.authorIndex];
        if (!cAuthorId || !cAuthorProfile) {
          throw new Error(`Missing profile for comment authorIndex ${c.authorIndex} in ${rel} post #${i + 1}`);
        }
        const commentId = crypto.randomUUID();
        const cCreatedAt = new Date(baseMs - i * 45_000 + (ci + 1) * 10_000).toISOString();
        const { error: cErr } = await supabase.from('community_comments').insert({
          id: commentId,
          post_id: postId,
          user_id: cAuthorId,
          username: cAuthorProfile.username,
          author: cAuthorProfile.displayName ?? cAuthorProfile.username,
          author_type: 'user',
          body: c.body.trim(),
          parent_id: null,
          likes: 0,
          dislikes: 0,
          deleted: false,
          created_at: cCreatedAt,
        });
        if (cErr) throw new Error(`Comment insert error (${rel} #${i + 1}): ${cErr.message}`);
        commentIds.push(commentId);
        batchComments++;
      }

      // Insert post likes
      const likeCount = Math.min(p.likeCount ?? 0, allProfileIds.length);
      const usedPost = new Set();
      const postLikes = [];
      for (let L = 0; L < likeCount; L++) {
        let idx = Math.floor(Math.random() * profileIds.length);
        for (let t = 0; t < profileIds.length && (usedPost.has(idx) || !profileIds[idx]); t++) {
          idx = (idx + 1) % profileIds.length;
        }
        if (usedPost.has(idx) || !profileIds[idx]) continue;
        usedPost.add(idx);
        postLikes.push({ post_id: postId, user_id: profileIds[idx] });
      }
      if (postLikes.length > 0) {
        const { error: plErr } = await supabase.from('community_post_likes').insert(postLikes);
        if (plErr) console.warn(`Post likes warning (${rel} #${i + 1}):`, plErr.message);
        await supabase.from('community_posts').update({ likes_post: postLikes.length }).eq('id', postId);
        batchPostLikes += postLikes.length;
      }

      // Insert comment likes (up to 3 per comment)
      const commentLikes = [];
      const countByComment = {};
      for (const commentId of commentIds) {
        const numLikes = Math.min(3, allProfileIds.length);
        const usedC = new Set();
        for (let L = 0; L < numLikes; L++) {
          let idx = Math.floor(Math.random() * profileIds.length);
          for (let t = 0; t < profileIds.length && (usedC.has(idx) || !profileIds[idx]); t++) {
            idx = (idx + 1) % profileIds.length;
          }
          if (usedC.has(idx) || !profileIds[idx]) continue;
          usedC.add(idx);
          commentLikes.push({ comment_id: commentId, user_id: profileIds[idx] });
          countByComment[commentId] = (countByComment[commentId] || 0) + 1;
        }
      }
      if (commentLikes.length > 0) {
        const { error: clErr } = await supabase.from('community_comment_likes').insert(commentLikes);
        if (clErr) console.warn(`Comment likes warning (${rel} #${i + 1}):`, clErr.message);
        for (const [cid, count] of Object.entries(countByComment)) {
          await supabase.from('community_comments').update({ likes: count }).eq('id', cid);
        }
        batchCommentLikes += commentLikes.length;
      }
    }

    console.log(
      `${rel}: inserted ${batchPosts} posts, skipped ${batchSkipped}, ${batchComments} comments, ${batchPostLikes} post likes, ${batchCommentLikes} comment likes`
    );
    totalPosts += batchPosts;
    totalSkipped += batchSkipped;
    totalComments += batchComments;
    totalPostLikes += batchPostLikes;
    totalCommentLikes += batchCommentLikes;
  }

  console.log('---');
  console.log(
    `DONE: ${allProfileIds.length} total seed profiles | ${totalPosts} posts inserted | ${totalSkipped} skipped | ${totalComments} comments | ${totalPostLikes} post likes | ${totalCommentLikes} comment likes`
  );
}

run().catch((err) => {
  console.error('Seed failed:', err);
  process.exit(1);
});
