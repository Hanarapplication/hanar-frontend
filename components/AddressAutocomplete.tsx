'use client';

import { useState, useRef, useEffect, useCallback, useLayoutEffect, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { cn } from '@/lib/utils';

export type AddressResult = {
  formatted_address: string;
  street: string;
  city: string;
  state: string;
  zip: string;
  country: string;
  lat?: number;
  lng?: number;
};

type Prediction = { place_id: string; description: string };

type AddressAutocompleteProps = {
  value: string;
  onSelect: (result: AddressResult) => void;
  onChange?: (value: string) => void;
  placeholder?: string;
  className?: string;
  inputClassName?: string;
  /** Extra classes for the suggestions dropdown (e.g. width / alignment). */
  dropdownClassName?: string;
  /**
   * 'anchored' (default) = under the input, left-aligned in-flow.
   * 'under-search' = portaled under the `[data-address-search-bar]` (or input), matching its width.
   */
  dropdownPlacement?: 'anchored' | 'under-search' | 'viewport-center';
  disabled?: boolean;
  /** 'full' = addresses + places (default). 'locality' = bias to cities/regions for location/zip. */
  mode?: 'full' | 'locality';
  /** Optional: min chars before fetching (default 2). */
  minLength?: number;
  /** Clear existing text when the input is focused so the user can type immediately. */
  clearOnFocus?: boolean;
  onFocus?: () => void;
  onBlur?: () => void;
};

const DEBOUNCE_MS = 180;
const DROPDOWN_GAP_PX = 4;
const CLIENT_CACHE_MAX = 100;
const CLIENT_CACHE_TTL_MS = 5 * 60 * 1000;

const predictionsCache = new Map<string, { ts: number; list: Prediction[] }>();
const placeDetailsCache = new Map<string, { ts: number; data: AddressResult }>();

function setBoundedCache<T>(map: Map<string, { ts: number; data: T }>, key: string, data: T) {
  if (map.size >= CLIENT_CACHE_MAX) {
    const oldestKey = map.keys().next().value;
    if (oldestKey !== undefined) map.delete(oldestKey);
  }
  map.set(key, { ts: Date.now(), data });
}

export default function AddressAutocomplete({
  value,
  onSelect,
  onChange,
  placeholder = 'Start typing address or city...',
  className = '',
  inputClassName = '',
  dropdownClassName = '',
  dropdownPlacement = 'anchored',
  disabled = false,
  mode = 'full',
  minLength = 2,
  clearOnFocus = false,
  onFocus,
  onBlur,
}: AddressAutocompleteProps) {
  const [inputValue, setInputValue] = useState(value);
  const [predictions, setPredictions] = useState<Prediction[]>([]);
  const [loading, setLoading] = useState(false);
  const [open, setOpen] = useState(false);
  const [selectedIndex, setSelectedIndex] = useState(-1);
  const [dropdownStyle, setDropdownStyle] = useState<CSSProperties | undefined>();
  const [mounted, setMounted] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const requestSeqRef = useRef(0);

  const usePortal =
    dropdownPlacement === 'under-search' || dropdownPlacement === 'viewport-center';

  const dismissKeyboard = useCallback(() => {
    inputRef.current?.blur();
    if (typeof document !== 'undefined' && document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
  }, []);

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    setInputValue(value);
  }, [value]);

  useEffect(() => {
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
      if (abortRef.current) abortRef.current.abort();
    };
  }, []);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (containerRef.current?.contains(target) || listRef.current?.contains(target)) return;
      setOpen(false);
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const updateUnderSearchDropdown = useCallback(() => {
    if (!usePortal || !inputRef.current) {
      setDropdownStyle(undefined);
      return;
    }

    const searchBar = containerRef.current?.closest(
      '[data-address-search-bar]'
    ) as HTMLElement | null;
    const anchor = searchBar ?? inputRef.current;
    const rect = anchor.getBoundingClientRect();

    // Match the search bar box exactly — directly underneath, same left/width.
    setDropdownStyle({
      position: 'fixed',
      top: rect.bottom + DROPDOWN_GAP_PX,
      left: rect.left,
      width: rect.width,
      right: 'auto',
      margin: 0,
      zIndex: 9999,
    });
  }, [usePortal]);

  useLayoutEffect(() => {
    if (!open || predictions.length === 0 || !usePortal) {
      setDropdownStyle(undefined);
      return;
    }
    updateUnderSearchDropdown();
    window.addEventListener('resize', updateUnderSearchDropdown);
    window.addEventListener('scroll', updateUnderSearchDropdown, true);
    window.visualViewport?.addEventListener('resize', updateUnderSearchDropdown);
    window.visualViewport?.addEventListener('scroll', updateUnderSearchDropdown);
    return () => {
      window.removeEventListener('resize', updateUnderSearchDropdown);
      window.removeEventListener('scroll', updateUnderSearchDropdown, true);
      window.visualViewport?.removeEventListener('resize', updateUnderSearchDropdown);
      window.visualViewport?.removeEventListener('scroll', updateUnderSearchDropdown);
    };
  }, [open, predictions.length, usePortal, updateUnderSearchDropdown]);

  const fetchPredictions = useCallback(
    async (rawQuery: string) => {
      const query = rawQuery.trim();
      if (query.length < minLength) {
        if (abortRef.current) {
          abortRef.current.abort();
          abortRef.current = null;
        }
        setPredictions([]);
        setOpen(false);
        setLoading(false);
        return;
      }

      const types = mode === 'locality' ? '(regions)' : 'geocode';
      const cacheKey = `${types}:${query.toLowerCase()}`;
      const cached = predictionsCache.get(cacheKey);
      if (cached && Date.now() - cached.ts < CLIENT_CACHE_TTL_MS) {
        setPredictions(cached.list);
        setOpen(cached.list.length > 0);
        setSelectedIndex(-1);
        setLoading(false);
        return;
      }

      if (abortRef.current) abortRef.current.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      const seq = ++requestSeqRef.current;

      setLoading(true);
      try {
        const res = await fetch(
          `/api/places/autocomplete?input=${encodeURIComponent(query)}&types=${encodeURIComponent(types)}`,
          { signal: controller.signal }
        );
        const data = await res.json();
        if (seq !== requestSeqRef.current) return;
        const list = Array.isArray(data.predictions) ? data.predictions : [];
        if (predictionsCache.size >= CLIENT_CACHE_MAX) {
          const oldestKey = predictionsCache.keys().next().value;
          if (oldestKey !== undefined) predictionsCache.delete(oldestKey);
        }
        predictionsCache.set(cacheKey, { ts: Date.now(), list });
        setPredictions(list);
        setOpen(list.length > 0);
        setSelectedIndex(-1);
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        if (seq !== requestSeqRef.current) return;
        setPredictions([]);
        setOpen(false);
      } finally {
        if (seq === requestSeqRef.current) {
          setLoading(false);
          if (abortRef.current === controller) abortRef.current = null;
        }
      }
    },
    [mode, minLength]
  );

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const v = e.target.value;
    setInputValue(v);
    onChange?.(v);
    if (debounceRef.current) clearTimeout(debounceRef.current);
    const trimmed = v.trim();
    if (trimmed.length < minLength) {
      if (abortRef.current) {
        abortRef.current.abort();
        abortRef.current = null;
      }
      setPredictions([]);
      setOpen(false);
      setLoading(false);
      return;
    }
    const types = mode === 'locality' ? '(regions)' : 'geocode';
    const cached = predictionsCache.get(`${types}:${trimmed.toLowerCase()}`);
    if (cached && Date.now() - cached.ts < CLIENT_CACHE_TTL_MS) {
      setPredictions(cached.list);
      setOpen(cached.list.length > 0);
      setSelectedIndex(-1);
      setLoading(false);
      return;
    }
    debounceRef.current = setTimeout(() => fetchPredictions(v), DEBOUNCE_MS);
  };

  const fetchDetailsAndSelect = useCallback(async (placeId: string, description: string) => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }
    setOpen(false);
    setPredictions([]);

    const cached = placeDetailsCache.get(placeId);
    if (cached && Date.now() - cached.ts < CLIENT_CACHE_TTL_MS) {
      setInputValue(description);
      onChange?.(description);
      onSelect(cached.data);
      return;
    }

    setLoading(true);
    try {
      const res = await fetch(`/api/places/details?place_id=${encodeURIComponent(placeId)}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to get place details');
      const result: AddressResult = {
        formatted_address: data.formatted_address || description,
        street: data.street || '',
        city: data.city || '',
        state: data.state || '',
        zip: data.zip || '',
        country: data.country || '',
        lat: data.lat,
        lng: data.lng,
      };
      setBoundedCache(placeDetailsCache, placeId, result);
      setInputValue(description);
      onChange?.(description);
      onSelect(result);
    } catch {
      setInputValue(description);
      onChange?.(description);
      onSelect({
        formatted_address: description,
        street: '',
        city: '',
        state: '',
        zip: '',
        country: '',
      });
    } finally {
      setLoading(false);
    }
  }, [onSelect, onChange]);

  const handleSelect = (p: Prediction) => {
    dismissKeyboard();
    setOpen(false);
    fetchDetailsAndSelect(p.place_id, p.description);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (!open || predictions.length === 0) {
      if (e.key === 'Escape') {
        setOpen(false);
      } else if (e.key === 'Enter' && inputValue.trim().length >= minLength) {
        e.preventDefault();
        if (debounceRef.current) clearTimeout(debounceRef.current);
        void fetchPredictions(inputValue);
      }
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setSelectedIndex((i) => (i < predictions.length - 1 ? i + 1 : 0));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setSelectedIndex((i) => (i <= 0 ? predictions.length - 1 : i - 1));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const p = predictions[selectedIndex >= 0 ? selectedIndex : 0];
      if (p) handleSelect(p);
    } else if (e.key === 'Escape') {
      setOpen(false);
      setSelectedIndex(-1);
    }
  };

  const suggestionsList =
    open && predictions.length > 0 ? (
      <ul
        ref={listRef}
        id="address-suggestions-list"
        role="listbox"
        style={usePortal ? dropdownStyle : undefined}
        className={cn(
          'max-h-60 overflow-auto rounded-lg border border-slate-200 bg-white py-1 shadow-lg dark:border-gray-600 dark:bg-gray-800',
          usePortal
            ? 'fixed'
            : 'absolute left-0 z-[100] mt-1 min-w-full w-[min(28rem,calc(100vw-1.5rem))]',
          dropdownClassName
        )}
      >
        {predictions.map((p, i) => (
          <li
            key={p.place_id}
            role="option"
            aria-selected={i === selectedIndex}
            className={cn(
              'cursor-pointer px-3 py-2.5 text-left text-sm leading-snug text-slate-800 dark:text-gray-200',
              i === selectedIndex
                ? 'bg-rose-100 dark:bg-rose-900/40'
                : 'hover:bg-slate-100 dark:hover:bg-gray-700'
            )}
            onMouseDown={(e) => {
              e.preventDefault();
              handleSelect(p);
            }}
          >
            <span className="block whitespace-normal break-words line-clamp-2">
              {p.description}
            </span>
          </li>
        ))}
      </ul>
    ) : null;

  return (
    <div ref={containerRef} className={`relative ${className}`}>
      <input
        ref={inputRef}
        type="text"
        value={inputValue}
        onChange={handleInputChange}
        onFocus={() => {
          if (clearOnFocus && inputValue) {
            if (debounceRef.current) clearTimeout(debounceRef.current);
            setInputValue('');
            onChange?.('');
            setPredictions([]);
            setOpen(false);
          } else if (predictions.length > 0) {
            setOpen(true);
          }
          onFocus?.();
        }}
        onBlur={() => {
          onBlur?.();
        }}
        onKeyDown={handleKeyDown}
        placeholder={placeholder}
        disabled={disabled}
        autoComplete="off"
        className={inputClassName}
        aria-autocomplete="list"
        aria-expanded={open}
        aria-controls="address-suggestions-list"
      />
      {loading && (
        <span className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 text-sm">...</span>
      )}
      {usePortal
        ? mounted && suggestionsList
          ? createPortal(suggestionsList, document.body)
          : null
        : suggestionsList}
    </div>
  );
}
