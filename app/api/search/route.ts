import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';

const SUPABASE_URL = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
const SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;

if (!SUPABASE_URL || !SERVICE_ROLE_KEY) throw new Error('Missing Supabase env');

const supabaseAdmin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
  auth: { persistSession: false },
});

export type SearchResultItem = {
  type: 'user' | 'business' | 'organization';
  label: string;
  subtitle: string | null;
  imageUrl: string | null;
  href: string;
};

export type PostSearchItem = {
  id: string;
  /** Short excerpt of the post body/title for display. */
  label: string;
  author: string | null;
  imageUrl: string | null;
  tags: string[];
  createdAt: string | null;
  href: string;
};

function ensureFullImageUrl(url: string | null | undefined, base: string): string | null {
  if (!url || typeof url !== 'string' || !url.trim()) return null;
  const u = url.trim();
  if (u.startsWith('http://') || u.startsWith('https://')) return u;
  if (u.startsWith('/')) return `${base}${u}`;
  return `${base}/storage/v1/object/public/${u}`;
}

export async function GET(req: Request) {
  try {
    const { searchParams } = new URL(req.url);
    const q = (searchParams.get('q') ?? '').trim().replace(/%/g, '');
    const accountsOnly = searchParams.get('scope') === 'accounts';
    if (!q) {
      return NextResponse.json({ results: [], posts: [], hashtags: [] });
    }
    const term = `%${q}%`;
    const base = process.env.NEXT_PUBLIC_SUPABASE_URL || '';

    const results: SearchResultItem[] = [];

    // Run independent account queries in parallel to cut latency dramatically.
    const [orgsRes, bizRes, profilesRes, raRes] = await Promise.all([
      supabaseAdmin
        .from('organizations')
        .select('username, full_name, logo_url')
        .or(`full_name.ilike.${term},username.ilike.${term}`)
        .not('username', 'is', null)
        .limit(10),
      supabaseAdmin
        .from('businesses')
        .select('slug, business_name, logo_url')
        .or(`business_name.ilike.${term},slug.ilike.${term}`)
        .not('slug', 'is', null)
        .limit(10),
      supabaseAdmin
        .from('profiles')
        .select('id, username, profile_pic_url')
        .ilike('username', term)
        .not('username', 'is', null)
        .limit(10),
      supabaseAdmin
        .from('registeredaccounts')
        .select('user_id, username, full_name')
        .eq('business', false)
        .eq('organization', false)
        .not('user_id', 'is', null)
        .or(`username.ilike.${term},full_name.ilike.${term}`)
        .limit(15),
    ]);

    for (const o of orgsRes.data ?? []) {
      const username = (o as { username?: string }).username;
      if (username) {
        results.push({
          type: 'organization',
          label: (o as { full_name?: string }).full_name || username,
          subtitle: `@${username}`,
          imageUrl: ensureFullImageUrl((o as { logo_url?: string }).logo_url, base),
          href: `/organization/${encodeURIComponent(username)}`,
        });
      }
    }

    for (const b of bizRes.data ?? []) {
      const slug = (b as { slug: string }).slug;
      if (slug) {
        results.push({
          type: 'business',
          label: (b as { business_name?: string }).business_name || slug,
          subtitle: `@${slug}`,
          imageUrl: ensureFullImageUrl((b as { logo_url?: string }).logo_url, base),
          href: `/business/${encodeURIComponent(slug)}`,
        });
      }
    }

    const profilesById = new Map<string, { id: string; username: string; profile_pic_url?: string }>();
    for (const p of profilesRes.data ?? []) {
      const row = p as { id?: string; username: string; profile_pic_url?: string };
      if (row.id) profilesById.set(row.id, row as { id: string; username: string; profile_pic_url?: string });
      if (row.username) {
        results.push({
          type: 'user',
          label: row.username,
          subtitle: `@${row.username}`,
          imageUrl: ensureFullImageUrl(row.profile_pic_url, base),
          href: `/profile/${encodeURIComponent(row.username)}`,
        });
      }
    }

    const raList = raRes.data ?? [];
    const seenUserHrefs = new Set(results.filter((r) => r.type === 'user').map((r) => r.href));
    const missingUserIds = raList
      .map((r) => (r as { user_id: string }).user_id)
      .filter((uid) => Boolean(uid) && !profilesById.has(uid));

    if (missingUserIds.length > 0) {
      const { data: extraProfiles } = await supabaseAdmin
        .from('profiles')
        .select('id, username, profile_pic_url')
        .in('id', missingUserIds);
      for (const p of extraProfiles ?? []) {
        const row = p as { id: string; username: string; profile_pic_url?: string };
        profilesById.set(row.id, row);
      }
    }

    for (const r of raList) {
      const uid = (r as { user_id: string }).user_id;
      const profile = profilesById.get(uid);
      const username = profile?.username ?? (r as { username?: string }).username;
      if (!username) continue;
      const href = `/profile/${encodeURIComponent(username)}`;
      if (seenUserHrefs.has(href)) continue;
      seenUserHrefs.add(href);
      const label = (r as { full_name?: string }).full_name?.trim() || username;
      results.push({
        type: 'user',
        label,
        subtitle: `@${username}`,
        imageUrl: profile ? ensureFullImageUrl(profile.profile_pic_url, base) : null,
        href,
      });
    }

    if (accountsOnly) {
      return NextResponse.json(
        { results: results.slice(0, 20), posts: [], hashtags: [] },
        { headers: { 'Cache-Control': 'private, max-age=30, stale-while-revalidate=60' } },
      );
    }

    // Posts: match body/title text, or fall back to hashtag matches.
    // Mirrors the home feed visibility rule (community or legacy null rows).
    const tagQuery = q.replace(/^#+/, '').trim().toLowerCase();
    const postSelect = 'id, title, body, tags, image, author, created_at';
    const [textPostsRes, tagPostsRes] = await Promise.all([
      supabaseAdmin
        .from('community_posts')
        .select(postSelect)
        .or('visibility.eq.community,visibility.is.null')
        .or(`body.ilike."${term}",title.ilike."${term}",author.ilike."${term}"`)
        .order('created_at', { ascending: false })
        .limit(6),
      tagQuery
        ? supabaseAdmin
            .from('community_posts')
            .select(postSelect)
            .or('visibility.eq.community,visibility.is.null')
            .contains('tags', [tagQuery])
            .order('created_at', { ascending: false })
            .limit(6)
        : Promise.resolve({ data: [] as Record<string, unknown>[] }),
    ]);

    const postRows: Record<string, unknown>[] = [];
    const seenPostIds = new Set<string>();
    for (const row of [...((textPostsRes.data ?? []) as Record<string, unknown>[]), ...((tagPostsRes.data ?? []) as Record<string, unknown>[])]) {
      const id = String(row.id ?? '');
      if (!id || seenPostIds.has(id)) continue;
      seenPostIds.add(id);
      postRows.push(row);
    }

    const posts: PostSearchItem[] = postRows.slice(0, 6).map((row) => {
      const bodyText = String(row.body ?? row.title ?? '').replace(/\s+/g, ' ').trim();
      const label = bodyText.length > 110 ? `${bodyText.slice(0, 110)}…` : bodyText;
      const tags = Array.isArray(row.tags)
        ? (row.tags as unknown[]).map((x) => String(x).trim().toLowerCase()).filter(Boolean)
        : [];
      return {
        id: String(row.id),
        label: label || 'Post',
        author: typeof row.author === 'string' && row.author.trim() ? row.author : null,
        imageUrl: typeof row.image === 'string' && row.image.trim() ? row.image : null,
        tags,
        createdAt: typeof row.created_at === 'string' ? row.created_at : null,
        href: `/community/post/${String(row.id)}`,
      };
    });

    const hashtags: string[] = [];
    const seenTags = new Set<string>();
    for (const post of posts) {
      for (const tag of post.tags) {
        if (tag && !seenTags.has(tag)) {
          seenTags.add(tag);
          hashtags.push(tag);
        }
      }
    }

    return NextResponse.json({ results: results.slice(0, 20), posts, hashtags });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unexpected error';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
