/**
 * Instagram-style hashtag helpers: normalize, extract from post text,
 * merge with explicit tags, and compute related hashtags.
 */

const MAX_TAG_LENGTH = 20;

export function normalizeHashtag(raw: string): string {
  const cleaned = String(raw || '')
    .trim()
    .replace(/^#+/, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}_]/gu, '');
  if (!cleaned) return '';
  return Array.from(cleaned).slice(0, MAX_TAG_LENGTH).join('');
}

export function extractHashtagsFromText(text: string): string[] {
  if (!text) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  const regex = /(?:^|[^\p{L}\p{N}_])#([\p{L}\p{N}_]{1,20})/gu;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(text)) !== null) {
    const tag = normalizeHashtag(match[1]);
    if (tag && !seen.has(tag)) {
      seen.add(tag);
      out.push(tag);
    }
  }
  return out;
}

export function parseTagsInput(input: string): string[] {
  if (!input) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of input.split(/[,\s]+/)) {
    const tag = normalizeHashtag(part);
    if (tag && !seen.has(tag)) {
      seen.add(tag);
      out.push(tag);
    }
  }
  return out;
}

export function mergePostHashtags(bodyText: string, tagsInput: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const tag of [...parseTagsInput(tagsInput), ...extractHashtagsFromText(bodyText)]) {
    if (tag && !seen.has(tag)) {
      seen.add(tag);
      out.push(tag);
    }
  }
  return out;
}

export function getPostHashtags(post: { tags?: string[] | null; body?: string | null }): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  if (Array.isArray(post.tags)) {
    for (const raw of post.tags) {
      const tag = normalizeHashtag(raw);
      if (tag && !seen.has(tag)) {
        seen.add(tag);
        out.push(tag);
      }
    }
  }
  if (post.body) {
    for (const tag of extractHashtagsFromText(post.body)) {
      if (!seen.has(tag)) {
        seen.add(tag);
        out.push(tag);
      }
    }
  }
  return out;
}

/**
 * Compute relatable hashtags for an active hashtag:
 * 1) Co-occurring hashtags on posts that also contain `activeTag` (highest relevance).
 * 2) Other popular hashtags across the feed.
 */
export function getRelatedHashtags(
  activeTag: string,
  posts: Array<{ tags?: string[] | null; body?: string | null }>,
  limit = 10
): string[] {
  const target = normalizeHashtag(activeTag);
  if (!target) return [];

  const coCounts = new Map<string, number>();
  const globalCounts = new Map<string, number>();

  for (const post of posts) {
    const postTags = getPostHashtags(post);
    if (postTags.length === 0) continue;
    const hasTarget = postTags.includes(target);
    for (const tag of postTags) {
      if (tag === target) continue;
      globalCounts.set(tag, (globalCounts.get(tag) || 0) + 1);
      if (hasTarget) {
        coCounts.set(tag, (coCounts.get(tag) || 0) + 1);
      }
    }
  }

  const related: string[] = [];
  const added = new Set<string>([target]);

  const sortedCo = Array.from(coCounts.entries())
    .sort((a, b) => b[1] - a[1])
    .map(([tag]) => tag);
  for (const tag of sortedCo) {
    if (related.length >= limit) break;
    if (!added.has(tag)) {
      added.add(tag);
      related.push(tag);
    }
  }

  if (related.length < limit) {
    const sortedGlobal = Array.from(globalCounts.entries())
      .sort((a, b) => b[1] - a[1])
      .map(([tag]) => tag);
    for (const tag of sortedGlobal) {
      if (related.length >= limit) break;
      if (!added.has(tag)) {
        added.add(tag);
        related.push(tag);
      }
    }
  }

  return related;
}
