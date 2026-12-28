'use client';

import { createPortal } from 'react-dom';
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import toast from 'react-hot-toast';
import { supabase } from '@/lib/supabaseClient';
import { unregisterCurrentDevicePushToken } from '@/components/FcmTokenHandler';
import {
  Edit,
  Eye,
  Crown,
  BarChart3,
  Megaphone,
  ChevronDown,
  ChevronRight,
  X,
  Image,
  Bell,
  Trash2,
  Download,
  FileText,
  Palette,
  CircleHelp,
  Phone,
  Settings,
  LogOut,
  LayoutGrid,
  Heart,
  Languages,
  Send,
  ArrowUpRight,
  Loader2,
  AlertCircle,
  CheckCircle2,
  Clock,
  Sparkles,
  QrCode,
  ExternalLink,
} from 'lucide-react';
import DashboardFavoritesSection from '@/components/DashboardFavoritesSection';
import { getNativeLanguageName, supportedLanguages } from '@/utils/languages';
import { isAppIOS, withAppParam } from '@/utils/isAppIOS';
import { useLanguage } from '@/context/LanguageContext';
import { t } from '@/utils/translations';
import ConfirmModal from '@/components/ConfirmModal';
import { AppDialogView, confirmDialog } from '@/components/AppDialog';

type BusinessStatus = 'pending' | 'approved' | 'rejected' | 'hold' | 'archived';
type ModerationStatus = 'on_hold' | 'active' | 'rejected';
type LifecycleStatus = 'unclaimed' | 'trial' | 'active' | 'expired' | 'archived';
type Plan = 'free' | 'starter' | 'growth' | 'premium';

function normalizePlan(value: string | null | undefined): Plan | null {
  const v = (value ?? '').trim().toLowerCase();
  if (v === 'free' || v === 'starter' || v === 'growth' || v === 'premium') return v as Plan;
  return null;
}

type FavoriteBusiness = {
  id: string;
  business_name: string | null;
  slug: string | null;
  category: string | null;
  subcategory?: string | null;
  logo_url?: string | null;
  address?: {
    city?: string;
    state?: string;
  } | null;
};

type FavoriteItem = {
  key: string;
  id: string;
  source: 'retail' | 'dealership' | 'individual';
  slug: string;
  title: string;
  price: string | number;
  image: string;
  location?: string;
};

type FollowedOrganization = {
  user_id: string;
  full_name: string | null;
  username: string | null;
  logo_url?: string | null;
  address?: string | null;
};

type PlanSettings = {
  plan: string;
  follower_notifications_enabled: boolean;
  max_follower_notifications_per_week: number;
  max_follower_notifications_per_day: number;
  min_minutes_between_notifications: number;
  max_area_blasts_per_month: number;
  area_blast_requires_admin_approval: boolean;
  max_blast_radius_miles: number;
};

type NotificationHistoryItem = {
  id: string;
  kind: 'follower_update' | 'area_blast';
  title: string;
  body: string;
  created_at: string;
  status: 'pending' | 'approved' | 'sent' | 'rejected';
  data?: {
    radius_miles?: number;
    sent_count?: number;
  };
};

type PromotionRequestItem = {
  id: string;
  placement: string;
  image_path: string | null;
  link_type: string;
  link_value: string | null;
  description: string | null;
  tier: string;
  duration_days: number;
  price_cents: number;
  status: 'pending_payment' | 'pending_review' | 'approved' | 'rejected' | 'active' | 'expired';
  created_at: string;
};

type BusinessCommunityPost = {
  id: string;
  title: string;
  body: string;
  image?: string | null;
  video?: string | null;
  created_at: string;
  likes_post?: number | null;
};

function getUiStatus(biz: {
  moderation_status: ModerationStatus;
  lifecycle_status: LifecycleStatus;
  is_archived: boolean;
}): BusinessStatus {
  if (biz.is_archived === true || biz.lifecycle_status === 'archived') return 'archived';
  if (biz.moderation_status === 'rejected') return 'rejected';
  if (biz.moderation_status === 'active') return 'approved';
  if (biz.moderation_status === 'on_hold') return 'hold';
  return 'pending';
}

function getDaysRemaining(isoDate: string): number {
  const end = new Date(isoDate).getTime();
  const now = Date.now();
  return Math.max(0, Math.ceil((end - now) / (24 * 60 * 60 * 1000)));
}

function formatExpiryDate(isoDate: string): string {
  return new Date(isoDate).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

function sanitizeHexColor(value: string | null | undefined, fallback: string): string {
  const v = (value || '').trim();
  const normalized = v.startsWith('#') ? v : v ? `#${v}` : '';
  return /^#[0-9a-fA-F]{6}$/i.test(normalized) ? `#${normalized.slice(1).toLowerCase()}` : fallback;
}

const DEFAULT_SLUG_PRIMARY = '#0c1f3c';
const DEFAULT_SLUG_SECONDARY = '#6b1515';
const DEFAULT_RETAIL_SEARCH_ACCENT = '#0f766e';

function hexToHsl(hex: string): { h: number; s: number; l: number } {
  const safe = sanitizeHexColor(hex, '#000000').slice(1);
  const r = parseInt(safe.slice(0, 2), 16) / 255;
  const g = parseInt(safe.slice(2, 4), 16) / 255;
  const b = parseInt(safe.slice(4, 6), 16) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  let h = 0;
  const l = (max + min) / 2;
  const s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
  if (d !== 0) {
    switch (max) {
      case r:
        h = 60 * (((g - b) / d) % 6);
        break;
      case g:
        h = 60 * ((b - r) / d + 2);
        break;
      default:
        h = 60 * ((r - g) / d + 4);
    }
  }
  if (h < 0) h += 360;
  return { h: Math.round(h), s: Math.round(s * 100), l: Math.round(l * 100) };
}

function hslToHex(h: number, s: number, l: number): string {
  const sat = Math.max(0, Math.min(100, s)) / 100;
  const light = Math.max(0, Math.min(100, l)) / 100;
  const c = (1 - Math.abs(2 * light - 1)) * sat;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = light - c / 2;
  let r = 0;
  let g = 0;
  let b = 0;
  if (h >= 0 && h < 60) [r, g, b] = [c, x, 0];
  else if (h < 120) [r, g, b] = [x, c, 0];
  else if (h < 180) [r, g, b] = [0, c, x];
  else if (h < 240) [r, g, b] = [0, x, c];
  else if (h < 300) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];
  const toHex = (v: number) => Math.round((v + m) * 255).toString(16).padStart(2, '0');
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

function buildBrandBackground(primary: string, secondary: string, useGradient: boolean): string {
  return useGradient ? `linear-gradient(90deg, ${primary}, ${secondary})` : primary;
}

function BusinessDashboardContent() {
  const { effectiveLang, lang, setLang } = useLanguage();
  const router = useRouter();
  const searchParams = useSearchParams();
  const appIOS = isAppIOS(searchParams?.toString() ?? null);
  const [loading, setLoading] = useState(true);
  const [currentUserId, setCurrentUserId] = useState('');
  const [activeTab, setActiveTab] = useState<'overview' | 'notifications' | 'posts' | 'banners' | 'favorites'>('overview');

  const [business, setBusiness] = useState<{
    id: string;
    business_name: string;
    slug: string;
    moderation_status: ModerationStatus;
    lifecycle_status: LifecycleStatus;
    is_archived: boolean;
    plan: Plan | null;
    plan_selected_at: string | null;
    trial_end: string | null;
    plan_expires_at: string | null;
    payment_failed_at: string | null;
    payment_fail_count: number;
    cancel_at_period_end: boolean;
    logo_url?: string | null;
    lat?: number | null;
    lon?: number | null;
    profile_template?: string | null;
    theme?: string | null;
    accent_color?: string | null;
    slug_primary_color?: string | null;
    slug_secondary_color?: string | null;
    slug_use_gradient?: boolean | null;
    slug_retail_search_accent_color?: string | null;
    slug_view_detail_button_color?: string | null;
    slug_sidebar_menu_button_color?: string | null;
    slug_contact_action_color?: string | null;
  } | null>(null);
  const [favorites, setFavorites] = useState<FavoriteBusiness[]>([]);
  const [favoritesLoading, setFavoritesLoading] = useState(true);
  const [favoriteItems, setFavoriteItems] = useState<FavoriteItem[]>([]);
  const [followedOrgs, setFollowedOrgs] = useState<FollowedOrganization[]>([]);
  const [followedOrgsLoading, setFollowedOrgsLoading] = useState(true);
  const [notificationTitle, setNotificationTitle] = useState('');
  const [notificationBody, setNotificationBody] = useState('');
  const [sendingNotification, setSendingNotification] = useState(false);
  const [planSettings, setPlanSettings] = useState<PlanSettings | null>(null);
  const [notificationMode, setNotificationMode] = useState<'followers' | 'area_blast'>('followers');
  const [areaBlastRadiusMiles, setAreaBlastRadiusMiles] = useState(3);
  const [notificationHistory, setNotificationHistory] = useState<NotificationHistoryItem[]>([]);
  const [notificationHistoryLoading, setNotificationHistoryLoading] = useState(true);
  const [sendNotificationExpanded, setSendNotificationExpanded] = useState(false);
  const [previousNotificationsExpanded, setPreviousNotificationsExpanded] = useState(false);
  const [promotionRequests, setPromotionRequests] = useState<PromotionRequestItem[]>([]);
  const [promotionRequestsLoading, setPromotionRequestsLoading] = useState(true);
  const [promotionBannersExpanded, setPromotionBannersExpanded] = useState(false);
  const [pageColorsOpen, setPageColorsOpen] = useState(false);
  const [pageColorsMoreBelow, setPageColorsMoreBelow] = useState(false);
  const pageColorsScrollRef = useRef<HTMLDivElement>(null);

  const updatePageColorsScrollHint = useCallback(() => {
    const el = pageColorsScrollRef.current;
    if (!el) return;
    const { scrollTop, scrollHeight, clientHeight } = el;
    const threshold = 16;
    const canScrollDown = scrollHeight > clientHeight + 4;
    const atBottom = scrollTop + clientHeight >= scrollHeight - threshold;
    setPageColorsMoreBelow(canScrollDown && !atBottom);
  }, []);

  useEffect(() => {
    if (!pageColorsOpen) {
      setPageColorsMoreBelow(false);
      return;
    }
    updatePageColorsScrollHint();
    const raf = window.requestAnimationFrame(() => {
      updatePageColorsScrollHint();
    });
    const timer = window.setTimeout(updatePageColorsScrollHint, 200);
    window.addEventListener('resize', updatePageColorsScrollHint);
    return () => {
      window.cancelAnimationFrame(raf);
      window.clearTimeout(timer);
      window.removeEventListener('resize', updatePageColorsScrollHint);
    };
  }, [pageColorsOpen, updatePageColorsScrollHint]);
  const [savingPageColors, setSavingPageColors] = useState(false);
  const [slugPrimaryColorInput, setSlugPrimaryColorInput] = useState(DEFAULT_SLUG_PRIMARY);
  const [slugSecondaryColorInput, setSlugSecondaryColorInput] = useState(DEFAULT_SLUG_SECONDARY);
  const [slugPrimaryHue, setSlugPrimaryHue] = useState(hexToHsl(DEFAULT_SLUG_PRIMARY).h);
  const [slugSecondaryHue, setSlugSecondaryHue] = useState(hexToHsl(DEFAULT_SLUG_SECONDARY).h);
  const [slugUseGradientInput, setSlugUseGradientInput] = useState(true);
  const [retailSearchAccentInput, setRetailSearchAccentInput] = useState(DEFAULT_RETAIL_SEARCH_ACCENT);
  const [viewDetailButtonColorInput, setViewDetailButtonColorInput] = useState('');
  const [sidebarMenuButtonColorInput, setSidebarMenuButtonColorInput] = useState('');
  const [contactActionColorInput, setContactActionColorInput] = useState('');
  const [myPostsExpanded, setMyPostsExpanded] = useState(false);
  const [businessPosts, setBusinessPosts] = useState<BusinessCommunityPost[]>([]);
  const [businessPostCommentCounts, setBusinessPostCommentCounts] = useState<Record<string, number>>({});
  const [businessPostsLoading, setBusinessPostsLoading] = useState(false);
  const [deletingBusinessPostId, setDeletingBusinessPostId] = useState<string | null>(null);
  const [bannerToRemoveId, setBannerToRemoveId] = useState<string | null>(null);
  const [removingBannerId, setRemovingBannerId] = useState<string | null>(null);
  const [cancellingTrial, setCancellingTrial] = useState(false);
  const [cancellingPlan, setCancellingPlan] = useState(false);
  const [cancelConfirm, setCancelConfirm] = useState<null | 'trial' | 'trial-sure' | 'plan'>(null);
  const [notificationToDelete, setNotificationToDelete] = useState<NotificationHistoryItem | null>(null);
  const [deletingNotificationId, setDeletingNotificationId] = useState<string | null>(null);
  const [insightsOpen, setInsightsOpen] = useState(false);
  const [downloadingQr, setDownloadingQr] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const [insightsData, setInsightsData] = useState<{
    businessViews: number;
    retailItemViews: number;
    dealershipViews: number;
    feedBanners: { id: string; view_count: number }[];
    totalAdBannerViews: number;
    totalItemViews?: number;
    notificationsSent?: number;
    notificationsSentBlast?: number;
    notificationsSentFollower?: number;
    notificationsViewed?: number;
    blastViewed?: number;
    sentByDay?: { date: string; sent: number; blast: number; follower: number }[];
  } | null>(null);
  const [insightsLoading, setInsightsLoading] = useState(false);

  const planConfirmed = useMemo(
    () => Boolean(business?.plan_selected_at),
    [business?.plan_selected_at]
  );
  const canSendNotifications = Boolean(
    planConfirmed && planSettings?.follower_notifications_enabled
  );
  const isAreaBlastAvailable = Boolean(
    planConfirmed && planSettings?.max_area_blasts_per_month && planSettings.max_area_blasts_per_month > 0
  );
  const areaBlastRequiresApproval = Boolean(planSettings?.area_blast_requires_admin_approval);
  const canRequestAreaBlast = Boolean(
    isAreaBlastAvailable && (planSettings?.max_blast_radius_miles || 0) >= areaBlastRadiusMiles
  );
  const canSendAreaBlast = Boolean(
    isAreaBlastAvailable &&
      (planSettings?.max_blast_radius_miles || 0) >= areaBlastRadiusMiles &&
      !areaBlastRequiresApproval
  );

  useEffect(() => {
    let mounted = true;

    const load = async () => {
      try {
        setLoading(true);

        let sessionRes = await supabase.auth.getSession();
        if (sessionRes.error) throw sessionRes.error;

        let userId = sessionRes.data.session?.user?.id;
        if (!userId) {
          await new Promise((r) => setTimeout(r, 200));
          sessionRes = await supabase.auth.getSession();
          userId = sessionRes.data.session?.user?.id;
        }
        if (!userId) {
          router.replace('/login');
          return;
        }
        if (mounted) setCurrentUserId(userId);

        // Verify user is a business account before loading business data
        const { data: regProfile } = await supabase
          .from('registeredaccounts')
          .select('business')
          .eq('user_id', userId)
          .maybeSingle();

        if (!regProfile?.business) {
          router.replace('/dashboard');
          return;
        }

        let data: Record<string, unknown> | null = null;
        {
          const primary = await supabase
            .from('businesses')
            .select(
              'id, business_name, slug, moderation_status, lifecycle_status, is_archived, plan, plan_selected_at, trial_end, plan_expires_at, payment_failed_at, payment_fail_count, cancel_at_period_end, logo_url, lat, lon, profile_template, theme, accent_color, slug_primary_color, slug_secondary_color, slug_use_gradient, slug_retail_search_accent_color, slug_view_detail_button_color, slug_sidebar_menu_button_color, slug_contact_action_color'
            )
            .eq('owner_id', userId)
            .maybeSingle();

          if (primary.error && /payment_failed_at|payment_fail_count|cancel_at_period_end/i.test(primary.error.message || '')) {
            const fallback = await supabase
              .from('businesses')
              .select(
                'id, business_name, slug, moderation_status, lifecycle_status, is_archived, plan, plan_selected_at, trial_end, plan_expires_at, logo_url, lat, lon, profile_template, theme, accent_color, slug_primary_color, slug_secondary_color, slug_use_gradient, slug_retail_search_accent_color, slug_view_detail_button_color, slug_sidebar_menu_button_color, slug_contact_action_color'
              )
              .eq('owner_id', userId)
              .maybeSingle();
            if (fallback.error) throw fallback.error;
            data = fallback.data as Record<string, unknown> | null;
          } else {
            if (primary.error) throw primary.error;
            data = primary.data as Record<string, unknown> | null;
          }
        }

        if (!data?.id || !data.slug) {
          setBusiness(null);
          setLoading(false);
          return;
        }

        if (mounted) {
          setBusiness({
            id: String(data.id),
            business_name: (data.business_name as string) ?? 'Your Business',
            slug: String(data.slug),
            moderation_status: data.moderation_status as ModerationStatus,
            lifecycle_status: data.lifecycle_status as LifecycleStatus,
            is_archived: Boolean(data.is_archived),
            plan: normalizePlan(data.plan as string | null),
            plan_selected_at: data.plan_selected_at ? String(data.plan_selected_at) : null,
            trial_end: data.trial_end ? String(data.trial_end) : null,
            plan_expires_at: data.plan_expires_at ? String(data.plan_expires_at) : null,
            payment_failed_at: data.payment_failed_at ? String(data.payment_failed_at) : null,
            payment_fail_count:
              typeof data.payment_fail_count === 'number' ? data.payment_fail_count : 0,
            cancel_at_period_end: !!data.cancel_at_period_end,
            logo_url: (data.logo_url as string | null) ?? null,
            lat: typeof data.lat === 'number' ? data.lat : null,
            lon: typeof data.lon === 'number' ? data.lon : null,
            profile_template: data.profile_template ? String(data.profile_template) : null,
            theme: data.theme ? String(data.theme) : null,
            accent_color: data.accent_color ? String(data.accent_color) : null,
            slug_primary_color: data.slug_primary_color ? String(data.slug_primary_color) : null,
            slug_secondary_color: data.slug_secondary_color ? String(data.slug_secondary_color) : null,
            slug_use_gradient: typeof data.slug_use_gradient === 'boolean' ? data.slug_use_gradient : null,
            slug_retail_search_accent_color: data.slug_retail_search_accent_color
              ? String(data.slug_retail_search_accent_color)
              : null,
            slug_view_detail_button_color: data.slug_view_detail_button_color
              ? String(data.slug_view_detail_button_color)
              : null,
            slug_sidebar_menu_button_color: data.slug_sidebar_menu_button_color
              ? String(data.slug_sidebar_menu_button_color)
              : null,
            slug_contact_action_color: data.slug_contact_action_color
              ? String(data.slug_contact_action_color)
              : null,
          });
        }

        // Approved businesses: ensure one-time Premium trial is started (backfill + recover)
        let ensuredPremiumTrial = false;
        if (data.moderation_status === 'active') {
          const onTrialAlready =
            normalizePlan(data.plan as string | null) === 'premium' &&
            data.trial_end &&
            new Date(String(data.trial_end)).getTime() > Date.now();
          if (onTrialAlready) {
            ensuredPremiumTrial = true;
          } else {
            try {
              const { data: sessionRes2 } = await supabase.auth.getSession();
              const token = sessionRes2.session?.access_token;
              const headers: Record<string, string> = { 'Content-Type': 'application/json' };
              if (token) headers.Authorization = `Bearer ${token}`;
              const ensureRes = await fetch('/api/business/ensure-premium-trial', {
                method: 'POST',
                headers,
                body: JSON.stringify({ businessId: data.id }),
              });
              const ensureData = await ensureRes.json().catch(() => ({}));
              if (ensureRes.ok && ensureData.expired) {
                if (mounted) {
                  setBusiness((prev) =>
                    prev
                      ? {
                          ...prev,
                          plan: 'free',
                          trial_end: null,
                          payment_failed_at: null,
                          payment_fail_count: 0,
                          cancel_at_period_end: false,
                          plan_selected_at: prev.plan_selected_at || new Date().toISOString(),
                        }
                      : prev
                  );
                }
              } else if (ensureRes.ok && (ensureData.started || ensureData.alreadyActive) && ensureData.trial_end) {
                ensuredPremiumTrial = true;
                if (mounted) {
                  setBusiness((prev) =>
                    prev
                      ? {
                          ...prev,
                          plan: normalizePlan(ensureData.plan) || 'premium',
                          trial_end: String(ensureData.trial_end),
                          payment_failed_at: ensureData.payment_failed_at
                            ? String(ensureData.payment_failed_at)
                            : prev.payment_failed_at,
                          plan_selected_at: ensureData.plan_selected_at
                            ? String(ensureData.plan_selected_at)
                            : prev.plan_selected_at || new Date().toISOString(),
                        }
                      : prev
                  );
                }
              }
            } catch (ensureErr) {
              console.warn('ensure-premium-trial failed', ensureErr);
            }
          }
        }

        const normalizedPlan = ensuredPremiumTrial ? 'premium' : normalizePlan(data.plan as string | null);
        if (normalizedPlan) {
          const { data: planData, error: planError } = await supabase
            .from('business_plans')
            .select('plan, follower_notifications_enabled, max_follower_notifications_per_week, max_follower_notifications_per_day, min_minutes_between_notifications, max_area_blasts_per_month, area_blast_requires_admin_approval, max_blast_radius_miles')
            .eq('plan', normalizedPlan)
            .maybeSingle();

          if (planError) throw planError;
          if (mounted) setPlanSettings(planData as PlanSettings);
        }

        // ✅ Require plan confirmation once
        const hasPlan = Boolean(data.plan_selected_at) || ensuredPremiumTrial;
        if (!hasPlan) {
          if (data.plan) {
            // Backfill plan_selected_at for existing businesses that already chose a plan
            const nowIso = new Date().toISOString();
            await supabase
              .from('businesses')
              .update({ plan_selected_at: nowIso })
              .eq('id', data.id as string);
          } else {
            toast('Please choose a plan to continue.');
            router.replace(appIOS ? withAppParam('/dashboard/account', true) : '/business/plan');
            return;
          }
        }
      } catch (err: any) {
        toast.error(err?.message || 'Failed to load dashboard');
        router.replace('/login');
      } finally {
        if (mounted) setLoading(false);
      }
    };

    load();
    return () => {
      mounted = false;
    };
  }, [router, appIOS]);

  useEffect(() => {
    if (!planSettings) return;
    const maxRadius = Math.max(0, planSettings.max_blast_radius_miles || 0);
    if (maxRadius > 0 && areaBlastRadiusMiles > maxRadius) {
      setAreaBlastRadiusMiles(maxRadius);
    }
  }, [planSettings, areaBlastRadiusMiles]);

  useEffect(() => {
    if (!business) return;
    setSlugPrimaryColorInput(sanitizeHexColor(business.slug_primary_color, DEFAULT_SLUG_PRIMARY));
    setSlugSecondaryColorInput(sanitizeHexColor(business.slug_secondary_color, DEFAULT_SLUG_SECONDARY));
    setSlugUseGradientInput(business.slug_use_gradient !== false);
    setRetailSearchAccentInput(sanitizeHexColor(business.slug_retail_search_accent_color, DEFAULT_RETAIL_SEARCH_ACCENT));
    setViewDetailButtonColorInput(
      business.slug_view_detail_button_color ? sanitizeHexColor(business.slug_view_detail_button_color, DEFAULT_SLUG_PRIMARY) : ''
    );
    setSidebarMenuButtonColorInput(
      business.slug_sidebar_menu_button_color ? sanitizeHexColor(business.slug_sidebar_menu_button_color, DEFAULT_SLUG_PRIMARY) : ''
    );
    setContactActionColorInput(
      business.slug_contact_action_color ? sanitizeHexColor(business.slug_contact_action_color, DEFAULT_SLUG_PRIMARY) : ''
    );
  }, [
    business?.id,
    business?.slug_primary_color,
    business?.slug_secondary_color,
    business?.slug_use_gradient,
    business?.slug_retail_search_accent_color,
    business?.slug_view_detail_button_color,
    business?.slug_sidebar_menu_button_color,
    business?.slug_contact_action_color,
  ]);

  useEffect(() => {
    setSlugPrimaryHue(hexToHsl(sanitizeHexColor(slugPrimaryColorInput, DEFAULT_SLUG_PRIMARY)).h);
  }, [slugPrimaryColorInput]);

  useEffect(() => {
    setSlugSecondaryHue(hexToHsl(sanitizeHexColor(slugSecondaryColorInput, DEFAULT_SLUG_SECONDARY)).h);
  }, [slugSecondaryColorInput]);

  useEffect(() => {
    const loadFavorites = async () => {
      try {
        const { data: { user } } = await supabase.auth.getUser();
        if (!user) {
          setFavorites([]);
          setFollowedOrgs([]);
          setFavoriteItems([]);
          return;
        }

        const { data: favoriteRows, error: favoritesError } = await supabase
          .from('business_favorites')
          .select('business_id')
          .eq('user_id', user.id);

        if (favoritesError) throw favoritesError;
        const businessIds = (favoriteRows || []).map((row: { business_id: string }) => row.business_id);

        if (businessIds.length === 0) {
          setFavorites([]);
        } else {
          const { data, error } = await supabase
            .from('businesses')
            .select('id, business_name, slug, category, subcategory, logo_url, address')
            .in('id', businessIds);

          if (error) throw error;
          setFavorites((data as FavoriteBusiness[]) || []);
        }

        const { data: followRows, error: followError } = await supabase
          .from('follows')
          .select('following_id')
          .eq('follower_id', user.id);

        if (followError) throw followError;

        const orgOwnerIds = (followRows || []).map((row: { following_id: string }) => row.following_id);

        if (orgOwnerIds.length === 0) {
          setFollowedOrgs([]);
        } else {
          const { data: orgData, error: orgError } = await supabase
            .from('organizations')
            .select('user_id, full_name, username, logo_url, address')
            .in('user_id', orgOwnerIds);

          if (orgError) throw orgError;
          setFollowedOrgs((orgData as FollowedOrganization[]) || []);
        }

        const { data: favRows } = await supabase
          .from('user_marketplace_favorites')
          .select('item_key, item_snapshot')
          .eq('user_id', user.id)
          .order('created_at', { ascending: true });
        const items = (favRows || []).map((r: { item_key: string; item_snapshot: Record<string, unknown> }) => ({
          key: r.item_key,
          id: (r.item_snapshot?.id as string) ?? '',
          source: (r.item_snapshot?.source as 'retail' | 'dealership' | 'individual') ?? 'individual',
          slug: (r.item_snapshot?.slug as string) ?? '',
          title: (r.item_snapshot?.title as string) ?? '',
          price: (r.item_snapshot?.price as string | number) ?? '',
          image: (r.item_snapshot?.image as string) ?? '',
          location: (r.item_snapshot?.location as string) ?? '',
        }));
        setFavoriteItems(items);
      } catch (err: any) {
        toast.error(err?.message || 'Failed to load favorites');
      } finally {
        setFavoritesLoading(false);
        setFollowedOrgsLoading(false);
      }
    };

    loadFavorites();
  }, []);

  const removeFavoriteItem = async (itemKey: string) => {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return;
    const { error } = await supabase
      .from('user_marketplace_favorites')
      .delete()
      .eq('user_id', user.id)
      .eq('item_key', itemKey);
    if (error) {
      toast.error(t(effectiveLang, 'Failed to remove'));
      return;
    }
    setFavoriteItems((prev) => prev.filter((fav) => fav.key !== itemKey));
    toast.success(t(effectiveLang, 'Removed'));
  };

  const removeFavoriteBusiness = async (businessId: string) => {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return;
    const { error } = await supabase
      .from('business_favorites')
      .delete()
      .eq('user_id', user.id)
      .eq('business_id', businessId);
    if (error) {
      toast.error(t(effectiveLang, 'Failed to remove favorite'));
      return;
    }
    setFavorites((prev) => prev.filter((b) => b.id !== businessId));
    toast.success(t(effectiveLang, 'Removed from favorites'));
  };

  const loadNotificationHistory = async () => {
    try {
      setNotificationHistoryLoading(true);
      if (!business?.id) {
        setNotificationHistory([]);
        return;
      }
      const [outboxRes] = await Promise.all([
        supabase
          .from('area_blast_outbox')
          .select('id, title, body, created_at, status, data, radius_miles')
          .eq('business_id', business.id)
          .order('created_at', { ascending: false })
          .limit(25),
      ]);

      if (outboxRes.error) throw outboxRes.error;

      const outboxRows = (outboxRes.data || []).map((row: any) => ({
        id: row.id,
        kind: 'area_blast' as const,
        title: row.title,
        body: row.body,
        created_at: row.created_at,
        status: row.status,
        data: {
          ...(row.data || {}),
          radius_miles: row.data?.radius_miles ?? row.radius_miles ?? undefined,
          sent_count: row.data?.sent_count ?? undefined,
        },
      }));

      const merged = [...outboxRows].sort(
        (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
      );
      setNotificationHistory(merged.slice(0, 25));
    } catch (err: any) {
      toast.error(err?.message || 'Failed to load notification history');
    } finally {
      setNotificationHistoryLoading(false);
    }
  };

  useEffect(() => {
    if (!business?.id) return;
    loadNotificationHistory();
  }, [business?.id]);

  const loadPromotionRequests = async () => {
    if (!business?.id) {
      setPromotionRequests([]);
      setPromotionRequestsLoading(false);
      return;
    }
    try {
      setPromotionRequestsLoading(true);
      const { data: { session } } = await supabase.auth.getSession();
      const res = await fetch(`/api/promotion-request?source=business&business_id=${encodeURIComponent(business.id)}`, {
        headers: session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {},
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.error || 'Failed to load banners');
      setPromotionRequests(data.requests || []);
    } catch (err: any) {
      toast.error(err?.message || 'Failed to load banners');
      setPromotionRequests([]);
    } finally {
      setPromotionRequestsLoading(false);
    }
  };

  const loadBusinessPosts = async () => {
    if (!business?.slug) {
      setBusinessPosts([]);
      setBusinessPostCommentCounts({});
      setBusinessPostsLoading(false);
      return;
    }
    try {
      setBusinessPostsLoading(true);
      const params = new URLSearchParams({ businessSlug: business.slug });
      if (currentUserId) params.set('viewerUserId', currentUserId);
      const res = await fetch(`/api/community/posts?${params.toString()}`);
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.error || 'Failed to load posts');
      setBusinessPosts((data.posts || []) as BusinessCommunityPost[]);
      setBusinessPostCommentCounts((data.commentCounts || {}) as Record<string, number>);
    } catch (err: any) {
      toast.error(err?.message || 'Failed to load posts');
      setBusinessPosts([]);
      setBusinessPostCommentCounts({});
    } finally {
      setBusinessPostsLoading(false);
    }
  };

  const deleteBusinessPost = async (postId: string) => {
    if (!postId || deletingBusinessPostId) return;
    const confirmed = await confirmDialog({
      title: 'Delete post?',
      message: 'Delete this post? This cannot be undone.',
    });
    if (!confirmed) return;
    setDeletingBusinessPostId(postId);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const res = await fetch('/api/community/post/delete', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {}),
        },
        body: JSON.stringify({ post_id: postId }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.error || 'Failed to delete post');
      setBusinessPosts((prev) => prev.filter((post) => post.id !== postId));
      setBusinessPostCommentCounts((prev) => {
        const next = { ...prev };
        delete next[postId];
        return next;
      });
      toast.success(t(effectiveLang, 'Post deleted'));
    } catch (err: any) {
      toast.error(err?.message || 'Failed to delete post');
    } finally {
      setDeletingBusinessPostId(null);
    }
  };

  const savePageColors = async () => {
    if (!business?.id) return;
    const primary = sanitizeHexColor(slugPrimaryColorInput, DEFAULT_SLUG_PRIMARY);
    const secondary = sanitizeHexColor(slugSecondaryColorInput, DEFAULT_SLUG_SECONDARY);
    const retailSearch = sanitizeHexColor(retailSearchAccentInput, DEFAULT_RETAIL_SEARCH_ACCENT);
    const viewDetailTrim = viewDetailButtonColorInput.trim();
    const sidebarTrim = sidebarMenuButtonColorInput.trim();
    const contactActionTrim = contactActionColorInput.trim();
    const viewDetailSaved = viewDetailTrim ? sanitizeHexColor(viewDetailTrim, primary) : null;
    const sidebarSaved = sidebarTrim ? sanitizeHexColor(sidebarTrim, primary) : null;
    const contactActionSaved = contactActionTrim ? sanitizeHexColor(contactActionTrim, primary) : null;
    try {
      setSavingPageColors(true);
      const { error } = await supabase
        .from('businesses')
        .update({
          slug_primary_color: primary,
          slug_secondary_color: secondary,
          slug_use_gradient: slugUseGradientInput,
          slug_retail_search_accent_color: retailSearch,
          slug_view_detail_button_color: viewDetailSaved,
          slug_sidebar_menu_button_color: sidebarSaved,
          slug_contact_action_color: contactActionSaved,
        })
        .eq('id', business.id);
      if (error) throw error;
      setBusiness((prev) =>
        prev
          ? {
              ...prev,
              slug_primary_color: primary,
              slug_secondary_color: secondary,
              slug_use_gradient: slugUseGradientInput,
              slug_retail_search_accent_color: retailSearch,
              slug_view_detail_button_color: viewDetailSaved,
              slug_sidebar_menu_button_color: sidebarSaved,
              slug_contact_action_color: contactActionSaved,
            }
          : prev
      );
      toast.success(t(effectiveLang, 'Business page colors updated'));
    } catch (err: any) {
      toast.error(err?.message || 'Failed to save page colors');
    } finally {
      setSavingPageColors(false);
    }
  };

  const handlePrimaryHueChange = (hue: number) => {
    const { s, l } = hexToHsl(sanitizeHexColor(slugPrimaryColorInput, DEFAULT_SLUG_PRIMARY));
    setSlugPrimaryHue(hue);
    setSlugPrimaryColorInput(hslToHex(hue, Math.max(45, s), Math.max(30, l)));
  };

  const handleSecondaryHueChange = (hue: number) => {
    const { s, l } = hexToHsl(sanitizeHexColor(slugSecondaryColorInput, DEFAULT_SLUG_SECONDARY));
    setSlugSecondaryHue(hue);
    setSlugSecondaryColorInput(hslToHex(hue, Math.max(45, s), Math.max(30, l)));
  };

  const resetPageColorsToDefault = () => {
    setSlugPrimaryColorInput(DEFAULT_SLUG_PRIMARY);
    setSlugSecondaryColorInput(DEFAULT_SLUG_SECONDARY);
    setSlugUseGradientInput(true);
    setRetailSearchAccentInput(DEFAULT_RETAIL_SEARCH_ACCENT);
    setViewDetailButtonColorInput('');
    setSidebarMenuButtonColorInput('');
    setContactActionColorInput('');
  };

  useEffect(() => {
    if (!business?.id) return;
    loadPromotionRequests();
  }, [business?.id]);

  // Refetch banner list and status whenever the My Banners section is opened
  useEffect(() => {
    if (promotionBannersExpanded && business?.id) {
      loadPromotionRequests();
    }
  }, [promotionBannersExpanded]);

  useEffect(() => {
    if (!business?.slug) return;
    // Preload once so the "My Posts" count is accurate even before expanding,
    // then refresh whenever the section is opened.
    if (!myPostsExpanded && businessPosts.length > 0) return;
    loadBusinessPosts();
  }, [business?.slug, currentUserId, myPostsExpanded, businessPosts.length]);

  // After successful promotion payment redirect from Stripe: show toast, open My Banners, and refetch after delay so webhook-updated status appears
  useEffect(() => {
    const success = searchParams?.get('success');
    if (success !== '1') return;
    toast.success(t(effectiveLang, 'Payment successful. Your promotion is in review.'));
    setPromotionBannersExpanded(true);
    setActiveTab('banners');
    router.replace('/business-dashboard', { scroll: false });
    // Webhook may not have run yet; refetch after a short delay so "In review" appears instead of "Payment pending"
    const timerId = setTimeout(() => loadPromotionRequests(), 2500);
    return () => clearTimeout(timerId);
  }, [searchParams, router, effectiveLang]);

  const removeBanner = async (id: string) => {
    if (!business?.id) return;
    setRemovingBannerId(id);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const res = await fetch(`/api/promotion-request?source=business&id=${encodeURIComponent(id)}`, {
        method: 'DELETE',
        headers: session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {},
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.error || 'Failed to end campaign');
      setBannerToRemoveId(null);
      setPromotionRequests((prev) => prev.filter((r) => r.id !== id));
      toast.success(t(effectiveLang, 'Campaign ended'));
    } catch (err: any) {
      toast.error(err?.message || 'Failed to end campaign');
    } finally {
      setRemovingBannerId(null);
    }
  };

  const sendNotification = async () => {
    if (!business) return;
    if (notificationMode === 'followers' && !canSendNotifications) {
      toast.error(t(effectiveLang, 'Follower notifications are not enabled for your plan.'));
      return;
    }
    if (notificationMode === 'area_blast') {
      if (!planSettings?.max_area_blasts_per_month || planSettings.max_area_blasts_per_month <= 0) {
        toast.error(t(effectiveLang, 'Area blasts are not available on your plan.'));
        return;
      }
      if ((planSettings.max_blast_radius_miles || 0) < areaBlastRadiusMiles) {
        toast.error(t(effectiveLang, 'Your plan does not allow this radius.'));
        return;
      }
    }
    const title = notificationTitle.trim();
    const body = notificationBody.trim();
    if (!title || !body) {
      toast.error(t(effectiveLang, 'Title and message are required.'));
      return;
    }
    if (title.length > 140 || body.length > 1000) {
      toast.error(t(effectiveLang, 'Message is too long.'));
      return;
    }

    try {
      setSendingNotification(true);
      const { data: { session } } = await supabase.auth.getSession();
      const accessToken = session?.access_token || '';
      const res = await fetch('/api/notifications/business-broadcast', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
        },
        body: JSON.stringify({
          businessId: business.id,
          title,
          body,
          url: `/business/${business.slug}`,
          type: notificationMode === 'area_blast' ? 'area_blast' : 'business_update',
          radiusMiles: notificationMode === 'area_blast' ? areaBlastRadiusMiles : undefined,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data?.error || 'Failed to send notification');
      }

      if (data?.pending) {
        toast.success(t(effectiveLang, 'Area blast submitted for approval.'));
      } else {
        const sentCount = Number(data.sent || 0);
        if (sentCount === 0) {
          toast('Notification saved, but no recipients matched yet.');
        } else {
          toast.success(`Notification sent to ${sentCount} followers.`);
        }
      }
      setNotificationTitle('');
      setNotificationBody('');
      loadNotificationHistory();
    } catch (err: any) {
      toast.error(err?.message || 'Failed to send notification');
    } finally {
      setSendingNotification(false);
    }
  };

  const deleteNotification = async (item: NotificationHistoryItem) => {
    if (!business) return;
    setDeletingNotificationId(item.id);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const res = await fetch('/api/notifications/delete-broadcast', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {}),
        },
        body: JSON.stringify({
          businessId: business.id,
          kind: item.kind,
          title: item.title,
          body: item.body,
          createdAt: item.created_at,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || 'Failed to delete notification');
      setNotificationHistory((prev) => prev.filter((n) => n.id !== item.id));
      setNotificationToDelete(null);
      toast.success(t(effectiveLang, 'Notification removed'));
    } catch (err: any) {
      toast.error(err?.message || 'Failed to delete notification');
    } finally {
      setDeletingNotificationId(null);
    }
  };

  const confirmDeleteNotification = () => {
    if (notificationToDelete) deleteNotification(notificationToDelete);
  };

  // Preload insights silently for overview KPI cards
  useEffect(() => {
    if (!business?.id || insightsData) return;
    let cancelled = false;
    (async () => {
      try {
        const {
          data: { session },
        } = await supabase.auth.getSession();
        const res = await fetch(`/api/business/insights?business_id=${encodeURIComponent(business.id)}`, {
          headers: session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {},
        });
        const data = await res.json().catch(() => ({}));
        if (!cancelled && res.ok) setInsightsData(data);
      } catch {
        // Silent background preload for overview metrics
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [business?.id]);

  const handleOpenInsights = useCallback(async () => {
    if (!business?.id) return;
    setInsightsOpen(true);
    if (!insightsData) setInsightsLoading(true);
    try {
      const {
        data: { session },
      } = await supabase.auth.getSession();
      const res = await fetch(`/api/business/insights?business_id=${encodeURIComponent(business.id)}`, {
        headers: session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {},
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) setInsightsData(data);
      else toast.error(data?.error || 'Failed to load insights');
    } catch {
      toast.error(t(effectiveLang, 'Failed to load insights'));
    } finally {
      setInsightsLoading(false);
    }
  }, [business?.id, effectiveLang]);

  if (loading) {
    return (
      <div className="min-h-screen w-full bg-slate-50 dark:bg-gray-950">
        <div className="mx-auto flex max-w-[1400px] flex-col lg:flex-row">
          <aside className="hidden lg:flex lg:w-[272px] lg:shrink-0 flex-col gap-5 border-r border-slate-200/80 bg-white p-5 dark:border-gray-800 dark:bg-gray-900 min-h-screen">
            <div className="flex items-center gap-3">
              <div className="skeleton h-12 w-12 rounded-2xl shrink-0" />
              <div className="flex-1 space-y-2">
                <div className="skeleton h-4 w-32 rounded" />
                <div className="skeleton h-3 w-20 rounded-full" />
              </div>
            </div>
            <div className="space-y-2 pt-2">
              {[...Array(5)].map((_, i) => (
                <div key={i} className="skeleton h-10 w-full rounded-xl" />
              ))}
            </div>
            <div className="space-y-2 pt-4">
              {[...Array(4)].map((_, i) => (
                <div key={i} className="skeleton h-9 w-full rounded-xl" />
              ))}
            </div>
          </aside>
          <main className="flex-1 p-4 sm:p-6 lg:p-8 space-y-6">
            <div className="flex items-center justify-between gap-4">
              <div className="space-y-2">
                <div className="skeleton h-7 w-48 rounded-lg" />
                <div className="skeleton h-4 w-64 rounded" />
              </div>
              <div className="skeleton h-10 w-40 rounded-xl" />
            </div>
            <div className="grid grid-cols-2 gap-4 xl:grid-cols-4">
              {[...Array(4)].map((_, i) => (
                <div key={i} className="skeleton h-28 w-full rounded-2xl" />
              ))}
            </div>
            <div className="grid gap-6 xl:grid-cols-3">
              <div className="skeleton h-72 w-full rounded-2xl xl:col-span-2" />
              <div className="skeleton h-72 w-full rounded-2xl" />
            </div>
          </main>
        </div>
      </div>
    );
  }

  if (!business) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 px-4">
        <div className="rounded-2xl border border-slate-200 bg-white p-8 max-w-md text-center shadow-sm">
          <p className="text-lg font-semibold text-slate-800">{t(effectiveLang, 'No business linked')}</p>
          <p className="mt-2 text-slate-600">
            Your account does not have a business linked yet. Business accounts are typically created by an administrator.
          </p>
          <p className="mt-4 text-sm text-slate-500">
            Please contact support or ask your admin to create your business via the admin panel.
          </p>
          <Link
            href="/contact"
            className="mt-6 inline-block rounded-xl bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-500"
          >
            Contact support
          </Link>
        </div>
      </div>
    );
  }

  const uiStatus = getUiStatus(business);
  const statusColor =
    uiStatus === 'approved'
      ? 'text-white bg-emerald-600 border-emerald-600'
      : uiStatus === 'pending' || uiStatus === 'hold'
      ? 'text-white bg-amber-500 border-amber-500'
      : uiStatus === 'rejected'
      ? 'text-white bg-rose-600 border-rose-600'
      : 'text-white bg-slate-500 border-slate-500';
  const canViewPublicProfile = true;
  const handleDownloadBusinessQr = async () => {
    if (!business?.slug || downloadingQr) return;
    setDownloadingQr(true);
    try {
      const targetUrl =
        typeof window !== 'undefined'
          ? `${window.location.origin}/business/${business.slug}?open_app=1`
          : `https://hanar.net/business/${business.slug}?open_app=1`;
      const qrUrl = `https://api.qrserver.com/v1/create-qr-code/?size=1024x1024&data=${encodeURIComponent(targetUrl)}`;
      const res = await fetch(qrUrl);
      if (!res.ok) throw new Error('Failed to generate QR');
      const blob = await res.blob();
      const objectUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = objectUrl;
      a.download = `hanar-${business.slug}-qr.png`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(objectUrl);
      toast.success(t(effectiveLang, 'QR downloaded'));
    } catch {
      toast.error(t(effectiveLang, 'Could not download QR right now'));
    } finally {
      setDownloadingQr(false);
    }
  };

  const handleHeaderLogout = async () => {
    if (loggingOut) return;
    setLoggingOut(true);
    try {
      await unregisterCurrentDevicePushToken();
      await supabase.auth.signOut();
      if (typeof window !== 'undefined') {
        localStorage.removeItem('userType');
      }
      router.push('/login');
    } finally {
      setLoggingOut(false);
    }
  };

  const isOnPremiumTrial =
    !!business &&
    business.plan === 'premium' &&
    !!business.trial_end &&
    new Date(business.trial_end).getTime() > Date.now();
  const isPaidPremium =
    !!business && business.plan === 'premium' && !isOnPremiumTrial;
  const isPremiumCancelScheduled = isPaidPremium && !!business.cancel_at_period_end;
  const hasPaymentFailed = !!business?.payment_failed_at && business.plan === 'premium';
  const paymentFailCount = business?.payment_fail_count ?? 0;
  const paymentAttemptsLeft = Math.max(0, 3 - paymentFailCount);
  const trialDaysLeft = business?.trial_end
    ? Math.max(0, Math.ceil((new Date(business.trial_end).getTime() - Date.now()) / (24 * 60 * 60 * 1000)))
    : 0;
  const trialEndsOnLabel = business?.trial_end
    ? new Date(business.trial_end).toLocaleDateString(undefined, {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
      })
    : '';
  const planExpiresOnLabel = business?.plan_expires_at
    ? new Date(business.plan_expires_at).toLocaleDateString(undefined, {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
      })
    : '';

  const handleCancelPremiumTrial = async () => {
    if (!business?.id || cancellingTrial) return;
    try {
      setCancellingTrial(true);
      const { data: session } = await supabase.auth.getSession();
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (session?.session?.access_token) {
        headers.Authorization = `Bearer ${session.session.access_token}`;
      }
      const res = await fetch('/api/stripe/cancel-premium-trial', {
        method: 'POST',
        headers,
        body: JSON.stringify({ businessId: business.id }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.error || t(effectiveLang, 'Failed to cancel trial'));
      setBusiness((prev) =>
        prev
          ? {
              ...prev,
              plan: 'free',
              trial_end: null,
              payment_failed_at: null,
              payment_fail_count: 0,
              cancel_at_period_end: false,
              plan_selected_at: new Date().toISOString(),
            }
          : prev
      );
      const { data: freePlan } = await supabase
        .from('business_plans')
        .select('*')
        .eq('plan', 'free')
        .maybeSingle();
      if (freePlan) setPlanSettings(freePlan as PlanSettings);
      toast.success(t(effectiveLang, 'Trial canceled. You were not charged.'));
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : t(effectiveLang, 'Failed to cancel trial');
      toast.error(message);
    } finally {
      setCancellingTrial(false);
    }
  };

  const handleCancelPremiumPlan = async () => {
    if (!business?.id || cancellingPlan || isPremiumCancelScheduled) return;
    try {
      setCancellingPlan(true);
      const { data: session } = await supabase.auth.getSession();
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (session?.session?.access_token) {
        headers.Authorization = `Bearer ${session.session.access_token}`;
      }
      const res = await fetch('/api/stripe/cancel-premium-plan', {
        method: 'POST',
        headers,
        body: JSON.stringify({ businessId: business.id }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.error || t(effectiveLang, 'Failed to cancel plan'));
      setBusiness((prev) =>
        prev
          ? {
              ...prev,
              cancel_at_period_end: true,
              plan_expires_at: data.plan_expires_at
                ? String(data.plan_expires_at)
                : prev.plan_expires_at,
            }
          : prev
      );
      toast.success(
        t(
          effectiveLang,
          'Premium cancel scheduled. You keep access until the end of your paid period. No refund.'
        )
      );
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : t(effectiveLang, 'Failed to cancel plan');
      toast.error(message);
    } finally {
      setCancellingPlan(false);
    }
  };

  const pagePreviewBackground = buildBrandBackground(
    sanitizeHexColor(slugPrimaryColorInput, DEFAULT_SLUG_PRIMARY),
    sanitizeHexColor(slugSecondaryColorInput, DEFAULT_SLUG_SECONDARY),
    slugUseGradientInput
  );
  const retailSearchPreview = sanitizeHexColor(retailSearchAccentInput, DEFAULT_RETAIL_SEARCH_ACCENT);
  const viewDetailPreviewBackground = viewDetailButtonColorInput.trim()
    ? sanitizeHexColor(viewDetailButtonColorInput, DEFAULT_SLUG_PRIMARY)
    : pagePreviewBackground;
  const sidebarMenuPreviewBackground = sidebarMenuButtonColorInput.trim()
    ? sanitizeHexColor(sidebarMenuButtonColorInput, DEFAULT_SLUG_PRIMARY)
    : pagePreviewBackground;
  const contactActionPreviewColor = contactActionColorInput.trim()
    ? sanitizeHexColor(contactActionColorInput, DEFAULT_SLUG_PRIMARY)
    : sanitizeHexColor(slugPrimaryColorInput, DEFAULT_SLUG_PRIMARY);

  const planHref = appIOS ? withAppParam('/dashboard/account', true) : '/business/plan';
  const activeBannersCount = promotionRequests.filter((r) => r.status === 'active' || r.status === 'approved').length;
  const totalFavoritesCount = favoriteItems.length + favorites.filter((f) => f.id !== business.id).length;

  const statusBadgeClass =
    uiStatus === 'approved'
      ? 'bg-emerald-50 text-emerald-700 ring-1 ring-inset ring-emerald-600/20 dark:bg-emerald-500/10 dark:text-emerald-300 dark:ring-emerald-500/30'
      : uiStatus === 'pending' || uiStatus === 'hold'
      ? 'bg-amber-50 text-amber-700 ring-1 ring-inset ring-amber-600/20 dark:bg-amber-500/10 dark:text-amber-300 dark:ring-amber-500/30'
      : uiStatus === 'rejected'
      ? 'bg-rose-50 text-rose-700 ring-1 ring-inset ring-rose-600/20 dark:bg-rose-500/10 dark:text-rose-300 dark:ring-rose-500/30'
      : 'bg-slate-100 text-slate-600 ring-1 ring-inset ring-slate-500/20 dark:bg-slate-800 dark:text-slate-300';

  const statusDotClass =
    uiStatus === 'approved'
      ? 'bg-emerald-500'
      : uiStatus === 'pending' || uiStatus === 'hold'
      ? 'bg-amber-500'
      : uiStatus === 'rejected'
      ? 'bg-rose-500'
      : 'bg-slate-400';

  const navTabs: {
    id: 'overview' | 'notifications' | 'posts' | 'banners' | 'favorites';
    label: string;
    icon: React.ReactNode;
    badge?: number;
  }[] = [
    { id: 'overview', label: t(effectiveLang, 'Overview'), icon: <LayoutGrid className="h-[18px] w-[18px] shrink-0" /> },
    { id: 'notifications', label: t(effectiveLang, 'Notifications'), icon: <Bell className="h-[18px] w-[18px] shrink-0" />, badge: notificationHistory.length },
    { id: 'posts', label: t(effectiveLang, 'My Posts'), icon: <FileText className="h-[18px] w-[18px] shrink-0" />, badge: businessPosts.length },
    { id: 'banners', label: t(effectiveLang, 'My Banners'), icon: <Image className="h-[18px] w-[18px] shrink-0" />, badge: promotionRequests.length },
    { id: 'favorites', label: t(effectiveLang, 'Favorites'), icon: <Heart className="h-[18px] w-[18px] shrink-0" />, badge: totalFavoritesCount },
  ];

  const tabMeta: Record<'overview' | 'notifications' | 'posts' | 'banners' | 'favorites', { title: string; subtitle: string }> = {
    overview: {
      title: t(effectiveLang, 'Business Dashboard'),
      subtitle: t(effectiveLang, 'Track activity, manage content, and customize your storefront.'),
    },
    notifications: {
      title: t(effectiveLang, 'Notifications'),
      subtitle: t(effectiveLang, 'Send follower updates or area blasts and review delivery history.'),
    },
    posts: {
      title: t(effectiveLang, 'My Posts'),
      subtitle: t(effectiveLang, 'Manage community posts published under your business profile.'),
    },
    banners: {
      title: t(effectiveLang, 'My Banners'),
      subtitle: t(effectiveLang, 'Review promotion campaigns, status updates, and placements.'),
    },
    favorites: {
      title: t(effectiveLang, 'Favorites'),
      subtitle: t(effectiveLang, 'Saved items and businesses linked to your account.'),
    },
  };

  const quickToolCards = [
    {
      label: t(effectiveLang, 'Insights'),
      desc: t(effectiveLang, 'Views, banners, and engagement'),
      href: '/business-dashboard/insights',
      icon: <BarChart3 className="h-5 w-5" />,
      tint: 'bg-violet-50 text-violet-600 dark:bg-violet-500/15 dark:text-violet-300',
    },
    {
      label: t(effectiveLang, 'Promote your business'),
      desc: t(effectiveLang, 'Launch feed or community ads'),
      href: '/promote',
      icon: <Megaphone className="h-5 w-5" />,
      tint: 'bg-amber-50 text-amber-600 dark:bg-amber-500/15 dark:text-amber-300',
    },
    {
      label: t(effectiveLang, 'Download Business QR'),
      desc: t(effectiveLang, 'Print or share your profile code'),
      onClick: handleDownloadBusinessQr,
      busy: downloadingQr,
      icon: <QrCode className="h-5 w-5" />,
      tint: 'bg-emerald-50 text-emerald-600 dark:bg-emerald-500/15 dark:text-emerald-300',
    },
    {
      label: t(effectiveLang, 'Manage Plan'),
      desc: t(effectiveLang, 'Billing, trial, and upgrades'),
      href: planHref,
      icon: <Crown className="h-5 w-5" />,
      tint: 'bg-sky-50 text-sky-600 dark:bg-sky-500/15 dark:text-sky-300',
    },
  ];

  const renderPlanPill = () => (
    <span
      className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
        isOnPremiumTrial
          ? 'bg-amber-100 text-amber-800 ring-1 ring-inset ring-amber-400/50 dark:bg-amber-500/15 dark:text-amber-200 dark:ring-amber-500/30'
          : planConfirmed && business.plan === 'premium'
          ? 'bg-indigo-50 text-indigo-700 ring-1 ring-inset ring-indigo-500/20 dark:bg-indigo-500/15 dark:text-indigo-200'
          : planConfirmed && business.plan === 'growth'
          ? 'bg-orange-50 text-orange-700 ring-1 ring-inset ring-orange-500/20 dark:bg-orange-500/15 dark:text-orange-200'
          : 'bg-slate-100 text-slate-600 ring-1 ring-inset ring-slate-500/20 dark:bg-slate-800 dark:text-slate-300'
      }`}
    >
      {isOnPremiumTrial || business.plan === 'premium' ? <Crown className="h-3 w-3 shrink-0" /> : null}
      {planConfirmed && business.plan
        ? isOnPremiumTrial
          ? `${t(effectiveLang, 'Premium free trial')} · ${trialDaysLeft}d`
          : `${String(t(effectiveLang, String(business.plan).toUpperCase())).toUpperCase()} ${t(effectiveLang, 'Plan')}`
        : t(effectiveLang, 'Plan not confirmed')}
    </span>
  );

  const renderNotificationComposer = () => {
    if (!planSettings) {
      return (
        <div className="rounded-2xl border border-slate-200/80 bg-white p-6 text-sm text-slate-500 shadow-sm dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400">
          {t(effectiveLang, 'Loading plan settings...')}
        </div>
      );
    }

    return (
      <div className="rounded-2xl border border-slate-200/80 bg-white p-5 sm:p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4 dark:border-slate-800">
          <div className="flex items-center gap-3">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600 dark:bg-indigo-500/15 dark:text-indigo-300">
              <Send className="h-5 w-5" />
            </span>
            <div>
              <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                {t(effectiveLang, 'Send Notification')}
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {t(effectiveLang, 'Reach followers or nearby customers.')}
              </p>
            </div>
          </div>
          <span className="rounded-full bg-slate-100 px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wide text-slate-600 dark:bg-slate-800 dark:text-slate-300">
            {planSettings.plan?.toString().toUpperCase() || 'PLAN'}
          </span>
        </div>

        <div className="mt-4 flex flex-wrap gap-2 text-xs">
          <span className="inline-flex items-center gap-1.5 rounded-lg bg-slate-50 px-2.5 py-1.5 font-medium text-slate-600 ring-1 ring-inset ring-slate-200/80 dark:bg-slate-800/80 dark:text-slate-300 dark:ring-slate-700">
            Per week: <strong className="text-slate-900 dark:text-white">{planSettings.max_follower_notifications_per_week}</strong>
          </span>
          <span className="inline-flex items-center gap-1.5 rounded-lg bg-slate-50 px-2.5 py-1.5 font-medium text-slate-600 ring-1 ring-inset ring-slate-200/80 dark:bg-slate-800/80 dark:text-slate-300 dark:ring-slate-700">
            Per day: <strong className="text-slate-900 dark:text-white">{planSettings.max_follower_notifications_per_day}</strong>
          </span>
          <span className="inline-flex items-center gap-1.5 rounded-lg bg-slate-50 px-2.5 py-1.5 font-medium text-slate-600 ring-1 ring-inset ring-slate-200/80 dark:bg-slate-800/80 dark:text-slate-300 dark:ring-slate-700">
            Cooldown: <strong className="text-slate-900 dark:text-white">{planSettings.min_minutes_between_notifications}m</strong>
          </span>
        </div>

        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          <label
            className={`flex cursor-pointer items-center gap-3 rounded-xl border p-3 text-sm font-medium transition ${
              notificationMode === 'followers'
                ? 'border-indigo-500 bg-indigo-50/70 text-indigo-900 ring-1 ring-indigo-500/20 dark:border-indigo-500 dark:bg-indigo-500/15 dark:text-indigo-200'
                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800/60 dark:text-slate-200 dark:hover:bg-slate-800'
            }`}
          >
            <input
              type="radio"
              name="notificationMode"
              value="followers"
              checked={notificationMode === 'followers'}
              onChange={() => setNotificationMode('followers')}
              className="accent-indigo-600"
            />
            <span>Notify followers</span>
          </label>
          <label
            className={`flex items-center gap-3 rounded-xl border p-3 text-sm font-medium transition ${
              !isAreaBlastAvailable
                ? 'cursor-not-allowed border-slate-200 bg-slate-50 text-slate-400 opacity-60 dark:border-slate-800 dark:bg-slate-900'
                : notificationMode === 'area_blast'
                ? 'cursor-pointer border-rose-500 bg-rose-50/70 text-rose-900 ring-1 ring-rose-500/20 dark:border-rose-500 dark:bg-rose-500/15 dark:text-rose-200'
                : 'cursor-pointer border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800/60 dark:text-slate-200 dark:hover:bg-slate-800'
            }`}
          >
            <input
              type="radio"
              name="notificationMode"
              value="area_blast"
              checked={notificationMode === 'area_blast'}
              onChange={() => setNotificationMode('area_blast')}
              disabled={!isAreaBlastAvailable}
              className="accent-rose-600"
            />
            <span>Area blast ({areaBlastRadiusMiles} mi)</span>
          </label>
        </div>

        {notificationMode === 'area_blast' && (
          <div className="mt-4 rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm text-slate-600 space-y-3 dark:border-slate-700 dark:bg-slate-800/70 dark:text-slate-300">
            <p className="text-xs leading-relaxed">
              Sends to users who have shared location near your business. Max radius: {planSettings.max_blast_radius_miles} miles.
            </p>
            <div className="flex items-center gap-3">
              <input
                type="range"
                min={1}
                max={Math.max(1, planSettings.max_blast_radius_miles || 1)}
                value={areaBlastRadiusMiles}
                onChange={(e) => setAreaBlastRadiusMiles(Number(e.target.value))}
                className="w-full accent-indigo-600"
                disabled={!isAreaBlastAvailable}
              />
              <span className="min-w-[3.25rem] rounded-lg bg-white px-2.5 py-1 text-center text-xs font-semibold text-slate-800 ring-1 ring-slate-200 dark:bg-slate-900 dark:text-white dark:ring-slate-700">
                {areaBlastRadiusMiles} mi
              </span>
            </div>
          </div>
        )}

        {notificationMode === 'followers' && !canSendNotifications && (
          <div className="mt-4 flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs font-medium text-amber-800 dark:border-amber-800/60 dark:bg-amber-950/40 dark:text-amber-200">
            <AlertCircle className="h-4 w-4 shrink-0" />
            Upgrade your plan to enable follower notifications.
          </div>
        )}
        {notificationMode === 'area_blast' && areaBlastRequiresApproval && (
          <div className="mt-4 flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs font-medium text-amber-800 dark:border-amber-800/60 dark:bg-amber-950/40 dark:text-amber-200">
            <Clock className="h-4 w-4 shrink-0" />
            Area blasts require admin approval.
          </div>
        )}

        <div className="mt-5 space-y-4">
          <div>
            <div className="flex items-center justify-between">
              <label className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Title
              </label>
              <span className="text-[11px] text-slate-400">{notificationTitle.length}/140</span>
            </div>
            <input
              value={notificationTitle}
              onChange={(e) => setNotificationTitle(e.target.value)}
              maxLength={140}
              disabled={
                sendingNotification ||
                (notificationMode === 'followers' && !canSendNotifications) ||
                (notificationMode === 'area_blast' && !canRequestAreaBlast)
              }
              className="mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 shadow-xs transition focus:border-indigo-400 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 disabled:bg-slate-50 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-800 dark:text-gray-100 dark:placeholder-gray-400"
              placeholder={t(effectiveLang, 'e.g. New menu items just dropped!')}
            />
          </div>
          <div>
            <div className="flex items-center justify-between">
              <label className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Message
              </label>
              <span className="text-[11px] text-slate-400">{notificationBody.length}/1000</span>
            </div>
            <textarea
              value={notificationBody}
              onChange={(e) => setNotificationBody(e.target.value)}
              maxLength={1000}
              rows={4}
              disabled={
                sendingNotification ||
                (notificationMode === 'followers' && !canSendNotifications) ||
                (notificationMode === 'area_blast' && !canRequestAreaBlast)
              }
              className="mt-1.5 w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 shadow-xs transition focus:border-indigo-400 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 disabled:bg-slate-50 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-800 dark:text-gray-100 dark:placeholder-gray-400"
              placeholder={t(effectiveLang, 'Tell followers about a new item, promotion, or update.')}
            />
          </div>
          <button
            type="button"
            onClick={sendNotification}
            disabled={
              sendingNotification ||
              (notificationMode === 'followers' && !canSendNotifications) ||
              (notificationMode === 'area_blast' && !canRequestAreaBlast)
            }
            className={`inline-flex w-full sm:w-auto items-center justify-center gap-2 rounded-xl px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition ${
              sendingNotification ||
              (notificationMode === 'followers' && !canSendNotifications) ||
              (notificationMode === 'area_blast' && !canRequestAreaBlast)
                ? 'cursor-not-allowed bg-slate-300 dark:bg-slate-700'
                : 'bg-slate-900 hover:bg-indigo-600 dark:bg-indigo-600 dark:hover:bg-indigo-500'
            }`}
          >
            {sendingNotification ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
            {sendingNotification
              ? 'Sending…'
              : notificationMode === 'area_blast' && areaBlastRequiresApproval
              ? 'Request Approval'
              : 'Send Notification'}
          </button>
        </div>
      </div>
    );
  };

  const renderNotificationHistory = () => (
    <div className="rounded-2xl border border-slate-200/80 bg-white p-5 sm:p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900">
      <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-4 dark:border-slate-800">
        <div className="flex items-center gap-2.5">
          <h3 className="text-base font-semibold text-slate-900 dark:text-white">
            {t(effectiveLang, 'Previous Notifications')}
          </h3>
          <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-600 dark:bg-slate-800 dark:text-slate-300">
            {notificationHistory.length}
          </span>
        </div>
      </div>

      {notificationHistoryLoading ? (
        <div className="space-y-3 pt-4">
          {[...Array(3)].map((_, i) => (
            <div key={i} className="skeleton h-20 w-full rounded-xl" />
          ))}
        </div>
      ) : notificationHistory.length === 0 ? (
        <div className="mt-4 rounded-xl border border-dashed border-slate-200 p-8 text-center dark:border-slate-700">
          <Bell className="mx-auto h-8 w-8 text-slate-300 dark:text-slate-600" />
          <p className="mt-2 text-sm font-medium text-slate-600 dark:text-slate-300">No notifications sent yet.</p>
          <p className="mt-1 text-xs text-slate-400">Your sent updates and area blasts will appear here.</p>
        </div>
      ) : (
        <div className="mt-4 space-y-3 max-h-[600px] overflow-y-auto pr-1">
          {notificationHistory.map((item) => {
            const status =
              item.status === 'pending'
                ? { label: 'Pending', color: 'bg-amber-50 text-amber-700 ring-1 ring-inset ring-amber-600/20 dark:bg-amber-500/15 dark:text-amber-300' }
                : item.status === 'approved'
                ? { label: t(effectiveLang, 'Approved'), color: 'bg-indigo-50 text-indigo-700 ring-1 ring-inset ring-indigo-600/20 dark:bg-indigo-500/15 dark:text-indigo-300' }
                : item.status === 'rejected'
                ? { label: 'Rejected', color: 'bg-rose-50 text-rose-700 ring-1 ring-inset ring-rose-600/20 dark:bg-rose-500/15 dark:text-rose-300' }
                : { label: 'Sent', color: 'bg-emerald-50 text-emerald-700 ring-1 ring-inset ring-emerald-600/20 dark:bg-emerald-500/15 dark:text-emerald-300' };
            const kind = item.kind === 'area_blast' ? 'Area Blast' : 'Notification';
            return (
              <div
                key={item.id}
                className="rounded-xl border border-slate-200/80 bg-slate-50/50 p-4 transition hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-800/40 dark:hover:bg-slate-800/70"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-slate-900 dark:text-gray-100 truncate">{item.title}</p>
                    <p className="mt-0.5 text-[11px] font-semibold uppercase tracking-wide text-indigo-600 dark:text-indigo-400">
                      {kind}
                    </p>
                  </div>
                  <span className={`shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${status.color}`}>
                    {status.label}
                  </span>
                </div>
                <p className="mt-2 text-xs leading-relaxed text-slate-600 dark:text-gray-300">{item.body}</p>
                <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-200/60 pt-2.5 text-[11px] text-slate-500 dark:border-slate-700/60 dark:text-gray-400">
                  <div className="flex flex-wrap items-center gap-2">
                    <span>{new Date(item.created_at).toLocaleString()}</span>
                    {typeof item.data?.radius_miles === 'number' && (
                      <span className="rounded-md bg-white px-1.5 py-0.5 font-medium ring-1 ring-slate-200 dark:bg-slate-900 dark:ring-slate-700">
                        {item.data.radius_miles} mi
                      </span>
                    )}
                    {typeof item.data?.sent_count === 'number' && (
                      <span className="rounded-md bg-white px-1.5 py-0.5 font-medium ring-1 ring-slate-200 dark:bg-slate-900 dark:ring-slate-700">
                        Sent: {item.data.sent_count}
                      </span>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => setNotificationToDelete(item)}
                    className="inline-flex items-center gap-1 rounded-lg px-2 py-1 font-medium text-rose-600 transition hover:bg-rose-50 dark:text-rose-400 dark:hover:bg-rose-950/40"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Delete
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );

  return (
    <div className="min-h-screen w-full bg-slate-50/90 dark:bg-gray-950">
      <div className="mx-auto flex max-w-[1440px] flex-col lg:flex-row">
        {/* Desktop Sidebar Navigation Rail */}
        <aside className="hidden lg:flex lg:w-[272px] lg:shrink-0 lg:flex-col lg:sticky lg:top-0 lg:h-screen border-r border-slate-200/80 bg-white dark:border-slate-800 dark:bg-slate-900">
          {/* Business Identity */}
          <div className="border-b border-slate-100 p-5 dark:border-slate-800">
            <div className="flex items-center gap-3">
              <div className="h-12 w-12 shrink-0 overflow-hidden rounded-2xl border border-slate-200/80 bg-slate-100 shadow-xs dark:border-slate-700 dark:bg-slate-800">
                {business.logo_url ? (
                  <img
                    src={`${business.logo_url}?t=${Date.now()}`}
                    alt={`${business.business_name} logo`}
                    className="h-full w-full object-cover"
                    onError={(e) => {
                      e.currentTarget.src = 'https://placehold.co/56x56/94a3b8/ffffff?text=Logo';
                      e.currentTarget.onerror = null;
                    }}
                  />
                ) : (
                  <div className="flex h-full w-full items-center justify-center text-[11px] font-semibold text-slate-500">
                    Logo
                  </div>
                )}
              </div>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-bold text-slate-900 dark:text-white" data-no-translate>
                  {business.business_name}
                </p>
                <div className="mt-1 flex items-center gap-1.5">
                  <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold ${statusBadgeClass}`}>
                    <span className={`h-1.5 w-1.5 rounded-full ${statusDotClass}`} />
                    {t(
                      effectiveLang,
                      uiStatus === 'approved'
                        ? 'Approved'
                        : uiStatus === 'pending' || uiStatus === 'hold'
                        ? 'Under review'
                        : uiStatus === 'rejected'
                        ? 'Rejected'
                        : 'Archived'
                    )}
                  </span>
                </div>
              </div>
            </div>
            <div className="mt-3">{renderPlanPill()}</div>
          </div>

          {/* Scrollable Nav Groups */}
          <div className="flex-1 overflow-y-auto px-3 py-4 space-y-6">
            <div>
              <p className="px-3 pb-2 text-[11px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                {t(effectiveLang, 'Workspace')}
              </p>
              <nav className="space-y-1">
                {navTabs.map((tab) => {
                  const isActive = activeTab === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setActiveTab(tab.id)}
                      className={`flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition ${
                        isActive
                          ? 'bg-slate-900 text-white shadow-xs dark:bg-indigo-600 dark:text-white'
                          : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-white'
                      }`}
                    >
                      <span className={isActive ? 'text-white' : 'text-slate-400 dark:text-slate-500'}>{tab.icon}</span>
                      <span className="flex-1 truncate text-left">{tab.label}</span>
                      {typeof tab.badge === 'number' && tab.badge > 0 ? (
                        <span
                          className={`inline-flex h-5 min-w-[1.25rem] items-center justify-center rounded-full px-1.5 text-[11px] font-semibold ${
                            isActive
                              ? 'bg-white/20 text-white'
                              : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
                          }`}
                        >
                          {tab.badge > 99 ? '99+' : tab.badge}
                        </span>
                      ) : null}
                    </button>
                  );
                })}
              </nav>
            </div>
          </div>

          {/* Sidebar Footer */}
          <div className="border-t border-slate-100 p-3 space-y-2 dark:border-slate-800">
            <div className="px-2 pb-1">
              <label className="mb-1 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                <Languages className="h-3.5 w-3.5" />
                {t(effectiveLang, 'Language')}
              </label>
              <select
                value={lang}
                onChange={(e) => setLang(e.target.value)}
                className="w-full cursor-pointer rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-700 focus:border-indigo-400 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
              >
                {supportedLanguages.map(({ code, name, emoji }) => (
                  <option key={code} value={code}>
                    {emoji} {getNativeLanguageName(code, name)}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex items-center justify-between gap-1 px-1">
              <Link
                href="/faq"
                className="inline-flex flex-1 items-center justify-center gap-1 rounded-lg py-1.5 text-xs font-medium text-slate-500 hover:bg-slate-100 hover:text-slate-800 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-200"
                title={t(effectiveLang, 'FAQ')}
              >
                <CircleHelp className="h-4 w-4" />
              </Link>
              <Link
                href="/contact"
                className="inline-flex flex-1 items-center justify-center gap-1 rounded-lg py-1.5 text-xs font-medium text-slate-500 hover:bg-slate-100 hover:text-slate-800 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-200"
                title={t(effectiveLang, 'Contact')}
              >
                <Phone className="h-4 w-4" />
              </Link>
              <Link
                href="/settings"
                className="inline-flex flex-1 items-center justify-center gap-1 rounded-lg py-1.5 text-xs font-medium text-slate-500 hover:bg-slate-100 hover:text-slate-800 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-200"
                title={t(effectiveLang, 'Settings')}
              >
                <Settings className="h-4 w-4" />
              </Link>
            </div>
            <button
              type="button"
              onClick={handleHeaderLogout}
              disabled={loggingOut}
              className="flex w-full items-center justify-center gap-2 rounded-xl border border-rose-200/70 bg-rose-50/50 py-2 text-xs font-semibold text-rose-600 transition hover:bg-rose-50 disabled:opacity-60 dark:border-rose-900/50 dark:bg-rose-950/30 dark:text-rose-300 dark:hover:bg-rose-950/60"
            >
              {loggingOut ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <LogOut className="h-3.5 w-3.5" />}
              {t(effectiveLang, 'Logout')}
            </button>
          </div>
        </aside>

        {/* Main Workspace Area */}
        <main className="min-w-0 flex-1 px-4 py-5 sm:px-6 lg:px-8 lg:py-7 pb-16">
          {/* Mobile Compact Header Card */}
          <div className="mb-4 rounded-2xl border border-slate-200/80 bg-white p-4 shadow-sm lg:hidden dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center gap-3">
              <div className="h-12 w-12 shrink-0 overflow-hidden rounded-2xl border border-slate-200 bg-slate-100 dark:border-slate-700 dark:bg-slate-800">
                {business.logo_url ? (
                  <img
                    src={`${business.logo_url}?t=${Date.now()}`}
                    alt={`${business.business_name} logo`}
                    className="h-full w-full object-cover"
                    onError={(e) => {
                      e.currentTarget.src = 'https://placehold.co/56x56/94a3b8/ffffff?text=Logo';
                      e.currentTarget.onerror = null;
                    }}
                  />
                ) : (
                  <div className="flex h-full w-full items-center justify-center text-[11px] font-semibold text-slate-500">
                    Logo
                  </div>
                )}
              </div>
              <div className="min-w-0 flex-1">
                <h1 className="truncate text-lg font-bold text-slate-900 dark:text-white" data-no-translate>
                  {business.business_name}
                </h1>
                <div className="mt-1 flex flex-wrap items-center gap-1.5">
                  <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold ${statusBadgeClass}`}>
                    <span className={`h-1.5 w-1.5 rounded-full ${statusDotClass}`} />
                    {t(
                      effectiveLang,
                      uiStatus === 'approved'
                        ? 'Approved'
                        : uiStatus === 'pending' || uiStatus === 'hold'
                        ? 'Under review'
                        : uiStatus === 'rejected'
                        ? 'Rejected'
                        : 'Archived'
                    )}
                  </span>
                  {renderPlanPill()}
                </div>
              </div>
            </div>
            {canViewPublicProfile && (
              <div className="mt-3 flex gap-2">
                <Link
                  href={`/business/${business.slug}`}
                  prefetch={true}
                  className="inline-flex flex-1 items-center justify-center gap-2 rounded-xl bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white dark:bg-indigo-600"
                >
                  <Eye className="h-3.5 w-3.5" />
                  {t(effectiveLang, 'View public profile')}
                </Link>
                <Link
                  href={`/businesses/edit/${business.slug}`}
                  className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                >
                  <Edit className="h-3.5 w-3.5" />
                  {t(effectiveLang, 'Edit')}
                </Link>
              </div>
            )}
          </div>

          {/* Mobile Back to Overview button when viewing a sub-tab */}
          {activeTab !== 'overview' && (
            <button
              type="button"
              onClick={() => setActiveTab('overview')}
              className="mb-4 inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 shadow-xs transition hover:bg-slate-50 lg:hidden dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
            >
              <span>←</span>
              <span>{t(effectiveLang, 'Overview')}</span>
            </button>
          )}

          {/* Desktop Workspace Header */}
          <div className="mb-6 hidden lg:flex lg:items-center lg:justify-between lg:gap-4">
            <div>
              <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
                {tabMeta[activeTab].title}
              </h1>
              <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
                {tabMeta[activeTab].subtitle}
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-2.5">
              <Link
                href={`/businesses/edit/${business.slug}`}
                className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 shadow-xs transition hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                <Edit className="h-4 w-4 text-slate-400" />
                {t(effectiveLang, 'Edit Business')}
              </Link>
              {canViewPublicProfile && (
                <Link
                  href={`/business/${business.slug}`}
                  prefetch={true}
                  className="inline-flex items-center gap-2 rounded-xl bg-slate-900 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-indigo-600 dark:bg-indigo-600 dark:hover:bg-indigo-500"
                >
                  <Eye className="h-4 w-4" />
                  {t(effectiveLang, 'View public profile')}
                  <ArrowUpRight className="h-4 w-4 opacity-75" />
                </Link>
              )}
            </div>
          </div>

          {/* Status & Billing Banners */}
          <div className="space-y-3 mb-6">
            {hasPaymentFailed && (
              <div className="flex flex-col gap-3 rounded-2xl border border-rose-200 bg-rose-50/90 px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between sm:px-5 dark:border-rose-800/60 dark:bg-rose-950/40">
                <div className="flex items-start gap-3 min-w-0">
                  <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-rose-600 dark:text-rose-400" />
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-rose-950 dark:text-rose-100">
                      {t(effectiveLang, 'Payment failed')}
                      {paymentFailCount > 0 ? ` (${paymentFailCount}/3)` : ''}
                    </p>
                    <p className="mt-0.5 text-xs leading-relaxed text-rose-800/90 dark:text-rose-200/80">
                      {paymentAttemptsLeft > 0
                        ? t(
                            effectiveLang,
                            'We could not charge your yearly Premium plan. We will retry automatically. Update your card to avoid moving to Free.'
                          )
                        : t(
                            effectiveLang,
                            'We could not charge your card for Premium. Please update your payment method soon, or your plan may move to Free.'
                          )}
                    </p>
                  </div>
                </div>
                <Link
                  href={planHref}
                  className="inline-flex shrink-0 items-center justify-center gap-2 rounded-xl bg-rose-600 px-4 py-2 text-xs font-semibold text-white transition hover:bg-rose-700"
                >
                  <Crown className="h-3.5 w-3.5" />
                  {t(effectiveLang, 'Update payment')}
                </Link>
              </div>
            )}

            {planConfirmed && business.plan === 'free' && !isOnPremiumTrial && (
              <div className="flex flex-col gap-3 rounded-2xl border border-indigo-200/80 bg-gradient-to-r from-indigo-50 via-white to-violet-50/70 px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between sm:px-5 dark:border-indigo-900/50 dark:from-indigo-950/50 dark:via-slate-900 dark:to-violet-950/30">
                <div className="flex items-start gap-3 min-w-0">
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-indigo-600 text-white shadow-xs">
                    <Sparkles className="h-4 w-4" />
                  </span>
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-slate-900 dark:text-white">
                      {t(effectiveLang, 'Get more from your business page')}
                    </p>
                    <p className="mt-0.5 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                      {t(
                        effectiveLang,
                        'Premium unlocks analytics, area blasts, and more listing space. New businesses get a 30-day Premium trial when approved.'
                      )}
                    </p>
                  </div>
                </div>
                <Link
                  href={planHref}
                  className="inline-flex shrink-0 items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white shadow-xs transition hover:bg-indigo-500"
                >
                  <Crown className="h-3.5 w-3.5" />
                  {t(effectiveLang, 'Upgrade Plan')}
                </Link>
              </div>
            )}

            {isOnPremiumTrial && (
              <div className="flex flex-col gap-3 rounded-2xl border border-amber-200/90 bg-gradient-to-r from-amber-50 to-orange-50/60 px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between sm:px-5 dark:border-amber-800/50 dark:from-amber-950/50 dark:to-orange-950/30">
                <div className="flex items-start gap-3 min-w-0">
                  <Crown className="mt-0.5 h-5 w-5 shrink-0 text-amber-600 dark:text-amber-400" />
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-amber-950 dark:text-amber-100">
                      {t(effectiveLang, 'Premium free trial')} · {trialDaysLeft} {t(effectiveLang, 'days remaining')}
                    </p>
                    <p className="mt-0.5 text-xs leading-relaxed text-amber-800/90 dark:text-amber-200/80">
                      {trialEndsOnLabel
                        ? `${t(effectiveLang, 'Trial ends')} ${trialEndsOnLabel}. ${t(
                            effectiveLang,
                            'You will be charged automatically when the trial ends. Cancel anytime with no charge.'
                          )}`
                        : t(
                            effectiveLang,
                            'You will be charged automatically when the trial ends. Cancel anytime with no charge.'
                          )}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setCancelConfirm('trial')}
                  disabled={cancellingTrial}
                  className="inline-flex shrink-0 items-center justify-center rounded-xl border border-amber-300 bg-white px-4 py-2 text-xs font-semibold text-amber-900 transition hover:bg-amber-100 disabled:opacity-60 dark:border-amber-700 dark:bg-amber-900/50 dark:text-amber-50"
                >
                  {cancellingTrial ? t(effectiveLang, 'Canceling...') : t(effectiveLang, 'Cancel trial')}
                </button>
              </div>
            )}

            {isPaidPremium && !isPremiumCancelScheduled && (
              <div className="flex flex-col gap-3 rounded-2xl border border-slate-200/80 bg-white px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between sm:px-5 shadow-xs dark:border-slate-800 dark:bg-slate-900">
                <div className="flex items-start gap-3 min-w-0">
                  <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-500" />
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-slate-900 dark:text-white">
                      {t(effectiveLang, 'Premium plan')}
                      {planExpiresOnLabel ? ` · ${t(effectiveLang, 'Renews')} ${planExpiresOnLabel}` : ''}
                    </p>
                    <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                      {t(effectiveLang, 'Cancel anytime. You keep Premium until the end of your paid year. No refund.')}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setCancelConfirm('plan')}
                  disabled={cancellingPlan}
                  className="inline-flex shrink-0 items-center justify-center rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-100 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                >
                  {cancellingPlan ? t(effectiveLang, 'Canceling...') : t(effectiveLang, 'Cancel plan')}
                </button>
              </div>
            )}

            {isPremiumCancelScheduled && (
              <div className="flex items-start gap-3 rounded-2xl border border-slate-200 bg-white px-4 py-3.5 sm:px-5 shadow-xs dark:border-slate-800 dark:bg-slate-900">
                <Clock className="mt-0.5 h-5 w-5 shrink-0 text-slate-400" />
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-slate-900 dark:text-white">
                    {t(effectiveLang, 'Premium cancel scheduled')}
                  </p>
                  <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                    {planExpiresOnLabel
                      ? `${t(effectiveLang, 'You keep Premium until')} ${planExpiresOnLabel}. ${t(
                          effectiveLang,
                          'No refund. You will not be charged again.'
                        )}`
                      : t(
                          effectiveLang,
                          'You keep Premium until the end of your paid period. No refund. You will not be charged again.'
                        )}
                  </p>
                </div>
              </div>
            )}
          </div>

          {/* TAB: OVERVIEW */}
          {activeTab === 'overview' && (
            <div className="space-y-6">
              {/* 4-Card KPI Strip */}
              <div className="grid grid-cols-2 gap-3.5 sm:gap-4 xl:grid-cols-4">
                <button
                  type="button"
                  onClick={handleOpenInsights}
                  className="group rounded-2xl border border-slate-200/80 bg-white p-4 sm:p-5 text-left shadow-sm transition hover:border-indigo-300 hover:shadow-md dark:border-slate-800 dark:bg-slate-900 dark:hover:border-indigo-500/50"
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                      {t(effectiveLang, 'Profile views')}
                    </span>
                    <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-indigo-50 text-indigo-600 dark:bg-indigo-500/15 dark:text-indigo-300">
                      <Eye className="h-4 w-4" />
                    </span>
                  </div>
                  <p className="mt-3 text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
                    {business.plan === 'premium' && insightsData
                      ? insightsData.businessViews.toLocaleString()
                      : business.plan === 'premium'
                      ? '—'
                      : 'PRO'}
                  </p>
                  <p className="mt-1 flex items-center gap-1 text-[11px] font-medium text-indigo-600 dark:text-indigo-400">
                    {business.plan === 'premium' ? t(effectiveLang, 'View full insights') : t(effectiveLang, 'Upgrade Plan')}
                    <ArrowUpRight className="h-3 w-3 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => setActiveTab('posts')}
                  className="group rounded-2xl border border-slate-200/80 bg-white p-4 sm:p-5 text-left shadow-sm transition hover:border-emerald-300 hover:shadow-md dark:border-slate-800 dark:bg-slate-900 dark:hover:border-emerald-500/50"
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                      {t(effectiveLang, 'My Posts')}
                    </span>
                    <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-50 text-emerald-600 dark:bg-emerald-500/15 dark:text-emerald-300">
                      <FileText className="h-4 w-4" />
                    </span>
                  </div>
                  <p className="mt-3 text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
                    {businessPosts.length}
                  </p>
                  <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                    {businessPosts.length === 1 ? 'Published post' : 'Published posts'}
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => setActiveTab('banners')}
                  className="group rounded-2xl border border-slate-200/80 bg-white p-4 sm:p-5 text-left shadow-sm transition hover:border-amber-300 hover:shadow-md dark:border-slate-800 dark:bg-slate-900 dark:hover:border-amber-500/50"
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                      {t(effectiveLang, 'My Banners')}
                    </span>
                    <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-amber-50 text-amber-600 dark:bg-amber-500/15 dark:text-amber-300">
                      <Image className="h-4 w-4" />
                    </span>
                  </div>
                  <p className="mt-3 text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
                    {promotionRequests.length}
                  </p>
                  <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                    {activeBannersCount} active
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => setActiveTab('notifications')}
                  className="group rounded-2xl border border-slate-200/80 bg-white p-4 sm:p-5 text-left shadow-sm transition hover:border-violet-300 hover:shadow-md dark:border-slate-800 dark:bg-slate-900 dark:hover:border-violet-500/50"
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                      {t(effectiveLang, 'Notifications')}
                    </span>
                    <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-violet-50 text-violet-600 dark:bg-violet-500/15 dark:text-violet-300">
                      <Bell className="h-4 w-4" />
                    </span>
                  </div>
                  <p className="mt-3 text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
                    {notificationHistory.length}
                  </p>
                  <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                    Sent &amp; scheduled history
                  </p>
                </button>
              </div>

              {/* Asymmetric Bento Grid */}
              <div className="grid gap-6 xl:grid-cols-3">
                {/* Left Column (2/3) */}
                <div className="space-y-6 xl:col-span-2">
                  {/* Quick Tools Grid */}
                  <section className="rounded-2xl border border-slate-200/80 bg-white p-5 sm:p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900">
                    <div className="flex items-center justify-between mb-4">
                      <div>
                        <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                          {t(effectiveLang, 'Quick actions')}
                        </h2>
                        <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                          {t(effectiveLang, 'Edit, promote, QR, colors, help, and account.')}
                        </p>
                      </div>
                    </div>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      {quickToolCards.map((card) => {
                        const inner = (
                          <>
                            <span className={`flex h-10 w-10 items-center justify-center rounded-xl transition group-hover:scale-105 ${card.tint}`}>
                              {card.busy ? <Loader2 className="h-5 w-5 animate-spin" /> : card.icon}
                            </span>
                            <div className="mt-3 min-w-0">
                              <p className="text-sm font-semibold text-slate-900 dark:text-white">{card.label}</p>
                              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 line-clamp-2">{card.desc}</p>
                            </div>
                          </>
                        );
                        const cls =
                          'group flex flex-col rounded-xl border border-slate-200/70 bg-slate-50/40 p-4 text-left transition hover:border-slate-300 hover:bg-white hover:shadow-xs dark:border-slate-800 dark:bg-slate-800/40 dark:hover:border-slate-700 dark:hover:bg-slate-800';
                        return card.href ? (
                          <Link key={card.label} href={card.href} className={cls}>
                            {inner}
                          </Link>
                        ) : (
                          <button key={card.label} type="button" onClick={card.onClick} disabled={card.busy} className={cls}>
                            {inner}
                          </button>
                        );
                      })}
                    </div>
                  </section>

                  {/* Recent Notifications Preview */}
                  <section className="rounded-2xl border border-slate-200/80 bg-white p-5 sm:p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900">
                    <div className="flex items-center justify-between mb-4">
                      <div>
                        <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                          {t(effectiveLang, 'Recent notifications')}
                        </h2>
                        <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                          Latest updates &amp; area blasts sent from your business.
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setActiveTab('notifications')}
                        className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-semibold text-indigo-600 transition hover:bg-indigo-50 dark:text-indigo-400 dark:hover:bg-indigo-950/50"
                      >
                        {t(effectiveLang, 'View all')}
                        <ChevronRight className="h-3.5 w-3.5" />
                      </button>
                    </div>
                    {notificationHistoryLoading ? (
                      <div className="space-y-2.5">
                        <div className="skeleton h-14 w-full rounded-xl" />
                        <div className="skeleton h-14 w-full rounded-xl" />
                      </div>
                    ) : notificationHistory.length === 0 ? (
                      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 rounded-xl border border-dashed border-slate-200 bg-slate-50/50 p-5 dark:border-slate-700 dark:bg-slate-800/30">
                        <div>
                          <p className="text-sm font-medium text-slate-700 dark:text-slate-200">No notifications sent yet</p>
                          <p className="text-xs text-slate-500 dark:text-slate-400">Announce a promotion, event, or new arrival to customers.</p>
                        </div>
                        <button
                          type="button"
                          onClick={() => setActiveTab('notifications')}
                          className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-xl bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-indigo-600 dark:bg-indigo-600"
                        >
                          <Send className="h-3.5 w-3.5" />
                          Create update
                        </button>
                      </div>
                    ) : (
                      <div className="divide-y divide-slate-100 dark:divide-slate-800">
                        {notificationHistory.slice(0, 3).map((item) => (
                          <div key={item.id} className="flex items-start justify-between gap-3 py-3 first:pt-0 last:pb-0">
                            <div className="min-w-0">
                              <p className="truncate text-sm font-medium text-slate-900 dark:text-white">{item.title}</p>
                              <p className="mt-0.5 line-clamp-1 text-xs text-slate-500 dark:text-slate-400">{item.body}</p>
                            </div>
                            <span
                              className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                                item.status === 'sent'
                                  ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300'
                                  : item.status === 'pending'
                                  ? 'bg-amber-50 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300'
                                  : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
                              }`}
                            >
                              {item.status}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </section>
                </div>

                {/* Right Column (1/3) */}
                <div className="space-y-6">
                  {/* Brand Appearance Mini Preview */}
                  <section className="overflow-hidden rounded-2xl border border-slate-200/80 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900">
                    <div className="h-20 w-full relative" style={{ background: pagePreviewBackground }}>
                      <span className="absolute right-3 top-3 rounded-full bg-black/25 px-2.5 py-0.5 text-[10px] font-semibold text-white backdrop-blur-xs">
                        {slugUseGradientInput ? 'Gradient' : 'Solid'}
                      </span>
                    </div>
                    <div className="p-5">
                      <div className="flex items-center justify-between gap-2">
                        <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                          {t(effectiveLang, 'Business Page Colors')}
                        </h3>
                        <div className="flex -space-x-1.5">
                          <span
                            className="h-5 w-5 rounded-full ring-2 ring-white dark:ring-slate-900"
                            style={{ backgroundColor: sanitizeHexColor(slugPrimaryColorInput, DEFAULT_SLUG_PRIMARY) }}
                          />
                          <span
                            className="h-5 w-5 rounded-full ring-2 ring-white dark:ring-slate-900"
                            style={{ backgroundColor: sanitizeHexColor(slugSecondaryColorInput, DEFAULT_SLUG_SECONDARY) }}
                          />
                          <span
                            className="h-5 w-5 rounded-full ring-2 ring-white dark:ring-slate-900"
                            style={{ backgroundColor: retailSearchPreview }}
                          />
                        </div>
                      </div>
                      <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">
                        Match your public storefront buttons, headers, and search accents to your brand.
                      </p>
                      <button
                        type="button"
                        onClick={() => setPageColorsOpen(true)}
                        className="mt-4 inline-flex w-full items-center justify-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                      >
                        <Palette className="h-3.5 w-3.5" />
                        Customize colors
                      </button>
                    </div>
                  </section>

                  {/* Recent Posts Preview */}
                  <section className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
                    <div className="flex items-center justify-between mb-3">
                      <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                        {t(effectiveLang, 'My Posts')}
                      </h3>
                      <button
                        type="button"
                        onClick={() => setActiveTab('posts')}
                        className="text-xs font-semibold text-indigo-600 hover:underline dark:text-indigo-400"
                      >
                        View all
                      </button>
                    </div>
                    {businessPosts.length === 0 ? (
                      <p className="text-xs text-slate-500 dark:text-slate-400 py-3">
                        No posts published yet. Share updates in the community to reach local customers.
                      </p>
                    ) : (
                      <div className="space-y-2.5">
                        {businessPosts.slice(0, 2).map((post) => (
                          <Link
                            key={post.id}
                            href={`/community/post/${post.id}`}
                            className="flex items-center gap-3 rounded-xl border border-slate-100 bg-slate-50/50 p-2.5 transition hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-800/40 dark:hover:bg-slate-800"
                          >
                            {post.image ? (
                              <img src={post.image} alt="" className="h-11 w-11 shrink-0 rounded-lg object-cover" />
                            ) : (
                              <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-slate-200/70 text-slate-500 dark:bg-slate-700 dark:text-slate-300">
                                <FileText className="h-4 w-4" />
                              </span>
                            )}
                            <div className="min-w-0 flex-1">
                              <p className="truncate text-xs font-semibold text-slate-900 dark:text-white">
                                {post.title || 'Untitled post'}
                              </p>
                              <p className="mt-0.5 text-[11px] text-slate-400">
                                {new Date(post.created_at).toLocaleDateString()} · {post.likes_post ?? 0} likes
                              </p>
                            </div>
                          </Link>
                        ))}
                      </div>
                    )}
                  </section>

                  {/* Mobile-only Support & Logout Card */}
                  <section className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-sm lg:hidden dark:border-slate-800 dark:bg-slate-900 space-y-3">
                    <div className="grid grid-cols-3 gap-2">
                      <Link
                        href="/faq"
                        className="flex flex-col items-center gap-1 rounded-xl bg-slate-50 py-2.5 text-[11px] font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-300"
                      >
                        <CircleHelp className="h-4 w-4" />
                        {t(effectiveLang, 'FAQ')}
                      </Link>
                      <Link
                        href="/contact"
                        className="flex flex-col items-center gap-1 rounded-xl bg-slate-50 py-2.5 text-[11px] font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-300"
                      >
                        <Phone className="h-4 w-4" />
                        {t(effectiveLang, 'Contact')}
                      </Link>
                      <Link
                        href="/settings"
                        className="flex flex-col items-center gap-1 rounded-xl bg-slate-50 py-2.5 text-[11px] font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-300"
                      >
                        <Settings className="h-4 w-4" />
                        {t(effectiveLang, 'Settings')}
                      </Link>
                    </div>
                    <select
                      value={lang}
                      onChange={(e) => setLang(e.target.value)}
                      className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-medium text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                    >
                      {supportedLanguages.map(({ code, name, emoji }) => (
                        <option key={code} value={code}>
                          {emoji} {getNativeLanguageName(code, name)}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={handleHeaderLogout}
                      disabled={loggingOut}
                      className="flex w-full items-center justify-center gap-2 rounded-xl border border-rose-200 bg-rose-50 py-2 text-xs font-semibold text-rose-600 dark:border-rose-900/50 dark:bg-rose-950/30 dark:text-rose-300"
                    >
                      <LogOut className="h-3.5 w-3.5" />
                      {t(effectiveLang, 'Logout')}
                    </button>
                  </section>
                </div>
              </div>
            </div>
          )}

          {/* TAB: NOTIFICATIONS */}
          {activeTab === 'notifications' && (
            <div className="grid gap-6 xl:grid-cols-5">
              <div className="xl:col-span-3">{renderNotificationComposer()}</div>
              <div className="xl:col-span-2">{renderNotificationHistory()}</div>
            </div>
          )}

          {/* TAB: MY POSTS */}
          {activeTab === 'posts' && (
            <section className="rounded-2xl border border-slate-200/80 bg-white p-5 sm:p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4 dark:border-slate-800">
                <div>
                  <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                    {t(effectiveLang, 'My Posts')} ({businessPosts.length})
                  </h2>
                  <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                    All community posts published by your business.
                  </p>
                </div>
              </div>
              {businessPostsLoading ? (
                <div className="mt-5 grid gap-4 sm:grid-cols-2">
                  {[...Array(4)].map((_, i) => (
                    <div key={i} className="skeleton h-44 w-full rounded-xl" />
                  ))}
                </div>
              ) : businessPosts.length === 0 ? (
                <div className="mt-5 rounded-xl border border-dashed border-slate-200 p-10 text-center dark:border-slate-700">
                  <FileText className="mx-auto h-9 w-9 text-slate-300 dark:text-slate-600" />
                  <p className="mt-2 text-sm font-medium text-slate-600 dark:text-slate-300">No posts yet.</p>
                </div>
              ) : (
                <div className="mt-5 grid gap-4 sm:grid-cols-2">
                  {businessPosts.map((post) => (
                    <div
                      key={post.id}
                      className="flex flex-col rounded-2xl border border-slate-200/80 bg-slate-50/40 overflow-hidden transition hover:border-slate-300 hover:shadow-xs dark:border-slate-800 dark:bg-slate-800/40"
                    >
                      {post.video ? (
                        <video
                          src={post.video}
                          controls
                          preload="metadata"
                          className="h-44 w-full bg-black object-cover"
                        />
                      ) : post.image ? (
                        <img
                          src={post.image}
                          alt={post.title || 'Post image'}
                          className="h-44 w-full object-cover bg-slate-100 dark:bg-slate-800"
                        />
                      ) : null}
                      <div className="flex flex-1 flex-col p-4">
                        <p className="text-sm font-semibold text-slate-900 dark:text-white line-clamp-2">
                          {post.title || 'Untitled post'}
                        </p>
                        <p className="mt-1.5 text-xs leading-relaxed text-slate-600 dark:text-slate-300 line-clamp-3">
                          {post.body || 'No post body'}
                        </p>
                        <div className="mt-auto pt-4 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                          <div className="flex flex-wrap items-center gap-2">
                            <span>{new Date(post.created_at).toLocaleDateString()}</span>
                            <span>·</span>
                            <span>Likes: {post.likes_post ?? 0}</span>
                            <span>·</span>
                            <span>Comments: {businessPostCommentCounts[post.id] ?? 0}</span>
                          </div>
                          <div className="flex items-center gap-1.5">
                            <Link
                              href={`/community/post/${post.id}`}
                              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                            >
                              <ExternalLink className="h-3 w-3" />
                              View
                            </Link>
                            <button
                              type="button"
                              onClick={() => deleteBusinessPost(post.id)}
                              disabled={deletingBusinessPostId === post.id}
                              className="rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1 text-xs font-semibold text-rose-600 hover:bg-rose-100 disabled:opacity-50 dark:border-rose-800/60 dark:bg-rose-950/40 dark:text-rose-300"
                            >
                              {deletingBusinessPostId === post.id ? 'Deleting...' : 'Delete'}
                            </button>
                          </div>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          )}

          {/* TAB: MY BANNERS */}
          {activeTab === 'banners' && (
            <section className="rounded-2xl border border-slate-200/80 bg-white p-5 sm:p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4 dark:border-slate-800">
                <div>
                  <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                    {t(effectiveLang, 'My Banners')} ({promotionRequests.length})
                  </h2>
                  <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                    Manage active, pending, and past promotion banners.
                  </p>
                </div>
                <Link
                  href="/promote"
                  className="inline-flex items-center gap-2 rounded-xl bg-slate-900 px-4 py-2 text-xs font-semibold text-white transition hover:bg-indigo-600 dark:bg-indigo-600 dark:hover:bg-indigo-500"
                >
                  <Megaphone className="h-3.5 w-3.5" />
                  {t(effectiveLang, 'Promote your business')}
                </Link>
              </div>
              {promotionRequestsLoading ? (
                <div className="mt-5 space-y-3">
                  {[...Array(3)].map((_, i) => (
                    <div key={i} className="skeleton h-24 w-full rounded-xl" />
                  ))}
                </div>
              ) : promotionRequests.length === 0 ? (
                <div className="mt-5 rounded-xl border border-dashed border-slate-200 p-10 text-center dark:border-slate-700">
                  <Image className="mx-auto h-9 w-9 text-slate-300 dark:text-slate-600" />
                  <p className="mt-2 text-sm font-medium text-slate-600 dark:text-slate-300">No promotion banners yet.</p>
                  <Link
                    href="/promote"
                    className="mt-3 inline-flex items-center gap-1.5 text-xs font-semibold text-indigo-600 hover:underline dark:text-indigo-400"
                  >
                    Promote your business
                    <ArrowUpRight className="h-3.5 w-3.5" />
                  </Link>
                </div>
              ) : (
                <div className="mt-5 grid gap-4 md:grid-cols-2">
                  {promotionRequests.map((item) => {
                    const statusConfig =
                      item.status === 'pending_payment'
                        ? { label: 'Payment pending', color: 'bg-sky-50 text-sky-700 ring-1 ring-inset ring-sky-600/20 dark:bg-sky-500/15 dark:text-sky-300' }
                        : item.status === 'pending_review'
                        ? { label: 'In review', color: 'bg-amber-50 text-amber-700 ring-1 ring-inset ring-amber-600/20 dark:bg-amber-500/15 dark:text-amber-300' }
                        : item.status === 'active'
                        ? { label: 'Active', color: 'bg-emerald-50 text-emerald-700 ring-1 ring-inset ring-emerald-600/20 dark:bg-emerald-500/15 dark:text-emerald-300' }
                        : item.status === 'approved'
                        ? { label: t(effectiveLang, 'Approved'), color: 'bg-indigo-50 text-indigo-700 ring-1 ring-inset ring-indigo-600/20 dark:bg-indigo-500/15 dark:text-indigo-300' }
                        : item.status === 'rejected'
                        ? { label: 'Rejected', color: 'bg-rose-50 text-rose-700 ring-1 ring-inset ring-rose-600/20 dark:bg-rose-500/15 dark:text-rose-300' }
                        : item.status === 'expired'
                        ? { label: 'Expired', color: 'bg-slate-100 text-slate-600 ring-1 ring-inset ring-slate-500/20 dark:bg-slate-800 dark:text-slate-300' }
                        : { label: 'In review', color: 'bg-amber-50 text-amber-700 ring-1 ring-inset ring-amber-600/20 dark:bg-amber-500/15 dark:text-amber-300' };
                    const placementLabel = item.placement === 'home_feed' ? 'Home feed' : item.placement === 'community' ? 'Community' : 'Universal';
                    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
                    const imageUrl = item.image_path ? `${supabaseUrl}/storage/v1/object/public/feed-banners/${item.image_path}` : null;
                    return (
                      <div
                        key={item.id}
                        className="flex gap-4 rounded-2xl border border-slate-200/80 bg-slate-50/40 p-4 transition hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-800/40"
                      >
                        {imageUrl && (
                          <div className="h-20 w-32 flex-shrink-0 overflow-hidden rounded-xl border border-slate-200 bg-slate-100 dark:border-slate-700 dark:bg-slate-800">
                            <img src={imageUrl} alt="" className="h-full w-full object-cover" />
                          </div>
                        )}
                        <div className="flex min-w-0 flex-1 flex-col">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                              {placementLabel} · {item.tier}
                            </span>
                            <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${statusConfig.color}`}>
                              {statusConfig.label}
                            </span>
                          </div>
                          <p className="mt-1.5 text-sm text-slate-700 dark:text-slate-200 line-clamp-2">
                            {item.description || 'Promotion banner'}
                          </p>
                          <div className="mt-auto pt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
                            <span>{item.duration_days} days · {new Date(item.created_at).toLocaleDateString()}</span>
                            <button
                              type="button"
                              onClick={() => setBannerToRemoveId(item.id)}
                              className="rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1 text-xs font-semibold text-rose-600 transition hover:bg-rose-100 dark:border-rose-800/60 dark:bg-rose-950/40 dark:text-rose-300"
                            >
                              Remove
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          )}

          {/* TAB: FAVORITES */}
          {activeTab === 'favorites' && (
            <div className="overflow-hidden rounded-2xl border border-slate-200/80 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900">
              <DashboardFavoritesSection
                loading={favoritesLoading}
                favoriteItems={favoriteItems}
                favoriteBusinesses={favorites}
                onRemoveItem={removeFavoriteItem}
                onRemoveBusiness={removeFavoriteBusiness}
                excludeBusinessId={business?.id}
              />
            </div>
          )}

                <AppDialogView
                  open={Boolean(notificationToDelete)}
                  tone="danger"
                  title={t(effectiveLang, 'Unsend this notification?')}
                  message={t(effectiveLang, 'This will remove it for recipients. This action cannot be undone.')}
                  confirmLabel={t(effectiveLang, 'Unsend')}
                  busy={Boolean(deletingNotificationId)}
                  busyLabel={t(effectiveLang, 'Removing…')}
                  onConfirm={confirmDeleteNotification}
                  onCancel={() => setNotificationToDelete(null)}
                />

                <AppDialogView
                  open={Boolean(bannerToRemoveId)}
                  tone="warning"
                  title={t(effectiveLang, 'End campaign?')}
                  message={t(
                    effectiveLang,
                    'Are you sure you want to end this campaign? This will remove the banner from your list and stop it from showing.'
                  )}
                  confirmLabel={t(effectiveLang, 'End campaign')}
                  busy={Boolean(removingBannerId && removingBannerId === bannerToRemoveId)}
                  busyLabel={t(effectiveLang, 'Ending…')}
                  onConfirm={() => {
                    if (bannerToRemoveId) removeBanner(bannerToRemoveId);
                  }}
                  onCancel={() => setBannerToRemoveId(null)}
                />

                {insightsOpen && typeof document !== 'undefined' && createPortal(
                  <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/50 p-4" role="dialog" aria-modal="true" aria-labelledby="insights-title" onClick={() => setInsightsOpen(false)}>
                    <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-xl dark:border-gray-600 dark:bg-gray-800 max-h-[90vh] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
                      <div className="flex items-center justify-between mb-4">
                        <h2 id="insights-title" className="text-xl font-semibold text-slate-900 dark:text-gray-100 flex items-center gap-2">
                          <BarChart3 className="h-5 w-5" />
                          {t(effectiveLang, 'Insights')}
                        </h2>
                        <button
                          type="button"
                          onClick={() => setInsightsOpen(false)}
                          className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 dark:hover:bg-gray-700"
                          aria-label={t(effectiveLang, 'Close')}
                        >
                          <X className="h-5 w-5" />
                        </button>
                      </div>
                      {insightsLoading ? (
                        <p className="text-sm text-slate-500 dark:text-gray-400 py-6">{t(effectiveLang, 'Loading insights...')}</p>
                      ) : insightsData ? (
                        <div className="space-y-4">
                          {business?.plan === 'premium' ? (
                            <>
                              <div className="grid grid-cols-2 gap-3">
                                <div className="rounded-xl border border-slate-200 dark:border-gray-600 bg-slate-50 dark:bg-gray-700/50 p-4">
                                  <p className="text-xs font-medium uppercase tracking-wider text-slate-500 dark:text-gray-400">{t(effectiveLang, 'Profile views')}</p>
                                  <p className="mt-1 text-2xl font-bold text-slate-900 dark:text-gray-100">{insightsData.businessViews.toLocaleString()}</p>
                                  <p className="text-xs text-slate-500 dark:text-gray-400 mt-0.5">{t(effectiveLang, 'Home feed, businesses page, profile')}</p>
                                </div>
                                <div className="rounded-xl border border-slate-200 dark:border-gray-600 bg-slate-50 dark:bg-gray-700/50 p-4">
                                  <p className="text-xs font-medium uppercase tracking-wider text-slate-500 dark:text-gray-400">{t(effectiveLang, 'Retail items')}</p>
                                  <p className="mt-1 text-2xl font-bold text-slate-900 dark:text-gray-100">{insightsData.retailItemViews.toLocaleString()}</p>
                                  <p className="text-xs text-slate-500 dark:text-gray-400 mt-0.5">{t(effectiveLang, 'views')}</p>
                                </div>
                                <div className="rounded-xl border border-slate-200 dark:border-gray-600 bg-slate-50 dark:bg-gray-700/50 p-4">
                                  <p className="text-xs font-medium uppercase tracking-wider text-slate-500 dark:text-gray-400">{t(effectiveLang, 'Car listings')}</p>
                                  <p className="mt-1 text-2xl font-bold text-slate-900 dark:text-gray-100">{insightsData.dealershipViews.toLocaleString()}</p>
                                  <p className="text-xs text-slate-500 dark:text-gray-400 mt-0.5">{t(effectiveLang, 'views')}</p>
                                </div>
                                <div className="rounded-xl border border-slate-200 dark:border-gray-600 bg-slate-50 dark:bg-gray-700/50 p-4">
                                  <p className="text-xs font-medium uppercase tracking-wider text-slate-500 dark:text-gray-400">{t(effectiveLang, 'Ad banners')}</p>
                                  <p className="mt-1 text-2xl font-bold text-slate-900 dark:text-gray-100">{insightsData.totalAdBannerViews.toLocaleString()}</p>
                                  <p className="text-xs text-slate-500 dark:text-gray-400 mt-0.5">{t(effectiveLang, 'views')}</p>
                                </div>
                                {typeof insightsData.notificationsSent === 'number' && (
                                  <div className="col-span-2 rounded-xl border border-slate-200 dark:border-gray-600 bg-slate-50 dark:bg-gray-700/50 p-4">
                                    <p className="text-xs font-medium uppercase tracking-wider text-slate-500 dark:text-gray-400">{t(effectiveLang, 'Notifications sent')}</p>
                                    <p className="mt-1 text-2xl font-bold text-slate-900 dark:text-gray-100">{insightsData.notificationsSent.toLocaleString()}</p>
                                    <p className="text-xs text-slate-500 dark:text-gray-400 mt-0.5">{t(effectiveLang, 'Blasts + follower deliveries')} · <Link href="/business-dashboard/insights" className="text-indigo-600 dark:text-indigo-400 underline" onClick={() => setInsightsOpen(false)}>{t(effectiveLang, 'View full insights')}</Link></p>
                                  </div>
                                )}
                              </div>
                            </>
                          ) : insightsData.feedBanners.length > 0 ? (
                            <div className="rounded-xl border border-slate-200 dark:border-gray-600 bg-slate-50 dark:bg-gray-700/50 p-4">
                              <p className="text-xs font-medium uppercase tracking-wider text-slate-500 dark:text-gray-400">{t(effectiveLang, 'Ad banner views')}</p>
                              <p className="mt-1 text-2xl font-bold text-slate-900 dark:text-gray-100">{insightsData.totalAdBannerViews.toLocaleString()}</p>
                              <p className="text-xs text-slate-500 dark:text-gray-400 mt-0.5">Total views for your feed banner{insightsData.feedBanners.length > 1 ? 's' : ''}</p>
                            </div>
                          ) : (
                            <div className="rounded-xl border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-900/20 p-5 text-center">
                              <p className="text-sm font-medium text-amber-900 dark:text-amber-200">
                                These analytics are only available on the Premium package.
                              </p>
                              <p className="mt-2 text-xs text-amber-800 dark:text-amber-300">
                                Upgrade to Premium to see profile views, item views, and ad performance.
                              </p>
                              <Link
                                href={appIOS ? withAppParam('/dashboard/account', true) : '/business/plan'}
                                className="mt-4 inline-flex items-center gap-2 rounded-xl bg-amber-600 px-4 py-2 text-sm font-semibold text-white hover:bg-amber-500"
                                onClick={() => setInsightsOpen(false)}
                              >
                                <Crown className="h-4 w-4" />
                                {t(effectiveLang, 'View Premium')}
                              </Link>
                            </div>
                          )}
                        </div>
                      ) : (
                        <p className="text-sm text-slate-500 dark:text-gray-400 py-4">{t(effectiveLang, 'Could not load insights.')}</p>
                      )}
                    </div>
                  </div>,
                  document.body
                )}

                {pageColorsOpen && typeof document !== 'undefined' && createPortal(
                  <div
                    className="fixed inset-0 z-[9999] overflow-y-auto overscroll-contain bg-black/50 p-3 backdrop-blur-sm sm:p-4"
                    role="dialog"
                    aria-modal="true"
                    aria-labelledby="business-page-colors-title"
                    onClick={() => setPageColorsOpen(false)}
                  >
                    <div className="flex min-h-[100dvh] items-center justify-center py-4">
                      <div
                        className="relative w-full max-w-md shrink-0 rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-gray-600 dark:bg-gray-800 sm:max-w-lg"
                        onClick={(e) => e.stopPropagation()}
                      >
                      <div
                        ref={pageColorsScrollRef}
                        className="max-h-[min(85dvh,36rem)] overflow-y-auto overflow-x-hidden px-4 pb-4 pt-4 sm:px-5 sm:pb-5 sm:pt-5"
                        onScroll={updatePageColorsScrollHint}
                      >
                      <div className="flex items-start justify-between gap-4">
                        <div>
                          <h3 id="business-page-colors-title" className="text-lg font-semibold text-slate-900 dark:text-gray-100">{t(effectiveLang, 'Business Page Colors')}</h3>
                          <p className="mt-1 text-sm text-slate-600 dark:text-gray-300">
                            Set your brand colors below, then optionally override contact action icons, retail header/search, “View details” buttons, and burger menu actions.
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => setPageColorsOpen(false)}
                          className="rounded-full p-1 text-slate-500 transition hover:bg-slate-100 hover:text-slate-700 dark:text-gray-400 dark:hover:bg-gray-700 dark:hover:text-gray-200"
                          aria-label={t(effectiveLang, 'Close page colors')}
                        >
                          <X className="h-5 w-5" />
                        </button>
                      </div>

                      <div className="mt-4 grid gap-4 sm:grid-cols-2">
                        <label className="block">
                          <span className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-gray-400">{t(effectiveLang, 'Primary color')}</span>
                          <p className="mt-0.5 text-xs text-slate-500 dark:text-gray-400">
                            Default color for contact action icons (Call, WhatsApp, Message, Map) unless overridden below.
                          </p>
                          <div className="mt-1.5 flex items-center gap-2">
                            <input
                              type="color"
                              value={sanitizeHexColor(slugPrimaryColorInput, DEFAULT_SLUG_PRIMARY)}
                              onChange={(e) => setSlugPrimaryColorInput(e.target.value)}
                              className="h-10 w-14 cursor-pointer rounded border border-slate-300 bg-white p-1"
                            />
                            <input
                              type="text"
                              value={slugPrimaryColorInput}
                              onChange={(e) => setSlugPrimaryColorInput(e.target.value)}
                              className="h-10 flex-1 rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-700 focus:border-indigo-400 focus:outline-none focus:ring-2 focus:ring-indigo-200 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-100"
                              placeholder={DEFAULT_SLUG_PRIMARY}
                            />
                          </div>
                          <div className="mt-2">
                            <input
                              type="range"
                              min={0}
                              max={360}
                              value={slugPrimaryHue}
                              onChange={(e) => handlePrimaryHueChange(Number(e.target.value))}
                              className="color-spectrum h-3 w-full appearance-none rounded-full"
                              style={{ background: 'linear-gradient(to right, #ff0000, #ffff00, #00ff00, #00ffff, #0000ff, #ff00ff, #ff0000)' }}
                              aria-label={t(effectiveLang, 'Primary color spectrum')}
                            />
                          </div>
                        </label>

                        <label className="block">
                          <span className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-gray-400">{t(effectiveLang, 'Secondary color')}</span>
                          <div className="mt-1.5 flex items-center gap-2">
                            <input
                              type="color"
                              value={sanitizeHexColor(slugSecondaryColorInput, DEFAULT_SLUG_SECONDARY)}
                              onChange={(e) => setSlugSecondaryColorInput(e.target.value)}
                              className="h-10 w-14 cursor-pointer rounded border border-slate-300 bg-white p-1"
                            />
                            <input
                              type="text"
                              value={slugSecondaryColorInput}
                              onChange={(e) => setSlugSecondaryColorInput(e.target.value)}
                              className="h-10 flex-1 rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-700 focus:border-indigo-400 focus:outline-none focus:ring-2 focus:ring-indigo-200 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-100"
                              placeholder={DEFAULT_SLUG_SECONDARY}
                            />
                          </div>
                          <div className="mt-2">
                            <input
                              type="range"
                              min={0}
                              max={360}
                              value={slugSecondaryHue}
                              onChange={(e) => handleSecondaryHueChange(Number(e.target.value))}
                              className="color-spectrum h-3 w-full appearance-none rounded-full"
                              style={{ background: 'linear-gradient(to right, #ff0000, #ffff00, #00ff00, #00ffff, #0000ff, #ff00ff, #ff0000)' }}
                              aria-label={t(effectiveLang, 'Secondary color spectrum')}
                            />
                          </div>
                        </label>
                      </div>

                      <label className="mt-4 inline-flex items-center gap-2 text-sm text-slate-700 dark:text-gray-200">
                        <input
                          type="checkbox"
                          checked={slugUseGradientInput}
                          onChange={(e) => setSlugUseGradientInput(e.target.checked)}
                          className="h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                        />
                        Use gradient blend between primary and secondary colors
                      </label>

                      <div className="mt-6 space-y-4 pt-4">
                        <div>
                          <p className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-gray-400">{t(effectiveLang, 'Retail header & search')}</p>
                          <p className="mt-1 text-sm text-slate-600 dark:text-gray-300">
                            Applies to both retail layouts: Basel-style strip and the Bagisto shop (header search, hero accents, directions, load-more spinner, category highlights).
                          </p>
                        </div>
                        <label className="block">
                          <span className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-gray-400">{t(effectiveLang, 'Header & search accent')}</span>
                          <div className="mt-1.5 flex items-center gap-2">
                            <input
                              type="color"
                              value={retailSearchPreview}
                              onChange={(e) => setRetailSearchAccentInput(e.target.value)}
                              className="h-10 w-14 cursor-pointer rounded border border-slate-300 bg-white p-1"
                            />
                            <input
                              type="text"
                              value={retailSearchAccentInput}
                              onChange={(e) => setRetailSearchAccentInput(e.target.value)}
                              className="h-10 flex-1 rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-700 focus:border-indigo-400 focus:outline-none focus:ring-2 focus:ring-indigo-200 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-100"
                              placeholder={DEFAULT_RETAIL_SEARCH_ACCENT}
                            />
                          </div>
                        </label>

                        <div>
                          <p className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-gray-400">{t(effectiveLang, 'Button overrides')}</p>
                          <p className="mt-1 text-sm text-slate-600 dark:text-gray-300">
                            Leave blank to use the brand colors above. Set a solid color for contact icons (Call, WhatsApp, Message, Map), “View details”, or burger menu actions when you want them different from primary.
                          </p>
                        </div>
                        <div className="grid gap-4 sm:grid-cols-2">
                          <label className="block sm:col-span-2">
                            <span className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-gray-400">{t(effectiveLang, 'Contact action icons')}</span>
                            <p className="mt-0.5 text-xs text-slate-500 dark:text-gray-400">
                              Call, WhatsApp, Message, and Map circles on your business page. Blank uses primary color.
                            </p>
                            <div className="mt-1.5 flex items-center gap-2">
                              <input
                                type="color"
                                value={sanitizeHexColor(
                                  contactActionColorInput || slugPrimaryColorInput,
                                  DEFAULT_SLUG_PRIMARY
                                )}
                                onChange={(e) => setContactActionColorInput(e.target.value)}
                                className="h-10 w-14 cursor-pointer rounded border border-slate-300 bg-white p-1"
                              />
                              <input
                                type="text"
                                value={contactActionColorInput}
                                onChange={(e) => setContactActionColorInput(e.target.value)}
                                className="h-10 flex-1 rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-700 focus:border-indigo-400 focus:outline-none focus:ring-2 focus:ring-indigo-200 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-100"
                                placeholder={t(effectiveLang, 'Default (primary color)')}
                              />
                            </div>
                          </label>
                          <label className="block">
                            <span className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-gray-400">{t(effectiveLang, 'View details & CTAs')}</span>
                            <div className="mt-1.5 flex items-center gap-2">
                              <input
                                type="color"
                                value={sanitizeHexColor(
                                  viewDetailButtonColorInput || slugPrimaryColorInput,
                                  DEFAULT_SLUG_PRIMARY
                                )}
                                onChange={(e) => setViewDetailButtonColorInput(e.target.value)}
                                className="h-10 w-14 cursor-pointer rounded border border-slate-300 bg-white p-1"
                              />
                              <input
                                type="text"
                                value={viewDetailButtonColorInput}
                                onChange={(e) => setViewDetailButtonColorInput(e.target.value)}
                                className="h-10 flex-1 rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-700 focus:border-indigo-400 focus:outline-none focus:ring-2 focus:ring-indigo-200 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-100"
                                placeholder={t(effectiveLang, 'Default (brand colors)')}
                              />
                            </div>
                          </label>
                          <label className="block">
                            <span className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-gray-400">{t(effectiveLang, 'Burger menu actions')}</span>
                            <div className="mt-1.5 flex items-center gap-2">
                              <input
                                type="color"
                                value={sanitizeHexColor(
                                  sidebarMenuButtonColorInput || slugPrimaryColorInput,
                                  DEFAULT_SLUG_PRIMARY
                                )}
                                onChange={(e) => setSidebarMenuButtonColorInput(e.target.value)}
                                className="h-10 w-14 cursor-pointer rounded border border-slate-300 bg-white p-1"
                              />
                              <input
                                type="text"
                                value={sidebarMenuButtonColorInput}
                                onChange={(e) => setSidebarMenuButtonColorInput(e.target.value)}
                                className="h-10 flex-1 rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-700 focus:border-indigo-400 focus:outline-none focus:ring-2 focus:ring-indigo-200 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-100"
                                placeholder={t(effectiveLang, 'Default (brand colors)')}
                              />
                            </div>
                          </label>
                        </div>
                      </div>

                      <div className="mt-5 rounded-xl border border-slate-200 dark:border-gray-600 overflow-hidden">
                        <div className="px-3 py-2 text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-gray-400 bg-slate-50 dark:bg-gray-700/60">
                          Preview
                        </div>
                        <div className="bg-white dark:bg-gray-900 p-3 space-y-3">
                          <div
                            className="rounded-lg px-3 py-2 text-white text-sm font-semibold"
                            style={{ background: pagePreviewBackground }}
                          >
                            Brand header / strips (primary &amp; secondary)
                          </div>
                          <div
                            className="rounded-lg px-3 py-2 text-white text-sm font-semibold"
                            style={{ backgroundColor: retailSearchPreview }}
                          >
                            Retail header &amp; search accent (Basel-style)
                          </div>
                          <div
                            className="flex items-center gap-2 rounded border bg-white px-2 py-1.5 dark:bg-gray-800"
                            style={{ borderColor: retailSearchPreview }}
                          >
                            <span className="min-w-0 flex-1 truncate text-xs text-zinc-500 dark:text-zinc-400">{t(effectiveLang, 'Search products...')}</span>
                            <span
                              className="shrink-0 rounded px-2 py-1 text-[10px] font-semibold text-white"
                              style={{ backgroundColor: retailSearchPreview }}
                            >
                              Search
                            </span>
                          </div>
                          <div
                            className="rounded-lg px-3 py-2 text-white text-sm font-semibold"
                            style={{ background: pagePreviewBackground }}
                          >
                            Contact / info strip preview
                          </div>
                          <div className="flex flex-wrap items-center gap-3">
                            {['Call', 'WhatsApp', 'Message', 'Map'].map((label) => (
                              <div key={label} className="flex flex-col items-center gap-1">
                                <span
                                  className="inline-flex h-10 w-10 items-center justify-center rounded-full text-[9px] font-bold text-white shadow-sm"
                                  style={{ backgroundColor: contactActionPreviewColor }}
                                >
                                  {label.slice(0, 1)}
                                </span>
                                <span className="text-[10px] font-medium text-slate-600 dark:text-gray-300">{label}</span>
                              </div>
                            ))}
                          </div>
                          <div className="flex flex-wrap items-center gap-2">
                            <div
                              className="inline-flex h-9 min-w-[2.25rem] items-center justify-center rounded-full px-2.5 text-[10px] font-semibold text-white shadow-sm"
                              style={{ background: pagePreviewBackground }}
                              title="Share button (restaurant Connect row)"
                            >
                              Share
                            </div>
                          </div>
                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              className="rounded-md px-3 py-1.5 text-xs font-semibold text-white"
                              style={{ background: viewDetailPreviewBackground }}
                            >
                              View details
                            </button>
                            <span
                              className="rounded-md px-3 py-1.5 text-xs font-semibold text-white"
                              style={{ background: sidebarMenuPreviewBackground }}
                            >
                              Burger menu action
                            </span>
                          </div>
                        </div>
                      </div>

                      <div className="mt-4 flex flex-wrap items-center justify-end gap-2">
                        <button
                          type="button"
                          onClick={resetPageColorsToDefault}
                          disabled={savingPageColors}
                          className="inline-flex items-center rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 shadow-sm transition hover:bg-slate-50 disabled:opacity-60 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-200 dark:hover:bg-gray-600"
                        >
                          Default
                        </button>
                        <button
                          type="button"
                          onClick={savePageColors}
                          disabled={savingPageColors}
                          className="inline-flex items-center rounded-xl bg-indigo-600 px-4 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-indigo-500 disabled:opacity-60"
                        >
                          {savingPageColors ? 'Saving...' : 'Apply to business page'}
                        </button>
                      </div>
                      <style jsx>{`
                        .color-spectrum::-webkit-slider-thumb {
                          -webkit-appearance: none;
                          appearance: none;
                          width: 18px;
                          height: 18px;
                          border-radius: 9999px;
                          background: #ffffff;
                          border: 2px solid rgba(15, 23, 42, 0.45);
                          box-shadow: 0 1px 2px rgba(0, 0, 0, 0.25);
                          cursor: pointer;
                        }
                        .color-spectrum::-moz-range-thumb {
                          width: 18px;
                          height: 18px;
                          border-radius: 9999px;
                          background: #ffffff;
                          border: 2px solid rgba(15, 23, 42, 0.45);
                          box-shadow: 0 1px 2px rgba(0, 0, 0, 0.25);
                          cursor: pointer;
                        }
                      `}</style>
                      </div>
                      {pageColorsMoreBelow ? (
                        <div
                          className="pointer-events-none absolute inset-x-0 bottom-0 flex flex-col items-center justify-end bg-gradient-to-t from-white from-40% via-white/90 to-transparent pb-2 pt-14 dark:from-gray-800 dark:via-gray-800/90"
                          role="status"
                          aria-live="polite"
                        >
                          <span className="inline-flex items-center gap-1 rounded-full border border-slate-200/80 bg-white/95 px-3 py-1.5 text-xs font-semibold text-slate-600 shadow-sm dark:border-gray-600 dark:bg-gray-800/95 dark:text-gray-300">
                            <ChevronDown className="h-4 w-4 shrink-0 animate-bounce" aria-hidden />
                            {t(effectiveLang, 'Scroll for more')}
                          </span>
                        </div>
                      ) : null}
                      </div>
                    </div>
                  </div>,
                  document.body
                )}

                {uiStatus !== 'approved' && (
                  <div className="mt-6 flex items-start gap-3 rounded-2xl border border-amber-200/90 bg-amber-50/90 px-5 py-4 text-sm text-amber-900 dark:border-amber-800/60 dark:bg-amber-950/40 dark:text-amber-200">
                    <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-amber-600 dark:text-amber-400" />
                    <p>
                      Your business is currently pending approval. You can still view and edit your business profile and online
                      shop, but it will not be visible to other users until it has been approved.
                    </p>
                  </div>
                )}
        </main>
      </div>

      <ConfirmModal
        open={cancelConfirm === 'trial'}
        onClose={() => setCancelConfirm((c) => (c === 'trial' ? null : c))}
        brand="Hanar"
        title={t(effectiveLang, 'Cancel free trial?')}
        message={t(
          effectiveLang,
          'You will not be charged, and your business will move to Free right away. You will lose Premium features including extra gallery photos, more listings, area blasts, follower notifications, and other Premium features.'
        )}
        confirmLabel={t(effectiveLang, 'Cancel trial')}
        cancelLabel={t(effectiveLang, 'Keep trial')}
        variant="danger"
        onConfirm={() => setCancelConfirm('trial-sure')}
      />
      <ConfirmModal
        open={cancelConfirm === 'trial-sure'}
        onClose={() => setCancelConfirm(null)}
        brand="Hanar"
        title={t(effectiveLang, 'Are you sure?')}
        message={t(
          effectiveLang,
          'This cannot be undone. Your Premium free trial will end now and your business will move to Free.'
        )}
        confirmLabel={t(effectiveLang, 'Yes')}
        cancelLabel={t(effectiveLang, 'No')}
        variant="danger"
        onConfirm={() => {
          void handleCancelPremiumTrial();
        }}
      />
      <ConfirmModal
        open={cancelConfirm === 'plan'}
        onClose={() => setCancelConfirm(null)}
        brand="Hanar"
        title={t(effectiveLang, 'Cancel Premium?')}
        message={
          planExpiresOnLabel
            ? `${t(effectiveLang, 'You keep Premium until')} ${planExpiresOnLabel}. ${t(
                effectiveLang,
                'No refund. After that you move to Free and lose Premium features including extra gallery photos, more listings, area blasts, follower notifications, and other Premium features.'
              )}`
            : t(
                effectiveLang,
                'You keep Premium until the end of your paid year. No refund. After that you move to Free and lose Premium features including extra gallery photos, more listings, area blasts, follower notifications, and other Premium features.'
              )
        }
        confirmLabel={t(effectiveLang, 'Cancel plan')}
        cancelLabel={t(effectiveLang, 'Keep Premium')}
        variant="danger"
        onConfirm={() => {
          void handleCancelPremiumPlan();
        }}
      />
    </div>
  );
}

export default function BusinessDashboardPage() {
  const { effectiveLang } = useLanguage();
  return (
    <Suspense fallback={<div className="min-h-screen flex items-center justify-center bg-gray-50 dark:bg-gray-900">{t(effectiveLang, 'Loading...')}</div>}>
      <BusinessDashboardContent />
    </Suspense>
  );
}
