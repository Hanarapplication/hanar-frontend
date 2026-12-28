'use client';

import { useEffect, useRef } from 'react';
import BusinessProfileLink from '@/components/BusinessProfileLink';
import { useKeenSlider } from 'keen-slider/react';
import { useLanguage } from '@/context/LanguageContext';
import { t } from '@/utils/translations';
import { cn } from '@/lib/utils';

export type TrendingBusinessSlide = {
  id: string;
  business_name: string;
  slug: string;
  logo_url: string;
  category: string;
  subcategory?: string | null;
};

type TrendingBusinessesSlideshowProps = {
  businesses: TrendingBusinessSlide[];
  getBusinessHref: (biz: TrendingBusinessSlide) => string;
  formatCategoryLabel: (biz: TrendingBusinessSlide) => string;
};

const FALLBACK_LOGO =
  'https://images.unsplash.com/photo-1557426272-fc91fdb8f385?w=800&auto=format&fit=crop';

const AUTOPLAY_MS = 4500;

const SLIDER_OPTIONS = {
  drag: true,
  rubberband: true,
  mode: 'free-snap' as const,
  defaultAnimation: {
    duration: 600,
    easing: (t: number) => 1 - Math.pow(1 - t, 3),
  },
  slides: { perView: 2.35, spacing: 10 },
  breakpoints: {
    '(min-width: 480px)': { slides: { perView: 2.9, spacing: 10 } },
    '(min-width: 768px)': { slides: { perView: 3.6, spacing: 12 } },
    '(min-width: 1024px)': { slides: { perView: 4.4, spacing: 12 } },
  },
};

export default function TrendingBusinessesSlideshow({
  businesses,
  getBusinessHref,
  formatCategoryLabel,
}: TrendingBusinessesSlideshowProps) {
  const { effectiveLang } = useLanguage();
  const isDraggingRef = useRef(false);

  const [sliderRef, slider] = useKeenSlider({
    ...SLIDER_OPTIONS,
    loop: businesses.length > 1,
    dragStarted() {
      isDraggingRef.current = true;
    },
    dragEnded() {
      isDraggingRef.current = false;
    },
  });

  useEffect(() => {
    slider.current?.update();
  }, [businesses, slider]);

  useEffect(() => {
    if (businesses.length < 2) return;
    const timer = window.setInterval(() => {
      if (isDraggingRef.current) return;
      slider.current?.next();
    }, AUTOPLAY_MS);
    return () => window.clearInterval(timer);
  }, [slider, businesses.length]);

  if (businesses.length === 0) return null;

  return (
    <div
      ref={sliderRef}
      className="keen-slider cursor-grab overflow-visible active:cursor-grabbing touch-pan-y"
      aria-roledescription="carousel"
      aria-label={t(effectiveLang, 'Trending businesses')}
    >
      {businesses.map((biz) => (
        <BusinessProfileLink
          key={biz.id}
          href={getBusinessHref(biz)}
          data-keen-slider-clickable
          className={cn(
            'keen-slider__slide group block min-h-0 overflow-hidden rounded-2xl',
            'border border-slate-200/80 bg-white shadow-[0_2px_12px_rgba(15,23,42,0.06)]',
            'transition-all duration-200 ease-out will-change-transform',
            'active:scale-[0.98] md:hover:-translate-y-0.5 md:hover:border-slate-300 md:hover:shadow-[0_10px_24px_rgba(15,23,42,0.1)]',
            'dark:border-slate-700/70 dark:bg-slate-800/90 dark:shadow-none dark:md:hover:border-slate-600'
          )}
          data-no-translate
        >
          <div className="relative flex flex-col items-center px-3 pb-3 pt-4">
            <div className="relative">
              <div className="h-14 w-14 overflow-hidden rounded-2xl border border-amber-300/70 bg-slate-100 shadow-sm ring-2 ring-amber-400/20 transition-transform duration-300 ease-out group-hover:scale-105 dark:border-amber-500/40 dark:bg-slate-700">
                <img
                  src={biz.logo_url || FALLBACK_LOGO}
                  alt={biz.business_name || 'Business'}
                  loading="lazy"
                  decoding="async"
                  draggable={false}
                  className="pointer-events-none h-full w-full object-cover"
                />
              </div>
              <span className="absolute -bottom-1.5 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-full bg-gradient-to-r from-amber-500 to-orange-500 px-2 py-0.5 text-[8px] font-bold uppercase tracking-wider text-white shadow-sm ring-2 ring-white dark:ring-slate-800">
                {t(effectiveLang, 'Premium')}
              </span>
            </div>
            <p className="mt-3.5 line-clamp-2 min-h-[2rem] w-full text-center text-[12px] font-semibold leading-snug tracking-tight text-slate-900 dark:text-slate-100">
              {biz.business_name}
            </p>
            <p className="mt-0.5 line-clamp-1 w-full text-center text-[10px] font-medium text-slate-500 dark:text-slate-400">
              {formatCategoryLabel(biz)}
            </p>
          </div>
        </BusinessProfileLink>
      ))}
    </div>
  );
}
