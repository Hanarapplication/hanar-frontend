'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { AnimatePresence, motion } from 'framer-motion';
import {
  ArrowUpDown,
  Calendar,
  CarFront,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  Gauge,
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

export type DealershipCarListing = {
  id: string;
  title: string;
  price: string;
  year: string;
  mileage: string;
  condition: string;
  images: string[];
  description?: string;
};

export type DealershipBusinessData = {
  id: string;
  business_name: string;
  slug: string;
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

type DealershipBusinessProfileProps = {
  business: DealershipBusinessData;
  cars: DealershipCarListing[];
  carSearchQuery: string;
  onCarSearchQueryChange: (value: string) => void;
  carSort: string;
  onCarSortChange: (value: string) => void;
  sortOptions: { value: string; label: string }[];
  conditionFilter: string;
  onConditionFilterChange: (value: string) => void;
  conditionOptions: string[];
  visibleCarCount: number;
  accentColor?: string;
  contactActionColor?: string;
  isFavorited: boolean;
  onToggleFavorite: () => void;
  onShare: () => void;
  onOpenQr: () => void;
  onOpenCommunity?: () => void;
  onCarDetails: (car: DealershipCarListing) => void;
  onCarShare: (title: string) => void;
  formatPrice: (raw: string | number | undefined | null) => string;
  loadMoreRef?: React.RefObject<HTMLDivElement | null>;
  isLoadingMore?: boolean;
  carLoadMoreActive?: boolean;
};

type InventoryViewMode = 'grid' | 'list';

const DEFAULT_HERO_IMAGE =
  'https://images.unsplash.com/photo-1492144534655-ae79c964c9d7?w=1200&auto=format&fit=crop';
const PLACEHOLDER_CAR_IMAGE =
  'https://placehold.co/800x500/e2e8f0/64748b?text=Vehicle';

function sanitizeHex(value: string | null | undefined, fallback: string): string {
  const v = String(value || '').trim();
  const normalized = v.startsWith('#') ? v : v ? `#${v}` : '';
  return /^#[0-9a-fA-F]{6}$/i.test(normalized)
    ? `#${normalized.slice(1).toLowerCase()}`
    : fallback;
}

function addressLine(address?: DealershipBusinessData['address']): string {
  if (!address) return '';
  return [address.street, address.city, address.state, address.zip]
    .filter(Boolean)
    .join(', ');
}

function isClosedLabel(hoursText: string): boolean {
  return /\bclosed\b/i.test(hoursText.trim());
}

export default function DealershipBusinessProfile({
  business,
  cars,
  carSearchQuery,
  onCarSearchQueryChange,
  carSort,
  onCarSortChange,
  sortOptions,
  conditionFilter,
  onConditionFilterChange,
  conditionOptions,
  visibleCarCount,
  accentColor,
  contactActionColor,
  isFavorited,
  onToggleFavorite,
  onShare,
  onOpenQr,
  onOpenCommunity,
  onCarDetails,
  onCarShare,
  formatPrice,
  loadMoreRef,
  isLoadingMore,
  carLoadMoreActive,
}: DealershipBusinessProfileProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [heroIndex, setHeroIndex] = useState(0);
  const [hoursOpen, setHoursOpen] = useState(false);
  const [viewMode, setViewMode] = useState<InventoryViewMode>('grid');
  const [savedOnly, setSavedOnly] = useState(false);
  const [savedCarIds, setSavedCarIds] = useState<string[]>([]);
  const [copiedCarId, setCopiedCarId] = useState<string | null>(null);

  const touchStartXRef = useRef<number | null>(null);
  const touchEndXRef = useRef<number | null>(null);
  const heroInteractingRef = useRef(false);
  const inventorySectionRef = useRef<HTMLElement | null>(null);

  const brand = sanitizeHex(accentColor || business.slug_primary_color, '#0f172a');
  const actionColor = sanitizeHex(
    contactActionColor || accentColor || business.slug_primary_color,
    brand
  );

  const fullDescription = useMemo(
    () => (business.description || '').trim().replace(/\s+/g, ' '),
    [business.description]
  );

  const heroImages = useMemo(() => {
    const gallery = (business.images || []).filter(Boolean);
    if (gallery.length) return gallery;
    const fromCars = cars.map((c) => c.images?.[0]).filter(Boolean) as string[];
    if (fromCars.length) return fromCars.slice(0, 6);
    return [DEFAULT_HERO_IMAGE];
  }, [business.images, cars]);

  const heroCount = heroImages.length;
  const activeHeroSrc = heroImages[heroIndex % heroCount] || DEFAULT_HERO_IMAGE;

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
      return parsed && typeof parsed === 'object'
        ? (parsed as Record<string, string>)
        : null;
    } catch {
      return null;
    }
  }, [business.hours]);

  const normalizedHours =
    typeof business.hours === 'object' && business.hours
      ? (business.hours as Record<string, string>)
      : parsedHoursFromString;
  const fallbackHoursText =
    typeof business.hours === 'string' && !parsedHoursFromString
      ? business.hours
      : null;
  const todayKey = new Date()
    .toLocaleDateString('en-US', { weekday: 'long' })
    .toLowerCase();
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

  const chatHref = business.whatsapp
    ? `https://wa.me/${business.whatsapp.replace(/[^\d+]/g, '')}`
    : null;

  const nameIsLong = isBusinessNameLongForHeader(business.business_name);
  const showAnnouncementInHeader = Boolean(onOpenCommunity) && !nameIsLong;
  const showAnnouncementInExtras = Boolean(onOpenCommunity) && nameIsLong;

  const toggleSavedCar = (id: string) => {
    setSavedCarIds((prev) =>
      prev.includes(id) ? prev.filter((itemId) => itemId !== id) : [...prev, id]
    );
  };

  const handleCarShareClick = (car: DealershipCarListing) => {
    onCarShare(car.title);
    setCopiedCarId(car.id);
    window.setTimeout(() => {
      setCopiedCarId((curr) => (curr === car.id ? null : curr));
    }, 1500);
  };

  const resetFilters = () => {
    onCarSearchQueryChange('');
    onConditionFilterChange('');
    onCarSortChange('default');
    setSavedOnly(false);
  };

  const displayedCars = useMemo(() => {
    if (savedOnly) {
      return cars.filter((car) => savedCarIds.includes(car.id));
    }
    return cars.slice(0, visibleCarCount);
  }, [cars, savedOnly, savedCarIds, visibleCarCount]);

  const hasActiveFilters =
    Boolean(carSearchQuery.trim()) ||
    Boolean(conditionFilter) ||
    carSort !== 'default' ||
    savedOnly;

  const scrollToInventory = () => {
    inventorySectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const headerChrome =
    'bg-black/45 ring-1 ring-white/20 backdrop-blur-md shadow-sm';
  const headerIconBtn = `inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-white ${headerChrome} transition hover:bg-black/60 active:scale-[0.95]`;

  const actionBtnClass =
    'flex flex-col items-center gap-1.5 min-w-[4rem] active:scale-[0.96] transition [-webkit-tap-highlight-color:transparent]';
  const actionCircleClass =
    'flex h-12 w-12 items-center justify-center rounded-2xl text-white shadow-[0_8px_20px_-4px_rgba(15,23,42,0.28)] ring-1 ring-white/15 sm:h-[3.25rem] sm:w-[3.25rem]';

  const socialChipClass =
    'inline-flex h-9 w-9 items-center justify-center rounded-full bg-slate-100 text-slate-700 ring-1 ring-slate-200/80 transition hover:bg-slate-200/80 hover:text-slate-900 active:scale-[0.95] dark:bg-slate-800 dark:text-slate-200 dark:ring-slate-700 dark:hover:bg-slate-700';

  return (
    <div className="relative min-h-screen bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      {/* Full-bleed hero carousel */}
      <div
        className="relative h-[42vh] min-h-[17rem] max-h-[27rem] w-full overflow-hidden bg-slate-900 sm:h-[46vh]"
        onTouchStart={handleHeroTouchStart}
        onTouchMove={handleHeroTouchMove}
        onTouchEnd={handleHeroTouchEnd}
      >
        <img
          src={activeHeroSrc}
          alt={business.business_name}
          className="absolute inset-0 h-full w-full object-cover transition-opacity duration-500"
          onError={(e) => {
            e.currentTarget.src = DEFAULT_HERO_IMAGE;
            e.currentTarget.onerror = null;
          }}
        />
        <div className="absolute inset-0 bg-gradient-to-b from-black/55 via-black/10 to-black/60" />

        {/* Floating header bar */}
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
                <div
                  className={cn(
                    'hidden items-center gap-2 rounded-full py-1 pl-1 pr-3.5 sm:flex',
                    headerChrome
                  )}
                >
                  <img
                    src={business.logo_url}
                    alt=""
                    className="h-8 w-8 shrink-0 rounded-full object-cover ring-1 ring-white/30"
                    onError={(e) => {
                      e.currentTarget.style.display = 'none';
                    }}
                  />
                  <span
                    className="max-w-[16rem] truncate text-sm font-semibold text-white"
                    data-no-translate
                  >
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
                className={cn(
                  headerIconBtn,
                  isFavorited ? 'text-rose-400' : 'text-white'
                )}
                aria-label={
                  isFavorited ? 'Remove from favorites' : 'Add to favorites'
                }
              >
                {isFavorited ? (
                  <FaHeart className="h-4 w-4" />
                ) : (
                  <FaRegHeart className="h-4 w-4" />
                )}
              </button>
              <button
                type="button"
                onClick={() => setMenuOpen(true)}
                className={headerIconBtn}
                aria-label="Open menu"
              >
                <Menu className="h-5 w-5" strokeWidth={2.25} />
              </button>
            </div>
          </header>
        </div>

        {/* Hero arrows & dots */}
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
                      active
                        ? 'w-6 bg-white'
                        : 'w-1.5 bg-white/50 hover:bg-white/75'
                    )}
                    aria-label={`Hero image ${i + 1}`}
                  />
                );
              })}
            </div>
          </>
        ) : null}
      </div>

      {/* Overlapping modern showroom sheet */}
      <div className="relative z-10 -mt-8 rounded-t-[2rem] bg-white px-4 pb-[max(2rem,env(safe-area-inset-bottom))] pt-6 shadow-[0_-10px_35px_rgba(15,23,42,0.12)] dark:bg-slate-900 sm:px-6">
        {/* Dealership identity */}
        <div className="flex items-start gap-3.5">
          {business.logo_url ? (
            <div className="h-16 w-16 shrink-0 overflow-hidden rounded-2xl bg-slate-100 shadow-md ring-1 ring-slate-200/80 dark:bg-slate-800 dark:ring-slate-700 sm:h-[4.5rem] sm:w-[4.5rem]">
              <img
                src={business.logo_url}
                alt={business.business_name}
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
              <CarFront className="h-7 w-7" />
            </div>
          )}

          <div className="min-w-0 flex-1">
            <h1
              className="text-2xl font-extrabold leading-tight tracking-tight text-slate-900 dark:text-slate-50 sm:text-[1.7rem]"
              data-no-translate
            >
              {business.business_name}
            </h1>

            <div className="mt-1.5 flex flex-wrap items-center gap-2">
              <span
                className="inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-semibold tracking-wide text-white"
                style={{ backgroundColor: brand }}
              >
                Car Dealership
              </span>

              {cars.length > 0 ? (
                <span className="inline-flex items-center rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-semibold text-slate-700 ring-1 ring-slate-200/80 dark:bg-slate-800 dark:text-slate-200 dark:ring-slate-700">
                  {cars.length} {cars.length === 1 ? 'Vehicle' : 'Vehicles'}
                </span>
              ) : null}

              {hasHours && todayHours ? (
                <button
                  type="button"
                  onClick={() => setHoursOpen((prev) => !prev)}
                  className="inline-flex items-center gap-1.5 rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-700 ring-1 ring-slate-200/80 transition hover:bg-slate-200/70 dark:bg-slate-800 dark:text-slate-200 dark:ring-slate-700"
                  aria-expanded={hoursOpen}
                >
                  <span
                    className={cn(
                      'h-2 w-2 rounded-full',
                      closedToday ? 'bg-rose-500' : 'bg-emerald-500'
                    )}
                    aria-hidden
                  />
                  <span className="max-w-[11rem] truncate sm:max-w-none">
                    {todayHours}
                  </span>
                  <ChevronDown
                    className={cn(
                      'h-3.5 w-3.5 shrink-0 text-slate-500 transition-transform',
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
          <div className="mt-4 overflow-hidden rounded-2xl border border-slate-200/90 bg-slate-50/70 dark:border-slate-700 dark:bg-slate-800/60">
            <div className="flex items-center gap-2 border-b border-slate-200/70 px-4 py-2.5 text-xs font-semibold uppercase tracking-wider text-slate-500 dark:border-slate-700 dark:text-slate-400">
              <Clock className="h-3.5 w-3.5" />
              Showroom Hours
            </div>
            {normalizedHours ? (
              <div className="divide-y divide-slate-200/60 dark:divide-slate-700/60">
                {hoursEntries.map(([day, hours]) => {
                  const isToday = day.toLowerCase() === todayKey;
                  return (
                    <div
                      key={day}
                      className={cn(
                        'flex items-center justify-between px-4 py-2 text-sm',
                        isToday
                          ? 'bg-white font-semibold text-slate-900 dark:bg-slate-800 dark:text-white'
                          : 'text-slate-600 dark:text-slate-300'
                      )}
                    >
                      <span className="flex items-center gap-2 capitalize">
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
              <p className="px-4 py-3 text-sm text-slate-600 dark:text-slate-300">
                {fallbackHoursText}
              </p>
            ) : null}
          </div>
        ) : null}

        {/* Description */}
        {fullDescription ? (
          <div className="mt-4">
            <BusinessDescriptionText
              text={fullDescription}
              className="text-[14px] leading-relaxed text-slate-600 dark:text-slate-300 whitespace-pre-line"
            />
          </div>
        ) : null}

        {/* Primary showroom actions */}
        <div className="mt-6 flex items-start justify-around gap-1.5 sm:justify-start sm:gap-5">
          {business.phone ? (
            <ContactHrefLink
              href={buildTelHref(business.phone)}
              ariaLabel="Call"
              className={actionBtnClass}
            >
              <span
                className={actionCircleClass}
                style={{ backgroundColor: actionColor }}
              >
                <Phone className="h-5 w-5" strokeWidth={2.25} />
              </span>
              <span className="text-[12px] font-semibold text-slate-800 dark:text-slate-200">
                Call
              </span>
            </ContactHrefLink>
          ) : null}

          {chatHref ? (
            <a
              href={chatHref}
              target="_blank"
              rel="noopener noreferrer"
              className={actionBtnClass}
              aria-label="WhatsApp"
            >
              <span
                className={actionCircleClass}
                style={{ backgroundColor: actionColor }}
              >
                <WhatsAppIcon className="h-5 w-5" strokeWidth={2.25} />
              </span>
              <span className="text-[12px] font-semibold text-slate-800 dark:text-slate-200">
                WhatsApp
              </span>
            </a>
          ) : null}

          {messageHref ? (
            <Link href={messageHref} className={actionBtnClass} aria-label="Message">
              <span
                className={actionCircleClass}
                style={{ backgroundColor: actionColor }}
              >
                <MessageCircle className="h-5 w-5" strokeWidth={2.25} />
              </span>
              <span className="text-[12px] font-semibold text-slate-800 dark:text-slate-200">
                Message
              </span>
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
              <span
                className={actionCircleClass}
                style={{ backgroundColor: actionColor }}
              >
                <MapIcon className="h-5 w-5" strokeWidth={2.25} />
              </span>
              <span className="text-[12px] font-semibold text-slate-800 dark:text-slate-200">
                Directions
              </span>
            </a>
          ) : null}

          {cars.length > 0 ? (
            <button
              type="button"
              onClick={scrollToInventory}
              className={actionBtnClass}
              aria-label="Jump to inventory"
            >
              <span
                className={actionCircleClass}
                style={{ backgroundColor: brand }}
              >
                <CarFront className="h-5 w-5" strokeWidth={2.25} />
              </span>
              <span className="text-[12px] font-semibold text-slate-800 dark:text-slate-200">
                Inventory
              </span>
            </button>
          ) : null}
        </div>

        {/* Social & secondary links */}
        {hasSocials || business.website || showAnnouncementInExtras ? (
          <div className="mt-5 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-4 dark:border-slate-800">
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
                className="inline-flex h-9 items-center gap-1.5 rounded-full bg-slate-100 px-3.5 text-xs font-semibold text-slate-700 ring-1 ring-slate-200/80 transition hover:bg-slate-200/80 dark:bg-slate-800 dark:text-slate-200 dark:ring-slate-700"
              >
                <Globe className="h-3.5 w-3.5" />
                Website
              </a>
            ) : null}
            {showAnnouncementInExtras ? (
              <button
                type="button"
                onClick={() => onOpenCommunity?.()}
                className="inline-flex h-9 items-center gap-1.5 rounded-full bg-slate-100 px-3.5 text-xs font-semibold text-slate-700 ring-1 ring-slate-200/80 transition hover:bg-slate-200/80 dark:bg-slate-800 dark:text-slate-200 dark:ring-slate-700"
              >
                <Megaphone className="h-3.5 w-3.5" />
                Updates
              </button>
            ) : null}
          </div>
        ) : null}

        {/* Modern Interactive Inventory Section */}
        <section ref={inventorySectionRef} className="mt-8 scroll-mt-4">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <h2 className="text-xl font-extrabold tracking-tight text-slate-900 dark:text-slate-50">
                Inventory
              </h2>
              <p className="mt-0.5 text-xs font-medium text-slate-500 dark:text-slate-400">
                {savedOnly
                  ? `${displayedCars.length} saved ${displayedCars.length === 1 ? 'vehicle' : 'vehicles'}`
                  : hasActiveFilters
                    ? `${cars.length} matching ${cars.length === 1 ? 'vehicle' : 'vehicles'}`
                    : `${cars.length} ${cars.length === 1 ? 'vehicle' : 'vehicles'} available`}
              </p>
            </div>

            {/* Grid / List view switcher */}
            <div
              className="inline-flex items-center rounded-full bg-slate-100 p-0.5 ring-1 ring-slate-200/80 dark:bg-slate-800 dark:ring-slate-700"
              role="group"
              aria-label="Inventory layout"
            >
              <button
                type="button"
                onClick={() => setViewMode('grid')}
                aria-pressed={viewMode === 'grid'}
                aria-label="Card view"
                className={cn(
                  'inline-flex h-8 w-8 items-center justify-center rounded-full transition',
                  viewMode === 'grid'
                    ? 'text-white shadow-sm'
                    : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-100'
                )}
                style={viewMode === 'grid' ? { backgroundColor: brand } : undefined}
              >
                <LayoutGrid className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setViewMode('list')}
                aria-pressed={viewMode === 'list'}
                aria-label="List view"
                className={cn(
                  'inline-flex h-8 w-8 items-center justify-center rounded-full transition',
                  viewMode === 'list'
                    ? 'text-white shadow-sm'
                    : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-100'
                )}
                style={viewMode === 'list' ? { backgroundColor: brand } : undefined}
              >
                <List className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          {/* Search & sort */}
          <div className="mt-4 flex flex-col gap-2 sm:flex-row sm:items-center">
            <div className="relative flex-1">
              <Search
                className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
                aria-hidden
              />
              <input
                type="search"
                value={carSearchQuery}
                onChange={(e) => onCarSearchQueryChange(e.target.value)}
                placeholder="Search make, model, year..."
                aria-label="Search vehicles"
                className="w-full rounded-full border-0 bg-slate-100 py-2.5 pl-10 pr-10 text-sm font-medium text-slate-900 outline-none ring-1 ring-slate-200/80 placeholder:font-normal placeholder:text-slate-400 focus:bg-white focus:ring-2 focus:ring-slate-300 dark:bg-slate-800 dark:text-slate-100 dark:ring-slate-700"
              />
              {carSearchQuery ? (
                <button
                  type="button"
                  onClick={() => onCarSearchQueryChange('')}
                  className="absolute right-2 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-full text-slate-400 hover:bg-slate-200/70 hover:text-slate-600 dark:hover:bg-slate-700"
                  aria-label="Clear search"
                >
                  <X className="h-4 w-4" />
                </button>
              ) : null}
            </div>

            <div className="relative shrink-0 sm:w-48">
              <ArrowUpDown
                className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400"
                aria-hidden
              />
              <select
                id="dealership-car-sort"
                value={carSort}
                onChange={(e) => onCarSortChange(e.target.value)}
                aria-label="Sort vehicles"
                className="w-full appearance-none rounded-full border-0 bg-slate-100 py-2.5 pl-8 pr-8 text-xs font-semibold text-slate-800 outline-none ring-1 ring-slate-200/80 focus:bg-white focus:ring-2 focus:ring-slate-300 dark:bg-slate-800 dark:text-slate-100 dark:ring-slate-700"
              >
                {sortOptions.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
              <ChevronDown
                className="pointer-events-none absolute right-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400"
                aria-hidden
              />
            </div>
          </div>

          {/* Sticky condition & saved filter pills */}
          {conditionOptions.length > 0 || savedCarIds.length > 0 ? (
            <div className="sticky top-0 z-20 -mx-4 mt-3.5 bg-white/90 px-4 py-2 backdrop-blur-md dark:bg-slate-900/90 sm:-mx-6 sm:px-6">
              <div className="flex gap-2 overflow-x-auto pb-0.5 [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                <button
                  type="button"
                  onClick={() => {
                    onConditionFilterChange('');
                    setSavedOnly(false);
                  }}
                  className={cn(
                    'shrink-0 rounded-full px-3.5 py-1.5 text-xs font-semibold transition active:scale-[0.96]',
                    !conditionFilter && !savedOnly
                      ? 'text-white shadow-sm'
                      : 'bg-slate-100 text-slate-600 ring-1 ring-slate-200/80 hover:bg-slate-200/70 dark:bg-slate-800 dark:text-slate-300 dark:ring-slate-700'
                  )}
                  style={
                    !conditionFilter && !savedOnly
                      ? { backgroundColor: brand }
                      : undefined
                  }
                >
                  All
                </button>

                {savedCarIds.length > 0 ? (
                  <button
                    type="button"
                    onClick={() => setSavedOnly((prev) => !prev)}
                    className={cn(
                      'inline-flex shrink-0 items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-semibold transition active:scale-[0.96]',
                      savedOnly
                        ? 'bg-rose-600 text-white shadow-sm'
                        : 'bg-rose-50 text-rose-700 ring-1 ring-rose-200 hover:bg-rose-100 dark:bg-rose-950/50 dark:text-rose-300 dark:ring-rose-800'
                    )}
                  >
                    <Heart className="h-3 w-3 fill-current" />
                    Saved ({savedCarIds.length})
                  </button>
                ) : null}

                {conditionOptions.map((condition) => {
                  const active = !savedOnly && conditionFilter === condition;
                  return (
                    <button
                      key={condition}
                      type="button"
                      onClick={() => {
                        setSavedOnly(false);
                        onConditionFilterChange(active ? '' : condition);
                      }}
                      className={cn(
                        'shrink-0 rounded-full px-3.5 py-1.5 text-xs font-semibold transition active:scale-[0.96]',
                        active
                          ? 'text-white shadow-sm'
                          : 'bg-slate-100 text-slate-600 ring-1 ring-slate-200/80 hover:bg-slate-200/70 dark:bg-slate-800 dark:text-slate-300 dark:ring-slate-700'
                      )}
                      style={active ? { backgroundColor: brand } : undefined}
                    >
                      {condition}
                    </button>
                  );
                })}

                {hasActiveFilters ? (
                  <button
                    type="button"
                    onClick={resetFilters}
                    className="inline-flex shrink-0 items-center gap-1 rounded-full border border-dashed border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-500 transition hover:border-slate-400 hover:text-slate-800 dark:border-slate-600 dark:text-slate-400"
                  >
                    <X className="h-3 w-3" />
                    Reset
                  </button>
                ) : null}
              </div>
            </div>
          ) : null}

          {/* Vehicle cards / list */}
          <AnimatePresence mode="wait">
            {displayedCars.length > 0 ? (
              <motion.div
                key={`${viewMode}-${savedOnly ? 'saved' : 'all'}-${conditionFilter}-${carSort}`}
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -4 }}
                transition={{ duration: 0.2, ease: 'easeOut' }}
                className={cn(
                  'mt-4',
                  viewMode === 'grid'
                    ? 'grid grid-cols-1 gap-3.5 sm:grid-cols-2'
                    : 'space-y-3'
                )}
              >
                {displayedCars.map((car) => {
                  const isSaved = savedCarIds.includes(car.id);
                  const isCopied = copiedCarId === car.id;
                  const imgSrc = car.images?.[0] || PLACEHOLDER_CAR_IMAGE;

                  if (viewMode === 'list') {
                    return (
                      <article
                        key={car.id}
                        className="group flex items-center gap-3 overflow-hidden rounded-2xl border border-slate-200/80 bg-white p-2.5 shadow-[0_2px_12px_rgba(15,23,42,0.04)] transition hover:border-slate-300 hover:shadow-[0_8px_24px_rgba(15,23,42,0.08)] dark:border-slate-800 dark:bg-slate-900 dark:hover:border-slate-700"
                      >
                        <button
                          type="button"
                          onClick={() => onCarDetails(car)}
                          className="flex min-w-0 flex-1 items-center gap-3 text-left"
                        >
                          <div className="relative h-20 w-24 shrink-0 overflow-hidden rounded-xl bg-slate-100 dark:bg-slate-800">
                            <img
                              src={imgSrc}
                              alt={car.title}
                              className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
                              onError={(e) => {
                                e.currentTarget.src = PLACEHOLDER_CAR_IMAGE;
                                e.currentTarget.onerror = null;
                              }}
                            />
                            {car.condition ? (
                              <span className="absolute left-1.5 top-1.5 rounded-full bg-black/65 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wide text-white backdrop-blur-sm">
                                {car.condition}
                              </span>
                            ) : null}
                          </div>

                          <div className="min-w-0 flex-1">
                            <h3 className="truncate text-[14px] font-bold text-slate-900 dark:text-slate-100">
                              {car.title}
                            </h3>
                            <p
                              className="mt-0.5 text-[15px] font-extrabold"
                              style={{ color: brand }}
                            >
                              {formatPrice(car.price)}
                            </p>
                            <div className="mt-1 flex flex-wrap gap-1.5 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                              {car.year ? <span>{car.year}</span> : null}
                              {car.year && car.mileage ? <span>·</span> : null}
                              {car.mileage ? <span>{car.mileage}</span> : null}
                            </div>
                          </div>
                        </button>

                        <div className="flex shrink-0 flex-col gap-1 pr-0.5">
                          <button
                            type="button"
                            onClick={() => toggleSavedCar(car.id)}
                            aria-label={isSaved ? `Unsave ${car.title}` : `Save ${car.title}`}
                            aria-pressed={isSaved}
                            className={cn(
                              'flex h-8 w-8 items-center justify-center rounded-full transition active:scale-90',
                              isSaved
                                ? 'bg-rose-50 text-rose-600 dark:bg-rose-950/60 dark:text-rose-400'
                                : 'bg-slate-100 text-slate-500 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300'
                            )}
                          >
                            <Heart className={cn('h-4 w-4', isSaved && 'fill-current')} />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleCarShareClick(car)}
                            aria-label={`Share ${car.title}`}
                            className="flex h-8 w-8 items-center justify-center rounded-full bg-slate-100 text-slate-500 transition hover:bg-slate-200 active:scale-90 dark:bg-slate-800 dark:text-slate-300"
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
                      key={car.id}
                      whileTap={{ scale: 0.99 }}
                      className="group flex flex-col overflow-hidden rounded-2xl border border-slate-200/80 bg-white shadow-[0_2px_14px_rgba(15,23,42,0.05)] transition hover:border-slate-300 hover:shadow-[0_12px_30px_rgba(15,23,42,0.1)] dark:border-slate-800 dark:bg-slate-900 dark:hover:border-slate-700"
                    >
                      <div className="relative">
                        <button
                          type="button"
                          onClick={() => onCarDetails(car)}
                          className="block w-full text-left"
                        >
                          <div className="relative aspect-[16/10] w-full overflow-hidden bg-slate-100 dark:bg-slate-800">
                            <img
                              src={imgSrc}
                              alt={car.title}
                              className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-105"
                              onError={(e) => {
                                e.currentTarget.src = PLACEHOLDER_CAR_IMAGE;
                                e.currentTarget.onerror = null;
                              }}
                            />
                            <div className="absolute inset-0 bg-gradient-to-t from-black/35 via-transparent to-transparent" />
                          </div>
                        </button>

                        {car.condition ? (
                          <span className="pointer-events-none absolute left-3 top-3 rounded-full bg-black/60 px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wide text-white backdrop-blur-md">
                            {car.condition}
                          </span>
                        ) : null}

                        <button
                          type="button"
                          onClick={() => toggleSavedCar(car.id)}
                          aria-label={isSaved ? `Unsave ${car.title}` : `Save ${car.title}`}
                          aria-pressed={isSaved}
                          className={cn(
                            'absolute right-3 top-3 flex h-8 w-8 items-center justify-center rounded-full shadow-md backdrop-blur-md transition active:scale-90',
                            isSaved
                              ? 'bg-rose-500 text-white'
                              : 'bg-white/90 text-slate-700 hover:bg-white'
                          )}
                        >
                          <Heart className={cn('h-4 w-4', isSaved && 'fill-current')} />
                        </button>
                      </div>

                      <div className="flex flex-1 flex-col p-3.5">
                        <button
                          type="button"
                          onClick={() => onCarDetails(car)}
                          className="flex-1 text-left"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <h3 className="line-clamp-2 text-[15px] font-bold leading-snug text-slate-900 dark:text-slate-100">
                              {car.title}
                            </h3>
                          </div>

                          <p
                            className="mt-1.5 text-lg font-extrabold tracking-tight"
                            style={{ color: brand }}
                          >
                            {formatPrice(car.price)}
                          </p>

                          {(car.year || car.mileage) ? (
                            <div className="mt-2.5 flex flex-wrap gap-1.5">
                              {car.year ? (
                                <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2.5 py-0.5 text-[12px] font-semibold text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                                  <Calendar className="h-3.5 w-3.5" /> {car.year}
                                </span>
                              ) : null}
                              {car.mileage ? (
                                <span className="inline-flex max-w-full items-center gap-1 truncate rounded-full bg-slate-100 px-2.5 py-0.5 text-[12px] font-semibold text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                                  <Gauge className="h-3.5 w-3.5 shrink-0" />
                                  <span className="truncate">{car.mileage}</span>
                                </span>
                              ) : null}
                            </div>
                          ) : null}
                        </button>

                        <div className="mt-3.5 flex gap-2 border-t border-slate-100 pt-3 dark:border-slate-800">
                          <button
                            type="button"
                            onClick={() => onCarDetails(car)}
                            className="flex-1 rounded-xl py-2 text-[13px] font-semibold text-white shadow-sm transition hover:brightness-110 active:scale-[0.98]"
                            style={{ backgroundColor: brand }}
                          >
                            View details
                          </button>
                          <button
                            type="button"
                            onClick={() => handleCarShareClick(car)}
                            className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-slate-100 text-slate-600 transition hover:bg-slate-200 active:scale-90 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700"
                            aria-label={`Share ${car.title}`}
                          >
                            {isCopied ? (
                              <Check className="h-3.5 w-3.5 text-emerald-600" />
                            ) : (
                              <FaShareAlt className="h-3.5 w-3.5" />
                            )}
                          </button>
                        </div>
                      </div>
                    </motion.article>
                  );
                })}
              </motion.div>
            ) : (
              <motion.div
                key="empty-inventory"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                className="mt-5 rounded-2xl border border-dashed border-slate-200 bg-slate-50/70 px-4 py-10 text-center dark:border-slate-700 dark:bg-slate-800/40"
              >
                <p className="text-sm font-medium text-slate-500 dark:text-slate-400">
                  {savedOnly
                    ? 'No saved vehicles yet. Tap the heart on any vehicle to shortlist it.'
                    : hasActiveFilters
                      ? 'No vehicles match your filters.'
                      : 'No vehicles in inventory yet.'}
                </p>
                {hasActiveFilters ? (
                  <button
                    type="button"
                    onClick={resetFilters}
                    className="mt-3 inline-flex items-center rounded-full px-4 py-1.5 text-xs font-semibold text-white shadow-sm transition hover:brightness-110"
                    style={{ backgroundColor: brand }}
                  >
                    Reset filters
                  </button>
                ) : null}
              </motion.div>
            )}
          </AnimatePresence>

          {!savedOnly && carLoadMoreActive ? (
            <div className="w-full pt-3">
              {isLoadingMore ? (
                <div className="flex justify-center py-4" aria-live="polite">
                  <div
                    className="h-6 w-6 animate-spin rounded-full border-2 border-slate-200 border-t-transparent"
                    style={{ borderTopColor: brand }}
                  />
                </div>
              ) : null}
              <div ref={loadMoreRef} className="h-8 w-full" aria-hidden />
            </div>
          ) : null}
        </section>

        {/* Visit Showroom / Map card */}
        {business.address?.street ? (
          <section className="mt-8 overflow-hidden rounded-2xl border border-slate-200/80 bg-white shadow-[0_4px_20px_rgba(15,23,42,0.05)] dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between gap-3 px-4 py-3.5">
              <div className="flex min-w-0 items-center gap-2.5">
                <span
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-white"
                  style={{ backgroundColor: brand }}
                >
                  <MapPin className="h-4 w-4" />
                </span>
                <div className="min-w-0">
                  <p className="text-xs font-bold uppercase tracking-wider text-slate-400">
                    Visit Showroom
                  </p>
                  <p
                    className="truncate text-sm font-semibold text-slate-800 dark:text-slate-100"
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
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-slate-100 px-3 py-1.5 text-xs font-semibold text-slate-800 ring-1 ring-slate-200/80 transition hover:bg-slate-200/80 dark:bg-slate-800 dark:text-slate-100 dark:ring-slate-700"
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
      {menuOpen ? (
        <div
          className="fixed inset-0 z-[80] bg-black/45 backdrop-blur-[2px]"
          onClick={() => setMenuOpen(false)}
          role="presentation"
        >
          <div
            className="absolute right-0 top-0 flex max-h-[55vh] w-[min(14rem,78vw)] flex-col overflow-y-auto rounded-bl-2xl border-b border-l border-slate-200/80 bg-white px-3 pb-3 pt-[max(0.75rem,env(safe-area-inset-top))] shadow-[-12px_8px_40px_rgba(15,23,42,0.18)] dark:border-slate-700 dark:bg-slate-900"
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-label="Business menu"
          >
            <div className="mb-1 flex justify-end">
              <button
                type="button"
                onClick={() => setMenuOpen(false)}
                className="rounded-full p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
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
                  setMenuOpen(false);
                }}
                className="flex w-full items-center justify-between gap-2.5 rounded-lg px-2.5 py-2.5 text-[13px] font-semibold text-slate-800 hover:bg-slate-50 dark:text-slate-100 dark:hover:bg-slate-800"
              >
                <span>Share</span>
                <FaShareAlt className="h-3.5 w-3.5 shrink-0 text-slate-500" />
              </button>
              {business.email ? (
                <ContactHrefLink
                  href={buildMailtoHref(business.email)}
                  ariaLabel="Email"
                  className="flex w-full items-center justify-between gap-2.5 rounded-lg px-2.5 py-2.5 text-[13px] font-semibold text-slate-800 hover:bg-slate-50 dark:text-slate-100 dark:hover:bg-slate-800"
                >
                  <span>Email</span>
                  <Mail className="h-3.5 w-3.5 shrink-0 text-slate-500" />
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
                  className="flex w-full items-center justify-between gap-2.5 rounded-lg px-2.5 py-2.5 text-[13px] font-semibold text-slate-800 hover:bg-slate-50 dark:text-slate-100 dark:hover:bg-slate-800"
                >
                  <span>Website</span>
                  <Globe className="h-3.5 w-3.5 shrink-0 text-slate-500" />
                </a>
              ) : null}
              <div className="pt-0.5">
                <ReportButton
                  entityType="business"
                  entityId={business.id}
                  entityTitle={business.business_name}
                  variant="text"
                  className="!flex !w-full !flex-row-reverse !items-center !justify-between !gap-2.5 !rounded-lg !px-2.5 !py-2.5 !text-[13px] !font-semibold !text-slate-800 !no-underline hover:!bg-slate-50 hover:!text-slate-800 dark:!text-slate-100 dark:hover:!bg-slate-800"
                />
              </div>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
