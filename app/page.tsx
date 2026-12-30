'use client';

import { useCallback, useEffect, useMemo, useRef, useState, Fragment, Suspense } from 'react';
import { createPortal } from 'react-dom';
import Link from 'next/link';
import { useKeenSlider } from 'keen-slider/react';
import Footer from '@/components/Footer';
import {
  Trash2,
  SendHorizontal,
  X,
  Search,
  ThumbsUp,
  Languages,
  Store,
  ShoppingCart,
  MapPin,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { supabase } from '@/lib/supabaseClient';
import PostActionsBar from '@/components/PostActionsBar';
import { AppDialogView, confirmDialog } from '@/components/AppDialog';
import { HOME_FEED_SEARCH_EVENT } from '@/components/NavbarEntitySearch';
import FeedPostCommentsSheet, { groupCommentsByRoot } from '@/components/FeedPostCommentsSheet';
import FeedVideoPlayer from '@/components/FeedVideoPlayer';
import PullToRefresh from '@/components/PullToRefresh';
import { Avatar } from '@/components/Avatar';
import { getPostHashtags, getRelatedHashtags, normalizeHashtag } from '@/lib/hashtags';
import CreateCommunityPostClient, { type PublishedCommunityPost } from '@/app/community/post/CreateCommunityPostClient';
import { useLanguage } from '@/context/LanguageContext';
import { getNativeLanguageName, supportedLanguages } from '@/utils/languages';
import { t } from '@/utils/translations';
import {
  feedLangsCacheKey,
  normalizeFeedLangsList,
  parseStoredFeedLangs,
  partitionFeedLangPostsWithEnglishFallback,
  serializeFeedLangsForStorage,
} from '@/lib/communityPostFeedLangs';
import { removeCommentBranch } from '@/lib/communityCommentTree';
import { coerceLikeCount } from '@/lib/coerceLikeCount';
import { postIdEquals } from '@/lib/postIdEquals';

type SliderBusiness = {
  id: string;
  slug: string;
  name: string;
  category: string;
  image: string;
  plan?: string | null;
};
type AdBanner = { id: string; image: string; link: string; alt: string };

/** Neutral rule between feed / skeleton rows */
const HOME_FEED_BETWEEN_ROW = 'h-2 w-full shrink-0 sm:h-3';

/** "5m ago" / "3 days ago" style label for the first week, then a short date. */
function formatRelativeTime(value: string | null | undefined, lang: string): string {
  if (!value) return '';
  const date = new Date(value);
  const ms = date.getTime();
  if (Number.isNaN(ms)) return '';
  const locale = lang && lang !== 'auto' ? lang : undefined;
  const seconds = Math.round((ms - Date.now()) / 1000);
  const abs = Math.abs(seconds);
  try {
    const rtf = new Intl.RelativeTimeFormat(locale, { numeric: 'auto', style: 'short' });
    if (abs < 60) return rtf.format(0, 'second');
    if (abs < 3600) return rtf.format(Math.round(seconds / 60), 'minute');
    if (abs < 86400) return rtf.format(Math.round(seconds / 3600), 'hour');
    if (abs < 7 * 86400) return rtf.format(Math.round(seconds / 86400), 'day');
    return date.toLocaleDateString(locale, {
      month: 'short',
      day: 'numeric',
      ...(date.getFullYear() !== new Date().getFullYear() ? { year: 'numeric' } : {}),
    });
  } catch {
    return date.toLocaleDateString();
  }
}

type CommunityPost = {
  id: string;
  title: string;
  body: string;
  tags?: string[] | null;
  language?: string | null;
  created_at: string;
  author: string;
  author_type: string | null;
  username: string | null;
  user_id?: string | null;
  org_id?: string | null;
  image: string | null;
  video?: string | null;
  likes_post: number | null;
  community_comments?: { count: number }[];
  profile_pic_url?: string | null;
  logo_url?: string | null;
  /** Set when ranked by /api/community/home-feed-posts (0–100); used for mixed-feed ordering */
  home_rank_score?: number;
};

type Business = {
  id: string;
  business_name: string;
  category: string | null;
  subcategory?: string | null;
  address: any;
  logo_url: string | null;
  slug: string;
  lat?: number | null;
  lon?: number | null;
  created_at?: string | null;
  distance?: number;
  plan?: string | null;
};

type Organization = {
  id: string;
  full_name: string;
  username: string;
  logo_url: string | null;
  banner_url: string | null;
  mission: string | null;
  created_at?: string | null;
};

type MarketplaceItem = {
  id: string;
  title: string;
  price: number | string | null;
  description?: string | null;
  imageUrls?: string[] | string | null;
  condition?: string | null;
  category?: string | null;
  location?: string | null;
  lat?: number | null;
  lon?: number | null;
  created_at?: string | null;
  distance?: number;
  slug?: string | null;
  source?: 'retail' | 'dealership' | 'real_estate' | 'individual';
  business_id?: string | null;
  user_id?: string | null;
  business_verified?: boolean;
};

type Comment = {
  id: string;
  post_id: string;
  user_id: string;
  username: string | null;
  author: string | null;
  author_type?: string | null;
  text?: string;
  body?: string;
  created_at: string;
  likes?: number;
  likes_comment?: number;
  user_liked?: boolean;
  logo_url?: string | null;
  avatar_url?: string | null;
  profiles?: { profile_pic_url: string | null } | null;
  parent_id?: string | null;
};

type FeedItem =
  | { type: 'post'; post: CommunityPost }
  | { type: 'business'; business: Business }
  | { type: 'organization'; organization: Organization }
  | { type: 'marketplaceCategorySlider'; categoryLabel: string; items: MarketplaceItem[] }
  | { type: 'ad'; banner: AdBanner }
  | { type: 'sliderBusinesses' }
  | { type: 'sliderRecentBusinesses' };

const getDistanceMiles = (lat1: number, lon1: number, lat2: number, lon2: number) => {
  const R = 3958.8;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLon / 2) ** 2;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
};

const getExpandedRadius = (distances: number[], initial: number, next: number, step = 50) => {
  if (!distances.length) return Infinity;
  if (distances.some((d) => d <= initial)) return initial;
  const maxDistance = Math.max(...distances);
  let radius = next;
  while (radius < maxDistance && !distances.some((d) => d <= radius)) {
    radius += step;
  }
  if (!distances.some((d) => d <= radius)) return Infinity;
  return radius;
};

const formatPrice = (value: number | string | null | undefined) => {
  if (value === null || value === undefined) return '';
  const numeric = typeof value === 'string' ? Number(value) : value;
  if (Number.isNaN(numeric)) return String(value);
  return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 }).format(numeric);
};

const getFirstImage = (value?: string[] | string | null) => {
  if (Array.isArray(value)) return value[0] || '';
  return value || '';
};

const getStorageUrl = (bucket: string, path?: string | null) => {
  if (!path) return '';
  if (path.startsWith('http')) return path;
  const base = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
  return `${base}/storage/v1/object/public/${bucket}/${path}`;
};

const normalizeAvatarUrl = (value?: string | null, buckets: string[] = []) => {
  if (!value) return null;
  const trimmed = String(value).trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) {
    return trimmed;
  }
  const base = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
  if (trimmed.startsWith('/storage/v1/object/public/')) {
    return base ? `${base}${trimmed}` : trimmed;
  }
  if (trimmed.startsWith('storage/v1/object/public/')) {
    return base ? `${base}/${trimmed}` : `/${trimmed}`;
  }
  if (trimmed.startsWith('/')) {
    return trimmed;
  }
  for (const bucket of buckets) {
    const normalizedPath = trimmed.startsWith(`${bucket}/`) ? trimmed.slice(bucket.length + 1) : trimmed;
    const normalized = getStorageUrl(bucket, normalizedPath);
    if (normalized) return normalized;
  }
  return trimmed;
};

const normalizeImages = (value: unknown, bucket: string): string[] => {
  if (!value) return [];
  if (Array.isArray(value)) {
    return value.map((item) => getStorageUrl(bucket, String(item))).filter(Boolean);
  }
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value);
      if (Array.isArray(parsed)) {
        return parsed.map((item) => getStorageUrl(bucket, String(item))).filter(Boolean);
      }
      return [getStorageUrl(bucket, value)].filter(Boolean);
    } catch {
      return [getStorageUrl(bucket, value)].filter(Boolean);
    }
  }
  return [];
};

const normalizeSearchText = (value: string) =>
  value
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();

const editDistanceAtMost = (a: string, b: string, limit = 2): number => {
  if (a === b) return 0;
  const aLen = a.length;
  const bLen = b.length;
  if (Math.abs(aLen - bLen) > limit) return limit + 1;
  const prev = new Array(bLen + 1);
  const curr = new Array(bLen + 1);
  for (let j = 0; j <= bLen; j++) prev[j] = j;
  for (let i = 1; i <= aLen; i++) {
    curr[0] = i;
    let rowMin = curr[0];
    for (let j = 1; j <= bLen; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
      if (curr[j] < rowMin) rowMin = curr[j];
    }
    if (rowMin > limit) return limit + 1;
    for (let j = 0; j <= bLen; j++) prev[j] = curr[j];
  }
  return prev[bLen];
};

const fuzzyTokenMatch = (term: string, token: string) => {
  if (!term || !token) return false;
  if (token.includes(term) || term.includes(token)) return true;
  const maxDistance = term.length <= 4 ? 1 : 2;
  return editDistanceAtMost(term, token, maxDistance) <= maxDistance;
};

const sortByCreatedAtDesc = (a?: string | null, b?: string | null) =>
  new Date(b || 0).getTime() - new Date(a || 0).getTime();

function feedItemStableKey(item: FeedItem): string {
  switch (item.type) {
    case 'post':
      return `p:${item.post.id}`;
    case 'business':
      return `b:${item.business.id}`;
    case 'organization':
      return `o:${item.organization.id}`;
    case 'marketplaceCategorySlider':
      return `mc:${item.categoryLabel}`;
    case 'ad':
      return `a:${item.banner.id}`;
    case 'sliderBusinesses':
      return 'sb';
    case 'sliderRecentBusinesses':
      return 'srb';
    default:
      return 'x';
  }
}

function hashString(value: string): number {
  let h = 2166136261;
  for (let i = 0; i < value.length; i++) {
    h ^= value.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** Shuffle cards from the home pool; sprinkle some of the newest items into early positions. */
function shuffleHomeFeedWithFreshSprinkle(pool: { item: FeedItem; date: number }[]): FeedItem[] {
  if (pool.length === 0) return [];
  // Deterministic pseudo-shuffle so likes/comments updates don't reorder the whole feed.
  const arr = [...pool].sort((a, b) => {
    const aKey = feedItemStableKey(a.item);
    const bKey = feedItemStableKey(b.item);
    const aScore = hashString(`${aKey}:${a.date}`);
    const bScore = hashString(`${bKey}:${b.date}`);
    return aScore - bScore;
  });
  const byNewest = [...pool].sort((a, b) => b.date - a.date);
  const topN = Math.min(12, Math.max(4, Math.ceil(pool.length * 0.05)));
  const latestEntries = byNewest.slice(0, topN);
  const latestKeys = new Set(latestEntries.map((e) => feedItemStableKey(e.item)));
  const without = arr.filter((e) => !latestKeys.has(feedItemStableKey(e.item)));
  const out: FeedItem[] = without.map((e) => e.item);
  for (const entry of latestEntries) {
    const cap = Math.min(out.length + 1, Math.max(12, Math.floor(out.length * 0.3) + 1));
    const seed = hashString(`${feedItemStableKey(entry.item)}:${entry.date}:fresh`);
    const pos = cap <= 1 ? 0 : seed % cap;
    out.splice(pos, 0, entry.item);
  }
  return out;
}

/** After every N post cards, insert one shuffled non-post card so language order from the API is preserved. */
const HOME_LANG_ORDER_POSTS_PER_MISC = 5;

function mergePostsInApiOrderWithShuffledMisc(
  posts: CommunityPost[],
  miscDated: { item: FeedItem; date: number }[]
): FeedItem[] {
  const postItems: FeedItem[] = posts.map((post) => ({ type: 'post' as const, post }));
  if (miscDated.length === 0) return postItems;
  const miscShuffled = shuffleHomeFeedWithFreshSprinkle(miscDated);
  const merged: FeedItem[] = [];
  let pi = 0;
  let mi = 0;
  while (pi < postItems.length || mi < miscShuffled.length) {
    if (pi >= postItems.length) {
      while (mi < miscShuffled.length) merged.push(miscShuffled[mi++]);
      break;
    }
    for (let i = 0; i < HOME_LANG_ORDER_POSTS_PER_MISC && pi < postItems.length; i++) {
      merged.push(postItems[pi++]);
    }
    if (mi < miscShuffled.length) merged.push(miscShuffled[mi++]);
  }
  return merged;
}

/** Shared look for every home feed card (posts, sliders, ads, businesses). */
const HOME_FEED_CARD = 'rounded-none border-0 bg-white p-4 shadow-sm dark:bg-gray-800 sm:p-5';

/** More, smaller tiles on wide screens so slider cards stay close to post height. */
const HOME_FEED_SLIDER_BREAKPOINTS = {
  '(min-width: 640px)': { slides: { perView: 3.2, spacing: 10 } },
  '(min-width: 1024px)': { slides: { perView: 5, spacing: 12 } },
  '(min-width: 1536px)': { slides: { perView: 7, spacing: 12 } },
};

const BusinessSliderCard = ({ items }: { items: SliderBusiness[] }) => {
  const { effectiveLang } = useLanguage();
  if (!items.length) return null;
  const [sliderRef, slider] = useKeenSlider({
    loop: true,
    slides: { perView: 2.2, spacing: 8 },
    breakpoints: HOME_FEED_SLIDER_BREAKPOINTS,
  });

  useEffect(() => {
    const interval = setInterval(() => {
      slider.current?.next();
    }, 3500);
    return () => clearInterval(interval);
  }, [slider]);

  return (
    <section className={HOME_FEED_CARD}>
      <div className="flex items-center justify-between mb-3">
        <h2 className="text-[15px] font-semibold text-slate-900 dark:text-gray-100">{t(effectiveLang, 'Featured businesses')}</h2>
        <Link href="/businesses" className="text-sm font-semibold text-rose-600 hover:underline dark:text-rose-400">{t(effectiveLang, 'View all')}</Link>
      </div>
      <div ref={sliderRef} className="keen-slider overflow-hidden">
        {items.map((biz) => (
          <Link
            key={biz.id}
            href={`/business/${biz.slug}`}
            data-keen-slider-clickable
            className="keen-slider__slide block overflow-hidden rounded-lg border border-slate-200 bg-white no-underline dark:border-gray-700 dark:bg-gray-800"
          >
            <div className="relative">
              <img
                src={biz.image}
                alt={biz.name}
                loading="lazy"
                decoding="async"
                className="aspect-[4/3] h-auto w-full object-cover"
              />
              {(biz.plan || '').toLowerCase() === 'premium' && (
                <span className="absolute bottom-1 left-1 inline-flex items-center gap-0.5 rounded-md bg-amber-500/90 backdrop-blur-sm px-1 py-[1px] text-[9px] font-bold text-white shadow-sm">
                  <svg className="h-2 w-2" fill="currentColor" viewBox="0 0 20 20"><path fillRule="evenodd" d="M10.868 2.884c-.321-.772-1.415-.772-1.736 0l-1.83 4.401-4.753.39c-.833.068-1.171 1.107-.536 1.651l3.62 3.102-1.106 4.637c-.194.813.691 1.456 1.405 1.02L10 15.591l4.069 2.494c.714.437 1.598-.207 1.404-1.02l-1.106-4.637 3.62-3.102c.635-.544.297-1.583-.536-1.65l-4.752-.391-1.831-4.401z" clipRule="evenodd" /></svg>
                  {t(effectiveLang, 'Premium')}
                </span>
              )}
            </div>
            <div className="p-2">
              <p className="truncate text-sm font-semibold text-slate-800 dark:text-gray-100">{biz.name}</p>
              <p className="truncate text-xs text-slate-500 dark:text-gray-400">{t(effectiveLang, biz.category)}</p>
            </div>
          </Link>
        ))}
      </div>
    </section>
  );
};

const RecentBusinessesSliderCard = ({
  items,
  formatDateLabel,
}: {
  items: Business[];
  formatDateLabel: (value?: string | null) => string;
}) => {
  const { effectiveLang } = useLanguage();
  const [sliderRef, slider] = useKeenSlider({
    loop: items.length > 2,
    slides: { perView: 2.2, spacing: 8 },
    breakpoints: HOME_FEED_SLIDER_BREAKPOINTS,
  });

  useEffect(() => {
    if (items.length <= 1) return;
    const interval = setInterval(() => {
      slider.current?.next();
    }, 4000);
    return () => clearInterval(interval);
  }, [slider, items.length]);

  if (!items.length) return null;

  return (
    <section className={HOME_FEED_CARD}>
      <div className="mb-3 flex items-center justify-between gap-2">
        <div className="min-w-0">
          <h2 className="truncate text-[15px] font-semibold text-slate-900 dark:text-gray-100">
            {t(effectiveLang, 'Recently registered businesses')}
          </h2>
        </div>
        <Link href="/businesses" className="shrink-0 text-sm font-semibold text-rose-600 hover:underline dark:text-rose-400">
          {t(effectiveLang, 'View all')}
        </Link>
      </div>
      <div ref={sliderRef} className="keen-slider overflow-hidden">
        {items.map((biz) => {
          const img =
            biz.logo_url ||
            'https://images.unsplash.com/photo-1521791055366-0d553872125f?w=600&auto=format&fit=crop';
          const meta =
            typeof biz.distance === 'number'
              ? `${Math.round(biz.distance)} ${t(effectiveLang, 'mi away')}`
              : formatDateLabel(biz.created_at);
          return (
            <Link
              key={biz.id}
              href={`/business/${biz.slug}`}
              data-keen-slider-clickable
              className="keen-slider__slide block overflow-hidden rounded-lg border border-slate-200 bg-white no-underline dark:border-gray-700 dark:bg-gray-800"
            >
              <div className="relative">
                <img
                  src={img}
                  alt={biz.business_name}
                  loading="lazy"
                  decoding="async"
                  className="aspect-[4/3] h-auto w-full object-cover"
                />
                <span className="absolute left-1.5 top-1.5 rounded-full bg-emerald-600/90 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-white shadow-sm backdrop-blur-sm">
                  {t(effectiveLang, 'New')}
                </span>
              </div>
              <div className="p-2">
                <p className="truncate text-sm font-semibold text-slate-800 dark:text-gray-100">{biz.business_name}</p>
                <p className="truncate text-xs text-slate-500 dark:text-gray-400">
                  {t(effectiveLang, biz.category || 'Local business')}
                </p>
                {meta ? (
                  <p className="mt-0.5 truncate text-[11px] text-slate-400 dark:text-gray-500">{meta}</p>
                ) : null}
              </div>
            </Link>
          );
        })}
      </div>
    </section>
  );
};

const MARKETPLACE_CATEGORY_SLIDER_MAX = 20;

const MarketplaceCategorySliderCard = ({
  categoryLabel,
  items,
}: {
  categoryLabel: string;
  items: MarketplaceItem[];
}) => {
  const { effectiveLang } = useLanguage();
  const slides = items.slice(0, MARKETPLACE_CATEGORY_SLIDER_MAX);
  if (!slides.length) return null;
  const [sliderRef, slider] = useKeenSlider({
    loop: slides.length > 2,
    slides: { perView: 2.2, spacing: 8 },
    breakpoints: HOME_FEED_SLIDER_BREAKPOINTS,
  });

  useEffect(() => {
    const interval = setInterval(() => {
      slider.current?.next();
    }, 3500);
    return () => clearInterval(interval);
  }, [slider]);

  return (
    <section className={HOME_FEED_CARD}>
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 className="min-w-0 truncate text-[15px] font-semibold text-slate-900 dark:text-gray-100">{t(effectiveLang, categoryLabel)}</h2>
        <Link href="/marketplace" className="shrink-0 text-sm font-semibold text-rose-600 hover:underline dark:text-rose-400">
          {t(effectiveLang, 'Browse')}
        </Link>
      </div>
      <div ref={sliderRef} className="keen-slider overflow-hidden">
        {slides.map((item) => (
          <Link
            key={item.id}
            href={`/marketplace/${item.slug || item.id}`}
            data-keen-slider-clickable
            className="keen-slider__slide block overflow-hidden rounded-lg border border-slate-200 bg-white no-underline dark:border-gray-700 dark:bg-gray-800"
          >
            <div className="relative">
              <img
                src={getFirstImage(item.imageUrls) || '/placeholder.jpg'}
                alt={item.title}
                loading="lazy"
                decoding="async"
                className="aspect-[4/3] h-auto w-full object-cover"
              />
              {item.business_id &&
                (item.business_verified ? (
                  <span className="absolute bottom-1 left-1 inline-flex items-center gap-0.5 rounded-md bg-emerald-500/90 px-1 py-[1px] text-[9px] font-bold text-white shadow-sm backdrop-blur-sm">
                    <svg className="h-2 w-2" fill="currentColor" viewBox="0 0 20 20">
                      <path
                        fillRule="evenodd"
                        d="M16.403 12.652a3 3 0 010-5.304 3 3 0 00-3.75-3.751 3 3 0 00-5.305 0 3 3 0 00-3.751 3.75 3 3 0 000 5.305 3 3 0 003.75 3.751 3 3 0 005.305 0 3 3 0 003.751-3.75zm-5.11-1.36a.75.75 0 10-1.085-1.035l-2.165 2.27-.584-.614a.75.75 0 10-1.085 1.035l1.126 1.182a.75.75 0 001.085 0l2.708-2.839z"
                        clipRule="evenodd"
                      />
                    </svg>
                    {t(effectiveLang, 'Verified')}
                  </span>
                ) : (
                  <span className="absolute bottom-1 left-1 inline-flex items-center gap-0.5 rounded-md bg-indigo-500/90 px-1 py-[1px] text-[9px] font-bold text-white shadow-sm backdrop-blur-sm">
                    <svg className="h-2 w-2" fill="currentColor" viewBox="0 0 20 20">
                      <path
                        fillRule="evenodd"
                        d="M4 4a2 2 0 012-2h8a2 2 0 012 2v12a1 1 0 01-1.581.814L10 13.197l-4.419 3.617A1 1 0 014 16V4z"
                        clipRule="evenodd"
                      />
                    </svg>
                    {t(effectiveLang, 'Business')}
                  </span>
                ))}
            </div>
            <div className="p-2">
              <p className="truncate text-sm font-semibold text-slate-800 dark:text-gray-100">{item.title}</p>
              <p className="text-sm font-semibold text-emerald-600 dark:text-emerald-400">{formatPrice(item.price)}</p>
            </div>
          </Link>
        ))}
      </div>
    </section>
  );
};

function AdCardWithTrack({ banner }: { banner: AdBanner }) {
  const { effectiveLang } = useLanguage();
  const ref = useRef<HTMLElement>(null);
  const tracked = useRef(false);

  useEffect(() => {
    const el = ref.current;
    if (!el || tracked.current) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries[0]?.isIntersecting || tracked.current) return;
        tracked.current = true;
        fetch('/api/track-view', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ type: 'feed_banner', id: banner.id }),
        }).catch(() => {});
      },
      { threshold: 0.25 }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [banner.id]);

  return (
    <section ref={ref} className={HOME_FEED_CARD}>
      <p className="mb-2 text-xs font-medium text-slate-500 dark:text-gray-400">{t(effectiveLang, 'Sponsored')}</p>
      <Link href={banner.link} {...(banner.link.startsWith('/') || (typeof window !== 'undefined' && banner.link.includes(window.location.hostname)) ? {} : { target: '_blank', rel: 'noopener noreferrer' })} className="mx-auto block w-full max-w-2xl overflow-hidden rounded-lg">
        <div className="relative w-full aspect-[1200/630] bg-slate-100 dark:bg-gray-700">
          <img
            src={banner.image}
            alt={banner.alt}
            loading="lazy"
            decoding="async"
            className="absolute inset-0 w-full h-full object-cover"
          />
        </div>
      </Link>
    </section>
  );
}

function FeedBusinessCardWithTrack({
  business,
  formatDateLabel,
  getBusinessMessage,
}: {
  business: Business;
  formatDateLabel: (value?: string | null) => string;
  getBusinessMessage: (b: Business) => string;
}) {
  const ref = useRef<HTMLElement>(null);
  const tracked = useRef(false);

  useEffect(() => {
    const el = ref.current;
    if (!el || tracked.current || !business.id) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries[0]?.isIntersecting || tracked.current) return;
        tracked.current = true;
        fetch('/api/track-view', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ type: 'business', id: business.id }),
        }).catch(() => {});
      },
      { threshold: 0.25 }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [business.id]);

  return (
    <article
      ref={ref}
      className={`hanar-feed-business-card ${HOME_FEED_CARD}`}
    >
      <div className="flex items-center gap-3">
        <Link href={`/business/${business.slug}`} className="shrink-0">
          <img
            src={business.logo_url || 'https://images.unsplash.com/photo-1557426272-fc91fdb8f385?w=600&auto=format&fit=crop'}
            alt={business.business_name}
            loading="lazy"
            decoding="async"
            className="h-14 w-14 rounded-lg border border-slate-200 object-cover dark:border-gray-600"
          />
        </Link>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <Link
              href={`/business/${business.slug}`}
              className="text-[15px] font-semibold text-slate-900 hover:underline dark:text-gray-100"
            >
              {business.business_name}
            </Link>
            {(business.plan || '').toLowerCase() === 'premium' && (
              <span className="inline-flex items-center gap-0.5 rounded-md bg-amber-500/90 px-1.5 py-[2px] text-[10px] font-bold text-white">
                <svg className="h-2.5 w-2.5" fill="currentColor" viewBox="0 0 20 20"><path fillRule="evenodd" d="M10.868 2.884c-.321-.772-1.415-.772-1.736 0l-1.83 4.401-4.753.39c-.833.068-1.171 1.107-.536 1.651l3.62 3.102-1.106 4.637c-.194.813.691 1.456 1.405 1.02L10 15.591l4.069 2.494c.714.437 1.598-.207 1.404-1.02l-1.106-4.637 3.62-3.102c.635-.544.297-1.583-.536-1.65l-4.752-.391-1.831-4.401z" clipRule="evenodd" /></svg>
                Premium
              </span>
            )}
          </div>
          <p className="text-sm text-slate-500 dark:text-gray-400">{business.subcategory || business.category || 'Business'}</p>
          <p className="mt-1 text-sm font-semibold text-emerald-700 dark:text-emerald-400">
            {typeof business.distance === 'number' ? (
              getBusinessMessage(business)
            ) : (
              <span data-no-translate>{getBusinessMessage(business)}</span>
            )}
          </p>
          {business.created_at && (
            <p className="mt-0.5 text-xs text-slate-500 dark:text-gray-400">Joined {formatDateLabel(business.created_at)}</p>
          )}
        </div>
      </div>
    </article>
  );
}

const FEED_CACHE_KEY = 'hanar_feed_cache';
const FEED_CACHE_TTL = 5 * 60 * 1000; // 5 minutes

/** Same key as community feed so language preference stays in sync. */
const HOME_POST_FEED_LANG_KEY = 'hanar_community_feed_lang';
const FEED_LANG_SYNC_EVENT = 'hanar:post-feed-lang-sync';

type HomeFeedTab = 'for_you' | 'popular' | 'news';

type FeedCache = {
  ts: number;
  /** Stable key from `feedLangsCacheKey` for selected post languages. */
  postFeedLangKey: string;
  homeFeedTab: HomeFeedTab;
  communityPosts: CommunityPost[];
  businesses: Business[];
  organizations: Organization[];
  marketplaceItems: MarketplaceItem[];
  feedBanners: AdBanner[];
};

type FeedSideData = Pick<FeedCache, 'businesses' | 'organizations' | 'marketplaceItems'>;

function readFeedCache(expectedPostFeedLangKey: string, expectedTab: HomeFeedTab): FeedCache | null {
  try {
    const raw = sessionStorage.getItem(FEED_CACHE_KEY);
    if (!raw) return null;
    const cache = JSON.parse(raw) as FeedCache & { postFeedLang?: string };
    if (Date.now() - cache.ts > FEED_CACHE_TTL) return null;
    const langKey = cache.postFeedLangKey ?? feedLangsCacheKey(parseStoredFeedLangs(cache.postFeedLang ?? ''));
    if (langKey !== expectedPostFeedLangKey) return null;
    if (!cache.homeFeedTab || cache.homeFeedTab !== expectedTab) return null;
    return cache;
  } catch {
    return null;
  }
}

function writeFeedCache(data: Omit<FeedCache, 'ts'>) {
  try {
    sessionStorage.setItem(FEED_CACHE_KEY, JSON.stringify({ ...data, ts: Date.now() }));
  } catch {
    // storage full or unavailable
  }
}

export default function Home() {
  const { effectiveLang } = useLanguage();

  const [homeFeedTab, setHomeFeedTab] = useState<HomeFeedTab>('for_you');
  const [postFeedLangs, setPostFeedLangsState] = useState<string[]>([]);
  const [postFeedLangReady, setPostFeedLangReady] = useState(false);
  const postFeedLangsRef = useRef<string[]>([]);
  const homeFeedTabRef = useRef<HomeFeedTab>('for_you');
  postFeedLangsRef.current = postFeedLangs;
  homeFeedTabRef.current = homeFeedTab;

  /** News tab control removed from toolbar; avoid stuck "news" mode from cache or old state. */
  useEffect(() => {
    if (homeFeedTab === 'news') setHomeFeedTab('for_you');
  }, [homeFeedTab]);

  const setPostFeedLangs = useCallback((next: string[] | ((prev: string[]) => string[])) => {
    setPostFeedLangsState((prev) => {
      const resolved = typeof next === 'function' ? (next as (p: string[]) => string[])(prev) : next;
      const cleaned = normalizeFeedLangsList(resolved);
      try {
        localStorage.setItem(HOME_POST_FEED_LANG_KEY, serializeFeedLangsForStorage(cleaned));
      } catch {
        /* ignore */
      }
      return cleaned;
    });
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      const stored = localStorage.getItem(HOME_POST_FEED_LANG_KEY);
      if (stored !== null) setPostFeedLangsState(parseStoredFeedLangs(stored));
    } catch {
      /* ignore */
    }
    setPostFeedLangReady(true);
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;

    const applySyncedLangs = (detail?: { langs?: string[]; lang?: string } | null) => {
      if (detail?.langs && Array.isArray(detail.langs)) {
        setPostFeedLangs(normalizeFeedLangsList(detail.langs));
        return;
      }
      if (detail?.lang) {
        const one = String(detail.lang).trim().toLowerCase();
        if (!one || one === 'all' || one === 'auto') setPostFeedLangs([]);
        else if (supportedLanguages.some((l) => l.code === one && l.code !== 'auto')) setPostFeedLangs([one]);
      }
    };

    const handleFeedLangSync = (event: Event) => {
      const custom = event as CustomEvent<{ langs?: string[]; lang?: string }>;
      applySyncedLangs(custom.detail);
    };

    const handleStorage = (event: StorageEvent) => {
      if (event.key !== HOME_POST_FEED_LANG_KEY) return;
      setPostFeedLangsState(parseStoredFeedLangs(event.newValue ?? ''));
    };

    window.addEventListener(FEED_LANG_SYNC_EVENT, handleFeedLangSync as EventListener);
    window.addEventListener('storage', handleStorage);
    return () => {
      window.removeEventListener(FEED_LANG_SYNC_EVENT, handleFeedLangSync as EventListener);
      window.removeEventListener('storage', handleStorage);
    };
  }, [setPostFeedLangs]);

  const [communityPosts, setCommunityPosts] = useState<CommunityPost[]>([]);
  const [businesses, setBusinesses] = useState<Business[]>([]);
  const [organizations, setOrganizations] = useState<Organization[]>([]);
  const [marketplaceItems, setMarketplaceItems] = useState<MarketplaceItem[]>([]);
  const [userCoords, setUserCoords] = useState<{ lat: number; lon: number } | null>(null);
  const [loading, setLoading] = useState(true);
  const [visibleCount, setVisibleCount] = useState(12);
  const [feedSearchQuery, setFeedSearchQuery] = useState('');
  const [homeFeedFilterOpen, setHomeFeedFilterOpen] = useState(false);
  const [homeFeedFilterPanelPos, setHomeFeedFilterPanelPos] = useState<{ top: number; right: number } | null>(null);
  const homeFeedFilterButtonRef = useRef<HTMLButtonElement | null>(null);
  const homeFeedFilterPanelRef = useRef<HTMLDivElement | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const [currentUser, setCurrentUser] = useState<{ id: string; username: string | null; displayName: string | null; avatarUrl: string | null }>({ id: '', username: null, displayName: null, avatarUrl: null });
  const [composerExpanded, setComposerExpanded] = useState(false);
  /** Mount the composer on first open so logged-out visitors never load it. */
  const [composerMounted, setComposerMounted] = useState(false);
  /** Tracks the visual viewport while the composer is open so it always stays above the mobile keyboard. */
  const [composerViewport, setComposerViewport] = useState<{ top: number; height: number } | null>(null);
  const [composerMediaRequest, setComposerMediaRequest] = useState<{ id: number; file: File } | null>(null);
  const [composerTagsRequest, setComposerTagsRequest] = useState(0);
  const homeMediaInputRef = useRef<HTMLInputElement | null>(null);
  const [activeHashtag, setActiveHashtag] = useState<string | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const raw = params.get('tag');
    const norm = raw ? normalizeHashtag(raw) : '';
    if (norm) setActiveHashtag(norm);
    const initialQuery = params.get('q');
    if (initialQuery) setFeedSearchQuery(initialQuery);
  }, []);

  /** Unified navbar search filters this feed in place via `?q=` / custom event. */
  useEffect(() => {
    const onNavbarSearch = (e: Event) => {
      setFeedSearchQuery((e as CustomEvent<string>).detail ?? '');
    };
    const onPopState = () => {
      const params = new URLSearchParams(window.location.search);
      setFeedSearchQuery(params.get('q') ?? '');
      const rawTag = params.get('tag');
      setActiveHashtag(rawTag ? normalizeHashtag(rawTag) || null : null);
    };
    window.addEventListener(HOME_FEED_SEARCH_EVENT, onNavbarSearch);
    window.addEventListener('popstate', onPopState);
    return () => {
      window.removeEventListener(HOME_FEED_SEARCH_EVENT, onNavbarSearch);
      window.removeEventListener('popstate', onPopState);
    };
  }, []);

  const handleFeedSearchChange = useCallback((value: string) => {
    setFeedSearchQuery(value);
    if (typeof window !== 'undefined') {
      const url = new URL(window.location.href);
      const trimmed = value.trim();
      if (trimmed) {
        url.searchParams.set('q', trimmed);
      } else {
        url.searchParams.delete('q');
      }
      window.history.replaceState({}, '', url.toString());
    }
  }, []);

  const clearFeedSearch = useCallback(() => {
    setFeedSearchQuery('');
    if (typeof window !== 'undefined') {
      const url = new URL(window.location.href);
      url.searchParams.delete('q');
      window.history.replaceState({}, '', url.toString());
    }
  }, []);

  const selectHashtag = useCallback((rawTag: string | null) => {
    const next = rawTag ? normalizeHashtag(rawTag) : null;
    setActiveHashtag(next || null);
    if (typeof window !== 'undefined') {
      const url = new URL(window.location.href);
      if (next) {
        url.searchParams.set('tag', next);
      } else {
        url.searchParams.delete('tag');
      }
      window.history.replaceState({}, '', url.toString());
      if (next) {
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }
    }
  }, []);
  const [likedPosts, setLikedPosts] = useState<Set<string>>(new Set());
  const [commentInputs, setCommentInputs] = useState<Record<string, string>>({});
  const [commentsByPost, setCommentsByPost] = useState<Record<string, Comment[]>>({});
  const [deletingPost, setDeletingPost] = useState<string | null>(null);
  const [deleteConfirmPostId, setDeleteConfirmPostId] = useState<string | null>(null);
  const [commentsOpen, setCommentsOpen] = useState<Set<string>>(new Set());
  const [commentLoading, setCommentLoading] = useState<Record<string, boolean>>({});
  const [videoCommentsSheetPostId, setVideoCommentsSheetPostId] = useState<string | null>(null);
  const commentsByPostRef = useRef(commentsByPost);
  const commentLoadingRef = useRef(commentLoading);
  commentsByPostRef.current = commentsByPost;
  commentLoadingRef.current = commentLoading;
  const [feedBanners, setFeedBanners] = useState<AdBanner[]>([]);
  const [hasNewContent, setHasNewContent] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [expandedPostText, setExpandedPostText] = useState<Set<string>>(new Set());
  const [expandablePostText, setExpandablePostText] = useState<Set<string>>(new Set());
  const postTextRefs = useRef<Record<string, HTMLParagraphElement | null>>({});
  const latestPostDateRef = useRef<string | null>(null);
  /** Optimistic post from home composer — kept at top until the next feed fetch includes it. */
  const recentPublishedPostRef = useRef<CommunityPost | null>(null);

  const toggleExpandedPostText = useCallback((postId: string) => {
    setExpandedPostText((prev) => {
      const next = new Set(prev);
      if (next.has(postId)) next.delete(postId);
      else next.add(postId);
      return next;
    });
  }, []);

  const fetchLikedPosts = useCallback(async (userId: string) => {
    try {
      const res = await fetch(`/api/community/post/liked?userId=${encodeURIComponent(userId)}`, { credentials: 'include' });
      const data = await res.json();
      if (res.ok && Array.isArray(data.likedPostIds)) {
        setLikedPosts(new Set(data.likedPostIds.map((x: unknown) => String(x))));
      }
    } catch {
      setLikedPosts(new Set());
    }
  }, []);

  useEffect(() => {
    const loadUser = async () => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) {
        setCurrentUser({ id: '', username: null, displayName: null, avatarUrl: null });
        setLikedPosts(new Set());
        return;
      }

      const [{ data: account }, { data: profile }, { data: org }, { data: business }] = await Promise.all([
        supabase
          .from('registeredaccounts')
          .select('username, full_name')
          .eq('user_id', user.id)
          .single(),
        supabase
          .from('profiles')
          .select('profile_pic_url')
          .eq('id', user.id)
          .maybeSingle(),
        supabase
          .from('organizations')
          .select('logo_url')
          .eq('user_id', user.id)
          .maybeSingle(),
        supabase
          .from('businesses')
          .select('logo_url')
          .eq('owner_id', user.id)
          .order('created_at', { ascending: false })
          .limit(1)
          .maybeSingle(),
      ]);

      setCurrentUser({
        id: user.id,
        username: account?.username || null,
        displayName: account?.full_name?.trim() || null,
        avatarUrl:
          normalizeAvatarUrl(profile?.profile_pic_url, ['avatars']) ||
          normalizeAvatarUrl(org?.logo_url, ['organizations', 'organization-uploads']) ||
          normalizeAvatarUrl(business?.logo_url, ['business-uploads']) ||
          null,
      });
      await fetchLikedPosts(user.id);
    };

    loadUser();

    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      if (session?.user?.id) {
        setCurrentUser({ id: session.user.id, username: null, displayName: null, avatarUrl: null });
        fetchLikedPosts(session.user.id);
      } else {
        setCurrentUser({ id: '', username: null, displayName: null, avatarUrl: null });
        setLikedPosts(new Set());
      }
    });
    return () => subscription.unsubscribe();
  }, [fetchLikedPosts]);

  useEffect(() => {
    if (!currentUser.id) return;
    let cancelled = false;
    (async () => {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session?.access_token || cancelled) return;
      try {
        const res = await fetch('/api/user/blocks', {
          headers: { Authorization: `Bearer ${session.access_token}` },
          credentials: 'include',
        });
        const data = await res.json().catch(() => ({}));
        if (cancelled) return;
        const blocked = new Set((data.mutualBlockedUserIds || []) as string[]);
        setCommunityPosts((prev) => prev.filter((p) => !p.user_id || !blocked.has(p.user_id)));
      } catch {
        /* ignore */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [currentUser.id]);

  useEffect(() => {
    const stored = localStorage.getItem('userCoords');
    if (stored) {
      try {
        setUserCoords(JSON.parse(stored));
      } catch {
        setUserCoords(null);
      }
    }

    const handleLocationUpdate = (event: Event) => {
      const detail = (event as CustomEvent).detail as { lat?: number; lon?: number; label?: string } | undefined;
      if (detail?.lat && detail?.lon) {
        setUserCoords({ lat: detail.lat, lon: detail.lon });
        localStorage.setItem('userCoords', JSON.stringify({ lat: detail.lat, lon: detail.lon }));
      }
      if (detail?.label) {
        try {
          localStorage.setItem('userLocationLabel', detail.label);
        } catch {
          /* ignore */
        }
      }
    };

    window.addEventListener('location:updated', handleLocationUpdate as EventListener);
    return () => window.removeEventListener('location:updated', handleLocationUpdate as EventListener);
  }, []);

  const loadFeedSideData = async (): Promise<FeedSideData> => {
    const [businessRes, orgRes, retailRes, dealershipRes, realEstateRes, individualRes] = await Promise.all([
      supabase
        .from('businesses')
        .select('id, business_name, category, subcategory, address, logo_url, slug, lat, lon, created_at, plan')
        .eq('moderation_status', 'active')
        .eq('is_archived', false)
        .neq('lifecycle_status', 'archived')
        .order('created_at', { ascending: false })
        .limit(200),
      supabase
        .from('organizations')
        .select('id, full_name, username, logo_url, banner_url, mission, created_at')
        .or('moderation_status.neq.on_hold,moderation_status.is.null')
        .order('created_at', { ascending: false })
        .limit(100),
      supabase
        .from('retail_items')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(120),
      supabase
        .from('dealerships')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(120),
      supabase
        .from('real_estate_listings')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(120),
      supabase
        .from('marketplace_items')
        .select('*')
        .is('archived_at', null)
        .order('created_at', { ascending: false })
        .limit(120),
    ]);

    const normalizedRetail = (retailRes.data || []).map((row: any) => ({
      id: String(row.id),
      title: row.title || row.name || row.item_name || 'Retail item',
      price: row.price ?? row.amount ?? row.cost ?? '',
      description: row.description || row.details || null,
      imageUrls: normalizeImages(row.images ?? row.image_url ?? row.image_urls ?? row.photos, 'retail-items'),
      condition: row.condition || row.item_condition || null,
      location: row.location || row.city || row.address || '',
      lat: row.lat ?? row.latitude ?? null,
      lon: row.lon ?? row.longitude ?? null,
      created_at: row.created_at || row.createdAt || null,
      slug: row.slug || row.item_slug || row.listing_slug || `retail-${row.id}`,
      source: 'retail' as const,
      business_id: row.business_id || null,
    }));

    const normalizedDealership = (dealershipRes.data || []).map((row: any) => ({
      id: String(row.id),
      title: row.title || row.name || row.vehicle_name || row.model || 'Dealership listing',
      price: row.price ?? row.amount ?? row.cost ?? '',
      description: row.description || row.details || row.notes || null,
      imageUrls: normalizeImages(row.images ?? row.image_url ?? row.image_urls ?? row.photos, 'car-listings'),
      condition: row.condition || row.item_condition || null,
      location: row.location || row.city || row.address || '',
      lat: row.lat ?? row.latitude ?? null,
      lon: row.lon ?? row.longitude ?? null,
      created_at: row.created_at || row.createdAt || null,
      slug: row.slug || row.item_slug || row.listing_slug || `dealership-${row.id}`,
      source: 'dealership' as const,
      business_id: row.business_id || null,
    }));

    const normalizedRealEstate = (realEstateRes.data || []).map((row: any) => ({
      id: String(row.id),
      title: row.title || 'Real estate listing',
      price: row.price ?? '',
      description: row.description || row.details || null,
      imageUrls: normalizeImages(row.images ?? row.image_url ?? row.image_urls ?? row.photos, 'real-estate-listings'),
      condition: row.property_type || null,
      location: row.address || row.city || '',
      lat: null,
      lon: null,
      created_at: row.created_at || row.createdAt || null,
      slug: `real-estate-${row.id}`,
      source: 'real_estate' as const,
      business_id: row.business_id || null,
    }));

    const nowIsoHome = new Date().toISOString();
    const normalizedIndividual = (individualRes.data || [])
      .filter((row: any) => {
        if (row.is_on_hold) return false;
        if (row.is_reviewed === false) return false;
        if (row.expires_at && String(row.expires_at) < nowIsoHome) return false;
        return true;
      })
      .map((row: any) => {
        const raw = row.image_urls ?? row.imageUrls;
        const urls = normalizeImages(raw, 'marketplace-images');
        return {
          id: String(row.id),
          title: row.title || 'Listing',
          price: row.price ?? '',
          description: row.description || null,
          imageUrls: urls,
          condition: row.condition || null,
          location: row.location || '',
          lat: null,
          lon: null,
          created_at: row.created_at || null,
          slug: `individual-${row.id}`,
          source: 'individual' as const,
          business_id: null,
          user_id: row.user_id || null,
        };
      });

    const combinedItems = [...normalizedRetail, ...normalizedDealership, ...normalizedRealEstate, ...normalizedIndividual].sort((a, b) =>
      sortByCreatedAtDesc(a.created_at, b.created_at)
    );
    const itemBusinessIds = Array.from(
      new Set(combinedItems.map((item) => item.business_id).filter(Boolean) as string[])
    );
    let verifiedMap = new Map<string, boolean>();
    let businessLocationMap = new Map<string, string>();
    if (itemBusinessIds.length > 0) {
      const { data: businessRows } = await supabase
        .from('businesses')
        .select('id, is_verified, address')
        .in('id', itemBusinessIds);
      verifiedMap = new Map(
        (businessRows || []).map((row: { id: string; is_verified?: boolean | null }) => [
          row.id,
          Boolean(row.is_verified),
        ])
      );
      businessLocationMap = new Map(
        (businessRows || [])
          .map((row: { id: string; address?: { city?: string; state?: string } | string | null }) => {
            let addr: { city?: string; state?: string } | null = null;
            if (row.address) {
              if (typeof row.address === 'object') addr = row.address;
              else if (typeof row.address === 'string') {
                try { addr = JSON.parse(row.address) as { city?: string; state?: string }; } catch { /* ignore */ }
              }
            }
            const city = addr?.city || '';
            const state = addr?.state || '';
            const loc = [city, state].filter(Boolean).join(', ');
            return [row.id, loc] as [string, string];
          })
          .filter(([, loc]) => loc.length > 0)
      );
    }
    const itemsWithVerified = combinedItems.map((item) => {
      const businessLocation = item.business_id ? businessLocationMap.get(item.business_id) : null;
      const location = businessLocation && businessLocation.length > 0 ? businessLocation : (item.location || '');
      return {
        ...item,
        location: location || item.location || '',
        business_verified: item.business_id ? verifiedMap.get(item.business_id) || false : false,
      };
    });

    return { businesses: businessRes.data || [], organizations: orgRes.data || [], marketplaceItems: itemsWithVerified };
  };

  const loadFeedPosts = async (): Promise<CommunityPost[]> => {
    const feedLangsForRequest = normalizeFeedLangsList(postFeedLangsRef.current);
    const tab = homeFeedTabRef.current;
    const { data: homeSession } = await supabase.auth.getSession();
    const accessToken = homeSession?.session?.access_token;
    const sessionUserId = homeSession?.session?.user?.id;
    const deviceLang =
      typeof navigator !== 'undefined' ? (navigator.language?.split('-')[0] || '').toLowerCase() : '';

    // Ranked API may return like count under different keys; normalize once for UI consistency.
    const normalizePostLikes = (posts: CommunityPost[]) =>
      posts.map((p) => {
        const postAny = p as CommunityPost & { likes?: unknown; likes_count?: unknown };
        const normalizedLikes =
          coerceLikeCount(postAny.likes_post) ||
          coerceLikeCount(postAny.likes) ||
          coerceLikeCount(postAny.likes_count);
        return { ...p, id: String(p.id), likes_post: normalizedLikes };
      });

    try {
      const rankedRes = await fetch('/api/community/home-feed-posts', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
        },
        credentials: 'include',
        body: JSON.stringify({
          userId: sessionUserId,
          explore: true,
          limit: 48,
          candidateLimit: 320,
          primaryLang: null,
          deviceLang: deviceLang || null,
          ...(feedLangsForRequest.length > 0 ? { feedLangs: feedLangsForRequest } : {}),
          feedSort: tab === 'popular' ? 'popular' : 'for_you',
          tag: tab === 'news' ? 'news' : null,
        }),
      });
      const rankedPayload = await rankedRes.json().catch(() => ({}));
      if (rankedRes.ok && Array.isArray(rankedPayload.posts)) {
        if (rankedPayload.posts.length === 0 && feedLangsForRequest.length > 0) {
          return [];
        }
        if (rankedPayload.posts.length > 0) {
          // Ranked API already applies live like/comment counts, author avatars, and block filtering.
          return normalizePostLikes(rankedPayload.posts as CommunityPost[]).map((p) => ({
            ...p,
            profile_pic_url: normalizeAvatarUrl(p.profile_pic_url, [
              'avatars',
              'business-uploads',
              'organizations',
              'organization-uploads',
            ]),
            logo_url: normalizeAvatarUrl(p.logo_url, ['business-uploads', 'organizations', 'organization-uploads']),
          }));
        }
      }
    } catch {
      /* fallback query below */
    }

    let fbQuery = supabase
      .from('community_posts')
      .select(
        'id, title, body, created_at, author, author_type, username, user_id, org_id, image, video, language, likes_post, community_comments(count)'
      )
      .eq('deleted', false)
      .or('visibility.eq.community,visibility.is.null');

    if (feedLangsForRequest.length > 0) {
      const langFilters: string[] = [];
      for (const code of feedLangsForRequest) {
        langFilters.push(`language.eq.${code}`);
        langFilters.push(`language.ilike.${code}-%`);
        langFilters.push(`language.ilike.${code}_%`);
      }
      if (feedLangsForRequest.includes('en')) {
        langFilters.push('language.is.null');
      }
      fbQuery = fbQuery.or(langFilters.join(','));
    }

    const fb = await fbQuery
      .order('created_at', { ascending: false })
      .limit(48);
    let rawPosts = (fb.data || []) as CommunityPost[];
    if (feedLangsForRequest.length > 0) {
      const { primary } = partitionFeedLangPostsWithEnglishFallback(rawPosts, feedLangsForRequest);
      const byNewest = (a: CommunityPost, b: CommunityPost) =>
        new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime();
      rawPosts = primary.sort(byNewest);
    }
    rawPosts = normalizePostLikes(rawPosts);
    if (rawPosts.length === 0) return rawPosts;

    const postIds = rawPosts.map((p) => p.id);
    const userIds = [...new Set(rawPosts.map((p) => p.user_id).filter(Boolean))] as string[];
    const orgIds = [...new Set(rawPosts.map((p) => p.org_id).filter(Boolean))] as string[];

    const [countsPayload, profilesRes, orgsRes, businessesRes, blocked] = await Promise.all([
      fetch(`/api/community/post/counts?postIds=${postIds.join(',')}`)
        .then(
          (r) =>
            r.json() as Promise<{ counts?: Record<string, number>; commentCounts?: Record<string, number> }>
        )
        .catch(() => ({} as { counts?: Record<string, number>; commentCounts?: Record<string, number> })),
      userIds.length > 0 ? supabase.from('profiles').select('id, profile_pic_url').in('id', userIds) : Promise.resolve({ data: [] }),
      orgIds.length > 0 ? supabase.from('organizations').select('id, logo_url').in('id', orgIds) : Promise.resolve({ data: [] }),
      userIds.length > 0
        ? supabase
            .from('businesses')
            .select('owner_id, logo_url, created_at')
            .in('owner_id', userIds)
            .order('created_at', { ascending: false })
        : Promise.resolve({ data: [] }),
      accessToken && sessionUserId
        ? fetch('/api/user/blocks', {
            headers: { Authorization: `Bearer ${accessToken}` },
            credentials: 'include',
          })
            .then((r) => r.json().catch(() => ({})))
            .then((bd) => new Set((bd.mutualBlockedUserIds || []) as string[]))
            .catch(() => new Set<string>())
        : Promise.resolve(new Set<string>()),
    ]);

    const { counts, commentCounts } = countsPayload;
    rawPosts.forEach((p) => {
      const n = counts?.[p.id];
      if (typeof n === 'number') p.likes_post = coerceLikeCount(n);
      const c = commentCounts?.[p.id];
      if (typeof c === 'number') p.community_comments = [{ count: c }];
    });

    const profileMap = new Map(
      (profilesRes.data || []).map((p: { id: string; profile_pic_url: string | null }) => [
        p.id,
        normalizeAvatarUrl(p.profile_pic_url, ['avatars']),
      ])
    );
    const orgMap = new Map(
      (orgsRes.data || []).map((o: { id: string; logo_url: string | null }) => [
        o.id,
        normalizeAvatarUrl(o.logo_url, ['organizations', 'organization-uploads']),
      ])
    );
    const businessMap = new Map<string, string | null>();
    for (const row of (businessesRes.data || []) as Array<{ owner_id: string; logo_url: string | null }>) {
      if (!businessMap.has(row.owner_id)) {
        businessMap.set(row.owner_id, normalizeAvatarUrl(row.logo_url, ['business-uploads']));
      }
    }
    rawPosts.forEach((p) => {
      if (p.author_type === 'organization' && p.org_id) {
        p.logo_url = orgMap.get(p.org_id) ?? null;
      } else if (p.author_type === 'business' && p.user_id) {
        p.logo_url = businessMap.get(p.user_id) ?? null;
        p.profile_pic_url = profileMap.get(p.user_id) ?? null;
      } else if (p.user_id) {
        p.profile_pic_url = profileMap.get(p.user_id) ?? businessMap.get(p.user_id) ?? null;
      } else {
        p.profile_pic_url = null;
        p.logo_url = null;
      }
    });

    return rawPosts.filter((p) => !p.user_id || !blocked.has(p.user_id));
  };

  const loadBanners = async (coords?: { lat: number; lon: number } | null): Promise<AdBanner[]> => {
    try {
      let lat: number | null = coords?.lat ?? null;
      let lon: number | null = coords?.lon ?? null;
      if ((lat == null || lon == null) && typeof localStorage !== 'undefined') {
        try {
          const stored = localStorage.getItem('userCoords');
          if (stored) {
            const parsed = JSON.parse(stored) as { lat?: number; lon?: number };
            if (typeof parsed?.lat === 'number' && typeof parsed?.lon === 'number') {
              lat = parsed.lat;
              lon = parsed.lon;
            }
          }
        } catch {
          // ignore
        }
      }
      const segmentRes = await fetch('/api/user/audience-segment');
      const segment = await segmentRes.json().catch(() => ({}));
      const params = new URLSearchParams();
      if (segment.age_group) params.set('age_group', segment.age_group);
      if (segment.gender) params.set('gender', segment.gender);
      if (effectiveLang) params.append('lang', effectiveLang);
      if (Array.isArray(segment.spoken_languages)) segment.spoken_languages.forEach((l: string) => params.append('lang', l));
      if (segment.state) params.set('state', segment.state);
      if (lat != null && lon != null) {
        params.set('lat', String(lat));
        params.set('lon', String(lon));
      }
      const qs = params.toString();
      const url = qs ? `/api/feed-banners?${qs}` : '/api/feed-banners';
      const res = await fetch(url);
      const data = await res.json().catch(() => ({}));
      if (res.ok && Array.isArray(data.banners)) {
        return data.banners.map((b: { id: string; image: string; link: string; alt?: string }) => ({
          id: b.id,
          image: b.image,
          link: b.link || '#',
          alt: b.alt || 'Banner',
        }));
      }
    } catch {
      // ignore
    }
    return [];
  };

  /** Shows posts immediately; side data (businesses, marketplace, banners) is applied when it arrives. */
  const loadAndApplyFeed = async (
    cachePostFeedLangKey: string,
    cacheHomeFeedTab: HomeFeedTab,
    isCancelled: () => boolean,
    onPostsShown?: () => void
  ) => {
    const sidePromise = Promise.all([loadFeedSideData(), loadBanners()]);
    sidePromise.catch(() => {});
    const posts = applyFeedPosts(await loadFeedPosts(), isCancelled);
    if (posts) onPostsShown?.();
    let side: FeedSideData;
    let banners: AdBanner[];
    try {
      [side, banners] = await sidePromise;
    } catch {
      return;
    }
    if (isCancelled() || !posts) return;
    setBusinesses(side.businesses);
    setOrganizations(side.organizations);
    setMarketplaceItems(side.marketplaceItems);
    setFeedBanners(banners);
    writeFeedCache({
      postFeedLangKey: cachePostFeedLangKey,
      homeFeedTab: cacheHomeFeedTab,
      communityPosts: posts,
      businesses: side.businesses,
      organizations: side.organizations,
      marketplaceItems: side.marketplaceItems,
      feedBanners: banners,
    });
  };

  const applyFeedPosts = (fetchedPosts: CommunityPost[], isCancelled: () => boolean): CommunityPost[] | null => {
    if (isCancelled()) return null;
    let rawPosts = fetchedPosts;
    const recent = recentPublishedPostRef.current;
    if (recent) {
      const pid = String(recent.id);
      const fromApi = rawPosts.find((p) => String(p.id) === pid);
      if (fromApi) {
        recentPublishedPostRef.current = null;
        rawPosts = [fromApi, ...rawPosts.filter((p) => String(p.id) !== pid)];
      } else {
        rawPosts = [recent, ...rawPosts.filter((p) => String(p.id) !== pid)];
      }
    }

    setCommunityPosts(rawPosts);
    if (rawPosts.length > 0) {
      const newest = rawPosts.reduce((a, p) => {
        const t = new Date(p.created_at || 0).getTime();
        return t > a.t ? { t, iso: p.created_at } : a;
      }, { t: 0, iso: rawPosts[0].created_at });
      latestPostDateRef.current = newest.iso;
    }
    return rawPosts;
  };

  const refreshFeed = async () => {
    const cacheLangKey = feedLangsCacheKey(postFeedLangsRef.current);
    const cacheTab = homeFeedTabRef.current;
    setRefreshing(true);
    setHasNewContent(false);
    try {
      await loadAndApplyFeed(cacheLangKey, cacheTab, () => false, () => {
        setVisibleCount(12);
        window.scrollTo({ top: 0, behavior: 'smooth' });
        setRefreshing(false);
      });
    } finally {
      setRefreshing(false);
    }
  };

  const handlePostPublished = useCallback(
    (post: PublishedCommunityPost) => {
      setComposerExpanded(false);

      if (post.visibility === 'profile') {
        toast.success(t(effectiveLang, 'Post published to your profile'));
        return;
      }

      const normalized: CommunityPost = {
        id: String(post.id),
        title: post.title,
        body: post.body,
        tags: post.tags ?? null,
        language: post.language ?? null,
        created_at: post.created_at,
        author: post.author,
        author_type: post.author_type ?? null,
        username: post.username ?? null,
        user_id: post.user_id ?? null,
        org_id: post.org_id ?? null,
        image: post.image ?? null,
        video: post.video ?? null,
        likes_post: 0,
        community_comments: [{ count: 0 }],
        profile_pic_url: currentUser.avatarUrl,
        logo_url: null,
      };

      recentPublishedPostRef.current = normalized;

      setCommunityPosts((prev) => {
        const next = [normalized, ...prev.filter((p) => p.id !== normalized.id)];
        writeFeedCache({
          postFeedLangKey: feedLangsCacheKey(postFeedLangsRef.current),
          homeFeedTab: homeFeedTabRef.current,
          communityPosts: next,
          businesses,
          organizations,
          marketplaceItems,
          feedBanners,
        });
        return next;
      });

      latestPostDateRef.current = normalized.created_at;
      setHasNewContent(false);
      setVisibleCount((c) => Math.max(c, 12));
      window.scrollTo({ top: 0, behavior: 'smooth' });
    },
    [businesses, organizations, marketplaceItems, feedBanners, currentUser.avatarUrl, effectiveLang]
  );

  // Load feed when post language (dropdown) or tab changes; cache keyed by both.
  useEffect(() => {
    if (!postFeedLangReady) return;
    let cancelled = false;

    const init = async () => {
      setVisibleCount(12);
      const cache = readFeedCache(feedLangsCacheKey(postFeedLangs), homeFeedTab);
      if (cache) {
        setCommunityPosts(cache.communityPosts.map((p) => ({ ...p, id: String(p.id) })));
        setBusinesses(cache.businesses);
        setOrganizations(cache.organizations);
        setMarketplaceItems(cache.marketplaceItems);
        setFeedBanners(cache.feedBanners);
        if (cache.communityPosts.length > 0) {
          const newest = cache.communityPosts.reduce(
            (a, p) => {
              const t = new Date(p.created_at || 0).getTime();
              return t > a.t ? { t, iso: p.created_at } : a;
            },
            { t: 0, iso: cache.communityPosts[0].created_at }
          );
          latestPostDateRef.current = newest.iso;
        }
        setLoading(false);
      } else {
        setLoading(true);
      }

      try {
        await loadAndApplyFeed(feedLangsCacheKey(postFeedLangs), homeFeedTab, () => cancelled, () => setLoading(false));
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    void init();
    return () => {
      cancelled = true;
    };
  }, [postFeedLangs, homeFeedTab, postFeedLangReady]);

  // When user location becomes available, refetch banners so city-targeted ones (20 mi radius) appear
  useEffect(() => {
    if (!userCoords) return;
    loadBanners(userCoords).then((banners) => setFeedBanners(banners));
  }, [userCoords?.lat, userCoords?.lon]);

  // Background check for new content every 30 seconds
  useEffect(() => {
    const interval = setInterval(async () => {
      if (!latestPostDateRef.current) return;
      try {
        const { count } = await supabase
          .from('community_posts')
          .select('*', { count: 'exact', head: true })
          .eq('deleted', false)
          .or('visibility.eq.community,visibility.is.null')
          .gt('created_at', latestPostDateRef.current);
        if (count && count > 0) {
          setHasNewContent(true);
        }
      } catch {
        // ignore
      }
    }, 30000);
    return () => clearInterval(interval);
  }, []);

  const sortedBusinesses = useMemo(
    () => [...businesses].sort((a, b) => sortByCreatedAtDesc(a.created_at, b.created_at)),
    [businesses]
  );

  const businessesWithDistance = useMemo(() => {
    if (!userCoords) return sortedBusinesses;
    return sortedBusinesses.map((biz) => {
      if (biz.lat == null || biz.lon == null) return biz;
      return {
        ...biz,
        distance: getDistanceMiles(userCoords.lat, userCoords.lon, biz.lat, biz.lon),
      };
    });
  }, [sortedBusinesses, userCoords]);

  const businessDistances = useMemo(
    () => businessesWithDistance.map((biz) => biz.distance).filter((d): d is number => typeof d === 'number'),
    [businessesWithDistance]
  );

  const businessRadius = useMemo(() => {
    if (!userCoords || businessDistances.length === 0) return Infinity;
    return getExpandedRadius(businessDistances, 50, 100);
  }, [userCoords, businessDistances]);

  const nearbyBusinesses = useMemo(() => {
    if (!userCoords || businessDistances.length === 0) return businessesWithDistance;
    if (businessRadius === Infinity) {
      return businessesWithDistance.filter((biz) => typeof biz.distance === 'number' || biz.distance === undefined);
    }
    return businessesWithDistance.filter(
      (biz) => (typeof biz.distance === 'number' && biz.distance <= businessRadius) || biz.distance === undefined
    );
  }, [businessDistances.length, businessRadius, businessesWithDistance, userCoords]);

  const getBusinessMessage = (biz: Business) => {
    if (typeof biz.distance === 'number') {
      return `${t(effectiveLang, 'Now serving your area')} • ${Math.round(biz.distance)} ${t(effectiveLang, 'miles away')}`;
    }
    return `${biz.business_name} just joined Hanar`;
  };

const formatDateLabel = (value?: string | null) => {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleDateString();
};

  const sortedMarketplaceItems = useMemo(
    () => [...marketplaceItems].sort((a, b) => sortByCreatedAtDesc(a.created_at, b.created_at)),
    [marketplaceItems]
  );

  const marketplaceWithDistance = useMemo(() => {
    if (!userCoords) return sortedMarketplaceItems;
    return sortedMarketplaceItems.map((item) => {
      if (item.lat == null || item.lon == null) return item;
      return {
        ...item,
        distance: getDistanceMiles(userCoords.lat, userCoords.lon, item.lat, item.lon),
      };
    });
  }, [sortedMarketplaceItems, userCoords]);

  const marketplaceDistances = useMemo(
    () => marketplaceWithDistance.map((item) => item.distance).filter((d): d is number => typeof d === 'number'),
    [marketplaceWithDistance]
  );

  const marketplaceRadius = useMemo(() => {
    if (!userCoords || marketplaceDistances.length === 0) return Infinity;
    return getExpandedRadius(marketplaceDistances, 40, 100);
  }, [userCoords, marketplaceDistances]);

  const nearbyMarketplaceItems = useMemo(() => {
    if (!userCoords || marketplaceDistances.length === 0) return marketplaceWithDistance;
    if (marketplaceRadius === Infinity) {
      return marketplaceWithDistance.filter((item) => typeof item.distance === 'number');
    }
    return marketplaceWithDistance.filter(
      (item) => typeof item.distance === 'number' && item.distance <= marketplaceRadius
    );
  }, [marketplaceDistances.length, marketplaceRadius, marketplaceWithDistance, userCoords]);

  const featuredBusinesses = useMemo<SliderBusiness[]>(
    () =>
      nearbyBusinesses.slice(0, 8).map((biz) => ({
        id: biz.id,
        slug: biz.slug,
        name: biz.business_name,
        category: biz.subcategory || biz.category || '',
        image: biz.logo_url || '/placeholder.jpg',
        plan: biz.plan,
      })),
    [nearbyBusinesses]
  );

  const marketplaceCategoryFeedBuckets = useMemo(() => {
    const groups = new Map<string, MarketplaceItem[]>();
    for (const item of nearbyMarketplaceItems) {
      const label =
        item.category && String(item.category).trim() ? String(item.category).trim() : 'Latest on marketplace';
      const list = groups.get(label) ?? [];
      list.push(item);
      groups.set(label, list);
    }
    return Array.from(groups.entries())
      .map(([categoryLabel, raw]) => {
        const items = [...raw].sort((a, b) => sortByCreatedAtDesc(a.created_at, b.created_at));
        const date = items.reduce(
          (max, i) => Math.max(max, new Date(i.created_at || 0).getTime()),
          0
        );
        return { categoryLabel, items, date };
      })
      .sort((a, b) => b.date - a.date);
  }, [nearbyMarketplaceItems]);

  /**
   * Use Supabase session — not `currentUser` — so we do not redirect while `loadUser()` is still
   * resolving (otherwise /login sees an active session and sends users to /dashboard).
   */
  const requireLogin = useCallback(async (): Promise<boolean> => {
    const { data: { session } } = await supabase.auth.getSession();
    const uid = session?.user?.id;
    if (!uid) {
      window.location.href = '/login?redirect=/';
      return false;
    }
    setCurrentUser((prev) => (prev.id === uid ? prev : { ...prev, id: uid }));
    return true;
  }, []);

  useEffect(() => {
    if (!composerExpanded) {
      setComposerViewport(null);
      return;
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setComposerExpanded(false);
    };
    window.addEventListener('keydown', onKey);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const vv = window.visualViewport;
    let rafId = 0;
    const syncViewport = () => {
      if (!vv) return;
      cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(() => {
        setComposerViewport({
          top: Math.max(0, Math.round(vv.offsetTop)),
          height: Math.max(240, Math.round(vv.height)),
        });
      });
    };

    if (vv) {
      syncViewport();
      vv.addEventListener('resize', syncViewport);
      vv.addEventListener('scroll', syncViewport);
    }

    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = prevOverflow;
      if (vv) {
        vv.removeEventListener('resize', syncViewport);
        vv.removeEventListener('scroll', syncViewport);
      }
    };
  }, [composerExpanded]);

  const showComposerSmooth = useCallback(() => {
    if (!composerMounted) {
      setComposerMounted(true);
      requestAnimationFrame(() => {
        requestAnimationFrame(() => setComposerExpanded(true));
      });
    } else {
      setComposerExpanded(true);
    }
  }, [composerMounted]);

  const openComposer = useCallback(
    async (action?: 'tags') => {
      if (!(await requireLogin())) return;
      showComposerSmooth();
      if (action === 'tags') setComposerTagsRequest((n) => n + 1);
    },
    [requireLogin, showComposerSmooth]
  );

  const handleLikePost = async (postId: string) => {
    if (!(await requireLogin())) return;

    const key = String(postId);
    const currentlyLiked = likedPosts.has(key);
    const delta = currentlyLiked ? -1 : 1;

    // Optimistic update: show new count and liked state immediately
    setCommunityPosts((prev) =>
      prev.map((post) =>
        postIdEquals(post.id, key)
          ? { ...post, likes_post: Math.max(0, coerceLikeCount(post.likes_post) + delta) }
          : post
      )
    );
    setLikedPosts((prev) => {
      const next = new Set(prev);
      if (currentlyLiked) next.delete(key);
      else next.add(key);
      return next;
    });

    const revert = () => {
      setCommunityPosts((prev) =>
        prev.map((post) =>
          postIdEquals(post.id, key)
            ? { ...post, likes_post: Math.max(0, coerceLikeCount(post.likes_post) - delta) }
            : post
        )
      );
      setLikedPosts((prev) => {
        const next = new Set(prev);
        if (currentlyLiked) next.add(key);
        else next.delete(key);
        return next;
      });
    };

    const method = currentlyLiked ? 'DELETE' : 'POST';
    const url =
      method === 'DELETE'
        ? `/api/community/post/like?post_id=${encodeURIComponent(key)}`
        : '/api/community/post/like';

    try {
      const { data: { session } } = await supabase.auth.getSession();
      const headers: Record<string, string> = {};
      if (method === 'POST') headers['Content-Type'] = 'application/json';
      if (session?.access_token) headers['Authorization'] = `Bearer ${session.access_token}`;

      const res = await fetch(url, {
        method,
        headers,
        body: method === 'POST' ? JSON.stringify({ post_id: key }) : undefined,
        credentials: 'include',
      });

      if (!res.ok && res.status !== 409) {
        revert();
        const err = await res.json().catch(() => ({}));
        toast.error(err?.error || 'Could not save like. Please try again.');
        return;
      }

      // Sync with server response for accurate count (POST/DELETE/409)
      const data = (await res.json().catch(() => ({}))) as { likes?: unknown };
      if (data.likes !== undefined && data.likes !== null) {
        const likes = coerceLikeCount(data.likes);
        setCommunityPosts((prev) =>
          prev.map((post) =>
            postIdEquals(post.id, key) ? { ...post, likes_post: likes } : post
          )
        );
      }
      if (res.status === 409 && method === 'POST') {
        setLikedPosts((prev) => new Set(prev).add(key));
      }
      if (res.ok && method === 'DELETE') {
        setLikedPosts((prev) => {
          const next = new Set(prev);
          next.delete(key);
          return next;
        });
      }
    } catch (err) {
      revert();
      toast.error('Could not save like. Please check your connection and try again.');
    }
  };

  const enrichCommentsWithAvatars = useCallback(async (comments: Comment[]) => {
    if (!comments.length) return comments;
    const userIds = Array.from(new Set(comments.map((c) => c.user_id).filter(Boolean)));
    const normalizedWithoutLookup = comments.map((comment) => {
      const isBusinessAuthor = String(comment.author_type || '').toLowerCase() === 'business';
      const isOrgAuthor = String(comment.author_type || '').toLowerCase() === 'organization';
      const normalizedCommentAvatar = normalizeAvatarUrl(
        comment.avatar_url,
        isBusinessAuthor
          ? ['business-uploads', 'organizations', 'organization-uploads', 'avatars']
          : isOrgAuthor
            ? ['organizations', 'organization-uploads', 'avatars', 'business-uploads']
            : ['avatars', 'business-uploads', 'organizations', 'organization-uploads']
      );
      const normalizedCommentLogo = normalizeAvatarUrl(
        comment.logo_url,
        isBusinessAuthor
          ? ['business-uploads', 'organizations', 'organization-uploads']
          : ['organizations', 'organization-uploads', 'business-uploads']
      );
      const normalizedProfileAvatar = normalizeAvatarUrl(comment.profiles?.profile_pic_url, ['avatars']);
      return {
        ...comment,
        avatar_url: normalizedCommentAvatar || normalizedCommentLogo || normalizedProfileAvatar || null,
      };
    });
    if (!userIds.length) return normalizedWithoutLookup;

    const [profilesRes, orgsRes, businessesRes] = await Promise.all([
      supabase.from('profiles').select('id, profile_pic_url').in('id', userIds),
      supabase.from('organizations').select('user_id, logo_url').in('user_id', userIds),
      supabase
        .from('businesses')
        .select('owner_id, logo_url, created_at')
        .in('owner_id', userIds)
        .order('created_at', { ascending: false }),
    ]);

    const profileMap = new Map(
      (profilesRes.data || []).map((p: { id: string; profile_pic_url: string | null }) => [
        p.id,
        normalizeAvatarUrl(p.profile_pic_url, ['avatars']),
      ])
    );
    const orgMap = new Map(
      (orgsRes.data || []).map((o: { user_id: string; logo_url: string | null }) => [
        o.user_id,
        normalizeAvatarUrl(o.logo_url, ['organizations', 'organization-uploads']),
      ])
    );
    const businessMap = new Map<string, string | null>();
    for (const row of (businessesRes.data || []) as Array<{ owner_id: string; logo_url: string | null }>) {
      if (!businessMap.has(row.owner_id)) {
        businessMap.set(row.owner_id, normalizeAvatarUrl(row.logo_url, ['business-uploads']));
      }
    }

    return normalizedWithoutLookup.map((comment) => {
      const isBusinessAuthor = String(comment.author_type || '').toLowerCase() === 'business';
      const isOrgAuthor = String(comment.author_type || '').toLowerCase() === 'organization';
      const normalizedCommentAvatar = normalizeAvatarUrl(
        comment.avatar_url,
        isBusinessAuthor
          ? ['business-uploads', 'organizations', 'organization-uploads', 'avatars']
          : isOrgAuthor
            ? ['organizations', 'organization-uploads', 'avatars', 'business-uploads']
            : ['avatars', 'business-uploads', 'organizations', 'organization-uploads']
      );
      const normalizedCommentLogo = normalizeAvatarUrl(
        comment.logo_url,
        isBusinessAuthor
          ? ['business-uploads', 'organizations', 'organization-uploads']
          : ['organizations', 'organization-uploads', 'business-uploads']
      );

      return {
        ...comment,
        avatar_url:
          normalizedCommentAvatar ||
          normalizedCommentLogo ||
          normalizeAvatarUrl(comment.profiles?.profile_pic_url, ['avatars']) ||
          (isBusinessAuthor
            ? businessMap.get(comment.user_id) || orgMap.get(comment.user_id) || profileMap.get(comment.user_id)
            : isOrgAuthor
              ? orgMap.get(comment.user_id) || profileMap.get(comment.user_id) || businessMap.get(comment.user_id)
              : profileMap.get(comment.user_id) || orgMap.get(comment.user_id) || businessMap.get(comment.user_id)) ||
          null,
      };
    });
  }, []);

  const loadCommentsForPostIfNeeded = useCallback(
    async (postId: string) => {
      const key = String(postId);
      if (commentsByPostRef.current[key] !== undefined || commentLoadingRef.current[key]) return;
      setCommentLoading((prev) => ({ ...prev, [key]: true }));
      try {
        const params = new URLSearchParams({ postId: key });
        if (currentUser.id) params.set('userId', currentUser.id);
        const res = await fetch(`/api/community/comments?${params.toString()}`);
        const data = await res.json();
        const enrichedComments = await enrichCommentsWithAvatars((data.comments || []) as Comment[]);
        setCommentsByPost((prev) => {
          if (prev[key] !== undefined) return prev;
          return { ...prev, [key]: enrichedComments };
        });
      } finally {
        setCommentLoading((prev) => ({ ...prev, [key]: false }));
      }
    },
    [currentUser.id, enrichCommentsWithAvatars]
  );

  const openVideoCommentsSheet = useCallback(
    (postId: string) => {
      const key = String(postId);
      setVideoCommentsSheetPostId(key);
      void loadCommentsForPostIfNeeded(key);
    },
    [loadCommentsForPostIfNeeded]
  );

  const toggleComments = async (postId: string) => {
    const key = String(postId);
    setCommentsOpen((prev) => {
      const next = new Set(prev);
      if (next.has(key)) {
        next.delete(key);
      } else {
        next.add(key);
      }
      return next;
    });

    await loadCommentsForPostIfNeeded(key);
  };

  const handleCommentLike = async (postId: string, commentId: string) => {
    const key = String(postId);
    const { data: { session } } = await supabase.auth.getSession();
    const uid = session?.user?.id;
    if (!uid) {
      window.location.href = '/login?redirect=/';
      return;
    }
    const comments = commentsByPost[key] || [];
    const comment = comments.find((c) => c.id === commentId);
    if (!comment) return;
    const currentlyLiked = comment.user_liked ?? false;
    const delta = currentlyLiked ? -1 : 1;

    setCommentsByPost((prev) => ({
      ...prev,
      [key]: (prev[key] || []).map((c) =>
        c.id === commentId
          ? {
              ...c,
              user_liked: !currentlyLiked,
              likes: Math.max(0, (c.likes ?? c.likes_comment ?? 0) + delta),
              likes_comment: Math.max(0, (c.likes ?? c.likes_comment ?? 0) + delta),
            }
          : c
      ),
    }));

    const method = currentlyLiked ? 'DELETE' : 'POST';
    const url =
      method === 'DELETE'
        ? `/api/community/comments/like?comment_id=${encodeURIComponent(commentId)}&user_id=${encodeURIComponent(uid)}`
        : '/api/community/comments/like';

    const res = await fetch(url, {
      method,
      headers: method === 'POST' ? { 'Content-Type': 'application/json' } : undefined,
      body: method === 'POST' ? JSON.stringify({ comment_id: commentId, user_id: uid }) : undefined,
    });

    const data = await res.json().catch(() => ({} as { likes?: number }));

    if (!res.ok && res.status !== 409) {
      setCommentsByPost((prev) => ({
        ...prev,
        [key]: (prev[key] || []).map((c) =>
          c.id === commentId
            ? {
                ...c,
                user_liked: currentlyLiked,
                likes: Math.max(0, (c.likes ?? 0) - delta),
                likes_comment: Math.max(0, (c.likes_comment ?? 0) - delta),
              }
            : c
        ),
      }));
      return;
    }

    const nextLiked =
      res.status === 409 && method === 'POST' ? true : method === 'POST' ? true : false;
    setCommentsByPost((prev) => ({
      ...prev,
      [key]: (prev[key] || []).map((c) =>
        c.id === commentId
          ? {
              ...c,
              user_liked: nextLiked,
              ...(typeof data.likes === 'number' ? { likes: data.likes, likes_comment: data.likes } : {}),
            }
          : c
      ),
    }));
  };

  const handleDeleteComment = async (postId: string, commentId: string) => {
    if (!(await requireLogin())) return;
    const { data: { session } } = await supabase.auth.getSession();
    const uid = session?.user?.id;
    if (!uid) return;
    if (
      !(await confirmDialog({
        title: 'Delete comment?',
        message: 'Delete this comment?',
      }))
    )
      return;

    const key = String(postId);
    const before = commentsByPost[key] || [];
    const after = removeCommentBranch(before, commentId);
    const removedLocal = before.length - after.length;
    const postRow = communityPosts.find((p) => postIdEquals(p.id, key));
    const countBefore = postRow?.community_comments?.[0]?.count || 0;

    setCommentsByPost((prev) => ({ ...prev, [key]: after }));
    setCommunityPosts((prev) =>
      prev.map((post) => {
        if (!postIdEquals(post.id, key)) return post;
        return { ...post, community_comments: [{ count: Math.max(0, countBefore - removedLocal) }] };
      })
    );

    const res = await fetch('/api/community/comment/delete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ comment_id: commentId, user_id: uid }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      toast.error(typeof data?.error === 'string' ? data.error : 'Could not delete comment');
      setCommentsByPost((prev) => ({ ...prev, [key]: before }));
      setCommunityPosts((prev) =>
        prev.map((post) => {
          if (!postIdEquals(post.id, key)) return post;
          return { ...post, community_comments: [{ count: countBefore }] };
        })
      );
      return;
    }
    const serverRemoved = typeof data.removed === 'number' ? data.removed : removedLocal;
    if (serverRemoved !== removedLocal) {
      const drift = serverRemoved - removedLocal;
      setCommunityPosts((prev) =>
        prev.map((post) => {
          if (!postIdEquals(post.id, key)) return post;
          const c = post.community_comments?.[0]?.count || 0;
          return { ...post, community_comments: [{ count: Math.max(0, c - drift) }] };
        })
      );
    }
  };

  const submitComment = async (postId: string) => {
    if (!(await requireLogin())) return;
    const { data: { session } } = await supabase.auth.getSession();
    const uid = session?.user?.id;
    if (!uid) return;
    const key = String(postId);
    const text = commentInputs[key]?.trim();
    if (!text) return;

    const tempId = `pending-${Date.now()}`;
    const optimistic: Comment = {
      id: tempId,
      post_id: key,
      user_id: uid,
      username: currentUser.username,
      author: currentUser.displayName || currentUser.username || 'User',
      body: text,
      text,
      created_at: new Date().toISOString(),
      likes: 0,
      likes_comment: 0,
      user_liked: false,
      avatar_url: currentUser.avatarUrl,
      parent_id: null,
    };

    setCommentInputs((prev) => ({ ...prev, [key]: '' }));
    setCommentsByPost((prev) => ({
      ...prev,
      [key]: [optimistic, ...(prev[key] || [])],
    }));
    setCommunityPosts((prev) =>
      prev.map((post) => {
        if (!postIdEquals(post.id, key)) return post;
        const currentCount = post.community_comments?.[0]?.count || 0;
        return { ...post, community_comments: [{ count: currentCount + 1 }] };
      })
    );

    const res = await fetch('/api/community/comments', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        post_id: key,
        text,
        user_id: uid,
        username: currentUser.username,
        author: currentUser.displayName || currentUser.username || 'User',
      }),
    });

    const data = await res.json();
    if (!res.ok) {
      toast.error(typeof data?.error === 'string' ? data.error : t(effectiveLang, 'Could not post comment.'));
      setCommentInputs((prev) => ({ ...prev, [key]: text }));
      setCommentsByPost((prev) => ({
        ...prev,
        [key]: (prev[key] || []).filter((c) => c.id !== tempId),
      }));
      setCommunityPosts((prev) =>
        prev.map((post) => {
          if (!postIdEquals(post.id, key)) return post;
          const currentCount = post.community_comments?.[0]?.count || 0;
          return { ...post, community_comments: [{ count: Math.max(0, currentCount - 1) }] };
        })
      );
      return;
    }
    const insertedComment = (data.comment || {}) as Comment;
    const normalizedInsertedAvatar =
      insertedComment.author_type === 'business'
        ? normalizeAvatarUrl(insertedComment.logo_url || insertedComment.avatar_url, [
            'business-uploads',
            'organizations',
            'organization-uploads',
            'avatars',
          ])
        : normalizeAvatarUrl(insertedComment.avatar_url || insertedComment.logo_url, [
            'avatars',
            'business-uploads',
            'organizations',
            'organization-uploads',
          ]);
    const commentForState: Comment = {
      ...insertedComment,
      avatar_url: normalizedInsertedAvatar || null,
    };
    const [hydratedInsertedComment] = await enrichCommentsWithAvatars([commentForState]);

    setCommentsByPost((prev) => ({
      ...prev,
      [key]: (prev[key] || []).map((c) => (c.id === tempId ? hydratedInsertedComment || commentForState : c)),
    }));
  };

  const submitCommentReply = useCallback(
    async (postId: string, parentCommentId: string, text: string) => {
      if (!(await requireLogin())) return;
      const {
        data: { session },
      } = await supabase.auth.getSession();
      const uid = session?.user?.id;
      if (!uid) return;
      const key = String(postId);
      const trimmed = text.trim();
      if (trimmed.length < 3) {
        toast.error(t(effectiveLang, 'Comment must be at least 3 characters.'));
        return;
      }

      const tempId = `pending-${Date.now()}`;
      const optimistic: Comment = {
        id: tempId,
        post_id: key,
        user_id: uid,
        username: currentUser.username,
        author: currentUser.displayName || currentUser.username || 'User',
        body: trimmed,
        text: trimmed,
        created_at: new Date().toISOString(),
        likes: 0,
        likes_comment: 0,
        user_liked: false,
        avatar_url: currentUser.avatarUrl,
        parent_id: parentCommentId,
      };

      setCommentsByPost((prev) => ({
        ...prev,
        [key]: [optimistic, ...(prev[key] || [])],
      }));
      setCommunityPosts((prev) =>
        prev.map((post) => {
          if (!postIdEquals(post.id, key)) return post;
          const currentCount = post.community_comments?.[0]?.count || 0;
          return { ...post, community_comments: [{ count: currentCount + 1 }] };
        })
      );

      const res = await fetch('/api/community/reply', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          post_id: key,
          parent_id: parentCommentId,
          text: trimmed,
          user_id: uid,
          username: currentUser.username,
          author: currentUser.displayName || currentUser.username || 'User',
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(typeof data?.error === 'string' ? data.error : 'Could not post reply.');
        setCommentsByPost((prev) => ({
          ...prev,
          [key]: (prev[key] || []).filter((c) => c.id !== tempId),
        }));
        setCommunityPosts((prev) =>
          prev.map((post) => {
            if (!postIdEquals(post.id, key)) return post;
            const currentCount = post.community_comments?.[0]?.count || 0;
            return { ...post, community_comments: [{ count: Math.max(0, currentCount - 1) }] };
          })
        );
        return;
      }
      const insertedComment = (data.comment || {}) as Comment;
      const normalizedInsertedAvatar =
        insertedComment.author_type === 'business'
          ? normalizeAvatarUrl(insertedComment.logo_url || insertedComment.avatar_url, [
              'business-uploads',
              'organizations',
              'organization-uploads',
              'avatars',
            ])
          : normalizeAvatarUrl(insertedComment.avatar_url || insertedComment.logo_url, [
              'avatars',
              'business-uploads',
              'organizations',
              'organization-uploads',
            ]);
      const commentForState: Comment = {
        ...insertedComment,
        avatar_url: normalizedInsertedAvatar || null,
        user_liked: false,
        likes: insertedComment.likes ?? 0,
        likes_comment: insertedComment.likes ?? 0,
      };
      const [hydratedInsertedComment] = await enrichCommentsWithAvatars([commentForState]);

      setCommentsByPost((prev) => ({
        ...prev,
        [key]: (prev[key] || []).map((c) => (c.id === tempId ? hydratedInsertedComment || commentForState : c)),
      }));
    },
    [requireLogin, currentUser, enrichCommentsWithAvatars, effectiveLang]
  );

  const requestDeletePost = async (postId: string) => {
    if (!(await requireLogin())) return;
    setDeleteConfirmPostId(String(postId));
  };

  const confirmDeletePost = async () => {
    if (!deleteConfirmPostId) return;
    const { data: { session } } = await supabase.auth.getSession();
    const uid = session?.user?.id;
    if (!uid) {
      setDeleteConfirmPostId(null);
      return;
    }
    const key = String(deleteConfirmPostId);
    setDeletingPost(key);
    try {
      const res = await fetch('/api/community/post/delete', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {}),
        },
        body: JSON.stringify({ post_id: key }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(typeof data?.error === 'string' ? data.error : 'Failed to delete post');

      if (recentPublishedPostRef.current && String(recentPublishedPostRef.current.id) === key) {
        recentPublishedPostRef.current = null;
      }

      setCommunityPosts((prev) => {
        const next = prev.filter((p) => !postIdEquals(p.id, key));
        writeFeedCache({
          postFeedLangKey: feedLangsCacheKey(postFeedLangsRef.current),
          homeFeedTab: homeFeedTabRef.current,
          communityPosts: next,
          businesses,
          organizations,
          marketplaceItems,
          feedBanners,
        });
        return next;
      });
      setDeleteConfirmPostId(null);
      toast.success(t(effectiveLang, 'Post deleted'));
    } catch (err) {
      console.error('Delete error:', err);
      toast.error(err instanceof Error ? err.message : 'Failed to delete post');
    } finally {
      setDeletingPost(null);
    }
  };

  const handleSharePost = async (postId: string) => {
    const url = `${window.location.origin}/community/post/${postId}`;
    const shareData = {
      title: 'Hanar Community',
      text: 'Check out this post on Hanar.',
      url,
    };

    if (navigator.share) {
      try {
        await navigator.share(shareData);
        return;
      } catch {
        // fall through to clipboard
      }
    }

    try {
      await navigator.clipboard.writeText(url);
      toast.success(t(effectiveLang, 'Link copied to clipboard'));
    } catch {
      window.prompt('Copy this link:', url);
    }
  };

  /** First banner is reserved for the hero slot above the feed; rest are inlined below. */
  const heroFeedBanner = useMemo(
    () => feedBanners.find((b) => !!b.image) ?? null,
    [feedBanners]
  );

  // Mixed feed: random order with some newest cards sprinkled in; sliders + ads layered after.
  const feedItems = useMemo<FeedItem[]>(() => {
    const mixDiscovery = homeFeedTab !== 'news';
    /** Preserve API post order (English-first or language-filtered ranking from the server). */
    const preservePostLanguageOrder = true;

    let ordered: FeedItem[] = [];

    if (preservePostLanguageOrder && mixDiscovery) {
      const miscDated: { item: FeedItem; date: number }[] = [];
      for (const organization of organizations) {
        miscDated.push({
          item: { type: 'organization', organization },
          date: new Date(organization.created_at || 0).getTime(),
        });
      }
      for (const bucket of marketplaceCategoryFeedBuckets) {
        if (!bucket.items.length) continue;
        miscDated.push({
          item: {
            type: 'marketplaceCategorySlider',
            categoryLabel: bucket.categoryLabel,
            items: bucket.items,
          },
          date: bucket.date,
        });
      }
      ordered =
        communityPosts.length > 0 || miscDated.length > 0
          ? mergePostsInApiOrderWithShuffledMisc(communityPosts, miscDated)
          : [];
    } else if (preservePostLanguageOrder && !mixDiscovery) {
      ordered = communityPosts.map((post) => ({ type: 'post' as const, post }));
    } else {
      const datedPool: { item: FeedItem; date: number }[] = [];
      for (const post of communityPosts) {
        const created = new Date(post.created_at || 0).getTime();
        datedPool.push({ item: { type: 'post', post }, date: created });
      }
      if (mixDiscovery) {
        for (const organization of organizations) {
          datedPool.push({ item: { type: 'organization', organization }, date: new Date(organization.created_at || 0).getTime() });
        }
        for (const bucket of marketplaceCategoryFeedBuckets) {
          if (!bucket.items.length) continue;
          datedPool.push({
            item: {
              type: 'marketplaceCategorySlider',
              categoryLabel: bucket.categoryLabel,
              items: bucket.items,
            },
            date: bucket.date,
          });
        }
      }
      ordered = datedPool.length > 0 ? shuffleHomeFeedWithFreshSprinkle(datedPool) : [];
    }

    if (!ordered.length && !loading && mixDiscovery) {
      for (const bucket of marketplaceCategoryFeedBuckets) {
        if (!bucket.items.length) continue;
        ordered.push({
          type: 'marketplaceCategorySlider',
          categoryLabel: bucket.categoryLabel,
          items: bucket.items,
        });
      }
    }

    // Group newly registered businesses into one slideshow instead of individual feed posts
    const hasRecentBizSlider = mixDiscovery && nearbyBusinesses.length > 0;
    if (hasRecentBizSlider && ordered.length > 3) {
      ordered.splice(Math.min(3, ordered.length), 0, { type: 'sliderRecentBusinesses' });
    } else if (hasRecentBizSlider) {
      ordered.push({ type: 'sliderRecentBusinesses' });
    }

    // Insert featured-business slider after initial post-heavy zone
    const hasBizSlider = mixDiscovery && featuredBusinesses.length > 0;
    if (hasBizSlider && ordered.length > 6) {
      ordered.splice(Math.min(6, ordered.length), 0, { type: 'sliderBusinesses' });
    } else if (hasBizSlider) {
      ordered.push({ type: 'sliderBusinesses' });
    }

    // Intersperse ad banners less frequently (hero slot uses first banner)
    const validBanners = feedBanners.filter((b) => !!b.image);
    const inlineBanners = validBanners.length > 1 ? validBanners.slice(1) : [];
    if (inlineBanners.length === 0) return ordered;

    let bannerIdx = 0;
    const result: FeedItem[] = [];
    for (let i = 0; i < ordered.length; i++) {
      if (i > 0 && i % 8 === 7 && bannerIdx < inlineBanners.length * 2) {
        result.push({ type: 'ad', banner: inlineBanners[bannerIdx % inlineBanners.length] });
        bannerIdx++;
      }
      result.push(ordered[i]);
    }
    return result;
  }, [
    communityPosts,
    featuredBusinesses.length,
    feedBanners,
    loading,
    nearbyBusinesses,
    nearbyMarketplaceItems,
    organizations,
    marketplaceCategoryFeedBuckets,
    homeFeedTab,
    postFeedLangs,
  ]);

  const relatedHashtags = useMemo(
    () => (activeHashtag ? getRelatedHashtags(activeHashtag, communityPosts, 10) : []),
    [activeHashtag, communityPosts]
  );

  const filteredFeedItems = useMemo(() => {
    const baseItems = activeHashtag
      ? feedItems.filter(
          (item) => item.type === 'post' && getPostHashtags(item.post).includes(activeHashtag)
        )
      : feedItems;

    const normalizedQuery = normalizeSearchText(feedSearchQuery);
    if (!normalizedQuery) return baseItems;
    const terms = normalizedQuery.split(' ').filter(Boolean);
    if (!terms.length) return baseItems;

    const matchesTerms = (text: string) => {
      const normalizedText = normalizeSearchText(text);
      if (!normalizedText) return false;
      if (normalizedText.includes(normalizedQuery)) return true;
      const tokens = normalizedText.split(' ').filter(Boolean);
      return terms.every((term) => tokens.some((token) => fuzzyTokenMatch(term, token)));
    };

    return baseItems.filter(
      (item) =>
        item.type === 'post' &&
        matchesTerms(
          `${item.post.title} ${item.post.body} ${item.post.author || ''} ${item.post.username || ''} ${getPostHashtags(item.post).join(' ')}`
        )
    );
  }, [feedItems, feedSearchQuery, activeHashtag]);

  useEffect(() => {
    const visiblePostIds = new Set(
      filteredFeedItems
        .slice(0, visibleCount)
        .filter((item): item is Extract<FeedItem, { type: 'post' }> => item.type === 'post')
        .map((item) => String(item.post.id))
    );

    const raf = window.requestAnimationFrame(() => {
      setExpandablePostText((prev) => {
        const next = new Set(prev);
        // Remove stale IDs that are no longer in view.
        for (const id of Array.from(next)) {
          if (!visiblePostIds.has(id)) next.delete(id);
        }
        for (const postId of Array.from(visiblePostIds)) {
          // Keep previous decision while expanded to avoid false negatives
          // (expanded text has no line clamp and won't overflow).
          if (expandedPostText.has(postId)) continue;
          const element = postTextRefs.current[postId];
          if (!element) continue;
          const isOverflowing = element.scrollHeight > element.clientHeight + 1;
          if (isOverflowing) next.add(postId);
          else next.delete(postId);
        }
        return next;
      });
    });

    return () => window.cancelAnimationFrame(raf);
  }, [filteredFeedItems, visibleCount, expandedPostText]);

  useEffect(() => {
    setVisibleCount(12);
  }, [feedSearchQuery]);

  const updateHomeFeedFilterPanelPos = useCallback(() => {
    const btn = homeFeedFilterButtonRef.current;
    if (!btn) return;
    const rect = btn.getBoundingClientRect();
    setHomeFeedFilterPanelPos({
      top: rect.bottom + 8,
      right: Math.max(12, window.innerWidth - rect.right),
    });
  }, []);

  useEffect(() => {
    if (!homeFeedFilterOpen) {
      setHomeFeedFilterPanelPos(null);
      return;
    }
    updateHomeFeedFilterPanelPos();
    window.addEventListener('resize', updateHomeFeedFilterPanelPos);
    window.addEventListener('scroll', updateHomeFeedFilterPanelPos, { passive: true });
    window.visualViewport?.addEventListener('resize', updateHomeFeedFilterPanelPos);
    window.visualViewport?.addEventListener('scroll', updateHomeFeedFilterPanelPos);
    return () => {
      window.removeEventListener('resize', updateHomeFeedFilterPanelPos);
      window.removeEventListener('scroll', updateHomeFeedFilterPanelPos);
      window.visualViewport?.removeEventListener('resize', updateHomeFeedFilterPanelPos);
      window.visualViewport?.removeEventListener('scroll', updateHomeFeedFilterPanelPos);
    };
  }, [homeFeedFilterOpen, updateHomeFeedFilterPanelPos]);

  /** Keep feed from scrolling behind the filter sheet in mobile WebViews. */
  useEffect(() => {
    if (!homeFeedFilterOpen || typeof document === 'undefined') return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [homeFeedFilterOpen]);

  useEffect(() => {
    const target = bottomRef.current;
    if (!target) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0].isIntersecting) {
          setVisibleCount((prev) => prev + 12);
        }
      },
      { threshold: 0.1 }
    );
    observer.observe(target);
    return () => observer.disconnect();
  }, [filteredFeedItems.length, visibleCount]);

  const handlePullRefresh = useCallback(async () => {
    await refreshFeed();
  }, [refreshFeed]);

  const homeFeedLangSummary = useMemo(() => {
    if (postFeedLangs.length === 0) return t(effectiveLang, 'All languages');
    const labels = postFeedLangs.map((code) => {
      const entry = supportedLanguages.find((l) => l.code === code);
      return entry ? `${entry.emoji ? `${entry.emoji} ` : ''}${getNativeLanguageName(code, entry.name)}` : code;
    });
    if (labels.join(', ').length <= 44) return labels.join(', ');
    return `${labels.slice(0, 2).join(', ')} +${postFeedLangs.length - 2}`;
  }, [postFeedLangs, effectiveLang]);

  const homeFeedFiltersActive = postFeedLangs.length > 0;

  return (
    <>
    <PullToRefresh onRefresh={handlePullRefresh}>
    <div className="min-h-screen bg-slate-100 dark:bg-gray-900">
      <div className="mx-auto w-full max-w-5xl pb-6 pt-0 sm:px-6 lg:px-8">
        {heroFeedBanner && (
          <div>
            <AdCardWithTrack banner={heroFeedBanner} />
          </div>
        )}

        <div id="home-feed-tabs" className="relative scroll-mt-24 bg-white dark:bg-gray-800" data-no-pull-refresh="true">
          <div className="flex items-center gap-2 px-3 py-3 sm:gap-3 sm:px-4">
            <button
              type="button"
              onClick={() => void openComposer()}
              aria-label={t(effectiveLang, 'Ask the community...')}
              title={t(effectiveLang, 'Ask the community...')}
              aria-haspopup="dialog"
              className="inline-flex h-10 shrink-0 items-center gap-2 rounded-full bg-pink-600 pl-2.5 pr-4 text-sm font-semibold text-white shadow-[0_4px_12px_rgba(219,39,119,0.35)] transition-all duration-150 hover:bg-pink-700 hover:shadow-[0_6px_16px_rgba(219,39,119,0.45)] active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pink-300 focus-visible:ring-offset-2 dark:bg-pink-500 dark:hover:bg-pink-600 dark:ring-offset-gray-800"
            >
              <svg
                viewBox="0 0 24 24"
                className="h-5 w-5 shrink-0 fill-current"
                aria-hidden
              >
                <path d="M23 3c-6.62-.1-10.38 2.421-13.05 6.03C7.29 12.61 6 17.331 6 22h2c0-1.007.07-2.012.19-3H12c4.1 0 7.48-3.082 7.94-7.054C22.79 10.147 23.17 6.359 23 3zm-7 8h-1.5v2H16c.63-.016 1.2-.08 1.72-.188C16.95 15.24 14.68 17 12 17H8.55c.57-2.512 1.57-4.851 3-6.78 2.16-2.912 5.29-4.911 9.45-5.187C20.95 8.079 19.9 11 16 11zM4 9V6H1V4h3V1h2v3h3v2H6v3H4z" />
              </svg>
              <span className="truncate">{t(effectiveLang, 'Ask the community...')}</span>
            </button>
            <button
              ref={homeFeedFilterButtonRef}
              type="button"
              onClick={() => {
                setHomeFeedFilterOpen((open) => {
                  const next = !open;
                  if (next) {
                    requestAnimationFrame(() => updateHomeFeedFilterPanelPos());
                  }
                  return next;
                });
              }}
              className={`relative ml-auto inline-flex h-10 max-w-[10.5rem] shrink-0 items-center gap-1.5 rounded-xl px-2.5 transition sm:max-w-[15rem] sm:px-3 ${
                homeFeedFilterOpen || homeFeedFiltersActive
                  ? 'bg-pink-100 text-pink-700 dark:bg-pink-900/40 dark:text-pink-300'
                  : 'bg-slate-100 text-slate-700 hover:bg-pink-50 dark:bg-gray-700 dark:text-gray-300 dark:hover:bg-pink-900/25'
              }`}
              aria-label={`${t(effectiveLang, 'Languages')}: ${homeFeedLangSummary}`}
              title={homeFeedLangSummary}
              aria-expanded={homeFeedFilterOpen}
              aria-controls="home-feed-filter-panel"
            >
              <Languages className="h-4 w-4 shrink-0" strokeWidth={2} aria-hidden />
              <span className="truncate text-xs font-semibold sm:text-sm">{homeFeedLangSummary}</span>
            </button>
          </div>
        </div>

        {feedSearchQuery.trim() && (
          <div className="border-b border-slate-200 bg-white px-4 py-3 dark:border-gray-700 dark:bg-gray-800">
            <div className="flex items-center justify-between gap-3">
              <div className="flex min-w-0 items-center gap-2.5">
                <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-slate-100 text-slate-600 dark:bg-gray-700 dark:text-gray-300">
                  <Search className="h-4 w-4" strokeWidth={2} aria-hidden />
                </span>
                <div className="min-w-0">
                  <h2 className="truncate text-base font-bold text-slate-900 dark:text-gray-100">
                    {t(effectiveLang, 'Results for')} &ldquo;{feedSearchQuery.trim()}&rdquo;
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-gray-400">
                    {filteredFeedItems.length}{' '}
                    {filteredFeedItems.length === 1
                      ? t(effectiveLang, 'post')
                      : t(effectiveLang, 'posts')}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={clearFeedSearch}
                className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-3 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-200 dark:bg-gray-700 dark:text-gray-200 dark:hover:bg-gray-600"
              >
                <X className="h-3.5 w-3.5" aria-hidden />
                {t(effectiveLang, 'Clear')}
              </button>
            </div>
          </div>
        )}

        {homeFeedFilterOpen && homeFeedFilterPanelPos && typeof document !== 'undefined'
          ? createPortal(
              <>
                <button
                  type="button"
                  className="fixed inset-0 z-[9998] bg-black/25 [-webkit-tap-highlight-color:transparent]"
                  aria-label={t(effectiveLang, 'Close')}
                  data-no-pull-refresh="true"
                  onClick={() => setHomeFeedFilterOpen(false)}
                />
                <div
                  ref={homeFeedFilterPanelRef}
                  id="home-feed-filter-panel"
                  role="dialog"
                  aria-modal="true"
                  aria-label={t(effectiveLang, 'Languages')}
                  data-no-pull-refresh="true"
                  style={{
                    position: 'fixed',
                    top: homeFeedFilterPanelPos.top,
                    right: homeFeedFilterPanelPos.right,
                    maxHeight: `min(28rem, calc(100dvh - ${homeFeedFilterPanelPos.top}px - max(12px, env(safe-area-inset-bottom, 0px))))`,
                  }}
                  className="z-[9999] flex w-[min(20rem,calc(100vw-1.5rem))] flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl dark:border-gray-600 dark:bg-gray-800"
                  onClick={(e) => e.stopPropagation()}
                >
                  <div className="flex items-center justify-between border-b border-slate-200 px-3 py-2 dark:border-gray-700">
                    <p className="text-sm font-semibold text-slate-800 dark:text-slate-100">{t(effectiveLang, 'Languages')}</p>
                    <button
                      type="button"
                      onClick={() => setHomeFeedFilterOpen(false)}
                      className="rounded-full p-2 text-slate-500 transition hover:bg-slate-100 hover:text-slate-800 dark:hover:bg-gray-700 dark:hover:text-slate-200"
                      aria-label={t(effectiveLang, 'Close')}
                    >
                      <X className="h-4 w-4" aria-hidden />
                    </button>
                  </div>
                  <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-3 [-webkit-overflow-scrolling:touch]">
                    <p className="mb-2 text-xs text-slate-500 dark:text-slate-400">{homeFeedLangSummary}</p>
                    <div className="space-y-0.5">
                      <label className="flex min-h-11 cursor-pointer items-center gap-3 rounded-lg px-2 py-2 hover:bg-slate-50 active:bg-slate-100 dark:hover:bg-gray-700 dark:active:bg-gray-600">
                        <input
                          type="checkbox"
                          checked={postFeedLangs.length === 0}
                          onChange={() => setPostFeedLangs([])}
                          className="h-4 w-4 shrink-0 rounded border-slate-300"
                        />
                        <span className="text-sm">🌐 {t(effectiveLang, 'All languages')}</span>
                      </label>
                      <div className="my-1 border-t border-slate-100 dark:border-gray-700" />
                      {supportedLanguages
                        .filter((l) => l.code !== 'auto')
                        .map((l) => (
                          <label
                            key={l.code}
                            className="flex min-h-11 cursor-pointer items-center gap-3 rounded-lg px-2 py-2 hover:bg-slate-50 active:bg-slate-100 dark:hover:bg-gray-700 dark:active:bg-gray-600"
                          >
                            <input
                              type="checkbox"
                              checked={postFeedLangs.includes(l.code)}
                              onChange={() =>
                                setPostFeedLangs((prev) => {
                                  const s = new Set(prev);
                                  if (s.has(l.code)) s.delete(l.code);
                                  else s.add(l.code);
                                  return [...s];
                                })
                              }
                              className="h-4 w-4 shrink-0 rounded border-slate-300"
                            />
                            <span className="text-sm">
                              {l.emoji} {getNativeLanguageName(l.code, l.name)}
                            </span>
                          </label>
                        ))}
                    </div>
                  </div>
                </div>
              </>,
              document.body,
            )
          : null}

        <div className={HOME_FEED_BETWEEN_ROW} aria-hidden />
        <div className="bg-white px-3 py-2.5 shadow-sm dark:bg-gray-800 sm:px-4">
          <form
            role="search"
            aria-label={t(effectiveLang, 'Search community posts')}
            onSubmit={(e) => {
              e.preventDefault();
              if (document.activeElement instanceof HTMLElement) {
                document.activeElement.blur();
              }
            }}
            className="relative flex items-center"
          >
            <Search
              className="pointer-events-none absolute left-3.5 h-4 w-4 shrink-0 text-slate-400 dark:text-gray-400"
              strokeWidth={2.2}
              aria-hidden
            />
            <input
              type="search"
              value={feedSearchQuery}
              onChange={(e) => handleFeedSearchChange(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape' && feedSearchQuery) {
                  e.preventDefault();
                  clearFeedSearch();
                }
              }}
              placeholder={t(effectiveLang, 'Search community posts, tags, keywords...')}
              aria-label={t(effectiveLang, 'Search community posts, tags, keywords...')}
              enterKeyHint="search"
              autoComplete="off"
              className="h-10 w-full rounded-full border border-slate-200 bg-slate-50 pl-10 pr-10 text-[15px] text-slate-900 placeholder:text-slate-400 transition-colors focus:border-sky-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-sky-100 dark:border-gray-700 dark:bg-gray-900/70 dark:text-gray-100 dark:placeholder:text-gray-400 dark:focus:border-sky-500 dark:focus:bg-gray-900 dark:focus:ring-sky-900/40 [&::-webkit-search-cancel-button]:hidden"
            />
            {feedSearchQuery.length > 0 && (
              <button
                type="button"
                onClick={clearFeedSearch}
                className="absolute right-2 inline-flex h-7 w-7 items-center justify-center rounded-full text-slate-400 transition hover:bg-slate-200/80 hover:text-slate-700 dark:text-gray-400 dark:hover:bg-gray-700 dark:hover:text-gray-200"
                aria-label={t(effectiveLang, 'Clear search')}
              >
                <X className="h-4 w-4" aria-hidden />
              </button>
            )}
          </form>
          <input
            ref={homeMediaInputRef}
            type="file"
            accept="image/*,video/*,.heic,.heif,.mov"
            className="pointer-events-none absolute h-px w-px overflow-hidden opacity-0"
            tabIndex={-1}
            aria-hidden
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (!file) return;
              setComposerMediaRequest({ id: Date.now(), file });
              showComposerSmooth();
            }}
          />
        </div>

        {composerMounted && typeof document !== 'undefined'
          ? createPortal(
              <div
                style={
                  composerViewport
                    ? {
                        top: `${composerViewport.top}px`,
                        height: `${composerViewport.height}px`,
                        bottom: 'auto',
                      }
                    : undefined
                }
                className={`fixed inset-x-0 top-0 z-[10000] flex items-end justify-center px-0 pt-[max(0.5rem,env(safe-area-inset-top,0px))] transition-opacity duration-250 ease-out sm:inset-0 sm:items-center sm:p-4 ${
                  composerViewport ? '' : 'h-[100dvh]'
                } ${
                  composerExpanded ? 'opacity-100' : 'pointer-events-none opacity-0'
                }`}
                role="dialog"
                aria-modal="true"
                aria-labelledby="home-compose-post-title"
                aria-hidden={!composerExpanded}
                data-no-pull-refresh="true"
              >
                <button
                  type="button"
                  tabIndex={-1}
                  aria-label={t(effectiveLang, 'Close composer')}
                  className="absolute inset-0 cursor-default bg-slate-900/50 [-webkit-tap-highlight-color:transparent]"
                  onClick={() => setComposerExpanded(false)}
                />
                <div
                  className={`relative flex max-h-full w-full flex-col overflow-hidden rounded-t-2xl bg-white shadow-2xl transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] dark:bg-gray-800 sm:max-h-[calc(100dvh-2rem)] sm:max-w-lg sm:rounded-2xl ${
                    composerExpanded ? 'translate-y-0 sm:scale-100' : 'translate-y-10 sm:translate-y-4 sm:scale-95'
                  }`}
                >
                  <div className="relative flex shrink-0 items-center justify-center border-b border-slate-200/80 px-12 py-3.5 dark:border-gray-700">
                    <h2 id="home-compose-post-title" className="text-[17px] font-bold text-slate-900 dark:text-gray-100">
                      {t(effectiveLang, 'Create post')}
                    </h2>
                    <button
                      type="button"
                      onClick={() => setComposerExpanded(false)}
                      className="absolute right-3 inline-flex h-9 w-9 items-center justify-center rounded-full bg-slate-100 text-slate-600 transition hover:bg-slate-200 hover:text-slate-900 active:scale-95 dark:bg-gray-700 dark:text-gray-300 dark:hover:bg-gray-600"
                      aria-label={t(effectiveLang, 'Close composer')}
                    >
                      <X className="h-5 w-5" />
                    </button>
                  </div>
                  <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
                    <Suspense
                      fallback={
                        <div className="flex justify-center py-12 text-base text-slate-500 dark:text-gray-400">
                          {t(effectiveLang, 'Loading...')}
                        </div>
                      }
                    >
                      <CreateCommunityPostClient
                        embed="inline"
                        open={composerExpanded}
                        avatarUrl={currentUser.avatarUrl}
                        initialUser={
                          currentUser.id
                            ? {
                                id: currentUser.id,
                                username: currentUser.username,
                                displayName: currentUser.displayName,
                              }
                            : null
                        }
                        mediaRequest={composerMediaRequest}
                        tagsRequest={composerTagsRequest}
                        onCloseRequest={() => setComposerExpanded(false)}
                        onPublished={handlePostPublished}
                      />
                    </Suspense>
                  </div>
                </div>
              </div>,
              document.body,
            )
          : null}

        <AppDialogView
          open={Boolean(deleteConfirmPostId)}
          tone="danger"
          title={t(effectiveLang, 'Delete post?')}
          message={t(effectiveLang, 'Are you sure you want to delete this post? This cannot be undone.')}
          confirmLabel={t(effectiveLang, 'Delete')}
          busy={Boolean(deletingPost)}
          busyLabel={t(effectiveLang, 'Deleting...')}
          onConfirm={() => void confirmDeletePost()}
          onCancel={() => setDeleteConfirmPostId(null)}
        />

        {/* New content banner */}
        {hasNewContent && !refreshing && (
          <div className="border-b border-black dark:border-gray-500">
            <button
              type="button"
              onClick={refreshFeed}
              className="w-full rounded-xl border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-900/30 px-4 py-3 text-base font-semibold text-rose-700 dark:text-rose-300 hover:bg-rose-100 dark:hover:bg-rose-900/50 transition-colors shadow-sm flex items-center justify-center gap-2"
            >
              <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M5 10l7-7m0 0l7 7m-7-7v18" />
              </svg>
              {t(effectiveLang, 'New posts available — tap to refresh')}
            </button>
          </div>
        )}

        {activeHashtag && (
          <div className="border-b border-slate-200 bg-white px-4 py-3 dark:border-gray-700 dark:bg-gray-800">
            <div className="flex items-center justify-between gap-3">
              <div className="flex min-w-0 items-center gap-2.5">
                <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-gradient-to-tr from-sky-500 to-indigo-500 text-base font-bold text-white">
                  #
                </span>
                <div className="min-w-0">
                  <h2 className="truncate text-base font-bold text-slate-900 dark:text-gray-100">
                    #{activeHashtag}
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-gray-400">
                    {filteredFeedItems.length}{' '}
                    {filteredFeedItems.length === 1
                      ? t(effectiveLang, 'post')
                      : t(effectiveLang, 'posts')}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => selectHashtag(null)}
                className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-3 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-200 dark:bg-gray-700 dark:text-gray-200 dark:hover:bg-gray-600"
              >
                <X className="h-3.5 w-3.5" aria-hidden />
                {t(effectiveLang, 'Clear')}
              </button>
            </div>
            {relatedHashtags.length > 0 && (
              <div className="mt-2.5 flex items-center gap-1.5 overflow-x-auto pb-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                <span className="shrink-0 text-xs font-medium text-slate-500 dark:text-gray-400">
                  {t(effectiveLang, 'Related')}:
                </span>
                {relatedHashtags.map((tag) => (
                  <button
                    key={tag}
                    type="button"
                    onClick={() => selectHashtag(tag)}
                    className="shrink-0 rounded-full bg-sky-50 px-2.5 py-1 text-xs font-semibold text-sky-700 transition hover:bg-sky-100 dark:bg-sky-900/40 dark:text-sky-300 dark:hover:bg-sky-900/60"
                  >
                    #{tag}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {loading && (
          <div className="mt-2 sm:mt-3">
            {[1, 2, 3, 4].map((i, sIdx) => (
              <Fragment key={i}>
                {sIdx > 0 && <div className={HOME_FEED_BETWEEN_ROW} aria-hidden />}
                <div className="rounded-none border-0 bg-white p-4 shadow-sm ring-0 space-y-3.5 dark:bg-gray-800 sm:p-5">
                <div className="flex items-center gap-3">
                  <div className="skeleton h-10 w-10 shrink-0 !rounded-full" />
                  <div className="flex-1 space-y-1.5">
                    <div className="skeleton h-3 w-28 rounded-none" />
                    <div className="skeleton h-2.5 w-16 rounded-none" />
                  </div>
                </div>
                <div className="skeleton h-3.5 w-3/4 rounded-none" />
                <div className="skeleton h-3 w-full rounded-none" />
                <div className="skeleton h-3 w-5/6 rounded-none" />
                {i % 2 === 0 && <div className="skeleton aspect-square w-full rounded-none" />}
                <div className="flex gap-6 pt-1">
                  <div className="skeleton h-3 w-12 rounded-none" />
                  <div className="skeleton h-3 w-16 rounded-none" />
                  <div className="skeleton h-3 w-10 rounded-none" />
                </div>
                </div>
              </Fragment>
            ))}
          </div>
        )}

        {!loading && filteredFeedItems.length > 0 && (
          <div className="mt-2 sm:mt-3">
        {filteredFeedItems.slice(0, visibleCount).map((item, index) => {
          if (item.type === 'post') {
            const pid = String(item.post.id);
            const dateLabel = formatRelativeTime(item.post.created_at, effectiveLang);
            const liked = likedPosts.has(pid);
            const commentCount = item.post.community_comments?.[0]?.count || 0;
            const isCommentsOpen = commentsOpen.has(pid);
            const comments = commentsByPost[pid] || [];
            const postText = String(item.post.body || item.post.title || '');
            const isExpanded = expandedPostText.has(pid);
            const shouldShowExpand = expandablePostText.has(pid);
            return (
              <Fragment key={`post-${pid}-${index}`}>
                {index > 0 && <div className={HOME_FEED_BETWEEN_ROW} aria-hidden />}
                <article className={HOME_FEED_CARD}>
                <div className="flex min-w-0 items-center gap-3">
                  <Avatar
                    src={item.post.logo_url || item.post.profile_pic_url}
                    alt=""
                    className={`h-10 w-10 shrink-0 object-cover ${
                      item.post.author_type === 'organization' || item.post.author_type === 'business'
                        ? 'rounded-lg'
                        : 'rounded-full'
                    }`}
                  />
                  <div className="min-w-0 leading-tight">
                    {item.post.author_type === 'organization' && item.post.username ? (
                      <Link href={`/organization/${item.post.username}`} className="block truncate text-[15px] font-semibold text-slate-900 hover:underline dark:text-gray-100">
                        {item.post.author || 'Organization'}
                      </Link>
                    ) : item.post.author_type === 'business' && item.post.username ? (
                      <Link href={`/business/${item.post.username}`} className="block truncate text-[15px] font-semibold text-slate-900 hover:underline dark:text-gray-100">
                        {item.post.author || 'Business'}
                      </Link>
                    ) : item.post.username ? (
                      <Link href={`/profile/${item.post.username}`} className="block truncate text-[15px] font-semibold text-slate-900 hover:underline dark:text-gray-100">
                        {item.post.author || 'User'}
                      </Link>
                    ) : (
                      <span className="block truncate text-[15px] font-semibold text-slate-900 dark:text-gray-100">{item.post.author || 'Community'}</span>
                    )}
                    <time
                      dateTime={item.post.created_at}
                      title={new Date(item.post.created_at).toLocaleString()}
                      className="mt-0.5 block text-xs text-slate-500 dark:text-gray-400"
                    >
                      {dateLabel}
                    </time>
                  </div>
                </div>
                <Link href={`/community/post/${pid}`} data-no-translate>
                  <p
                    ref={(node) => {
                      postTextRefs.current[pid] = node;
                    }}
                    className={`mt-3 whitespace-pre-wrap text-base leading-7 text-slate-800 dark:text-gray-100 ${isExpanded ? '' : 'line-clamp-3'}`}
                  >
                    {postText}
                  </p>
                </Link>
                {shouldShowExpand ? (
                  <button
                    type="button"
                    onClick={() => toggleExpandedPostText(pid)}
                    className="mt-1 text-sm font-semibold text-indigo-600 hover:underline dark:text-indigo-300"
                  >
                    {isExpanded ? t(effectiveLang, 'See less') : t(effectiveLang, 'See more')}
                  </button>
                ) : null}
                {item.post.video ? (
                  <div className="mt-3 w-[calc(100%+2.5rem)] max-w-none -mx-5">
                    <FeedVideoPlayer
                      src={item.post.video}
                      fullscreenActions={
                        <PostActionsBar
                          liked={liked}
                          likesCount={coerceLikeCount(item.post.likes_post)}
                          commentCount={commentCount}
                          canLike={!!currentUser.id}
                          onLike={() => handleLikePost(pid)}
                          onComment={() => openVideoCommentsSheet(pid)}
                          onShare={() => handleSharePost(pid)}
                          postId={pid}
                          postTitle={item.post.title}
                          className="mt-0 justify-center"
                          tone="darkVideo"
                        />
                      }
                    />
                  </div>
                ) : item.post.image ? (
                  <Link href={`/community/post/${pid}`} className="relative mt-3 block w-[calc(100%+2.5rem)] max-w-none -mx-5 overflow-hidden">
                    <img
                      src={item.post.image}
                      alt={item.post.title}
                      loading="lazy"
                      decoding="async"
                      className="mx-auto block h-auto max-h-[85vh] w-auto max-w-full object-contain"
                    />
                  </Link>
                ) : null}
                {(() => {
                  const postHashtags = getPostHashtags(item.post);
                  if (postHashtags.length === 0) return null;
                  return (
                    <div className="mt-2.5 flex flex-wrap items-center gap-x-2 gap-y-1">
                      {postHashtags.map((tag) => (
                        <button
                          key={tag}
                          type="button"
                          onClick={() => selectHashtag(tag)}
                          className={`text-sm font-medium transition hover:underline ${
                            activeHashtag === tag
                              ? 'text-indigo-600 dark:text-indigo-300'
                              : 'text-sky-600 hover:text-sky-700 dark:text-sky-400 dark:hover:text-sky-300'
                          }`}
                        >
                          #{tag}
                        </button>
                      ))}
                    </div>
                  );
                })()}
                <PostActionsBar
                  liked={liked}
                  likesCount={coerceLikeCount(item.post.likes_post)}
                  commentCount={commentCount}
                  canLike={!!currentUser.id}
                  onLike={() => handleLikePost(pid)}
                  onComment={() => toggleComments(pid)}
                  onShare={() => handleSharePost(pid)}
                  postId={pid}
                  postTitle={item.post.title}
                />
                {currentUser.id && item.post.user_id === currentUser.id && (
                  <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-slate-100 dark:border-gray-600 pt-3 text-base">
                    <button
                      onClick={() => void requestDeletePost(pid)}
                      disabled={deletingPost === pid}
                      className="flex items-center gap-1.5 rounded-full bg-red-100 dark:bg-red-900/40 px-3 py-1.5 text-sm font-semibold text-red-600 dark:text-red-300 transition hover:bg-red-200 dark:hover:bg-red-900/60 disabled:opacity-50"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      {t(effectiveLang, 'Delete')}
                    </button>
                  </div>
                )}

                {isCommentsOpen && (
                  <div className="mt-4 border-t border-slate-100 dark:border-gray-600 pt-4">
                    {commentLoading[pid] ? (
                      <p className="text-sm text-slate-500 dark:text-gray-400">{t(effectiveLang, 'Loading comments...')}</p>
                    ) : (
                      <div className="space-y-3">
                        {comments.length === 0 && (
                          <p className="text-sm text-slate-500 dark:text-gray-400">{t(effectiveLang, 'Be the first to comment.')}</p>
                        )}
                        {groupCommentsByRoot(comments).map(({ root, replies }) => (
                          <div key={root.id} className="space-y-2">
                            <div className="flex gap-2 rounded-none bg-slate-100 px-3 py-2 text-base dark:bg-gray-700/80">
                              <div className="h-8 w-8 shrink-0 overflow-hidden rounded-full">
                                <Avatar src={root.avatar_url || null} alt="" className="h-full w-full rounded-full object-cover" />
                              </div>
                              <div className="min-w-0 flex-1">
                                <p className="text-sm font-semibold text-slate-700 dark:text-gray-200">
                                  {root.author || root.username || 'User'}
                                </p>
                                <div data-no-translate>
                                  <p className="text-base leading-7 text-slate-600 dark:text-gray-300">{root.body ?? root.text}</p>
                                </div>
                                <div className="mt-1 flex w-full items-center gap-2">
                                  <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
                                    {currentUser.id ? (
                                      <button
                                        type="button"
                                        onClick={() => handleCommentLike(pid, root.id)}
                                        aria-label={root.user_liked ? t(effectiveLang, 'Unlike comment') : t(effectiveLang, 'Like comment')}
                                        aria-pressed={!!root.user_liked}
                                        className={`inline-flex items-center gap-1 text-sm font-medium transition ${
                                          root.user_liked ? 'text-rose-600 dark:text-rose-400' : 'text-slate-400 dark:text-gray-500 hover:text-rose-500 dark:hover:text-rose-400'
                                        }`}
                                      >
                                        <ThumbsUp className="h-3.5 w-3.5 shrink-0" strokeWidth={2} aria-hidden />
                                        <span className="tabular-nums text-slate-500 dark:text-gray-400">
                                          {root.likes ?? root.likes_comment ?? 0}
                                        </span>
                                      </button>
                                    ) : (
                                      <span className="inline-flex items-center gap-1 text-sm text-slate-400 dark:text-gray-500">
                                        <ThumbsUp className="h-3.5 w-3.5 shrink-0 opacity-70" strokeWidth={2} aria-hidden />
                                        <span className="tabular-nums">{root.likes ?? root.likes_comment ?? 0}</span>
                                      </span>
                                    )}
                                  </div>
                                  {currentUser.id && root.user_id === currentUser.id && (
                                    <button
                                      type="button"
                                      onClick={() => void handleDeleteComment(pid, root.id)}
                                      aria-label={t(effectiveLang, 'Delete comment')}
                                      className="inline-flex shrink-0 items-center justify-center rounded-full bg-red-100 p-2 text-red-600 transition hover:bg-red-200 dark:bg-red-950/70 dark:text-red-400 dark:hover:bg-red-900/85"
                                    >
                                      <Trash2 className="h-4 w-4 shrink-0" strokeWidth={2.25} aria-hidden />
                                    </button>
                                  )}
                                </div>
                              </div>
                            </div>
                            {replies.map(({ comment: reply, depth }) => (
                              <div
                                key={reply.id}
                                style={{ marginLeft: Math.max(0, depth - 1) * 10 }}
                                className="flex gap-2 border-l-2 border-sky-200/80 py-1 pl-3 text-sm dark:border-sky-500/40"
                              >
                                <div className="h-7 w-7 shrink-0 overflow-hidden rounded-full">
                                  <Avatar src={reply.avatar_url || null} alt="" className="h-full w-full rounded-full object-cover" />
                                </div>
                                <div className="min-w-0 flex-1 rounded-none bg-slate-100/90 px-2 py-1.5 dark:bg-gray-700/60">
                                  <p className="text-xs font-semibold text-slate-700 dark:text-gray-200">
                                    {reply.author || reply.username || 'User'}
                                  </p>
                                  <div data-no-translate>
                                    <p className="text-sm leading-6 text-slate-600 dark:text-gray-300">{reply.body ?? reply.text}</p>
                                  </div>
                                  <div className="mt-0.5 flex w-full items-center gap-2">
                                    <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
                                      {currentUser.id ? (
                                        <button
                                          type="button"
                                          onClick={() => handleCommentLike(pid, reply.id)}
                                          aria-label={reply.user_liked ? t(effectiveLang, 'Unlike comment') : t(effectiveLang, 'Like comment')}
                                          aria-pressed={!!reply.user_liked}
                                          className={`inline-flex items-center gap-1 text-xs font-medium transition ${
                                            reply.user_liked ? 'text-rose-600 dark:text-rose-400' : 'text-slate-400 dark:text-gray-500 hover:text-rose-500 dark:hover:text-rose-400'
                                          }`}
                                        >
                                          <ThumbsUp className="h-3 w-3 shrink-0" strokeWidth={2} aria-hidden />
                                          <span className="tabular-nums text-slate-500 dark:text-gray-400">
                                            {reply.likes ?? reply.likes_comment ?? 0}
                                          </span>
                                        </button>
                                      ) : (
                                        <span className="inline-flex items-center gap-1 text-xs text-slate-400 dark:text-gray-500">
                                          <ThumbsUp className="h-3 w-3 shrink-0 opacity-70" strokeWidth={2} aria-hidden />
                                          <span className="tabular-nums">{reply.likes ?? reply.likes_comment ?? 0}</span>
                                        </span>
                                      )}
                                    </div>
                                    {currentUser.id && reply.user_id === currentUser.id && (
                                      <button
                                        type="button"
                                        onClick={() => void handleDeleteComment(pid, reply.id)}
                                        aria-label={t(effectiveLang, 'Delete comment')}
                                        className="inline-flex shrink-0 items-center justify-center rounded-full bg-red-100 p-1.5 text-red-600 transition hover:bg-red-200 dark:bg-red-950/70 dark:text-red-400 dark:hover:bg-red-900/85"
                                      >
                                        <Trash2 className="h-3.5 w-3.5 shrink-0" strokeWidth={2.25} aria-hidden />
                                      </button>
                                    )}
                                  </div>
                                </div>
                              </div>
                            ))}
                          </div>
                        ))}
                      </div>
                    )}
                    <div className="mt-3 flex items-center gap-2 border-t border-slate-100 dark:border-gray-600 pt-3">
                      <input
                        value={commentInputs[pid] || ''}
                        onChange={(e) =>
                          setCommentInputs((prev) => ({ ...prev, [pid]: e.target.value }))
                        }
                        onFocus={() => {
                          void (async () => {
                            if (!currentUser.id) await requireLogin();
                          })();
                        }}
                        placeholder={currentUser.id ? t(effectiveLang, 'Write a comment...') : t(effectiveLang, 'Log in to write a comment')}
                        disabled={!currentUser.id}
                        className="flex-1 rounded-full border border-sky-300 px-4 py-2 text-base focus:border-sky-400 focus:outline-none focus:ring-2 focus:ring-sky-200/90 disabled:cursor-not-allowed disabled:opacity-60 dark:border-sky-400 dark:bg-gray-700 dark:text-gray-100 dark:focus:border-sky-300 dark:focus:ring-sky-400/45 dark:placeholder-gray-400"
                      />
                      <button
                        type="button"
                        onClick={() => submitComment(pid)}
                        disabled={!currentUser.id || !commentInputs[pid]?.trim()}
                        aria-label={t(effectiveLang, 'Post comment')}
                        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-sky-500 text-white shadow-sm transition hover:bg-sky-600 disabled:cursor-not-allowed disabled:bg-sky-200 disabled:text-sky-100/90 dark:bg-sky-600 dark:hover:bg-sky-500 dark:disabled:bg-slate-600 dark:disabled:text-slate-400"
                      >
                        <SendHorizontal className="h-4 w-4" strokeWidth={2.25} aria-hidden />
                      </button>
                    </div>
                  </div>
                )}
              </article>
              </Fragment>
            );
          }

          if (item.type === 'business') {
            return (
              <Fragment key={`biz-${item.business.id}-${index}`}>
                {index > 0 && <div className={HOME_FEED_BETWEEN_ROW} aria-hidden />}
                <FeedBusinessCardWithTrack
                  business={item.business}
                  formatDateLabel={formatDateLabel}
                  getBusinessMessage={getBusinessMessage}
                />
              </Fragment>
            );
          }

          if (item.type === 'organization') {
            return (
              <Fragment key={`org-${item.organization.id}-${index}`}>
                {index > 0 && <div className={HOME_FEED_BETWEEN_ROW} aria-hidden />}
                <article className={HOME_FEED_CARD}>
                <div className="flex items-center gap-3">
                  <img
                    src={item.organization.logo_url || item.organization.banner_url || 'https://images.unsplash.com/photo-1522075469751-3a6694fb2f61?w=600&auto=format&fit=crop'}
                    alt={item.organization.full_name}
                    loading="lazy"
                    decoding="async"
                    className="h-14 w-14 rounded-none object-cover border border-[#c41e56]/85 dark:border-[#e85085]/65"
                  />
                  <div>
                    <Link href={`/organization/${item.organization.username}`} className="text-base font-semibold text-slate-800 dark:text-gray-100 hover:underline">
                      {item.organization.full_name}
                    </Link>
                    <p className="text-sm leading-6 text-slate-500 dark:text-gray-400 line-clamp-2">{item.organization.mission || t(effectiveLang, 'Organization update')}</p>
                  </div>
                </div>
              </article>
              </Fragment>
            );
          }

          if (item.type === 'ad' && item.banner?.image) {
            return (
              <Fragment key={`ad-${item.banner.id}-${index}`}>
                {index > 0 && <div className={HOME_FEED_BETWEEN_ROW} aria-hidden />}
                <AdCardWithTrack banner={item.banner} />
              </Fragment>
            );
          }
          if (item.type === 'ad') return null;

          if (item.type === 'marketplaceCategorySlider') {
            return (
              <Fragment key={`mc-${item.categoryLabel}-${index}`}>
                {index > 0 && <div className={HOME_FEED_BETWEEN_ROW} aria-hidden />}
                <MarketplaceCategorySliderCard
                  categoryLabel={item.categoryLabel}
                  items={item.items}
                />
              </Fragment>
            );
          }

          if (item.type === 'sliderBusinesses') {
            return (
              <Fragment key={`slider-biz-${index}`}>
                {index > 0 && <div className={HOME_FEED_BETWEEN_ROW} aria-hidden />}
                <BusinessSliderCard items={featuredBusinesses} />
              </Fragment>
            );
          }

          if (item.type === 'sliderRecentBusinesses') {
            return (
              <Fragment key={`slider-recent-biz-${index}`}>
                {index > 0 && <div className={HOME_FEED_BETWEEN_ROW} aria-hidden />}
                <RecentBusinessesSliderCard
                  items={nearbyBusinesses}
                  formatDateLabel={formatDateLabel}
                />
              </Fragment>
            );
          }

          return null;
        })}
          </div>
        )}

        {!loading && !filteredFeedItems.length && (
          <div className="rounded-none border border-slate-200 bg-white p-6 text-base text-slate-500 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-400">
            {feedSearchQuery.trim() ? 'No results for your search yet.' : 'No posts yet. Check back soon.'}
          </div>
        )}

        {!loading && filteredFeedItems.length > visibleCount && (
          <div
            ref={bottomRef}
            className="rounded-none border border-slate-200 border-t border-t-black bg-white p-4 text-center text-sm text-slate-500 dark:border-t-gray-500 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-400"
          >
            Loading more...
          </div>
        )}
      </div>
      <Footer />
    </div>
    </PullToRefresh>
    <FeedPostCommentsSheet
      open={!!videoCommentsSheetPostId}
      postId={videoCommentsSheetPostId}
      onClose={() => setVideoCommentsSheetPostId(null)}
      comments={videoCommentsSheetPostId ? commentsByPost[videoCommentsSheetPostId] ?? [] : []}
      loading={videoCommentsSheetPostId ? !!commentLoading[videoCommentsSheetPostId] : false}
      currentUserId={currentUser.id}
      commentInput={videoCommentsSheetPostId ? commentInputs[videoCommentsSheetPostId] || '' : ''}
      onCommentInputChange={(value) => {
        if (!videoCommentsSheetPostId) return;
        setCommentInputs((prev) => ({ ...prev, [videoCommentsSheetPostId]: value }));
      }}
      onSubmitComment={() => {
        if (videoCommentsSheetPostId) void submitComment(videoCommentsSheetPostId);
      }}
      onCommentLike={(commentId) => {
        if (videoCommentsSheetPostId) void handleCommentLike(videoCommentsSheetPostId, commentId);
      }}
      onSubmitReply={(parentId, text) => submitCommentReply(videoCommentsSheetPostId!, parentId, text)}
      onDeleteComment={(commentId) => {
        if (videoCommentsSheetPostId) void handleDeleteComment(videoCommentsSheetPostId, commentId);
      }}
      effectiveLang={effectiveLang}
    />
    </>
  );
}