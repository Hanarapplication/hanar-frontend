'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import Script from 'next/script';
import { useRouter } from 'next/navigation';
import BusinessProfileLink from '@/components/BusinessProfileLink';
import { Maximize2, Minimize2, MapPin, Minus, Navigation, Phone, Plus, User, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { milesToMeters, zoomForRadiusMiles } from '@/lib/businessMapCoords';
import { getDistanceMiles } from '@/lib/geoDistance';
import {
  createBusinessPinOverlay,
  type BusinessPinOverlayHandle,
} from '@/components/businessMapPinOverlay';
import { createUserMapPinOverlay, type UserPinOverlayHandle } from '@/components/userMapPinOverlay';
import { HANAR_AVATAR_URL } from '@/components/Avatar';
import {
  DEFAULT_BUSINESS_MAP_LOGO,
  ensureBusinessMapPinStyles,
} from '@/components/businessMapPinStyles';
import { USA_MAP_BOUNDS } from '@/lib/businessMapCoords';
import { isValidMapAreaBounds, type MapAreaBounds } from '@/lib/mapAreaBounds';
import { hasValidAreaRings, type MapAreaRing } from '@/lib/mapAreaPolygon';
import { spokenLanguagesWithDialects, supportedLanguages } from '@/utils/languages';

function formatSpokenLanguageLabel(code: string): string {
  const normalized = code.trim().toLowerCase();
  if (!normalized) return '';
  const fromSpoken = spokenLanguagesWithDialects.find((l) => l.code.toLowerCase() === normalized);
  if (fromSpoken?.label) return fromSpoken.label;
  const fromSupported = supportedLanguages.find((l) => l.code.toLowerCase() === normalized);
  if (fromSupported?.name) return fromSupported.name;
  return code.trim();
}

export type MapViewportMode = 'usa' | 'area' | 'radius';

const MAP_BOUNDS_MAX_MI = 80;
const MAP_COLLAPSED_PIN_LIMIT = 48;
const MAP_FIT_BOUNDS_MAX_PINS = 120;

export type MapPanelBusiness = {
  id: string;
  business_name: string;
  slug: string;
  logo_url: string;
  lat: number;
  lon: number;
  phone?: string | null;
  distanceMi?: number | null;
  spoken_languages?: string[] | null;
  /** Premium plan — gold ring on map pin. */
  isPremium?: boolean;
};

type BusinessesMapPanelProps = {
  businesses: MapPanelBusiness[];
  /** Quick-select chips (e.g. current search/filter matches). Defaults to `businesses`. */
  chipBusinesses?: MapPanelBusiness[];
  totalRegisteredCount?: number;
  matchingCount?: number;
  pendingGeocodeCount?: number;
  geocoding?: boolean;
  userCoords?: { lat: number; lon: number } | null;
  /** Blue-dot location on map (independent of radius search filter). */
  mapUserCoords?: { lat: number; lon: number } | null;
  /** When false, map user pin always uses the Hanar logo. */
  isLoggedIn?: boolean;
  userAvatarUrl?: string | null;
  onShareMapLocation?: () => void;
  sharingMapLocation?: boolean;
  mapViewCenter?: { lat: number; lon: number } | null;
  mapViewport?: MapViewportMode;
  mapAreaZoom?: number;
  isRadiusMode?: boolean;
  /** Shaded region for city/state/country search (not used in radius/GPS mode). */
  selectedAreaBounds?: MapAreaBounds | null;
  /** City administrative boundary (preferred over rectangular bounds when set). */
  selectedAreaRings?: MapAreaRing[] | null;
  defaultExpanded?: boolean;
  expanded?: boolean;
  onExpandedChange?: (expanded: boolean) => void;
  radiusMiles: number;
  minRadiusMiles?: number;
  maxRadiusMiles?: number;
  onRadiusChange: (miles: number) => void;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  /** Authoritative row for the detail strip under the map (avoids stale map pin pool data). */
  selectedBusiness?: MapPanelBusiness | null;
  getBusinessHref: (biz: MapPanelBusiness) => string;
  /** Rendered at the top of the map card (e.g. location picker). */
  locationBar?: ReactNode;
  /** Search, filters, etc. overlaid on the map surface. */
  mapOverlay?: ReactNode;
  labels: {
    showOnMap: string;
    hideMap: string;
    onMap: string;
    tapToExplore: string;
    noLocations: string;
    noLocationsButMatches: string;
    geocodingAddresses: string;
    radius: string;
    miles: string;
    away: string;
    openInMaps: string;
    viewProfile: string;
    call: string;
    shareMyLocation: string;
    myLocationOnMap: string;
    youLabel: string;
  };
};

function computeBounds(points: { lat: number; lon: number }[]) {
  if (points.length === 0) return null;
  let minLat = points[0].lat;
  let maxLat = points[0].lat;
  let minLon = points[0].lon;
  let maxLon = points[0].lon;
  for (const p of points.slice(1)) {
    minLat = Math.min(minLat, p.lat);
    maxLat = Math.max(maxLat, p.lat);
    minLon = Math.min(minLon, p.lon);
    maxLon = Math.max(maxLon, p.lon);
  }
  const padLat = Math.max((maxLat - minLat) * 0.08, 0.015);
  const padLon = Math.max((maxLon - minLon) * 0.08, 0.015);
  return {
    minLat: minLat - padLat,
    maxLat: maxLat + padLat,
    minLon: minLon - padLon,
    maxLon: maxLon + padLon,
  };
}

function toPercent(
  lat: number,
  lon: number,
  bounds: NonNullable<ReturnType<typeof computeBounds>>
) {
  const y = bounds.maxLat === bounds.minLat ? 0.5 : (bounds.maxLat - lat) / (bounds.maxLat - bounds.minLat);
  const x = bounds.maxLon === bounds.minLon ? 0.5 : (lon - bounds.minLon) / (bounds.maxLon - bounds.minLon);
  return { left: `${Math.min(92, Math.max(8, x * 100))}%`, top: `${Math.min(88, Math.max(12, y * 100))}%` };
}

function areaBoxPercent(
  area: MapAreaBounds,
  bounds: NonNullable<ReturnType<typeof computeBounds>>
) {
  const x1 = ((area.west - bounds.minLon) / (bounds.maxLon - bounds.minLon)) * 100;
  const x2 = ((area.east - bounds.minLon) / (bounds.maxLon - bounds.minLon)) * 100;
  const y1 = ((bounds.maxLat - area.north) / (bounds.maxLat - bounds.minLat)) * 100;
  const y2 = ((bounds.maxLat - area.south) / (bounds.maxLat - bounds.minLat)) * 100;
  const left = Math.min(x1, x2);
  const top = Math.min(y1, y2);
  const width = Math.abs(x2 - x1);
  const height = Math.abs(y2 - y1);
  return {
    left: `${Math.min(92, Math.max(0, left))}%`,
    top: `${Math.min(92, Math.max(0, top))}%`,
    width: `${Math.min(100, Math.max(4, width))}%`,
    height: `${Math.min(100, Math.max(4, height))}%`,
  };
}

type AreaHighlightLayer = {
  polygons: google.maps.Polygon[];
};

function clearAreaHighlight(layer: AreaHighlightLayer | null) {
  if (!layer) return;
  layer.polygons.forEach((polygon) => polygon.setMap(null));
}

const AREA_HIGHLIGHT_FILL = '#be185d';

function pathsForArea(bounds: MapAreaBounds, rings?: MapAreaRing[] | null): MapAreaRing[] {
  if (hasValidAreaRings(rings)) return rings;
  return [
    [
      { lat: bounds.north, lng: bounds.west },
      { lat: bounds.north, lng: bounds.east },
      { lat: bounds.south, lng: bounds.east },
      { lat: bounds.south, lng: bounds.west },
    ],
  ];
}

function createSelectedAreaHighlight(
  map: google.maps.Map,
  bounds: MapAreaBounds,
  rings?: MapAreaRing[] | null
): AreaHighlightLayer {
  const polygons = pathsForArea(bounds, rings).map(
    (paths) =>
      new google.maps.Polygon({
        paths,
        map,
        clickable: false,
        fillColor: AREA_HIGHLIGHT_FILL,
        fillOpacity: 0.14,
        strokeOpacity: 0,
        strokeWeight: 0,
      })
  );

  return { polygons };
}

type ViewportPadding = { top: number; right: number; bottom: number; left: number };

type ViewportTarget =
  | {
      kind: 'bounds';
      south: number;
      west: number;
      north: number;
      east: number;
      padding: ViewportPadding;
      minZoom?: number;
    }
  | { kind: 'center'; lat: number; lng: number; zoom: number };

function enforceMinZoom(map: google.maps.Map, minZoom?: number) {
  if (minZoom == null) return;
  const z = map.getZoom();
  if (z != null && z < minZoom) map.setZoom(minZoom);
}

function applyViewportTarget(map: google.maps.Map, target: ViewportTarget) {
  if (target.kind === 'bounds') {
    map.fitBounds(
      new google.maps.LatLngBounds(
        { lat: target.south, lng: target.west },
        { lat: target.north, lng: target.east }
      ),
      target.padding
    );
    if (target.minZoom != null) {
      google.maps.event.addListenerOnce(map, 'idle', () => enforceMinZoom(map, target.minZoom));
    }
    return;
  }
  map.setCenter({ lat: target.lat, lng: target.lng });
  map.setZoom(target.zoom);
}

function scheduleViewportAnimation(map: google.maps.Map, target: ViewportTarget, timers: number[]) {
  const currentZoom = map.getZoom() ?? 8;
  map.setZoom(Math.max(3, currentZoom - 2));

  timers.push(
    window.setTimeout(() => {
      if (target.kind === 'bounds') {
        map.panTo({
          lat: (target.north + target.south) / 2,
          lng: (target.east + target.west) / 2,
        });
        timers.push(window.setTimeout(() => applyViewportTarget(map, target), 300));
      } else {
        map.panTo({ lat: target.lat, lng: target.lng });
        timers.push(window.setTimeout(() => map.setZoom(target.zoom), 300));
      }
    }, 200)
  );
}

type ViewportComputeInput = {
  pinsForView: MapPanelBusiness[];
  mapViewCenter?: { lat: number; lon: number } | null;
  mapViewport: MapViewportMode;
  mapAreaZoom: number;
  radiusMiles: number;
  isRadiusMode: boolean;
  userCoords?: { lat: number; lon: number } | null;
  youOnMap?: { lat: number; lon: number } | null;
  showSelectedArea: boolean;
  selectedAreaBounds?: MapAreaBounds | null;
};

function computeViewportTarget(input: ViewportComputeInput): ViewportTarget | null {
  const {
    pinsForView,
    mapViewCenter,
    mapViewport,
    mapAreaZoom,
    radiusMiles,
    isRadiusMode,
    userCoords,
    youOnMap,
    showSelectedArea,
    selectedAreaBounds,
  } = input;

  const userLatLng = isRadiusMode && userCoords ? { lat: userCoords.lat, lng: userCoords.lon } : null;
  const myLatLng = youOnMap ? { lat: youOnMap.lat, lng: youOnMap.lon } : null;
  const anchor = mapViewCenter;
  const boundsPins = pinsForView;
  const canFitBounds = boundsPins.length > 0 && boundsPins.length <= MAP_FIT_BOUNDS_MAX_PINS;

  const extendBox = (box: { south: number; west: number; north: number; east: number }) => {
    let { south, west, north, east } = box;
    const extend = (lat: number, lng: number) => {
      south = Math.min(south, lat);
      north = Math.max(north, lat);
      west = Math.min(west, lng);
      east = Math.max(east, lng);
    };
    boundsPins.forEach((biz) => extend(biz.lat, biz.lon));
    if (myLatLng) extend(myLatLng.lat, myLatLng.lng);
    if (anchor) extend(anchor.lat, anchor.lon);
    return { south, west, north, east };
  };

  const boxFromPins = () => {
    let south = Infinity;
    let west = Infinity;
    let north = -Infinity;
    let east = -Infinity;
    return extendBox({ south, west, north, east });
  };

  const areaPad = { top: 132, right: 24, bottom: 56, left: 24 };
  const radiusPad = { top: 132, right: 32, bottom: 64, left: 32 };
  const usaPad = { top: 132, right: 20, bottom: 48, left: 20 };

  if (mapViewport === 'usa') {
    return {
      kind: 'bounds',
      south: USA_MAP_BOUNDS.south,
      west: USA_MAP_BOUNDS.west,
      north: USA_MAP_BOUNDS.north,
      east: USA_MAP_BOUNDS.east,
      padding: usaPad,
    };
  }

  if (!userLatLng) {
    if (mapViewport === 'area' && showSelectedArea && selectedAreaBounds) {
      const center = anchor ?? {
        lat: (selectedAreaBounds.north + selectedAreaBounds.south) / 2,
        lon: (selectedAreaBounds.east + selectedAreaBounds.west) / 2,
      };
      // City picks: geocoder viewports are often huge — use a fixed city zoom instead.
      if (mapAreaZoom >= 9) {
        return { kind: 'center', lat: center.lat, lng: center.lon, zoom: mapAreaZoom };
      }
      return {
        kind: 'bounds',
        south: selectedAreaBounds.south,
        west: selectedAreaBounds.west,
        north: selectedAreaBounds.north,
        east: selectedAreaBounds.east,
        padding: areaPad,
        minZoom: mapAreaZoom,
      };
    }
    if (mapViewport === 'area' && anchor) {
      return { kind: 'center', lat: anchor.lat, lng: anchor.lon, zoom: mapAreaZoom };
    }
    if (boundsPins.length === 0 && myLatLng) {
      return { kind: 'center', lat: myLatLng.lat, lng: myLatLng.lng, zoom: 12 };
    }
    if (boundsPins.length === 0 && anchor) {
      return { kind: 'center', lat: anchor.lat, lng: anchor.lon, zoom: mapAreaZoom };
    }
    if (boundsPins.length === 1) {
      return { kind: 'center', lat: boundsPins[0].lat, lng: boundsPins[0].lon, zoom: 13 };
    }
    if (canFitBounds) {
      return { kind: 'bounds', ...boxFromPins(), padding: areaPad };
    }
    if (myLatLng) {
      return { kind: 'center', lat: myLatLng.lat, lng: myLatLng.lng, zoom: 12 };
    }
    if (anchor) {
      return { kind: 'center', lat: anchor.lat, lng: anchor.lon, zoom: mapAreaZoom };
    }
    return null;
  }

  const latPad = radiusMiles / 69;
  const lonPad = radiusMiles / (69 * Math.max(0.35, Math.cos((userLatLng.lat * Math.PI) / 180)));
  return {
    kind: 'bounds',
    south: userLatLng.lat - latPad,
    north: userLatLng.lat + latPad,
    west: userLatLng.lng - lonPad,
    east: userLatLng.lng + lonPad,
    padding: radiusPad,
  };
}

/** Bounds for preview: USA, user + radius, selected area, or business pins. */
function previewBounds(
  businesses: MapPanelBusiness[],
  mapUserCoords: { lat: number; lon: number } | null | undefined,
  userCoords: { lat: number; lon: number } | null | undefined,
  mapViewCenter: { lat: number; lon: number } | null | undefined,
  radiusMiles: number,
  isRadiusMode: boolean,
  mapViewport: MapViewportMode,
  selectedAreaBounds?: MapAreaBounds | null
) {
  if (mapViewport === 'usa') {
    return computeBounds([
      { lat: USA_MAP_BOUNDS.south, lon: USA_MAP_BOUNDS.west },
      { lat: USA_MAP_BOUNDS.north, lon: USA_MAP_BOUNDS.east },
    ]);
  }

  const pts: { lat: number; lon: number }[] = businesses.map((b) => ({ lat: b.lat, lon: b.lon }));
  if (isValidMapAreaBounds(selectedAreaBounds) && mapViewport === 'area' && !isRadiusMode) {
    pts.push(
      { lat: selectedAreaBounds.north, lon: selectedAreaBounds.west },
      { lat: selectedAreaBounds.south, lon: selectedAreaBounds.east },
      { lat: selectedAreaBounds.north, lon: selectedAreaBounds.east },
      { lat: selectedAreaBounds.south, lon: selectedAreaBounds.west }
    );
  }
  const youAreHere = mapUserCoords ?? (isRadiusMode && userCoords ? userCoords : null);
  if (youAreHere) {
    pts.push({ lat: youAreHere.lat, lon: youAreHere.lon });
  }
  if (isRadiusMode && userCoords) {
    pts.push({ lat: userCoords.lat, lon: userCoords.lon });
    const latPad = radiusMiles / 69;
    const lonPad = radiusMiles / (69 * Math.max(0.35, Math.cos((userCoords.lat * Math.PI) / 180)));
    pts.push(
      { lat: userCoords.lat + latPad, lon: userCoords.lon },
      { lat: userCoords.lat - latPad, lon: userCoords.lon },
      { lat: userCoords.lat, lon: userCoords.lon + lonPad },
      { lat: userCoords.lat, lon: userCoords.lon - lonPad }
    );
  } else if (mapViewCenter) {
    pts.push({ lat: mapViewCenter.lat, lon: mapViewCenter.lon });
    const latPad = 0.12;
    const lonPad = 0.12;
    pts.push(
      { lat: mapViewCenter.lat + latPad, lon: mapViewCenter.lon },
      { lat: mapViewCenter.lat - latPad, lon: mapViewCenter.lon },
      { lat: mapViewCenter.lat, lon: mapViewCenter.lon + lonPad },
      { lat: mapViewCenter.lat, lon: mapViewCenter.lon - lonPad }
    );
  }
  return computeBounds(pts);
}

export default function BusinessesMapPanel({
  businesses,
  chipBusinesses,
  totalRegisteredCount = 0,
  matchingCount = 0,
  pendingGeocodeCount = 0,
  geocoding = false,
  userCoords,
  mapUserCoords,
  isLoggedIn = false,
  userAvatarUrl,
  onShareMapLocation,
  sharingMapLocation = false,
  mapViewCenter,
  mapViewport = 'usa',
  mapAreaZoom = 10,
  isRadiusMode = false,
  selectedAreaBounds = null,
  selectedAreaRings = null,
  defaultExpanded = false,
  expanded: expandedProp,
  onExpandedChange,
  radiusMiles,
  minRadiusMiles = 5,
  maxRadiusMiles = 100,
  onRadiusChange,
  selectedId,
  onSelect,
  selectedBusiness,
  getBusinessHref,
  locationBar,
  mapOverlay,
  labels,
}: BusinessesMapPanelProps) {
  const router = useRouter();
  const [internalExpanded, setInternalExpanded] = useState(defaultExpanded);
  const suppressExpandRef = useRef(false);
  const toggleLockRef = useRef(false);
  const [mapInteractionLocked, setMapInteractionLocked] = useState(false);
  const isExpandedControlled = expandedProp !== undefined;
  const expanded = isExpandedControlled ? expandedProp : internalExpanded;

  useEffect(() => {
    if (isExpandedControlled && expandedProp !== undefined) {
      setInternalExpanded(expandedProp);
    }
  }, [isExpandedControlled, expandedProp]);

  const setExpanded = useCallback(
    (value: boolean) => {
      if (!isExpandedControlled) setInternalExpanded(value);
      onExpandedChange?.(value);
    },
    [isExpandedControlled, onExpandedChange]
  );

  const toggleExpanded = useCallback(() => {
    if (toggleLockRef.current) return;
    toggleLockRef.current = true;
    window.setTimeout(() => {
      toggleLockRef.current = false;
    }, 500);

    const next = !expanded;
    if (!next) {
      suppressExpandRef.current = true;
      setMapInteractionLocked(true);
      window.setTimeout(() => {
        suppressExpandRef.current = false;
        setMapInteractionLocked(false);
      }, 600);
    }
    setExpanded(next);
  }, [expanded, setExpanded]);
  const mapRef = useRef<HTMLDivElement>(null);
  const mapInstanceRef = useRef<google.maps.Map | null>(null);
  const pinOverlaysRef = useRef<Map<string, BusinessPinOverlayHandle>>(new Map());
  const knownPinIdsRef = useRef<Set<string>>(new Set());
  const mapListenersRef = useRef<google.maps.MapsEventListener[]>([]);
  const circleRef = useRef<google.maps.Circle | null>(null);
  const areaHighlightRef = useRef<AreaHighlightLayer | null>(null);
  const userOverlayRef = useRef<UserPinOverlayHandle | null>(null);
  const viewportAnimTimersRef = useRef<number[]>([]);
  const lastLocationViewportKeyRef = useRef<string | null>(null);
  const [scriptReady, setScriptReady] = useState(
    () => typeof window !== 'undefined' && Boolean(window.google?.maps)
  );
  const [mapError, setMapError] = useState<string | null>(null);
  const apiKey = process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY;

  const chips = chipBusinesses ?? businesses;

  const pinsForView = useMemo(
    () => (expanded ? businesses : businesses.slice(0, MAP_COLLAPSED_PIN_LIMIT)),
    [businesses, expanded]
  );

  const youOnMap = mapUserCoords ?? (isRadiusMode && userCoords ? userCoords : null);
  const youAvatar = isLoggedIn && userAvatarUrl ? userAvatarUrl : HANAR_AVATAR_URL;

  const showSelectedArea =
    mapViewport === 'area' && !isRadiusMode && isValidMapAreaBounds(selectedAreaBounds);

  const previewMapBounds = useMemo(
    () =>
      previewBounds(
        pinsForView,
        mapUserCoords,
        userCoords,
        mapViewCenter,
        radiusMiles,
        isRadiusMode,
        mapViewport,
        selectedAreaBounds
      ),
    [pinsForView, mapUserCoords, userCoords, mapViewCenter, radiusMiles, isRadiusMode, mapViewport, selectedAreaBounds]
  );

  const previewAreaBox = useMemo(() => {
    if (!showSelectedArea || !previewMapBounds || !selectedAreaBounds) return null;
    // Collapsed map cannot draw the city polygon; skip the misleading bbox overlay.
    if (hasValidAreaRings(selectedAreaRings)) return null;
    return areaBoxPercent(selectedAreaBounds, previewMapBounds);
  }, [showSelectedArea, previewMapBounds, selectedAreaBounds, selectedAreaRings]);

  const selected = useMemo(() => {
    if (selectedBusiness) return selectedBusiness;
    if (!selectedId) return null;
    const id = String(selectedId);
    return (
      businesses.find((b) => String(b.id) === id) ??
      chips.find((b) => String(b.id) === id) ??
      null
    );
  }, [selectedBusiness, businesses, chips, selectedId]);

  const handleZoomBy = useCallback((delta: number) => {
    const map = mapInstanceRef.current;
    if (!map) return;
    const current = map.getZoom();
    if (typeof current !== 'number') return;
    map.setZoom(Math.max(2, Math.min(20, current + delta)));
  }, []);

  const clearMapListeners = useCallback(() => {
    mapListenersRef.current.forEach((listener) => listener.remove());
    mapListenersRef.current = [];
  }, []);

  const requestPinRedraw = useCallback(() => {
    pinOverlaysRef.current.forEach((overlay) => overlay.requestDraw());
    userOverlayRef.current?.requestDraw();
  }, []);

  const ensureMap = useCallback((): google.maps.Map | null => {
    if (!window.google || !mapRef.current) return null;
    if (!mapInstanceRef.current) {
      mapInstanceRef.current = new window.google.maps.Map(mapRef.current, {
        mapTypeControl: false,
        streetViewControl: false,
        fullscreenControl: false,
        zoomControl: false,
        rotateControl: false,
        cameraControl: false,
        clickableIcons: false,
        keyboardShortcuts: false,
        styles: [
          { featureType: 'poi', stylers: [{ visibility: 'off' }] },
          { featureType: 'transit', stylers: [{ visibility: 'off' }] },
        ],
      });
      clearMapListeners();
      const map = mapInstanceRef.current;
      const redraw = () => requestPinRedraw();
      mapListenersRef.current.push(
        map.addListener('idle', redraw),
        map.addListener('tilesloaded', redraw),
        map.addListener('click', () => onSelect(null))
      );
    }
    return mapInstanceRef.current;
  }, [clearMapListeners, requestPinRedraw]);

  const cancelViewportAnimation = useCallback(() => {
    viewportAnimTimersRef.current.forEach((id) => window.clearTimeout(id));
    viewportAnimTimersRef.current = [];
  }, []);

  const applyViewport = useCallback(
    (map: google.maps.Map, animate = false) => {
      const target = computeViewportTarget({
        pinsForView,
        mapViewCenter,
        mapViewport,
        mapAreaZoom,
        radiusMiles,
        isRadiusMode,
        userCoords,
        youOnMap,
        showSelectedArea,
        selectedAreaBounds,
      });
      if (!target) return;

      cancelViewportAnimation();
      if (animate) {
        const timers: number[] = [];
        viewportAnimTimersRef.current = timers;
        scheduleViewportAnimation(map, target, timers);
      } else {
        applyViewportTarget(map, target);
      }
    },
    [pinsForView, mapViewCenter, mapViewport, mapAreaZoom, radiusMiles, isRadiusMode, userCoords, youOnMap, showSelectedArea, selectedAreaBounds, cancelViewportAnimation]
  );

  const syncUserLocationLayer = useCallback(
    (map: google.maps.Map) => {
      if (circleRef.current) {
        circleRef.current.setMap(null);
        circleRef.current = null;
      }
      if (areaHighlightRef.current) {
        clearAreaHighlight(areaHighlightRef.current);
        areaHighlightRef.current = null;
      }
      if (userOverlayRef.current) {
        userOverlayRef.current.setMap(null);
        userOverlayRef.current = null;
      }

      const markerLatLng = youOnMap ? { lat: youOnMap.lat, lng: youOnMap.lon } : null;
      const radiusCenter =
        isRadiusMode && userCoords ? { lat: userCoords.lat, lng: userCoords.lon } : null;

      if (showSelectedArea && selectedAreaBounds) {
        areaHighlightRef.current = createSelectedAreaHighlight(map, selectedAreaBounds, selectedAreaRings);
      } else if (radiusCenter) {
        circleRef.current = new window.google.maps.Circle({
          map,
          center: radiusCenter,
          radius: milesToMeters(radiusMiles),
          fillColor: '#64748b',
          fillOpacity: 0.06,
          strokeColor: '#64748b',
          strokeOpacity: 0.45,
          strokeWeight: 1,
          clickable: false,
        });
      }

      if (markerLatLng) {
        userOverlayRef.current = createUserMapPinOverlay(youOnMap!.lat, youOnMap!.lon, map, {
          avatarUrl: youAvatar,
          label: labels.youLabel,
        });
      }
    },
    [youOnMap, youAvatar, isRadiusMode, userCoords, radiusMiles, labels.youLabel, showSelectedArea, selectedAreaBounds, selectedAreaRings]
  );

  const syncPins = useCallback(() => {
    const map = ensureMap();
    if (!map) return;

    syncUserLocationLayer(map);

    const overlays = pinOverlaysRef.current;
    const nextIds = new Set(pinsForView.map((p) => p.id));
    const knownIds = knownPinIdsRef.current;

    for (const [id, overlay] of overlays) {
      if (!nextIds.has(id)) {
        overlay.setMap(null);
        overlays.delete(id);
        knownIds.delete(id);
      }
    }

    let newPinCount = 0;
    pinsForView.forEach((biz, index) => {
      const langs = (biz.spoken_languages || [])
        .map(formatSpokenLanguageLabel)
        .filter(Boolean)
        .slice(0, 2);
      const pinData = {
        ...biz,
        subtitle: langs.length > 0 ? langs.join(' · ') : null,
      };
      const existing = overlays.get(biz.id);
      if (existing) {
        existing.updateBusiness(pinData);
        existing.setSelected(String(selectedId) === String(biz.id));
        return;
      }

      const isNew = !knownIds.has(biz.id);
      if (isNew) newPinCount += 1;

      const overlay = createBusinessPinOverlay(pinData, map, {
        selected: String(selectedId) === String(biz.id),
        animationDelayMs: Math.min(newPinCount * 40, 800),
        animateEntry: isNew,
        onClick: () => onSelect(biz.id),
        onClose: () => onSelect(null),
        onViewProfile: () => router.push(getBusinessHref(biz)),
        profileHref: getBusinessHref(biz),
        labels: {
          openInMaps: labels.openInMaps,
          viewProfile: labels.viewProfile,
          call: labels.call,
          close: 'Close',
          miles: labels.miles,
          away: labels.away,
        },
      });
      overlays.set(biz.id, overlay);
      knownIds.add(biz.id);
    });

    window.google.maps.event.trigger(map, 'resize');
    requestPinRedraw();
  }, [
    ensureMap,
    syncUserLocationLayer,
    pinsForView,
    selectedId,
    onSelect,
    getBusinessHref,
    labels.openInMaps,
    labels.viewProfile,
    labels.call,
    requestPinRedraw,
    router,
    youAvatar,
  ]);

  const viewportKey = useMemo(
    () =>
      [
        mapViewport,
        mapViewCenter?.lat,
        mapViewCenter?.lon,
        mapAreaZoom,
        radiusMiles,
        isRadiusMode,
        userCoords?.lat,
        userCoords?.lon,
        youOnMap?.lat,
        youOnMap?.lon,
        expanded,
        selectedAreaBounds?.north,
        selectedAreaBounds?.south,
        selectedAreaBounds?.east,
        selectedAreaBounds?.west,
      ].join('|'),
    [
      mapViewport,
      mapViewCenter,
      mapAreaZoom,
      radiusMiles,
      isRadiusMode,
      userCoords,
      youOnMap,
      expanded,
      selectedAreaBounds,
    ]
  );

  const locationViewportKey = useMemo(
    () =>
      [
        mapViewport,
        mapViewCenter?.lat,
        mapViewCenter?.lon,
        selectedAreaBounds?.north,
        selectedAreaBounds?.south,
        selectedAreaBounds?.east,
        selectedAreaBounds?.west,
        isRadiusMode ? userCoords?.lat : null,
        isRadiusMode ? userCoords?.lon : null,
      ].join('|'),
    [mapViewport, mapViewCenter, selectedAreaBounds, isRadiusMode, userCoords]
  );

  const lastViewportKeyRef = useRef('');

  const lastCenteredSelectedIdRef = useRef<string | null>(null);

  useEffect(() => {
    if (!expanded || !scriptReady || !apiKey) return;
    if (!selectedId || !selected) {
      lastCenteredSelectedIdRef.current = null;
      return;
    }
    const id = String(selected.id);
    if (lastCenteredSelectedIdRef.current === id) return;
    const map = mapInstanceRef.current;
    if (!map) return;
    lastCenteredSelectedIdRef.current = id;
    router.prefetch(getBusinessHref(selected));
    map.panTo({ lat: selected.lat, lng: selected.lon });
    // Slight upward offset so the popped pin + name pill sit visually centered below the top search bar.
    window.setTimeout(() => {
      mapInstanceRef.current?.panBy(0, -40);
    }, 120);
  }, [expanded, scriptReady, apiKey, selectedId, selected, router, getBusinessHref]);

  useEffect(() => {
    if (!expanded || !scriptReady || !apiKey) return;
    syncPins();
  }, [
    expanded,
    scriptReady,
    apiKey,
    syncPins,
    pinsForView,
    selectedId,
    youOnMap?.lat,
    youOnMap?.lon,
    isRadiusMode,
    userCoords?.lat,
    userCoords?.lon,
    radiusMiles,
  ]);

  useEffect(() => {
    if (!expanded || !scriptReady || !apiKey) return;
    const map = ensureMap();
    if (!map) return;
    syncUserLocationLayer(map);
    requestPinRedraw();
  }, [
    expanded,
    scriptReady,
    apiKey,
    ensureMap,
    syncUserLocationLayer,
    requestPinRedraw,
    youOnMap?.lat,
    youOnMap?.lon,
    isRadiusMode,
    userCoords?.lat,
    userCoords?.lon,
    radiusMiles,
    youAvatar,
  ]);

  useEffect(() => {
    userOverlayRef.current?.updateAvatar(youAvatar);
  }, [youAvatar, isLoggedIn]);

  useEffect(() => {
    if (!expanded || !scriptReady || !apiKey) return;
    const map = ensureMap();
    if (!map) return;

    const viewportChanged = lastViewportKeyRef.current !== viewportKey;
    if (viewportChanged) {
      lastViewportKeyRef.current = viewportKey;
      const hadPreviousLocation = lastLocationViewportKeyRef.current !== null;
      const locationChanged =
        hadPreviousLocation && lastLocationViewportKeyRef.current !== locationViewportKey;
      lastLocationViewportKeyRef.current = locationViewportKey;
      applyViewport(map, locationChanged);
    }

    const t1 = window.setTimeout(requestPinRedraw, 80);
    const t2 = window.setTimeout(requestPinRedraw, 350);
    const t3 = window.setTimeout(requestPinRedraw, 650);
    const idleListener = map.addListener('idle', () => requestPinRedraw());
    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
      window.clearTimeout(t3);
      idleListener.remove();
      cancelViewportAnimation();
    };
  }, [
    expanded,
    scriptReady,
    apiKey,
    ensureMap,
    applyViewport,
    viewportKey,
    locationViewportKey,
    requestPinRedraw,
    cancelViewportAnimation,
  ]);

  useEffect(() => {
    if (!expanded) {
      pinOverlaysRef.current.forEach((overlay) => overlay.setMap(null));
      pinOverlaysRef.current.clear();
      lastViewportKeyRef.current = '';
      lastLocationViewportKeyRef.current = null;
      cancelViewportAnimation();
      clearMapListeners();
      mapInstanceRef.current = null;
    }
  }, [expanded, clearMapListeners, cancelViewportAnimation]);

  useEffect(() => {
    ensureBusinessMapPinStyles();
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;

    window.initBusinessesMapPanel = () => setScriptReady(true);
    if (window.google?.maps) {
      setScriptReady(true);
    }

    return () => {
      delete window.initBusinessesMapPanel;
      pinOverlaysRef.current.forEach((overlay) => overlay.setMap(null));
      pinOverlaysRef.current.clear();
      knownPinIdsRef.current.clear();
      if (userOverlayRef.current) {
        userOverlayRef.current.setMap(null);
        userOverlayRef.current = null;
      }
      if (circleRef.current) {
        circleRef.current.setMap(null);
        circleRef.current = null;
      }
      if (areaHighlightRef.current) {
        clearAreaHighlight(areaHighlightRef.current);
        areaHighlightRef.current = null;
      }
      cancelViewportAnimation();
      clearMapListeners();
      mapInstanceRef.current = null;
      lastViewportKeyRef.current = '';
      lastLocationViewportKeyRef.current = null;
    };
  }, [cancelViewportAnimation, clearMapListeners]);

  const syncPinsRef = useRef(syncPins);
  syncPinsRef.current = syncPins;
  const applyViewportRef = useRef(applyViewport);
  applyViewportRef.current = applyViewport;

  /** Soft-nav remount: Google script is already present, so force map + pins to rebuild. */
  useEffect(() => {
    if (!expanded || !scriptReady || !apiKey) return;
    const map = ensureMap();
    if (!map) return;
    const redraw = window.setTimeout(() => {
      window.google?.maps?.event?.trigger(map, 'resize');
      // Use refs so we don't re-apply a stale first-paint viewport (often USA)
      // after location scope has already restored from localStorage.
      syncPinsRef.current();
      applyViewportRef.current(map, false);
      requestPinRedraw();
    }, 80);
    return () => window.clearTimeout(redraw);
    // Only recover on mount / maps-ready — avoid tying to syncPins identity.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [expanded, scriptReady, apiKey]);

  const resolvingLocations =
    geocoding || (matchingCount > 0 && businesses.length === 0 && pendingGeocodeCount > 0);

  const showPinsLoadingOverlay =
    businesses.length === 0 && matchingCount > 0 && (resolvingLocations || pendingGeocodeCount > 0);

  const showNoAddressOverlay =
    businesses.length === 0 &&
    matchingCount > 0 &&
    !resolvingLocations &&
    pendingGeocodeCount === 0;

  const mapsDirectionsUrl = selected
    ? `https://www.google.com/maps/dir/?api=1&destination=${selected.lat},${selected.lon}`
    : null;

  const selectedPhone = selected?.phone?.trim() ?? '';
  const selectedLanguages = (selected?.spoken_languages || [])
    .map(formatSpokenLanguageLabel)
    .filter(Boolean)
    .slice(0, 2);
  const languageLine = selectedLanguages.length > 0 ? selectedLanguages.join(' · ') : null;
  const mapActionIconWrap =
    'flex h-5 w-5 items-center justify-center rounded-full bg-white/25 ring-1 ring-white/30 transition group-hover:bg-white/35';
  const mapActionIconWrapMuted = 'flex h-5 w-5 items-center justify-center rounded-full bg-slate-200/80';
  const mapActionClass =
    'group flex min-h-0 flex-1 touch-manipulation flex-col items-center justify-center gap-0.5 rounded-lg px-1 py-1.5 text-[9px] font-semibold leading-tight shadow-sm transition active:scale-[0.97] [-webkit-tap-highlight-color:transparent]';

  const showMapSurface = expanded && Boolean(apiKey);
  const hasPremium = useMemo(() => businesses.some((b) => b.isPremium), [businesses]);

  return (
    <section id="businesses-map-panel" className="mx-auto mb-7 w-full max-w-6xl px-3 sm:px-6">
      <div className="overflow-hidden rounded-3xl border border-slate-200/80 bg-white shadow-[0_8px_30px_rgba(15,23,42,0.06)] dark:border-slate-800 dark:bg-slate-900">
        {/* Compact pin legend */}
        <div className="flex flex-wrap items-center gap-3 border-b border-slate-100 bg-slate-50/70 px-4 py-2 text-[11px] font-medium text-slate-600 dark:border-slate-800 dark:bg-slate-900/80 dark:text-slate-300">
          {hasPremium ? (
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-full bg-amber-400 ring-2 ring-amber-200 dark:ring-amber-900" aria-hidden />
              Premium
            </span>
          ) : null}
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-slate-600 ring-2 ring-slate-200 dark:bg-slate-300 dark:ring-slate-700" aria-hidden />
            Free
          </span>
          {youOnMap ? (
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-full bg-blue-600 ring-2 ring-blue-200 dark:ring-blue-900" aria-hidden />
              {labels.youLabel}
            </span>
          ) : null}
        </div>

        <div
          className={cn(
            'relative overflow-hidden bg-slate-100 transition-all duration-300 ease-out dark:bg-slate-800',
            expanded ? 'h-[62vh] min-h-[420px] max-h-[680px] sm:h-[520px]' : 'h-48 sm:h-56',
            mapInteractionLocked && 'pointer-events-none'
          )}
        >
          {apiKey && expanded && !scriptReady ? (
            <Script
              src={`https://maps.googleapis.com/maps/api/js?key=${apiKey}&callback=initBusinessesMapPanel`}
              strategy="afterInteractive"
              async
              defer
              onError={() => setMapError('Map failed to load')}
            />
          ) : null}

          {showMapSurface ? (
            <div ref={mapRef} className="hanar-businesses-map-surface absolute inset-0" />
          ) : (
            <div
              onClick={() => {
                if (!expanded) setExpanded(true);
              }}
              className="absolute inset-0 cursor-pointer bg-gradient-to-br from-slate-100 via-slate-200/70 to-indigo-50/70 dark:from-slate-800 dark:via-slate-800 dark:to-slate-900"
              aria-hidden={showMapSurface}
            >
              {/* Subtle grid texture */}
              <div
                className="pointer-events-none absolute inset-0 opacity-[0.35] dark:opacity-[0.15]"
                style={{
                  backgroundImage:
                    'linear-gradient(to right, rgba(148,163,184,0.35) 1px, transparent 1px), linear-gradient(to bottom, rgba(148,163,184,0.35) 1px, transparent 1px)',
                  backgroundSize: '36px 36px',
                }}
              />
              {previewAreaBox ? (
                <div
                  className="pointer-events-none absolute z-[1]"
                  style={previewAreaBox}
                  aria-hidden
                >
                  <div className="absolute inset-0 rounded-lg border border-rose-500/40 bg-rose-600/15" />
                </div>
              ) : null}
              {previewMapBounds &&
                pinsForView.map((biz, index) => {
                  const pos = toPercent(biz.lat, biz.lon, previewMapBounds);
                  const active = selectedId === biz.id;
                  const logo = biz.logo_url || DEFAULT_BUSINESS_MAP_LOGO;
                  return (
                    <button
                      key={biz.id}
                      type="button"
                      style={{
                        left: pos.left,
                        top: pos.top,
                        animationDelay: `${Math.min(index * 40, 600)}ms`,
                      }}
                      onClick={(e) => {
                        e.stopPropagation();
                        onSelect(biz.id);
                        if (!expanded && !suppressExpandRef.current) setExpanded(true);
                      }}
                      className={cn(
                        'absolute z-10 flex -translate-x-1/2 -translate-y-full flex-col items-center gap-0.5 animate-[hanar-pin-drop_0.55s_cubic-bezier(0.34,1.45,0.64,1)_both]',
                        expanded ? 'max-w-[88px]' : 'max-w-[44px]',
                        active && 'z-20 scale-105'
                      )}
                      aria-label={biz.business_name}
                    >
                      {expanded ? (
                        <span
                          className={cn(
                            'max-w-full truncate rounded-full bg-white/95 px-1.5 py-0.5 text-[9px] font-semibold text-slate-900 shadow',
                            active && 'bg-slate-900 text-white'
                          )}
                        >
                          {biz.business_name}
                        </span>
                      ) : null}
                      <span
                        className={cn(
                          'overflow-hidden rounded-full border-2 bg-slate-200 shadow-md',
                          expanded ? 'h-7 w-7' : 'h-6 w-6',
                          active
                            ? 'border-indigo-600 ring-2 ring-indigo-300'
                            : biz.isPremium
                              ? 'border-[#e8c547] shadow-[0_0_0_1.5px_rgba(255,255,255,0.95),0_4px_10px_rgba(212,160,23,0.4)]'
                              : 'border-white'
                        )}
                      >
                        <img
                          src={logo}
                          alt=""
                          className="h-full w-full object-cover"
                          loading="eager"
                          decoding="async"
                        />
                      </span>
                      <span
                        className={cn(
                          'h-0 w-0 border-x-[5px] border-t-[6px] border-x-transparent',
                          active ? 'border-t-indigo-600' : biz.isPremium ? 'border-t-[#e8c547]' : 'border-t-white'
                        )}
                        aria-hidden
                      />
                    </button>
                  );
                })}
              {youOnMap && previewMapBounds && (
                <div
                  style={toPercent(youOnMap.lat, youOnMap.lon, previewMapBounds)}
                  className="absolute z-20 flex max-w-[72px] -translate-x-1/2 -translate-y-full flex-col items-center gap-0.5"
                  title={labels.myLocationOnMap}
                >
                  <span className="rounded-full bg-blue-600 px-1.5 py-0.5 text-[9px] font-bold text-white shadow">
                    {labels.youLabel}
                  </span>
                  <span className="h-8 w-8 overflow-hidden rounded-full border-2 border-blue-600 bg-slate-200 shadow-md">
                    <img src={youAvatar} alt="" className="h-full w-full object-cover" />
                  </span>
                  <span
                    className="h-0 w-0 border-x-[5px] border-t-[6px] border-x-transparent border-t-blue-600"
                    aria-hidden
                  />
                </div>
              )}
              {!isRadiusMode && mapViewCenter && previewMapBounds && (
                <span
                  style={toPercent(mapViewCenter.lat, mapViewCenter.lon, previewMapBounds)}
                  className="absolute z-20 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white bg-indigo-600 shadow"
                  title="Area center"
                  aria-hidden
                />
              )}

              {!expanded ? (
                <div className="pointer-events-none absolute inset-0 z-20 flex items-end justify-center pb-4">
                  <span className="inline-flex items-center gap-2 rounded-full border border-white/80 bg-white/95 px-4 py-2 text-xs font-bold text-slate-900 shadow-lg ring-1 ring-slate-900/5 backdrop-blur-md dark:border-slate-700 dark:bg-slate-900/95 dark:text-white">
                    <MapPin className="h-3.5 w-3.5 text-indigo-600 dark:text-indigo-400" aria-hidden />
                    {labels.showOnMap}
                  </span>
                </div>
              ) : null}
            </div>
          )}

          {showMapSurface && (showPinsLoadingOverlay || showNoAddressOverlay) ? (
            <div className="absolute inset-0 z-10 flex flex-col items-center justify-center bg-white/85 px-4 text-center backdrop-blur-sm dark:bg-slate-900/85">
              <MapPin className="mb-2 h-8 w-8 text-slate-400" aria-hidden />
              {showPinsLoadingOverlay ? (
                <p className="text-sm font-semibold text-slate-800 dark:text-slate-100">{labels.geocodingAddresses}</p>
              ) : (
                <p className="text-sm text-slate-600 dark:text-slate-300">{labels.noLocationsButMatches}</p>
              )}
            </div>
          ) : null}

          {(mapOverlay && expanded) || locationBar || (onShareMapLocation && expanded) ? (
            <div className="pointer-events-none absolute inset-x-0 top-3 z-[35] px-3 sm:px-4">
              <div className={locationBar ? 'mx-auto max-w-2xl' : ''}>
                <div className="flex items-start justify-between gap-2">
                  {mapOverlay && expanded ? (
                    <div className="pointer-events-auto min-w-0 flex-1 overflow-visible">{mapOverlay}</div>
                  ) : (
                    <div />
                  )}
                  {onShareMapLocation && expanded ? (
                    <button
                      type="button"
                      onClick={onShareMapLocation}
                      disabled={sharingMapLocation}
                      title={youOnMap ? labels.myLocationOnMap : labels.shareMyLocation}
                      aria-label={youOnMap ? labels.myLocationOnMap : labels.shareMyLocation}
                      className="pointer-events-auto inline-flex h-11 shrink-0 items-center justify-center gap-1.5 rounded-full border border-slate-200/90 bg-white/95 px-3 text-xs font-semibold text-blue-700 shadow-lg ring-1 ring-slate-900/5 backdrop-blur-md transition hover:bg-blue-50 active:scale-[0.98] disabled:opacity-60 dark:border-slate-700 dark:bg-slate-900/95 dark:text-blue-300 dark:hover:bg-slate-800"
                    >
                      <Navigation
                        className={cn(
                          'h-4 w-4 shrink-0 fill-blue-600 text-blue-600 dark:fill-blue-400 dark:text-blue-400',
                          sharingMapLocation && 'animate-pulse'
                        )}
                        aria-hidden
                      />
                      <span className="hidden sm:inline">
                        {sharingMapLocation ? '…' : youOnMap ? labels.myLocationOnMap : labels.shareMyLocation}
                      </span>
                    </button>
                  ) : null}
                </div>
                {locationBar ? <div className="pointer-events-auto mt-2 overflow-visible">{locationBar}</div> : null}
              </div>
            </div>
          ) : null}

          {showMapSurface ? (
            <div
              className="absolute left-3 top-[4.25rem] z-20 flex flex-col overflow-hidden rounded-2xl border border-slate-200/90 bg-white/95 shadow-lg ring-1 ring-slate-900/5 backdrop-blur-md dark:border-slate-700 dark:bg-slate-900/95 sm:left-4"
              data-no-translate
            >
              <button
                type="button"
                onClick={() => handleZoomBy(1)}
                aria-label="Zoom in"
                title="Zoom in"
                className="flex h-10 w-10 items-center justify-center text-slate-700 transition hover:bg-slate-100 active:scale-95 dark:text-slate-100 dark:hover:bg-slate-800"
              >
                <Plus className="h-4 w-4" strokeWidth={2.5} aria-hidden />
              </button>
              <span className="h-px w-full bg-slate-200/80 dark:bg-slate-700/80" aria-hidden />
              <button
                type="button"
                onClick={() => handleZoomBy(-1)}
                aria-label="Zoom out"
                title="Zoom out"
                className="flex h-10 w-10 items-center justify-center text-slate-700 transition hover:bg-slate-100 active:scale-95 dark:text-slate-100 dark:hover:bg-slate-800"
              >
                <Minus className="h-4 w-4" strokeWidth={2.5} aria-hidden />
              </button>
            </div>
          ) : null}

          {mapError && expanded && (
            <p className="absolute inset-0 z-40 flex items-center justify-center bg-white/90 p-4 text-center text-sm text-red-600 dark:bg-slate-900/90">
              {mapError}
            </p>
          )}
        </div>
      </div>
    </section>
  );
}

declare global {
  interface Window {
    initBusinessesMapPanel?: () => void;
  }
}
