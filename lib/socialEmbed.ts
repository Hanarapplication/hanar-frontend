export type SocialEmbedProvider = 'youtube' | 'tiktok' | 'instagram';

export interface SocialEmbedInfo {
  provider: SocialEmbedProvider;
  id: string;
  embedUrl: string;
  originalUrl: string;
  aspect: 'landscape' | 'vertical' | 'square';
  thumbnailUrl?: string;
}

const YOUTUBE_ID_RE = /^[a-zA-Z0-9_-]{11}$/;

/**
 * Detects official YouTube, TikTok, and Instagram URLs so community posts
 * can render ToS-compliant official embed players with creator credit.
 * Returns null for regular uploaded video URLs (e.g. Supabase Storage MP4s).
 */
export function parseSocialEmbed(rawUrl: string | null | undefined): SocialEmbedInfo | null {
  if (!rawUrl) return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;

  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return null;
  }

  const host = url.hostname.toLowerCase().replace(/^www\./, '');
  const path = url.pathname;

  // YouTube (watch, youtu.be, shorts, embed)
  if (host === 'youtube.com' || host === 'm.youtube.com' || host === 'youtu.be' || host === 'youtube-nocookie.com') {
    let id: string | null = null;
    let isShorts = false;

    if (host === 'youtu.be') {
      id = path.split('/').filter(Boolean)[0] ?? null;
    } else if (path.startsWith('/shorts/')) {
      id = path.split('/')[2] ?? null;
      isShorts = true;
    } else if (path.startsWith('/embed/')) {
      id = path.split('/')[2] ?? null;
    } else if (path === '/watch') {
      id = url.searchParams.get('v');
    }

    if (id && YOUTUBE_ID_RE.test(id)) {
      return {
        provider: 'youtube',
        id,
        embedUrl: `https://www.youtube-nocookie.com/embed/${id}?rel=0&modestbranding=1`,
        originalUrl: isShorts ? `https://www.youtube.com/shorts/${id}` : `https://www.youtube.com/watch?v=${id}`,
        aspect: isShorts ? 'vertical' : 'landscape',
        thumbnailUrl: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
      };
    }
    return null;
  }

  // TikTok (@user/video/ID or /embed/v2/ID)
  if (host === 'tiktok.com' || host === 'm.tiktok.com') {
    const match = path.match(/\/video\/(\d+)/) || path.match(/\/embed\/v2\/(\d+)/);
    if (match?.[1]) {
      const id = match[1];
      return {
        provider: 'tiktok',
        id,
        embedUrl: `https://www.tiktok.com/embed/v2/${id}`,
        originalUrl: trimmed,
        aspect: 'vertical',
      };
    }
    return null;
  }

  // Instagram (/reel/CODE, /reels/CODE, /p/CODE)
  if (host === 'instagram.com') {
    const match = path.match(/^\/(reel|reels|p)\/([a-zA-Z0-9_-]+)/);
    if (match?.[2]) {
      const kind = match[1] === 'p' ? 'p' : 'reel';
      const id = match[2];
      return {
        provider: 'instagram',
        id,
        embedUrl: `https://www.instagram.com/${kind}/${id}/embed/`,
        originalUrl: `https://www.instagram.com/${kind}/${id}/`,
        aspect: kind === 'reel' ? 'vertical' : 'square',
      };
    }
    return null;
  }

  return null;
}

export function getEmbedProviderLabel(provider: SocialEmbedProvider): string {
  switch (provider) {
    case 'youtube':
      return 'YouTube';
    case 'tiktok':
      return 'TikTok';
    case 'instagram':
      return 'Instagram';
  }
}
