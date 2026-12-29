'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { AnimatePresence, motion } from 'framer-motion';
import {
  ArrowUpDown,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  Globe,
  Heart,
  LayoutGrid,
  List,
  Mail,
  Map as MapIcon,
  MapPin,
  Megaphone,
  Menu,
  MessageCircle,
  Navigation,
  Phone,
  QrCode,
  Search,
  Sparkles,
  UtensilsCrossed,
  X,
} from 'lucide-react';
import {
  FaFacebook,
  FaHeart,
  FaInstagram,
  FaRegHeart,
  FaShareAlt,
  FaTiktok,
} from 'react-icons/fa';
import { FaXTwitter } from 'react-icons/fa6';
import { cn } from '@/lib/utils';
import { ContactHrefLink } from '@/components/ContactHrefLink';
import { buildMailtoHref, buildTelHref } from '@/lib/openContactUrl';
import { buildDirectionsUrl } from '@/lib/directionsUrl';
import { setBusinessesEnteredFromBusinessSlug } from '@/lib/businessesDirectoryNav';
import { WhatsAppIcon } from '@/components/icons/WhatsAppIcon';
import BusinessMap from '@/components/BusinessMap';
import ReportButton from '@/components/ReportButton';
import { BusinessDescriptionText } from '@/components/BusinessDescriptionText';
import { isBusinessNameLongForHeader } from '@/components/business-profile/utils';

export type RestaurantMenuItem = {
  id: string;
  name: string;
  description: string;
  price?: string | number;
  images: string[];
  category?: string;
};

export type RestaurantMenuGroup = {
  category: string;
  items: RestaurantMenuItem[];
};

export type RestaurantBusinessData = {
  id: string;
  business_name: string;
  slug: string;
  category?: string | null;
  subcategory?: string | null;
  description?: string;
  phone?: string;
  whatsapp?: string;
  email?: string;
  website?: string;
  logo_url?: string;
  images?: string[];
  owner_id?: string | null;
  address?: {
    street?: string;
    city?: string;
    state?: string;
    zip?: string;
  };
  hours?: string | Record<string, string>;
  instagram?: string;
  facebook?: string;
  tiktok?: string;
  twitter?: string;
  slug_primary_color?: string | null;
};

type GooglePhotoAttribution = {
  attribution: string;
  authorUri?: string | null;
};

type RestaurantBusinessProfileProps = {
  business: RestaurantBusinessData;
  displayCategory?: string;
  menu: RestaurantMenuItem[];
  groupedMenu: RestaurantMenuGroup[];
  googlePhotoAttributions?: Record<string, GooglePhotoAttribution>;
  accentColor?: string;
  contactActionColor?: string;
  isFavorited: boolean;
  onToggleFavorite: () => void;
  onShare: () => void;
  onOpenQr: () => void;
  onOpenCommunity?: () => void;
  onMenuItemDetails: (item: RestaurantMenuItem) => void;
  onMenuItemShare: (name: string) => void;
  formatPrice: (raw: string | number | undefined | null) => string;
};

const DEFAULT_HERO_IMAGE =
  'https://images.unsplash.com/photo-1517248135467-4c7edcad34c4?w=1200&auto=format&fit=crop';

const DEFAULT_BRAND_COLOR = '#c2410c';

function sanitizeHex(value: string | null | undefined, fallback: string): string {
  const v = String(value || '').trim();
  const normalized = v.startsWith('#') ? v : v ? `#${v}` : '';
  return /^#[0-9a-fA-F]{6}$/i.test(normalized) ? `#${normalized.slice(1).toLowerCase()}` : fallback;
}

function addressLine(address?: RestaurantBusinessData['address']): string {
  if (!address) return '';
  return [address.street, address.city, address.state, address.zip].filter(Boolean).join(', ');
}

function formatCategoryLabel(raw?: string): string {
  const trimmed = (raw || '').trim();
  if (!trimmed) return 'Menu';
  return trimmed;
}

function isClosedLabel(hoursText: string): boolean {
  return /\bclosed\b/i.test(hoursText.trim());
}

type MenuViewMode = 'grid' | 'list';
type MenuSortMode = 'default' | 'price_asc' | 'price_desc' | 'name_asc';

function parseMenuPrice(raw: string | number | undefined | null): number {
  const numeric = Number(String(raw ?? '').replace(/[^\d.]/g, ''));
  return Number.isFinite(numeric) ? numeric : Number.POSITIVE_INFINITY;
}

export default function RestaurantBusinessProfile({
  business,
  displayCategory,
  menu,
  groupedMenu,
  googlePhotoAttributions = {},
  accentColor,
  contactActionColor,
  isFavorited,
  onToggleFavorite,
  onShare,
  onOpenQr,
  onOpenCommunity,
  onMenuItemDetails,
  onMenuItemShare,
  formatPrice,
}: RestaurantBusinessProfileProps) {
  const [menuDrawerOpen, setMenuDrawerOpen] = useState(false);
  const [heroIndex, setHeroIndex] = useState(0);
  const [hoursOpen, setHoursOpen] = useState(false);
  const [menuSearch, setMenuSearch] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<string>('__all__');
  const [menuViewMode, setMenuViewMode] = useState<MenuViewMode>('grid');
  const [menuSort, setMenuSort] = useState<MenuSortMode>('default');
  const [savedDishIds, setSavedDishIds] = useState<string[]>([]);
  const [collapsedCategories, setCollapsedCategories] = useState<Record<string, boolean>>({});
  const [copiedDishId, setCopiedDishId] = useState<string | null>(null);
  const [highlightedDishId, setHighlightedDishId] = useState<string | null>(null);

  const touchStartXRef = useRef<number | null>(null);
  const touchEndXRef = useRef<number | null>(null);
  const heroInteractingRef = useRef(false);
  const menuSectionRef = useRef<HTMLElement | null>(null);

  const brand = sanitizeHex(accentColor || business.slug_primary_color, DEFAULT_BRAND_COLOR);
  const actionColor = sanitizeHex(contactActionColor || accentColor || business.slug_primary_color, brand);

  const fullDescription = useMemo(
    () => (business.description || '').trim().replace(/\s+/g, ' '),
    [business.description]
  );

  const heroImages = useMemo(() => {
    const gallery = (business.images || []).filter(Boolean);
    if (gallery.length) return gallery;
    const fromMenu = menu.map((item) => item.images?.[0]).filter(Boolean) as string[];
    if (fromMenu.length) return fromMenu.slice(0, 6);
    return [DEFAULT_HERO_IMAGE];
  }, [business.images, menu]);

  const heroCount = heroImages.length;
  const activeHeroSrc = heroImages[heroIndex % heroCount] || DEFAULT_HERO_IMAGE;
  const activeAttribution = googlePhotoAttributions[activeHeroSrc];

  const goPrevHero = () => setHeroIndex((i) => (i - 1 + heroCount) % heroCount);
  const goNextHero = () => setHeroIndex((i) => (i + 1) % heroCount);

  const handleHeroTouchStart = (event: React.TouchEvent) => {
    if (heroCount <= 1) return;
    heroInteractingRef.current = true;
    touchStartXRef.current = event.touches[0]?.clientX ?? null;
    touchEndXRef.current = touchStartXRef.current;
  };
  const handleHeroTouchMove = (event: React.TouchEvent) => {
    touchEndXRef.current = event.touches[0]?.clientX ?? touchEndXRef.current;
  };
  const handleHeroTouchEnd = () => {
    if (touchStartXRef.current === null || touchEndXRef.current === null) {
      heroInteractingRef.current = false;
      return;
    }
    const deltaX = touchStartXRef.current - touchEndXRef.current;
    if (Math.abs(deltaX) > 50) {
      if (deltaX > 0) goNextHero();
      else goPrevHero();
    }
    touchStartXRef.current = null;
    touchEndXRef.current = null;
    heroInteractingRef.current = false;
  };

  useEffect(() => {
    if (heroCount <= 1) return;
    const timer = window.setInterval(() => {
      if (heroInteractingRef.current) return;
      setHeroIndex((i) => (i + 1) % heroCount);
    }, 4500);
    return () => window.clearInterval(timer);
  }, [heroCount]);

  // Hours normalization
  const parsedHoursFromString = useMemo(() => {
    if (typeof business.hours !== 'string') return null;
    try {
      const parsed = JSON.parse(business.hours);
      return parsed && typeof parsed === 'object' ? (parsed as Record<string, string>) : null;
    } catch {
      return null;
    }
  }, [business.hours]);

  const normalizedHours =
    typeof business.hours === 'object' && business.hours
      ? (business.hours as Record<string, string>)
      : parsedHoursFromString;
  const fallbackHoursText =
    typeof business.hours === 'string' && !parsedHoursFromString ? business.hours : null;
  const todayKey = new Date().toLocaleDateString('en-US', { weekday: 'long' }).toLowerCase();
  const todayHours = normalizedHours?.[todayKey] || fallbackHoursText || '';
  const hoursEntries = normalizedHours ? Object.entries(normalizedHours) : [];
  const hasHours = hoursEntries.length > 0 || Boolean(fallbackHoursText);
  const closedToday = todayHours ? isClosedLabel(todayHours) : false;

  const hasSocials = Boolean(
    business.instagram || business.facebook || business.tiktok || business.twitter
  );

  const mapsUrl =
    business.address && addressLine(business.address)
      ? buildDirectionsUrl(business.address)
      : null;

  const messageHref = business.owner_id
    ? `/messages?targetType=business&targetId=${encodeURIComponent(business.id)}`
    : null;

  const whatsappHref = business.whatsapp
    ? `https://wa.me/${business.whatsapp.replace(/[^\d+]/g, '')}`
    : null;

  const nameIsLong = isBusinessNameLongForHeader(business.business_name);
  const showAnnouncementInHeader = Boolean(onOpenCommunity) && !nameIsLong;
  const showAnnouncementInExtras = Boolean(onOpenCommunity) && nameIsLong;

  const toggleSavedDish = (id: string) => {
    setSavedDishIds((prev) =>
      prev.includes(id) ? prev.filter((itemId) => itemId !== id) : [...prev, id]
    );
  };

  const toggleCategoryCollapse = (category: string) => {
    setCollapsedCategories((prev) => ({ ...prev, [category]: !prev[category] }));
  };

  const resetMenuFilters = () => {
    setMenuSearch('');
    setSelectedCategory('__all__');
    setMenuSort('default');
  };

  const handleDishShareClick = (item: RestaurantMenuItem) => {
    onMenuItemShare(item.name);
    setCopiedDishId(item.id);
    window.setTimeout(() => {
      setCopiedDishId((curr) => (curr === item.id ? null : curr));
    }, 1500);
  };

  // Filtered & sorted menu groups
  const normalizedSearch = menuSearch.trim().toLowerCase();
  const filteredGroups = useMemo(() => {
    const sortItems = (items: RestaurantMenuItem[]) => {
      if (menuSort === 'default') return items;
      const copy = [...items];
      if (menuSort === 'price_asc') {
        copy.sort((a, b) => parseMenuPrice(a.price) - parseMenuPrice(b.price));
      } else if (menuSort === 'price_desc') {
        const val = (p: string | number | undefined) => {
          const n = parseMenuPrice(p);
          return Number.isFinite(n) ? n : -1;
        };
        copy.sort((a, b) => val(b.price) - val(a.price));
      } else if (menuSort === 'name_asc') {
        copy.sort((a, b) => a.name.localeCompare(b.name));
      }
      return copy;
    };

    return groupedMenu
      .filter((group) => {
        if (selectedCategory === '__all__' || selectedCategory === '__saved__') return true;
        return group.category === selectedCategory;
      })
      .map((group) => {
        const items = group.items.filter((item) => {
          if (selectedCategory === '__saved__' && !savedDishIds.includes(item.id)) {
            return false;
          }
          if (!normalizedSearch) return true;
          const haystack = `${item.name} ${item.description || ''} ${group.category}`.toLowerCase();
          return haystack.includes(normalizedSearch);
        });
        return { ...group, items: sortItems(items) };
      })
      .filter((group) => group.items.length > 0);
  }, [groupedMenu, selectedCategory, savedDishIds, normalizedSearch, menuSort]);

  const filteredItemsFlat = useMemo(
    () => filteredGroups.flatMap((g) => g.items),
    [filteredGroups]
  );

  const filteredItemCount = filteredItemsFlat.length;

  const hasActiveMenuFilters =
    Boolean(menuSearch.trim()) || selectedCategory !== '__all__' || menuSort !== 'default';

  const handleSurpriseMe = () => {
    const pool = filteredItemsFlat.length > 0 ? filteredItemsFlat : menu;
    if (pool.length === 0) return;
    const pick = pool[Math.floor(Math.random() * pool.length)];
    setHighlightedDishId(pick.id);
    window.setTimeout(() => {
      setHighlightedDishId((curr) => (curr === pick.id ? null : curr));
    }, 1800);
    onMenuItemDetails(pick);
  };

  const scrollToMenu = () => {
    menuSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const headerChrome =
    'bg-black/45 ring-1 ring-white/20 backdrop-blur-md shadow-sm';
  const headerIconBtn = `inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-white ${headerChrome} transition hover:bg-black/60 active:scale-[0.95]`;

  const actionBtnClass =
    'flex flex-col items-center gap-1.5 min-w-[4rem] active:scale-[0.96] transition [-webkit-tap-highlight-color:transparent]';
  const actionCircleClass =
    'flex h-12 w-12 items-center justify-center rounded-2xl text-white shadow-[0_8px_20px_-4px_rgba(15,23,42,0.28)] ring-1 ring-white/15 sm:h-[3.25rem] sm:w-[3.25rem]';

  const socialChipClass =
    'inline-flex h-9 w-9 items-center justify-center rounded-full bg-stone-100 text-stone-700 ring-1 ring-stone-200/80 transition hover:bg-stone-200/80 hover:text-stone-900 active:scale-[0.95] dark:bg-stone-800 dark:text-stone-200 dark:ring-stone-700 dark:hover:bg-stone-700';

  return (
    <div className="relative min-h-screen bg-[#faf9f7] text-stone-900 dark:bg-stone-950 dark:text-stone-100">
      {/* Full-bleed hero carousel */}
      <div
        className="relative h-[42vh] min-h-[17rem] max-h-[27rem] w-full overflow-hidden bg-stone-900 sm:h-[46vh]"
        onTouchStart={handleHeroTouchStart}
        onTouchMove={handleHeroTouchMove}
        onTouchEnd={handleHeroTouchEnd}
      >
        <img
          src={activeHeroSrc}
          alt={business.business_name}
          referrerPolicy="no-referrer"
          className="absolute inset-0 h-full w-full object-cover transition-opacity duration-500"
          onError={(e) => {
            e.currentTarget.src = DEFAULT_HERO_IMAGE;
            e.currentTarget.onerror = null;
          }}
        />
        <div className="absolute inset-0 bg-gradient-to-b from-black/55 via-black/10 to-black/65" />

        {/* Top floating header */}
        <div className="absolute inset-x-0 top-0 z-20 px-3 pb-3 pt-[max(0.75rem,env(safe-area-inset-top))] sm:px-5">
          <header className="flex items-center justify-between gap-2.5">
            <div className="flex min-w-0 flex-1 items-center gap-2">
              <Link
                href="/businesses"
                onClick={() => setBusinessesEnteredFromBusinessSlug()}
                className={headerIconBtn}
                aria-label="Back to businesses"
              >
                <ChevronLeft className="h-5 w-5" strokeWidth={2.5} />
              </Link>
              {business.logo_url ? (
                <div className={cn('hidden items-center gap-2 rounded-full py-1 pl-1 pr-3.5 sm:flex', headerChrome)}>
                  <img
                    src={business.logo_url}
                    alt=""
                    referrerPolicy="no-referrer"
                    className="h-8 w-8 shrink-0 rounded-full object-cover ring-1 ring-white/30"
                    onError={(e) => {
                      e.currentTarget.style.display = 'none';
                    }}
                  />
                  <span className="max-w-[16rem] truncate text-sm font-semibold text-white" data-no-translate>
                    {business.business_name}
                  </span>
                </div>
              ) : null}
            </div>

            <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
              {showAnnouncementInHeader ? (
                <button
                  type="button"
                  onClick={() => onOpenCommunity?.()}
                  className={headerIconBtn}
                  aria-label="Announcements"
                >
                  <Megaphone className="h-4 w-4" strokeWidth={2.25} />
                </button>
              ) : null}
              <button
                type="button"
                onClick={onOpenQr}
                className={headerIconBtn}
                aria-label="Show business QR code"
              >
                <QrCode className="h-4 w-4" strokeWidth={2.25} />
              </button>
              <button
                type="button"
                onClick={onToggleFavorite}
                className={cn(headerIconBtn, isFavorited ? 'text-rose-400' : 'text-white')}
                aria-label={isFavorited ? 'Remove from favorites' : 'Add to favorites'}
              >
                {isFavorited ? <FaHeart className="h-4 w-4" /> : <FaRegHeart className="h-4 w-4" />}
              </button>
              <button
                type="button"
                onClick={() => setMenuDrawerOpen(true)}
                className={headerIconBtn}
                aria-label="Open menu"
              >
                <Menu className="h-5 w-5" strokeWidth={2.25} />
              </button>
            </div>
          </header>
        </div>

        {/* Hero navigation arrows & dots */}
        {heroCount > 1 ? (
          <>
            <button
              type="button"
              onClick={goPrevHero}
              aria-label="Previous image"
              className="absolute left-3 top-1/2 z-10 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-full bg-black/40 text-white ring-1 ring-white/25 backdrop-blur-sm transition hover:bg-black/60"
            >
              <ChevronLeft className="h-5 w-5" strokeWidth={2.5} />
            </button>
            <button
              type="button"
              onClick={goNextHero}
              aria-label="Next image"
              className="absolute right-3 top-1/2 z-10 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-full bg-black/40 text-white ring-1 ring-white/25 backdrop-blur-sm transition hover:bg-black/60"
            >
              <ChevronRight className="h-5 w-5" strokeWidth={2.5} />
            </button>
            <div className="absolute bottom-11 left-1/2 z-10 flex -translate-x-1/2 gap-1.5">
              {heroImages.slice(0, 8).map((_, i) => {
                const active = i === heroIndex % heroCount;
                return (
                  <button
                    key={i}
                    type="button"
                    onClick={() => setHeroIndex(i)}
                    className={cn(
                      'h-1.5 rounded-full transition-all',
                      active ? 'w-6 bg-white' : 'w-1.5 bg-white/50 hover:bg-white/75'
                    )}
                    aria-label={`Hero image ${i + 1}`}
                  />
                );
              })}
            </div>
          </>
        ) : null}

        {activeAttribution ? (
          <div className="absolute bottom-11 right-3 z-20 max-w-[65%] truncate rounded-full bg-black/50 px-2.5 py-0.5 text-[10px] text-white/90 backdrop-blur-sm">
            {activeAttribution.authorUri ? (
              <a
                href={activeAttribution.authorUri}
                target="_blank"
                rel="noopener noreferrer"
                className="hover:underline"
              >
                {activeAttribution.attribution}
              </a>
            ) : (
              activeAttribution.attribution
            )}
          </div>
        ) : null}
      </div>

      {/* Overlapping modern content sheet */}
      <div className="relative z-10 -mt-8 rounded-t-[2rem] bg-white px-4 pb-[max(2rem,env(safe-area-inset-bottom))] pt-6 shadow-[0_-10px_35px_rgba(15,23,42,0.12)] dark:bg-stone-900 sm:px-6">
        {/* Restaurant identity */}
        <div className="flex items-start gap-3.5">
          {business.logo_url ? (
            <div className="h-16 w-16 shrink-0 overflow-hidden rounded-2xl bg-stone-100 shadow-md ring-1 ring-stone-200/80 dark:bg-stone-800 dark:ring-stone-700 sm:h-[4.5rem] sm:w-[4.5rem]">
              <img
                src={business.logo_url}
                alt={business.business_name}
                referrerPolicy="no-referrer"
                className="h-full w-full object-cover"
                onError={(e) => {
                  e.currentTarget.style.display = 'none';
                }}
              />
            </div>
          ) : (
            <div
              className="flex h-16 w-16 shrink-0 items-center justify-center rounded-2xl text-white shadow-md sm:h-[4.5rem] sm:w-[4.5rem]"
              style={{ backgroundColor: brand }}
            >
              <UtensilsCrossed className="h-7 w-7" />
            </div>
          )}

          <div className="min-w-0 flex-1">
            <h1
              className="text-2xl font-extrabold leading-tight tracking-tight text-stone-900 dark:text-stone-50 sm:text-[1.7rem]"
              data-no-translate
            >
              {business.business_name}
            </h1>

            <div className="mt-1.5 flex flex-wrap items-center gap-2">
              {displayCategory ? (
                <span
                  className="inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-semibold tracking-wide text-white"
                  style={{ backgroundColor: brand }}
                >
                  {displayCategory}
                </span>
              ) : null}

              {hasHours && todayHours ? (
                <button
                  type="button"
                  onClick={() => setHoursOpen((prev) => !prev)}
                  className="inline-flex items-center gap-1.5 rounded-full bg-stone-100 px-2.5 py-0.5 text-xs font-medium text-stone-700 ring-1 ring-stone-200/80 transition hover:bg-stone-200/70 dark:bg-stone-800 dark:text-stone-200 dark:ring-stone-700"
                  aria-expanded={hoursOpen}
                >
                  <span
                    className={cn(
                      'h-2 w-2 rounded-full',
                      closedToday ? 'bg-rose-500' : 'bg-emerald-500'
                    )}
                    aria-hidden
                  />
                  <span className="max-w-[12rem] truncate sm:max-w-none">{todayHours}</span>
                  <ChevronDown
                    className={cn(
                      'h-3.5 w-3.5 shrink-0 text-stone-500 transition-transform',
                      hoursOpen && 'rotate-180'
                    )}
                  />
                </button>
              ) : null}
            </div>
          </div>
        </div>

        {/* Expandable weekly hours */}
        {hasHours && hoursOpen ? (
          <div className="mt-4 overflow-hidden rounded-2xl border border-stone-200/90 bg-stone-50/70 dark:border-stone-700 dark:bg-stone-800/60">
            <div className="flex items-center gap-2 border-b border-stone-200/70 px-4 py-2.5 text-xs font-semibold uppercase tracking-wider text-stone-500 dark:border-stone-700 dark:text-stone-400">
              <Clock className="h-3.5 w-3.5" />
              Weekly Hours
            </div>
            {normalizedHours ? (
              <div className="divide-y divide-stone-200/60 dark:divide-stone-700/60">
                {hoursEntries.map(([day, hours]) => {
                  const isToday = day.toLowerCase() === todayKey;
                  return (
                    <div
                      key={day}
                      className={cn(
                        'flex items-center justify-between px-4 py-2 text-sm',
                        isToday
                          ? 'bg-white font-semibold text-stone-900 dark:bg-stone-800 dark:text-white'
                          : 'text-stone-600 dark:text-stone-300'
                      )}
                    >
                      <span className="capitalize flex items-center gap-2">
                        {day}
                        {isToday ? (
                          <span
                            className="rounded-full px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-white"
                            style={{ backgroundColor: brand }}
                          >
                            Today
                          </span>
                        ) : null}
                      </span>
                      <span>{hours || 'Closed'}</span>
                    </div>
                  );
                })}
              </div>
            ) : fallbackHoursText ? (
              <p className="px-4 py-3 text-sm text-stone-600 dark:text-stone-300">{fallbackHoursText}</p>
            ) : null}
          </div>
        ) : null}

        {/* Description */}
        {fullDescription ? (
          <div className="mt-4">
            <BusinessDescriptionText
              text={fullDescription}
              className="text-[14px] leading-relaxed text-stone-600 dark:text-stone-300 whitespace-pre-line"
            />
          </div>
        ) : null}

        {/* Primary quick actions */}
        <div className="mt-6 flex items-start justify-around gap-1.5 sm:justify-start sm:gap-5">
          {business.phone ? (
            <ContactHrefLink href={buildTelHref(business.phone)} ariaLabel="Call" className={actionBtnClass}>
              <span className={actionCircleClass} style={{ backgroundColor: actionColor }}>
                <Phone className="h-5 w-5" strokeWidth={2.25} />
              </span>
              <span className="text-[12px] font-semibold text-stone-800 dark:text-stone-200">Call</span>
            </ContactHrefLink>
          ) : null}

          {whatsappHref ? (
            <a
              href={whatsappHref}
              target="_blank"
              rel="noopener noreferrer"
              className={actionBtnClass}
              aria-label="WhatsApp"
            >
              <span className={actionCircleClass} style={{ backgroundColor: actionColor }}>
                <WhatsAppIcon className="h-5 w-5" strokeWidth={2.25} />
              </span>
              <span className="text-[12px] font-semibold text-stone-800 dark:text-stone-200">WhatsApp</span>
            </a>
          ) : null}

          {messageHref ? (
            <Link href={messageHref} className={actionBtnClass} aria-label="Message">
              <span className={actionCircleClass} style={{ backgroundColor: actionColor }}>
                <MessageCircle className="h-5 w-5" strokeWidth={2.25} />
              </span>
              <span className="text-[12px] font-semibold text-stone-800 dark:text-stone-200">Message</span>
            </Link>
          ) : null}

          {mapsUrl ? (
            <a
              href={mapsUrl}
              target="_blank"
              rel="noopener noreferrer"
              className={actionBtnClass}
              aria-label="Directions"
            >
              <span className={actionCircleClass} style={{ backgroundColor: actionColor }}>
                <MapIcon className="h-5 w-5" strokeWidth={2.25} />
              </span>
              <span className="text-[12px] font-semibold text-stone-800 dark:text-stone-200">Directions</span>
            </a>
          ) : null}

          {menu.length > 0 ? (
            <button
              type="button"
              onClick={scrollToMenu}
              className={actionBtnClass}
              aria-label="Jump to menu"
            >
              <span className={actionCircleClass} style={{ backgroundColor: brand }}>
                <UtensilsCrossed className="h-5 w-5" strokeWidth={2.25} />
              </span>
              <span className="text-[12px] font-semibold text-stone-800 dark:text-stone-200">Menu</span>
            </button>
          ) : null}
        </div>

        {/* Social & secondary links */}
        {(hasSocials || business.website || showAnnouncementInExtras) ? (
          <div className="mt-5 flex flex-wrap items-center gap-2 border-t border-stone-100 pt-4 dark:border-stone-800">
            {business.instagram ? (
              <a
                href={business.instagram}
                target="_blank"
                rel="noopener noreferrer"
                className={socialChipClass}
                aria-label="Instagram"
              >
                <FaInstagram size={16} />
              </a>
            ) : null}
            {business.facebook ? (
              <a
                href={business.facebook}
                target="_blank"
                rel="noopener noreferrer"
                className={socialChipClass}
                aria-label="Facebook"
              >
                <FaFacebook size={16} />
              </a>
            ) : null}
            {business.tiktok ? (
              <a
                href={business.tiktok}
                target="_blank"
                rel="noopener noreferrer"
                className={socialChipClass}
                aria-label="TikTok"
              >
                <FaTiktok size={15} />
              </a>
            ) : null}
            {business.twitter ? (
              <a
                href={business.twitter}
                target="_blank"
                rel="noopener noreferrer"
                className={socialChipClass}
                aria-label="X"
              >
                <FaXTwitter size={15} />
              </a>
            ) : null}
            {business.website ? (
              <a
                href={
                  business.website.startsWith('http')
                    ? business.website
                    : `https://${business.website}`
                }
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex h-9 items-center gap-1.5 rounded-full bg-stone-100 px-3.5 text-xs font-semibold text-stone-700 ring-1 ring-stone-200/80 transition hover:bg-stone-200/80 dark:bg-stone-800 dark:text-stone-200 dark:ring-stone-700"
              >
                <Globe className="h-3.5 w-3.5" />
                Website
              </a>
            ) : null}
            {showAnnouncementInExtras ? (
              <button
                type="button"
                onClick={() => onOpenCommunity?.()}
                className="inline-flex h-9 items-center gap-1.5 rounded-full bg-stone-100 px-3.5 text-xs font-semibold text-stone-700 ring-1 ring-stone-200/80 transition hover:bg-stone-200/80 dark:bg-stone-800 dark:text-stone-200 dark:ring-stone-700"
              >
                <Megaphone className="h-3.5 w-3.5" />
                Updates
              </button>
            ) : null}
          </div>
        ) : null}

        {/* Modern Interactive Menu Section */}
        {menu.length > 0 ? (
          <section ref={menuSectionRef} className="mt-8 scroll-mt-4">
            {/* Header + interactive toolbar */}
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div>
                <h2 className="text-xl font-extrabold tracking-tight text-stone-900 dark:text-stone-50">
                  Menu
                </h2>
                <p className="mt-0.5 text-xs font-medium text-stone-500 dark:text-stone-400">
                  {hasActiveMenuFilters
                    ? `Showing ${filteredItemCount} of ${menu.length} ${menu.length === 1 ? 'dish' : 'dishes'}`
                    : `${menu.length} ${menu.length === 1 ? 'dish' : 'dishes'}${
                        groupedMenu.length > 1 ? ` across ${groupedMenu.length} categories` : ''
                      }`}
                </p>
              </div>

              <div className="flex items-center gap-2">
                {menu.length > 1 ? (
                  <button
                    type="button"
                    onClick={handleSurpriseMe}
                    className="inline-flex h-9 items-center gap-1.5 rounded-full bg-stone-100 px-3 text-xs font-semibold text-stone-700 ring-1 ring-stone-200/80 transition hover:bg-stone-200/80 active:scale-[0.96] dark:bg-stone-800 dark:text-stone-200 dark:ring-stone-700"
                    title="Pick a random dish"
                  >
                    <Sparkles className="h-3.5 w-3.5" style={{ color: brand }} />
                    <span>Surprise me</span>
                  </button>
                ) : null}

                {/* Grid / List view switcher */}
                <div
                  className="inline-flex items-center rounded-full bg-stone-100 p-0.5 ring-1 ring-stone-200/80 dark:bg-stone-800 dark:ring-stone-700"
                  role="group"
                  aria-label="Menu layout"
                >
                  <button
                    type="button"
                    onClick={() => setMenuViewMode('grid')}
                    aria-pressed={menuViewMode === 'grid'}
                    aria-label="Card view"
                    className={cn(
                      'inline-flex h-8 w-8 items-center justify-center rounded-full transition',
                      menuViewMode === 'grid'
                        ? 'text-white shadow-sm'
                        : 'text-stone-500 hover:text-stone-800 dark:text-stone-400 dark:hover:text-stone-100'
                    )}
                    style={menuViewMode === 'grid' ? { backgroundColor: brand } : undefined}
                  >
                    <LayoutGrid className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setMenuViewMode('list')}
                    aria-pressed={menuViewMode === 'list'}
                    aria-label="List view"
                    className={cn(
                      'inline-flex h-8 w-8 items-center justify-center rounded-full transition',
                      menuViewMode === 'list'
                        ? 'text-white shadow-sm'
                        : 'text-stone-500 hover:text-stone-800 dark:text-stone-400 dark:hover:text-stone-100'
                    )}
                    style={menuViewMode === 'list' ? { backgroundColor: brand } : undefined}
                  >
                    <List className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            </div>

            {/* Search & sort controls */}
            {menu.length > 3 ? (
              <div className="mt-4 flex flex-col gap-2 sm:flex-row sm:items-center">
                <div className="relative flex-1">
                  <Search
                    className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-stone-400"
                    aria-hidden
                  />
                  <input
                    type="search"
                    value={menuSearch}
                    onChange={(e) => setMenuSearch(e.target.value)}
                    placeholder="Search dishes, ingredients..."
                    aria-label="Search menu"
                    className="w-full rounded-full border-0 bg-stone-100 py-2.5 pl-10 pr-10 text-sm font-medium text-stone-900 outline-none ring-1 ring-stone-200/80 placeholder:font-normal placeholder:text-stone-400 focus:bg-white focus:ring-2 focus:ring-stone-300 dark:bg-stone-800 dark:text-stone-100 dark:ring-stone-700 dark:focus:bg-stone-800"
                  />
                  {menuSearch ? (
                    <button
                      type="button"
                      onClick={() => setMenuSearch('')}
                      className="absolute right-2 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-full text-stone-400 hover:bg-stone-200/70 hover:text-stone-600 dark:hover:bg-stone-700"
                      aria-label="Clear menu search"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  ) : null}
                </div>

                <div className="relative shrink-0 sm:w-44">
                  <ArrowUpDown
                    className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-stone-400"
                    aria-hidden
                  />
                  <select
                    value={menuSort}
                    onChange={(e) => setMenuSort(e.target.value as MenuSortMode)}
                    aria-label="Sort menu items"
                    className="w-full appearance-none rounded-full border-0 bg-stone-100 py-2.5 pl-8 pr-8 text-xs font-semibold text-stone-800 outline-none ring-1 ring-stone-200/80 focus:bg-white focus:ring-2 focus:ring-stone-300 dark:bg-stone-800 dark:text-stone-100 dark:ring-stone-700"
                  >
                    <option value="default">Featured order</option>
                    <option value="price_asc">Price: Low to High</option>
                    <option value="price_desc">Price: High to Low</option>
                    <option value="name_asc">Name: A–Z</option>
                  </select>
                  <ChevronDown
                    className="pointer-events-none absolute right-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-stone-400"
                    aria-hidden
                  />
                </div>
              </div>
            ) : null}

            {/* Sticky interactive category filter pills */}
            {(groupedMenu.length > 1 || savedDishIds.length > 0) ? (
              <div className="sticky top-0 z-20 -mx-4 mt-3.5 bg-white/90 px-4 py-2 backdrop-blur-md dark:bg-stone-900/90 sm:-mx-6 sm:px-6">
                <div className="flex gap-2 overflow-x-auto pb-0.5 [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                  <button
                    type="button"
                    onClick={() => setSelectedCategory('__all__')}
                    className={cn(
                      'shrink-0 rounded-full px-3.5 py-1.5 text-xs font-semibold transition active:scale-[0.96]',
                      selectedCategory === '__all__'
                        ? 'text-white shadow-sm'
                        : 'bg-stone-100 text-stone-600 ring-1 ring-stone-200/80 hover:bg-stone-200/70 dark:bg-stone-800 dark:text-stone-300 dark:ring-stone-700'
                    )}
                    style={selectedCategory === '__all__' ? { backgroundColor: brand } : undefined}
                  >
                    All ({menu.length})
                  </button>

                  {savedDishIds.length > 0 ? (
                    <button
                      type="button"
                      onClick={() =>
                        setSelectedCategory(
                          selectedCategory === '__saved__' ? '__all__' : '__saved__'
                        )
                      }
                      className={cn(
                        'inline-flex shrink-0 items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-semibold transition active:scale-[0.96]',
                        selectedCategory === '__saved__'
                          ? 'bg-rose-600 text-white shadow-sm'
                          : 'bg-rose-50 text-rose-700 ring-1 ring-rose-200 hover:bg-rose-100 dark:bg-rose-950/50 dark:text-rose-300 dark:ring-rose-800'
                      )}
                    >
                      <Heart className="h-3 w-3 fill-current" />
                      Saved ({savedDishIds.length})
                    </button>
                  ) : null}

                  {groupedMenu.map((group) => {
                    const active = selectedCategory === group.category;
                    return (
                      <button
                        key={group.category}
                        type="button"
                        onClick={() =>
                          setSelectedCategory(active ? '__all__' : group.category)
                        }
                        className={cn(
                          'shrink-0 rounded-full px-3.5 py-1.5 text-xs font-semibold transition active:scale-[0.96]',
                          active
                            ? 'text-white shadow-sm'
                            : 'bg-stone-100 text-stone-600 ring-1 ring-stone-200/80 hover:bg-stone-200/70 dark:bg-stone-800 dark:text-stone-300 dark:ring-stone-700'
                        )}
                        style={active ? { backgroundColor: brand } : undefined}
                      >
                        {formatCategoryLabel(group.category)}
                        <span
                          className={cn(
                            'ml-1.5 text-[10px] font-bold',
                            active ? 'text-white/80' : 'text-stone-400'
                          )}
                        >
                          {group.items.length}
                        </span>
                      </button>
                    );
                  })}

                  {hasActiveMenuFilters ? (
                    <button
                      type="button"
                      onClick={resetMenuFilters}
                      className="inline-flex shrink-0 items-center gap-1 rounded-full border border-dashed border-stone-300 px-3 py-1.5 text-xs font-semibold text-stone-500 transition hover:border-stone-400 hover:text-stone-800 dark:border-stone-600 dark:text-stone-400"
                    >
                      <X className="h-3 w-3" />
                      Reset
                    </button>
                  ) : null}
                </div>
              </div>
            ) : null}

            {/* Interactive menu items by category */}
            <AnimatePresence mode="wait">
              {filteredGroups.length > 0 ? (
                <motion.div
                  key={`${selectedCategory}-${menuViewMode}-${menuSort}-${normalizedSearch ? 'search' : 'all'}`}
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -4 }}
                  transition={{ duration: 0.2, ease: 'easeOut' }}
                  className="mt-4 space-y-6"
                >
                  {filteredGroups.map((group) => {
                    const isCollapsed =
                      selectedCategory === '__all__' &&
                      !normalizedSearch &&
                      Boolean(collapsedCategories[group.category]);

                    return (
                      <div key={group.category}>
                        <button
                          type="button"
                          onClick={() => toggleCategoryCollapse(group.category)}
                          className="mb-3 flex w-full items-center justify-between gap-2 rounded-xl px-1 py-1 text-left transition hover:bg-stone-50 dark:hover:bg-stone-800/50"
                          aria-expanded={!isCollapsed}
                        >
                          <div className="flex items-center gap-2">
                            <h3 className="text-base font-bold tracking-tight text-stone-900 dark:text-stone-100">
                              {formatCategoryLabel(group.category)}
                            </h3>
                            <span className="rounded-full bg-stone-100 px-2 py-0.5 text-[11px] font-semibold text-stone-500 dark:bg-stone-800 dark:text-stone-400">
                              {group.items.length}
                            </span>
                          </div>
                          {selectedCategory === '__all__' && !normalizedSearch ? (
                            <ChevronDown
                              className={cn(
                                'h-4 w-4 text-stone-400 transition-transform duration-200',
                                isCollapsed && '-rotate-90'
                              )}
                            />
                          ) : null}
                        </button>

                        <AnimatePresence initial={false}>
                          {!isCollapsed ? (
                            <motion.div
                              initial={{ opacity: 0, height: 0 }}
                              animate={{ opacity: 1, height: 'auto' }}
                              exit={{ opacity: 0, height: 0 }}
                              transition={{ duration: 0.22, ease: 'easeOut' }}
                              className="overflow-hidden"
                            >
                              <div
                                className={cn(
                                  menuViewMode === 'grid'
                                    ? 'grid grid-cols-1 gap-3 sm:grid-cols-2'
                                    : 'divide-y divide-stone-200/70 overflow-hidden rounded-2xl border border-stone-200/80 bg-white dark:divide-stone-800 dark:border-stone-800 dark:bg-stone-900'
                                )}
                              >
                                {group.items.map((item) => {
                                  const thumb = item.images?.[0];
                                  const priceText = formatPrice(item.price);
                                  const isSaved = savedDishIds.includes(item.id);
                                  const isCopied = copiedDishId === item.id;
                                  const isHighlighted = highlightedDishId === item.id;

                                  if (menuViewMode === 'list') {
                                    return (
                                      <article
                                        key={item.id}
                                        className={cn(
                                          'group flex items-center gap-3 p-3 transition hover:bg-stone-50 dark:hover:bg-stone-800/60',
                                          isHighlighted && 'ring-2 ring-inset ring-amber-400/80'
                                        )}
                                      >
                                        <button
                                          type="button"
                                          onClick={() => onMenuItemDetails(item)}
                                          className="flex min-w-0 flex-1 items-center gap-3 text-left"
                                        >
                                          {thumb ? (
                                            <div className="h-14 w-14 shrink-0 overflow-hidden rounded-xl bg-stone-100 ring-1 ring-stone-200/70 dark:bg-stone-800 dark:ring-stone-700">
                                              <img
                                                src={thumb}
                                                alt={item.name}
                                                className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
                                                onError={(e) => {
                                                  e.currentTarget.style.display = 'none';
                                                }}
                                              />
                                            </div>
                                          ) : null}
                                          <div className="min-w-0 flex-1">
                                            <h4 className="truncate text-[14px] font-bold text-stone-900 dark:text-stone-100">
                                              {item.name}
                                            </h4>
                                            {item.description ? (
                                              <p className="mt-0.5 line-clamp-1 text-xs text-stone-500 dark:text-stone-400">
                                                {item.description}
                                              </p>
                                            ) : null}
                                          </div>
                                          {priceText ? (
                                            <span
                                              className="shrink-0 text-sm font-bold"
                                              style={{ color: brand }}
                                            >
                                              {priceText}
                                            </span>
                                          ) : null}
                                        </button>

                                        <div className="flex shrink-0 items-center gap-1">
                                          <button
                                            type="button"
                                            onClick={() => toggleSavedDish(item.id)}
                                            aria-label={isSaved ? `Unsave ${item.name}` : `Save ${item.name}`}
                                            aria-pressed={isSaved}
                                            className={cn(
                                              'flex h-8 w-8 items-center justify-center rounded-full transition active:scale-90',
                                              isSaved
                                                ? 'bg-rose-50 text-rose-600 dark:bg-rose-950/60 dark:text-rose-400'
                                                : 'text-stone-400 hover:bg-stone-100 hover:text-stone-700 dark:hover:bg-stone-800'
                                            )}
                                          >
                                            <Heart
                                              className={cn('h-4 w-4', isSaved && 'fill-current')}
                                            />
                                          </button>
                                          <button
                                            type="button"
                                            onClick={() => handleDishShareClick(item)}
                                            aria-label={`Share ${item.name}`}
                                            className="flex h-8 w-8 items-center justify-center rounded-full text-stone-400 transition hover:bg-stone-100 hover:text-stone-700 active:scale-90 dark:hover:bg-stone-800"
                                          >
                                            {isCopied ? (
                                              <Check className="h-3.5 w-3.5 text-emerald-600" />
                                            ) : (
                                              <FaShareAlt className="h-3 w-3" />
                                            )}
                                          </button>
                                        </div>
                                      </article>
                                    );
                                  }

                                  return (
                                    <motion.article
                                      key={item.id}
                                      whileTap={{ scale: 0.985 }}
                                      className={cn(
                                        'group relative flex overflow-hidden rounded-2xl border border-stone-200/80 bg-white p-3.5 shadow-[0_2px_12px_rgba(15,23,42,0.04)] transition hover:border-stone-300 hover:shadow-[0_10px_28px_rgba(15,23,42,0.09)] dark:border-stone-800 dark:bg-stone-900 dark:hover:border-stone-700',
                                        isHighlighted && 'ring-2 ring-amber-400/90'
                                      )}
                                    >
                                      <button
                                        type="button"
                                        onClick={() => onMenuItemDetails(item)}
                                        className="flex min-w-0 flex-1 items-start gap-3 text-left"
                                      >
                                        <div className="flex min-w-0 flex-1 flex-col">
                                          <h4 className="line-clamp-2 text-[15px] font-bold leading-snug text-stone-900 group-hover:text-stone-700 dark:text-stone-100">
                                            {item.name}
                                          </h4>
                                          {item.description ? (
                                            <p className="mt-1 line-clamp-2 text-[13px] leading-relaxed text-stone-500 dark:text-stone-400">
                                              {item.description}
                                            </p>
                                          ) : null}
                                          <div className="mt-3 flex flex-wrap items-center gap-2">
                                            {priceText ? (
                                              <span
                                                className="inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-bold text-white shadow-sm"
                                                style={{ backgroundColor: brand }}
                                              >
                                                {priceText}
                                              </span>
                                            ) : null}
                                            <span className="text-[11px] font-semibold text-stone-400 transition group-hover:text-stone-600 dark:text-stone-500 dark:group-hover:text-stone-300">
                                              View details →
                                            </span>
                                          </div>
                                        </div>

                                        {thumb ? (
                                          <div className="relative h-24 w-24 shrink-0 overflow-hidden rounded-xl bg-stone-100 ring-1 ring-stone-200/70 dark:bg-stone-800 dark:ring-stone-700">
                                            <img
                                              src={thumb}
                                              alt={item.name}
                                              className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
                                              onError={(e) => {
                                                e.currentTarget.style.display = 'none';
                                              }}
                                            />
                                          </div>
                                        ) : null}
                                      </button>

                                      {/* Quick Save & Share overlay actions */}
                                      <div
                                        className={cn(
                                          'absolute flex items-center gap-1',
                                          thumb ? 'bottom-4 right-4' : 'bottom-3 right-3'
                                        )}
                                      >
                                        <button
                                          type="button"
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            toggleSavedDish(item.id);
                                          }}
                                          aria-label={isSaved ? `Unsave ${item.name}` : `Save ${item.name}`}
                                          aria-pressed={isSaved}
                                          className={cn(
                                            'flex h-7 w-7 items-center justify-center rounded-full shadow-sm ring-1 transition active:scale-90',
                                            isSaved
                                              ? 'bg-rose-500 text-white ring-rose-500'
                                              : 'bg-white/95 text-stone-600 ring-stone-200/90 hover:bg-stone-100 hover:text-rose-500 dark:bg-stone-800/95 dark:text-stone-300 dark:ring-stone-700'
                                          )}
                                        >
                                          <Heart
                                            className={cn('h-3.5 w-3.5', isSaved && 'fill-current')}
                                          />
                                        </button>
                                        <button
                                          type="button"
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            handleDishShareClick(item);
                                          }}
                                          aria-label={`Share ${item.name}`}
                                          className="flex h-7 w-7 items-center justify-center rounded-full bg-white/95 text-stone-600 shadow-sm ring-1 ring-stone-200/90 transition hover:bg-stone-100 hover:text-stone-900 active:scale-90 dark:bg-stone-800/95 dark:text-stone-300 dark:ring-stone-700"
                                        >
                                          {isCopied ? (
                                            <Check className="h-3 w-3 text-emerald-600" />
                                          ) : (
                                            <FaShareAlt className="h-3 w-3" />
                                          )}
                                        </button>
                                      </div>
                                    </motion.article>
                                  );
                                })}
                              </div>
                            </motion.div>
                          ) : null}
                        </AnimatePresence>
                      </div>
                    );
                  })}
                </motion.div>
              ) : (
                <motion.div
                  key="empty-menu"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  className="mt-5 rounded-2xl border border-dashed border-stone-200 bg-stone-50/60 px-4 py-10 text-center dark:border-stone-700 dark:bg-stone-800/40"
                >
                  <p className="text-sm font-medium text-stone-500 dark:text-stone-400">
                    {selectedCategory === '__saved__'
                      ? 'No saved dishes yet. Tap the heart on any dish to build your shortlist.'
                      : hasActiveMenuFilters
                        ? 'No dishes match your filters.'
                        : 'Menu coming soon.'}
                  </p>
                  {hasActiveMenuFilters ? (
                    <button
                      type="button"
                      onClick={resetMenuFilters}
                      className="mt-3 inline-flex items-center rounded-full px-4 py-1.5 text-xs font-semibold text-white shadow-sm transition hover:brightness-110"
                      style={{ backgroundColor: brand }}
                    >
                      Reset filters
                    </button>
                  ) : null}
                </motion.div>
              )}
            </AnimatePresence>
          </section>
        ) : null}

        {/* Location & Map card */}
        {business.address?.street ? (
          <section className="mt-8 overflow-hidden rounded-2xl border border-stone-200/80 bg-white shadow-[0_4px_20px_rgba(15,23,42,0.05)] dark:border-stone-800 dark:bg-stone-900">
            <div className="flex items-center justify-between gap-3 px-4 py-3.5">
              <div className="flex min-w-0 items-center gap-2.5">
                <span
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-white"
                  style={{ backgroundColor: brand }}
                >
                  <MapPin className="h-4 w-4" />
                </span>
                <div className="min-w-0">
                  <p className="text-xs font-bold uppercase tracking-wider text-stone-400">
                    Visit Us
                  </p>
                  <p
                    className="truncate text-sm font-semibold text-stone-800 dark:text-stone-100"
                    data-no-translate
                  >
                    {addressLine(business.address)}
                  </p>
                </div>
              </div>
              {mapsUrl ? (
                <a
                  href={mapsUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-stone-100 px-3 py-1.5 text-xs font-semibold text-stone-800 ring-1 ring-stone-200/80 transition hover:bg-stone-200/80 dark:bg-stone-800 dark:text-stone-100 dark:ring-stone-700"
                >
                  <Navigation className="h-3.5 w-3.5" />
                  Directions
                </a>
              ) : null}
            </div>
            <BusinessMap
              embedded
              address={business.address}
              businessId={business.id}
              businessName={business.business_name}
              logoUrl={business.logo_url}
            />
          </section>
        ) : null}
      </div>

      {/* Right slide-over menu drawer */}
      {menuDrawerOpen ? (
        <div
          className="fixed inset-0 z-[80] bg-black/45 backdrop-blur-[2px]"
          onClick={() => setMenuDrawerOpen(false)}
          role="presentation"
        >
          <div
            className="absolute right-0 top-0 flex max-h-[55vh] w-[min(14rem,78vw)] flex-col overflow-y-auto rounded-bl-2xl border-b border-l border-stone-200/80 bg-white px-3 pb-3 pt-[max(0.75rem,env(safe-area-inset-top))] shadow-[-12px_8px_40px_rgba(15,23,42,0.18)] dark:border-stone-700 dark:bg-stone-900"
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-label="Business menu"
          >
            <div className="mb-1 flex justify-end">
              <button
                type="button"
                onClick={() => setMenuDrawerOpen(false)}
                className="rounded-full p-1.5 text-stone-500 hover:bg-stone-100 dark:hover:bg-stone-800"
                aria-label="Close menu"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="space-y-0.5 pb-1">
              <button
                type="button"
                onClick={() => {
                  onShare();
                  setMenuDrawerOpen(false);
                }}
                className="flex w-full items-center justify-between gap-2.5 rounded-lg px-2.5 py-2.5 text-[13px] font-semibold text-stone-800 hover:bg-stone-50 dark:text-stone-100 dark:hover:bg-stone-800"
              >
                <span>Share</span>
                <FaShareAlt className="h-3.5 w-3.5 shrink-0 text-stone-500" />
              </button>
              {business.email ? (
                <ContactHrefLink
                  href={buildMailtoHref(business.email)}
                  ariaLabel="Email"
                  className="flex w-full items-center justify-between gap-2.5 rounded-lg px-2.5 py-2.5 text-[13px] font-semibold text-stone-800 hover:bg-stone-50 dark:text-stone-100 dark:hover:bg-stone-800"
                >
                  <span>Email</span>
                  <Mail className="h-3.5 w-3.5 shrink-0 text-stone-500" />
                </ContactHrefLink>
              ) : null}
              {business.website ? (
                <a
                  href={
                    business.website.startsWith('http')
                      ? business.website
                      : `https://${business.website}`
                  }
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex w-full items-center justify-between gap-2.5 rounded-lg px-2.5 py-2.5 text-[13px] font-semibold text-stone-800 hover:bg-stone-50 dark:text-stone-100 dark:hover:bg-stone-800"
                >
                  <span>Website</span>
                  <Globe className="h-3.5 w-3.5 shrink-0 text-stone-500" />
                </a>
              ) : null}
              <div className="pt-0.5">
                <ReportButton
                  entityType="business"
                  entityId={business.id}
                  entityTitle={business.business_name}
                  variant="text"
                  className="!flex !w-full !flex-row-reverse !items-center !justify-between !gap-2.5 !rounded-lg !px-2.5 !py-2.5 !text-[13px] !font-semibold !text-stone-800 !no-underline hover:!bg-stone-50 hover:!text-stone-800 dark:!text-stone-100 dark:hover:!bg-stone-800"
                />
              </div>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
