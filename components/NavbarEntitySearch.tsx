'use client';

import { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { Search, X } from 'lucide-react';
import { t } from '@/utils/translations';
import { cn } from '@/lib/utils';
import {
  businessesDirectorySearchPath,
  readBusinessesDirectorySearchQuery,
} from '@/lib/businessesDirectorySearch';

type SearchResultItem = {
  type: 'user' | 'business' | 'organization';
  label: string;
  subtitle: string | null;
  imageUrl: string | null;
  href: string;
};

/** Event the home feed listens for to filter posts from the navbar search. */
export const HOME_FEED_SEARCH_EVENT = 'hanar-home-feed-search';

export function dispatchHomeFeedSearch(query: string) {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent<string>(HOME_FEED_SEARCH_EVENT, { detail: query }));
  const url = new URL(window.location.href);
  const trimmed = query.trim();
  if (trimmed) {
    url.searchParams.set('q', trimmed);
  } else {
    url.searchParams.delete('q');
  }
  window.history.replaceState({}, '', url.toString());
}

function typeLabel(lang: string, type: SearchResultItem['type']): string {
  if (type === 'business') return t(lang, 'Business');
  if (type === 'organization') return t(lang, 'Organization');
  return t(lang, 'Individual');
}

const searchToggleBtn =
  'relative inline-flex h-14 w-14 shrink-0 items-center justify-center rounded-full text-black transition-colors hover:bg-[#f2f2f2] active:scale-[0.97] dark:text-[#e4e6eb] dark:hover:bg-white/10 [-webkit-tap-highlight-color:transparent]';

function NavbarEntitySearchContent({ effectiveLang }: { effectiveLang: string }) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const isBusinessesDirectory = pathname.startsWith('/businesses');
  const [expanded, setExpanded] = useState(false);
  const [query, setQuery] = useState('');
  const [resultsOpen, setResultsOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [results, setResults] = useState<SearchResultItem[]>([]);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const cacheRef = useRef<Map<string, SearchResultItem[]>>(new Map());

  useEffect(() => {
    if (!isBusinessesDirectory) return;
    setQuery(readBusinessesDirectorySearchQuery(searchParams));
  }, [isBusinessesDirectory, searchParams]);

  const collapse = useCallback(() => {
    if (isBusinessesDirectory && query.trim()) {
      router.replace('/businesses', { scroll: false });
    }
    setExpanded(false);
    setResultsOpen(false);
    setQuery('');
    setResults([]);
    setLoading(false);
  }, [isBusinessesDirectory, query, router]);

  const expand = useCallback(() => {
    setExpanded(true);
    if (isBusinessesDirectory) {
      setQuery(readBusinessesDirectorySearchQuery(searchParams));
    }
    requestAnimationFrame(() => inputRef.current?.focus());
  }, [isBusinessesDirectory, searchParams]);

  const runSearch = useCallback(async (q: string) => {
    const trimmed = q.trim();
    if (trimmed.length < 2) {
      abortRef.current?.abort();
      setResults([]);
      setLoading(false);
      return;
    }
    const cacheKey = trimmed.toLowerCase();
    const cached = cacheRef.current.get(cacheKey);
    if (cached) {
      abortRef.current?.abort();
      setResults(cached);
      setLoading(false);
      return;
    }
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setLoading(true);
    try {
      const res = await fetch(
        `/api/search?q=${encodeURIComponent(trimmed)}&scope=accounts`,
        { signal: controller.signal },
      );
      if (!res.ok) throw new Error('Search failed');
      const data = (await res.json()) as {
        results?: SearchResultItem[];
      };
      const items = Array.isArray(data.results) ? data.results : [];
      cacheRef.current.set(cacheKey, items);
      if (cacheRef.current.size > 50) {
        const oldestKey = cacheRef.current.keys().next().value;
        if (oldestKey !== undefined) cacheRef.current.delete(oldestKey);
      }
      setResults(items);
    } catch (err) {
      if ((err as { name?: string })?.name === 'AbortError') return;
      setResults([]);
    } finally {
      if (abortRef.current === controller) {
        setLoading(false);
      }
    }
  }, []);

  const handleQueryChange = useCallback(
    (value: string) => {
      setQuery(value);
      if (isBusinessesDirectory) {
        router.replace(businessesDirectorySearchPath(value, searchParams), { scroll: false });
        setResultsOpen(false);
        return;
      }
      setResultsOpen(true);
    },
    [isBusinessesDirectory, router, searchParams]
  );

  useEffect(() => {
    if (isBusinessesDirectory) {
      setResults([]);
      setLoading(false);
      return;
    }
    if (debounceRef.current) clearTimeout(debounceRef.current);
    if (query.trim().length < 2) {
      abortRef.current?.abort();
      setResults([]);
      setLoading(false);
      return;
    }
    const cached = cacheRef.current.get(query.trim().toLowerCase());
    if (cached) {
      abortRef.current?.abort();
      setResults(cached);
      setLoading(false);
      return;
    }
    debounceRef.current = setTimeout(() => {
      void runSearch(query);
    }, 120);
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
  }, [query, runSearch, isBusinessesDirectory]);

  useEffect(() => {
    if (!expanded) return;
    const onDown = (e: MouseEvent | TouchEvent) => {
      const node = rootRef.current;
      const target = e.target as Node | null;
      if (node && target && !node.contains(target)) collapse();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') collapse();
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('touchstart', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('touchstart', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [expanded, collapse]);

  const pick = (href: string) => {
    collapse();
    router.push(href);
  };

  const showResultsPanel =
    !isBusinessesDirectory && expanded && resultsOpen && (query.trim().length >= 2 || loading);

  return (
    <div
      ref={rootRef}
      className={cn(
        'relative flex items-center justify-end',
        expanded ? 'min-w-0 flex-1 max-w-none sm:max-w-xl lg:max-w-2xl' : 'shrink-0',
      )}
    >
      {!expanded ? (
        <button
          type="button"
          onClick={expand}
          className={searchToggleBtn}
          aria-label={t(effectiveLang, 'Search')}
          title={t(effectiveLang, 'Search')}
        >
          <Search className="h-6 w-6" strokeWidth={2} aria-hidden />
        </button>
      ) : (
        <div className="relative flex min-w-0 flex-1 items-center">
          <Search
            className="pointer-events-none absolute left-2 h-3.5 w-3.5 text-black dark:text-[#e4e6eb]"
            strokeWidth={2}
            aria-hidden
          />
          <input
            ref={inputRef}
            type="search"
            value={query}
            onChange={(e) => handleQueryChange(e.target.value)}
            onFocus={() => {
              if (!isBusinessesDirectory) setResultsOpen(true);
            }}
            placeholder={
              isBusinessesDirectory
                ? t(effectiveLang, 'Find a restaurant, salon, gym...')
                : t(effectiveLang, 'Search profiles and accounts…')
            }
            autoComplete="off"
            spellCheck={false}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                if (!isBusinessesDirectory && results.length > 0) {
                  pick(results[0].href);
                }
              }
            }}
            aria-autocomplete={isBusinessesDirectory ? 'none' : 'list'}
            aria-expanded={showResultsPanel}
            aria-label={t(effectiveLang, 'Search')}
            className="h-10 w-full min-w-0 rounded-full border border-[#e4e6eb] bg-[#f0f2f5] py-1.5 pl-8 pr-9 text-xs leading-snug text-[#050505] placeholder:text-xs placeholder:text-[#65676B] outline-none ring-[#1877F2] transition focus:border-[#1877F2] focus:bg-white focus:ring-2 sm:h-11 sm:pl-9 sm:pr-10 dark:border-[#3e4042] dark:bg-[#3a3b3c] dark:text-[#e4e6eb] dark:placeholder:text-[#b0b3b8] dark:focus:border-[#4599ff] dark:focus:bg-[#242526]"
          />
          <button
            type="button"
            onClick={collapse}
            className="absolute right-1.5 inline-flex h-7 w-7 items-center justify-center rounded-full text-[#65676B] transition hover:bg-[#e4e6eb] dark:text-[#b0b3b8] dark:hover:bg-white/10"
            aria-label={t(effectiveLang, 'Close')}
            title={t(effectiveLang, 'Close')}
          >
            <X className="h-4 w-4" strokeWidth={2} aria-hidden />
          </button>
        </div>
      )}

      {showResultsPanel ? (
        <div
          className={cn(
            'z-[130] max-h-[min(28rem,calc(100vh-7rem))] overflow-y-auto rounded-2xl border border-[#e4e6eb] bg-white py-1.5 shadow-2xl dark:border-[#3e4042] dark:bg-[#242526]',
            expanded
              ? 'fixed left-3 right-3 top-[calc(4rem+env(safe-area-inset-top,0px)+6px)] sm:absolute sm:left-auto sm:right-0 sm:top-[calc(100%+8px)] sm:w-[min(36rem,calc(100vw-2rem))]'
              : 'hidden',
          )}
        >
          {loading && results.length === 0 ? (
            <p className="px-4 py-4 text-center text-sm text-[#65676B] dark:text-[#b0b3b8]">
              {t(effectiveLang, 'Searching…')}
            </p>
          ) : null}

          {results.length > 0 ? (
            <div>
              <p className="px-4 pb-1 pt-2 text-[11px] font-semibold uppercase tracking-wide text-[#65676B] dark:text-[#b0b3b8]">
                {t(effectiveLang, 'Profiles & accounts')}
              </p>
              <ul className="divide-y divide-[#e4e6eb] dark:divide-[#3e4042]">
                {results.map((r) => (
                  <li key={`${r.type}-${r.href}`}>
                    <button
                      type="button"
                      onClick={() => pick(r.href)}
                      className="flex w-full items-center gap-3 px-4 py-3 text-left transition hover:bg-[#f2f2f2] dark:hover:bg-white/5"
                    >
                      <span className="relative flex h-11 w-11 shrink-0 overflow-hidden rounded-full bg-[#e4e6eb] dark:bg-[#3e4042]">
                        {r.imageUrl ? <img src={r.imageUrl} alt="" className="h-full w-full object-cover" /> : null}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="line-clamp-1 text-sm font-semibold text-[#050505] dark:text-[#e4e6eb]">
                          {r.label}
                        </span>
                        <span className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[#65676B] dark:text-[#b0b3b8]">
                          <span className="rounded-md bg-[#f0f2f5] px-2 py-0.5 font-medium dark:bg-[#3a3b3c]">
                            {typeLabel(effectiveLang, r.type)}
                          </span>
                          {r.subtitle ? <span className="truncate">{r.subtitle}</span> : null}
                        </span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          {!loading && results.length === 0 ? (
            <p className="px-4 py-4 text-center text-sm text-[#65676B] dark:text-[#b0b3b8]">
              {t(effectiveLang, 'No matches found')}
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

export default function NavbarEntitySearch({ effectiveLang }: { effectiveLang: string }) {
  return (
    <Suspense fallback={null}>
      <NavbarEntitySearchContent effectiveLang={effectiveLang} />
    </Suspense>
  );
}
