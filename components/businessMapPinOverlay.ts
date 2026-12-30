import {
  DEFAULT_BUSINESS_MAP_LOGO,
  escapeHtml,
} from '@/components/businessMapPinStyles';

export type BusinessMapPinData = {
  id: string;
  business_name: string;
  logo_url: string;
  lat: number;
  lon: number;
  phone?: string | null;
  slug?: string;
  distanceMi?: number | null;
  subtitle?: string | null;
  isPremium?: boolean;
};

function formatPinMeta(biz: BusinessMapPinData, milesLabel?: string, awayLabel?: string): string {
  const parts: string[] = [];
  if (typeof biz.distanceMi === 'number' && Number.isFinite(biz.distanceMi)) {
    const unit = milesLabel ? ` ${milesLabel}` : ' mi';
    const suffix = awayLabel ? ` ${awayLabel}` : '';
    parts.push(`${biz.distanceMi.toFixed(1)}${unit}${suffix}`);
  }
  if (biz.subtitle && biz.subtitle.trim()) {
    parts.push(biz.subtitle.trim());
  }
  return parts.join(' · ');
}

export type BusinessPinOverlayLabels = {
  openInMaps?: string;
  viewProfile?: string;
  call?: string;
  close?: string;
  miles?: string;
  away?: string;
};

export type BusinessPinOverlayHandle = google.maps.OverlayView & {
  setSelected: (selected: boolean) => void;
  updateBusiness: (biz: BusinessMapPinData) => void;
  requestDraw: () => void;
};

const ICON_DIRECTIONS =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.25" stroke-linecap="round" stroke-linejoin="round"><polygon points="3 11 22 2 13 21 11 13 3 11"/></svg>';
const ICON_PROFILE =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.25" stroke-linecap="round" stroke-linejoin="round"><path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>';
const ICON_PHONE =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.25" stroke-linecap="round" stroke-linejoin="round"><path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z"/></svg>';
const ICON_CLOSE =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>';

function buildRadialMenuHtml(
  biz: BusinessMapPinData,
  profileHref: string | null,
  labels?: BusinessPinOverlayLabels
) {
  const directionsLabel = escapeHtml(labels?.openInMaps || 'Directions');
  const profileLabel = escapeHtml(labels?.viewProfile || 'View page');
  const callLabel = escapeHtml(labels?.call || 'Call');
  const closeLabel = escapeHtml(labels?.close || 'Close');
  const directionsUrl = `https://www.google.com/maps/dir/?api=1&destination=${biz.lat},${biz.lon}`;
  const phone = (biz.phone || '').trim();
  const safeHref = profileHref ? escapeHtml(profileHref) : '#';

  const callBtn = phone
    ? `<a href="tel:${escapeHtml(phone)}" class="hanar-pin-radial__btn hanar-pin-radial__btn--call" title="${callLabel}" aria-label="${callLabel}" data-radial-action="call"><span class="hanar-pin-radial__icon">${ICON_PHONE}</span><span class="hanar-pin-radial__label">${callLabel}</span></a>`
    : `<span class="hanar-pin-radial__btn hanar-pin-radial__btn--call hanar-pin-radial__btn--disabled" title="${callLabel}" aria-disabled="true"><span class="hanar-pin-radial__icon">${ICON_PHONE}</span><span class="hanar-pin-radial__label">${callLabel}</span></span>`;

  return `
    <div class="hanar-pin-radial__ring" aria-hidden="true">
      <span class="hanar-pin-radial__orbit"></span>
    </div>
    <div class="hanar-pin-radial" data-radial-menu>
      <a href="${escapeHtml(directionsUrl)}" target="_blank" rel="noopener noreferrer" class="hanar-pin-radial__btn hanar-pin-radial__btn--directions" title="${directionsLabel}" aria-label="${directionsLabel}" data-radial-action="directions"><span class="hanar-pin-radial__icon">${ICON_DIRECTIONS}</span><span class="hanar-pin-radial__label">${directionsLabel}</span></a>
      <a href="${safeHref}" class="hanar-pin-radial__btn hanar-pin-radial__btn--profile" title="${profileLabel}" aria-label="${profileLabel}" data-radial-action="profile"><span class="hanar-pin-radial__icon">${ICON_PROFILE}</span><span class="hanar-pin-radial__label">${profileLabel}</span></a>
      ${callBtn}
      <button type="button" class="hanar-pin-radial__btn hanar-pin-radial__btn--close" title="${closeLabel}" aria-label="${closeLabel}" data-radial-action="close"><span class="hanar-pin-radial__icon">${ICON_CLOSE}</span><span class="hanar-pin-radial__label">${closeLabel}</span></button>
    </div>
  `;
}

export function createBusinessPinOverlay(
  biz: BusinessMapPinData,
  map: google.maps.Map,
  options: {
    selected: boolean;
    animationDelayMs: number;
    animateEntry: boolean;
    onClick: () => void;
    onClose?: () => void;
    onViewProfile?: () => void;
    profileHref?: string | null;
    labels?: BusinessPinOverlayLabels;
  }
): BusinessPinOverlayHandle {
  let currentBiz = biz;
  let currentProfileHref = options.profileHref ?? null;
  let lastRadialKey = `${biz.lat}|${biz.lon}|${(biz.phone || '').trim()}|${currentProfileHref || ''}`;

  class BusinessPinOverlay extends google.maps.OverlayView {
    private div: HTMLDivElement | null = null;
    private position: google.maps.LatLng;
    private selected = options.selected;

    constructor() {
      super();
      this.position = new google.maps.LatLng(currentBiz.lat, currentBiz.lon);
    }

    setSelected(selected: boolean) {
      this.selected = selected;
      if (!this.div) return;
      const panes = this.getPanes();
      const targetPane = selected ? panes?.floatPane : panes?.overlayMouseTarget;
      if (targetPane && this.div.parentElement !== targetPane) {
        targetPane.appendChild(this.div);
      }
      this.div.classList.toggle('hanar-business-map-pin--selected', selected);
      if (selected) {
        this.requestDraw();
      }
    }

    updateBusiness(next: BusinessMapPinData) {
      currentBiz = next;
      this.position = new google.maps.LatLng(next.lat, next.lon);
      if (!this.div) return;
      this.div.classList.toggle('hanar-business-map-pin--premium', Boolean(next.isPremium));
      this.div.setAttribute('aria-label', next.business_name);
      const nameEl = this.div.querySelector('.hanar-business-map-pin__name');
      if (nameEl) nameEl.textContent = next.business_name;
      const metaEl = this.div.querySelector('.hanar-business-map-pin__meta');
      const metaText = formatPinMeta(next, options.labels?.miles, options.labels?.away);
      if (metaEl) {
        metaEl.textContent = metaText;
        (metaEl as HTMLElement).style.display = metaText ? '' : 'none';
      }
      const nextRadialKey = `${next.lat}|${next.lon}|${(next.phone || '').trim()}|${currentProfileHref || ''}`;
      if (nextRadialKey !== lastRadialKey) {
        lastRadialKey = nextRadialKey;
        const radialEl = this.div.querySelector('[data-radial-menu]');
        const oldRingEl = this.div.querySelector('.hanar-pin-radial__ring');
        if (radialEl) {
          oldRingEl?.remove();
          radialEl.outerHTML = buildRadialMenuHtml(next, currentProfileHref, options.labels);
          this.bindRadialListeners();
        }
      }
      const img = this.div.querySelector('img');
      if (img) {
        const logoUrl = next.logo_url || DEFAULT_BUSINESS_MAP_LOGO;
        if (img.getAttribute('src') !== logoUrl) {
          img.classList.remove('hanar-business-map-pin__logo--ready');
          const preload = new Image();
          preload.decoding = 'async';
          preload.referrerPolicy = 'no-referrer';
          preload.onload = () => {
            img.src = logoUrl;
            img.classList.add('hanar-business-map-pin__logo--ready');
            this.requestDraw();
          };
          preload.onerror = () => {
            img.src = DEFAULT_BUSINESS_MAP_LOGO;
            img.classList.add('hanar-business-map-pin__logo--ready');
            this.requestDraw();
          };
          preload.src = logoUrl;
        }
      }
      this.requestDraw();
    }

    private bindRadialListeners() {
      if (!this.div) return;
      const stopMapGesture = (e: Event) => {
        e.stopPropagation();
      };
      const ring = this.div.querySelector('.hanar-pin-radial__ring');
      if (ring) {
        ['mousedown', 'pointerdown', 'touchstart', 'click'].forEach((evt) => {
          ring.addEventListener(evt, stopMapGesture);
        });
      }
      const radial = this.div.querySelector('[data-radial-menu]');
      if (!radial) return;
      ['mousedown', 'pointerdown', 'touchstart'].forEach((evt) => {
        radial.addEventListener(evt, stopMapGesture);
      });
      radial.addEventListener('click', (e) => {
        const target = e.target as HTMLElement | null;
        const closeBtn = target?.closest('[data-radial-action="close"]');
        if (closeBtn) {
          e.preventDefault();
          e.stopPropagation();
          options.onClose?.();
          return;
        }
        const profileBtn = target?.closest('[data-radial-action="profile"]');
        if (profileBtn && options.onViewProfile) {
          const me = e as MouseEvent;
          if (!me.metaKey && !me.ctrlKey && !me.shiftKey && !me.altKey && me.button === 0) {
            e.preventDefault();
            e.stopPropagation();
            options.onViewProfile();
            return;
          }
        }
        const disabledBtn = target?.closest('.hanar-pin-radial__btn--disabled');
        if (disabledBtn) {
          e.preventDefault();
          e.stopPropagation();
          return;
        }
        // Let <a> links (directions, profile, call) navigate, but don't trigger pin toggle or map click.
        e.stopPropagation();
      });
    }

    requestDraw() {
      this.draw();
    }

    onAdd() {
      const logoUrl = currentBiz.logo_url || DEFAULT_BUSINESS_MAP_LOGO;
      const name = escapeHtml(currentBiz.business_name);
      const placeholder = DEFAULT_BUSINESS_MAP_LOGO.replace(/"/g, '&quot;');

      this.div = document.createElement('div');
      this.div.className = [
        'hanar-business-map-pin',
        options.animateEntry ? '' : 'hanar-business-map-pin--instant',
        this.selected ? 'hanar-business-map-pin--selected' : '',
        currentBiz.isPremium ? 'hanar-business-map-pin--premium' : '',
      ]
        .filter(Boolean)
        .join(' ');
      if (options.animateEntry) {
        this.div.style.animationDelay = `${options.animationDelayMs}ms`;
      }

      this.div.setAttribute('role', 'button');
      this.div.setAttribute('aria-label', currentBiz.business_name);
      this.div.tabIndex = 0;

      const metaText = formatPinMeta(currentBiz, options.labels?.miles, options.labels?.away);
      this.div.innerHTML = `
        ${buildRadialMenuHtml(currentBiz, currentProfileHref, options.labels)}
        <div class="hanar-business-map-pin__card">
          <div class="hanar-business-map-pin__label-box">
            <p class="hanar-business-map-pin__name">${name}</p>
            <p class="hanar-business-map-pin__meta"${metaText ? '' : ' style="display:none"'}>${escapeHtml(metaText)}</p>
          </div>
          <div class="hanar-business-map-pin__logo-wrap">
            <img src="${placeholder}" alt="" decoding="async" referrerpolicy="no-referrer" />
          </div>
          <span class="hanar-business-map-pin__tail" aria-hidden="true"></span>
        </div>
      `;

      this.bindRadialListeners();

      const img = this.div.querySelector('img');
      if (img) {
        const preload = new Image();
        preload.decoding = 'async';
        preload.referrerPolicy = 'no-referrer';
        preload.onload = () => {
          img.src = logoUrl;
          img.classList.add('hanar-business-map-pin__logo--ready');
          this.requestDraw();
        };
        preload.onerror = () => {
          img.src = DEFAULT_BUSINESS_MAP_LOGO;
          img.classList.add('hanar-business-map-pin__logo--ready');
          this.requestDraw();
        };
        preload.src = logoUrl;
      }

      const activate = (e: Event) => {
        const target = e.target as HTMLElement | null;
        if (target?.closest('[data-radial-menu]') || target?.closest('.hanar-pin-radial__ring')) return;
        e.stopPropagation();
        if (this.selected && options.onClose) {
          options.onClose();
        } else {
          options.onClick();
        }
      };
      this.div.addEventListener('click', activate);
      this.div.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          activate(e);
        }
      });

      const panes = this.getPanes();
      const targetPane = this.selected ? panes?.floatPane : panes?.overlayMouseTarget;
      targetPane?.appendChild(this.div);
    }

    draw() {
      if (!this.div) return;
      const point = this.getProjection()?.fromLatLngToDivPixel(this.position);
      if (!point) return;
      this.div.style.left = `${point.x}px`;
      this.div.style.top = `${point.y}px`;
    }

    onRemove() {
      this.div?.remove();
      this.div = null;
    }
  }

  const overlay = new BusinessPinOverlay() as BusinessPinOverlayHandle;
  overlay.setMap(map);
  return overlay;
}
