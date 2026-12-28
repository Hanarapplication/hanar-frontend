'use client';

import Link from 'next/link';
import { createPortal } from 'react-dom';
import { Suspense, useEffect, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import toast from 'react-hot-toast';
import { supabase } from '@/lib/supabaseClient';
import { unregisterCurrentDevicePushToken } from '@/components/FcmTokenHandler';
import {
  User,
  Building2,
  ShoppingBag,
  PenSquare,
  Camera,
  Tag,
  Ban,
  CircleHelp,
  Phone,
  Settings,
  LogOut,
  Languages,
  LayoutGrid,
  Heart,
  ChevronRight,
  ArrowUpRight,
  Plus,
  Store,
  Users,
  Trash2,
  Edit,
} from 'lucide-react';
import { getNativeLanguageName, supportedLanguages } from '@/utils/languages';
import { Avatar } from '@/components/Avatar';
import { withAvatarCacheBust } from '@/lib/avatarUrl';
import DashboardFavoritesSection from '@/components/DashboardFavoritesSection';
import { SHOW_MARKETPLACE_LISTING_PACKAGING } from '@/lib/dashboardFeatureFlags';
import { useLanguage } from '@/context/LanguageContext';
import { t } from '@/utils/translations';
import { confirmDialog } from '@/components/AppDialog';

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

type MyListing = {
  id: string;
  title: string;
  price: string | number;
  location: string;
  imageUrls: string[];
  created_at: string | null;
};

type FollowedOrg = {
  user_id: string;
  full_name: string | null;
  username: string | null;
  logo_url?: string | null;
};

const resolveMarketplaceImageUrls = (raw: unknown): string[] => {
  let arr: string[] = [];
  if (Array.isArray(raw)) arr = raw;
  else if (typeof raw === 'string') { try { const p = JSON.parse(raw); arr = Array.isArray(p) ? p : []; } catch {} }
  const base = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
  return arr.map((u) => (u && String(u).startsWith('http') ? u : `${base}/storage/v1/object/public/marketplace-images/${u || ''}`)).filter(Boolean);
};

const FREE_LISTING_DAYS = 30;

/** Returns human-readable expiry for a listing (free tier: 30 days from created_at). */
function getListingExpiryDays(createdAt: string | null): number | null {
  if (!createdAt) return null;
  const created = new Date(createdAt);
  if (Number.isNaN(created.getTime())) return null;
  const expiry = new Date(created);
  expiry.setDate(expiry.getDate() + FREE_LISTING_DAYS);
  const now = new Date();
  now.setHours(0, 0, 0, 0);
  expiry.setHours(0, 0, 0, 0);
  const diffMs = expiry.getTime() - now.getTime();
  return Math.ceil(diffMs / (24 * 60 * 60 * 1000));
}

function DashboardContent() {
  const { effectiveLang, lang, setLang } = useLanguage();
  const [favorites, setFavorites] = useState<FavoriteBusiness[]>([]);
  const [favoriteItems, setFavoriteItems] = useState<FavoriteItem[]>([]);
  const [followedOrgs, setFollowedOrgs] = useState<FollowedOrg[]>([]);
  const [profile, setProfile] = useState<{ username: string | null; displayName: string | null; profile_pic_url: string | null } | null>(null);
  const [loading, setLoading] = useState(true);
  const [followedOrgsLoading, setFollowedOrgsLoading] = useState(true);
  const [profilePicUploading, setProfilePicUploading] = useState(false);
  const [profilePicPreview, setProfilePicPreview] = useState<string | null>(null);
  const [myListings, setMyListings] = useState<MyListing[]>([]);
  const [myListingLoading, setMyListingLoading] = useState(true);
  const [deletingListing, setDeletingListing] = useState<string | null>(null);
  const [listingLimits, setListingLimits] = useState<{
    activeCount: number;
    maxAllowed: number;
    hasPack: boolean;
    packExpiresAt: string | null;
    canAddMore: boolean;
    isBusiness: boolean;
  } | null>(null);
  const [listingLimitsLoading, setListingLimitsLoading] = useState(true);
  const [packModalOpen, setPackModalOpen] = useState(false);
  const [packPurchasing, setPackPurchasing] = useState(false);
  const [businessPlans, setBusinessPlans] = useState<{
    plan: string;
    name: string;
    price_yearly: string;
    limits: { label: string; value: string | number }[];
    features: { label: string; enabled: boolean }[];
  }[]>([]);
  const [businessPlansLoading, setBusinessPlansLoading] = useState(false);
  const [currentUserId, setCurrentUserId] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<'overview' | 'selling' | 'favorites' | 'profile'>('overview');
  const [profileEditOpen, setProfileEditOpen] = useState(false);
  const [editUsername, setEditUsername] = useState('');
  const [editDisplayName, setEditDisplayName] = useState('');
  const [profileSaving, setProfileSaving] = useState(false);
  const [usernameStatus, setUsernameStatus] = useState<'idle' | 'checking' | 'available' | 'taken' | 'invalid'>('idle');
  const [displayNameStatus, setDisplayNameStatus] = useState<'idle' | 'checking' | 'available' | 'taken' | 'invalid'>('idle');
  const usernameCheckRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const displayNameCheckRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const router = useRouter();
  const searchParams = useSearchParams();

  useEffect(() => {
    if (!SHOW_MARKETPLACE_LISTING_PACKAGING) return;
    if (searchParams?.get('success') === '1') {
      toast.success(t(effectiveLang, 'Casual Seller Pack active. You can list up to 5 items.'));
      router.replace('/dashboard');
    }
  }, [searchParams, router, effectiveLang]);

  const handleHeaderLogout = async () => {
    await unregisterCurrentDevicePushToken();
    await supabase.auth.signOut();
    if (typeof window !== 'undefined') {
      localStorage.removeItem('userType');
    }
    router.push('/login');
  };

  useEffect(() => {
    const load = async () => {
      try {
        // Use getSession() so we don't redirect while session is still restoring (getUser() can briefly return null)
        let { data: { session } } = await supabase.auth.getSession();
        let user = session?.user;
        if (!user) {
          // Brief wait for session restore from storage before sending users to login
          await new Promise((r) => setTimeout(r, 100));
          const retry = await supabase.auth.getSession();
          session = retry.data.session;
          user = session?.user;
        }
        if (!user) {
          router.replace('/login');
          return;
        }

        const { data: regProfile, error: profileError } = await supabase
          .from('registeredaccounts')
          .select('business, organization, username, full_name')
          .eq('user_id', user.id)
          .maybeSingle();
        if (profileError) throw profileError;

        if (regProfile?.business === true) {
          router.replace('/business-dashboard');
          return;
        }
        if (regProfile?.organization === true) {
          router.replace('/organization/dashboard');
          return;
        }

        setCurrentUserId(user.id);

        const [
          { data: favoriteRows, error: favoritesError },
          { data: profData },
          { data: favRows },
        ] = await Promise.all([
          supabase.from('business_favorites').select('business_id').eq('user_id', user.id),
          supabase.from('profiles').select('username, profile_pic_url').eq('id', user.id).maybeSingle(),
          supabase
            .from('user_marketplace_favorites')
            .select('item_key, item_snapshot')
            .eq('user_id', user.id)
            .order('created_at', { ascending: true }),
        ]);

        if (favoritesError) throw favoritesError;
        const uname = profData?.username ?? regProfile?.username ?? null;
        const displayName = regProfile?.full_name?.trim() || null;
        setProfile(profData || regProfile ? { username: uname, displayName, profile_pic_url: profData?.profile_pic_url ?? null } : null);

        const businessIds = (favoriteRows || []).map((row: { business_id: string }) => row.business_id);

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
        setLoading(false);

        if (businessIds.length === 0) {
          setFavorites([]);
        } else {
          supabase
            .from('businesses')
            .select('id, business_name, slug, category, subcategory, logo_url, address')
            .in('id', businessIds)
            .then(({ data, error }) => {
              if (!error && data) setFavorites(data as FavoriteBusiness[]);
              else setFavorites([]);
            });
        }
      } catch (err: any) {
        toast.error(err?.message || 'Failed to load dashboard');
        setLoading(false);
      }
    };

    load();
  }, [router]);

  useEffect(() => {
    if (!currentUserId) return;
    let cancelled = false;
    (async () => {
      try {
        const { data: followRows, error: followError } = await supabase
          .from('follows')
          .select('following_id')
          .eq('follower_id', currentUserId);
        if (cancelled) return;
        if (followError) throw followError;
        const orgOwnerIds = (followRows || []).map((row: { following_id: string }) => row.following_id);
        if (orgOwnerIds.length === 0) {
          setFollowedOrgs([]);
        } else {
          const { data: orgData, error: orgError } = await supabase
            .from('organizations')
            .select('user_id, full_name, username, logo_url')
            .in('user_id', orgOwnerIds);
          if (cancelled) return;
          if (orgError) throw orgError;
          setFollowedOrgs((orgData as FollowedOrg[]) || []);
        }
      } catch {
        if (!cancelled) setFollowedOrgs([]);
      } finally {
        if (!cancelled) setFollowedOrgsLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [currentUserId]);

  useEffect(() => {
    if (!currentUserId) return;
    let cancelled = false;
    setMyListingLoading(true);
    (async () => {
      try {
        const { data, error } = await supabase
          .from('marketplace_items')
          .select('id, title, price, location, image_urls, created_at')
          .eq('user_id', currentUserId)
          .is('archived_at', null)
          .order('created_at', { ascending: false })
          .limit(5);
        if (cancelled) return;
        if (error) {
          setMyListings([]);
          return;
        }
        const items = (data || []) as { id: string; title: string; price: string | number; location: string; image_urls?: unknown; created_at: string | null }[];
        setMyListings(
          items.map((row) => ({
            id: row.id,
            title: row.title || 'Item',
            price: row.price ?? '',
            location: row.location || '',
            imageUrls: resolveMarketplaceImageUrls(row.image_urls),
            created_at: row.created_at,
          }))
        );
      } catch {
        if (!cancelled) setMyListings([]);
      } finally {
        if (!cancelled) setMyListingLoading(false);
      }
    })();

    setListingLimitsLoading(true);
    supabase.auth.getSession().then(({ data: { session } }) => {
      const headers: Record<string, string> = {};
      if (session?.access_token) headers.Authorization = `Bearer ${session.access_token}`;
      return fetch('/api/marketplace/listing-limits', { headers });
    }).then((res) => res.json().catch(() => ({}))).then((data) => {
      if (cancelled) return;
      if (data && !data.error) {
        setListingLimits({
          activeCount: data.activeCount ?? 0,
          maxAllowed: data.maxAllowed ?? 1,
          hasPack: !!data.hasPack,
          packExpiresAt: data.packExpiresAt ?? null,
          canAddMore: !!data.canAddMore,
          isBusiness: !!data.isBusiness,
        });
      } else {
        setListingLimits(null);
      }
    }).finally(() => {
      if (!cancelled) setListingLimitsLoading(false);
    });

    return () => {
      cancelled = true;
    };
  }, [currentUserId]);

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

  const deleteMyListing = async (itemId: string) => {
    if (deletingListing) return;
    if (
      !(await confirmDialog({
        title: 'Delete listing?',
        message: 'Delete this listing? You can add a new item once this is removed.',
      }))
    )
      return;
    setDeletingListing(itemId);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (session?.access_token) headers.Authorization = `Bearer ${session.access_token}`;
      const res = await fetch('/api/marketplace/delete-item', {
        method: 'POST',
        headers,
        body: JSON.stringify({ itemId }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.error || t(effectiveLang, 'Failed to delete'));
      setMyListings((prev) => prev.filter((l) => l.id !== itemId));
      setListingLimits((prev) => prev ? { ...prev, activeCount: Math.max(0, (prev.activeCount ?? 1) - 1), canAddMore: true } : null);
      toast.success(t(effectiveLang, 'Listing deleted. You can add a new item.'));
    } catch (err: any) {
      toast.error(err?.message || t(effectiveLang, 'Failed to delete'));
    } finally {
      setDeletingListing(null);
    }
  };

  useEffect(() => {
    if (!packModalOpen) return;
    if (businessPlans.length > 0) return;
    setBusinessPlansLoading(true);
    fetch('/api/business/plans-public')
      .then((res) => res.json().catch(() => ({})))
      .then((data) => {
        if (data.plans && Array.isArray(data.plans)) setBusinessPlans(data.plans);
        else setBusinessPlans([]);
      })
      .finally(() => setBusinessPlansLoading(false));
  }, [packModalOpen]);

  const purchasePack = async () => {
    if (packPurchasing) return;
    setPackPurchasing(true);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (session?.access_token) headers.Authorization = `Bearer ${session.access_token}`;
      const res = await fetch('/api/stripe/create-checkout-session', {
        method: 'POST',
        headers,
        body: JSON.stringify({ type: 'casual_pack' }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.error || t(effectiveLang, 'Failed to start checkout'));
      if (data?.url) {
        window.location.href = data.url;
      } else {
        throw new Error('No checkout URL returned');
      }
    } catch (err: any) {
      toast.error(err?.message || t(effectiveLang, 'Failed to start checkout'));
      setPackPurchasing(false);
    }
  };

  useEffect(() => {
    if (profileEditOpen && profile) {
      setEditUsername(profile.username || '');
      setEditDisplayName(profile.displayName || '');
      setUsernameStatus('idle');
      setDisplayNameStatus('idle');
    }
  }, [profileEditOpen, profile?.username, profile?.displayName]);

  useEffect(() => {
    if (!profileEditOpen) return;
    const raw = editUsername.trim().toLowerCase().replace(/^@/, '');
    if (raw.length < 3) {
      setUsernameStatus(raw.length === 0 ? 'idle' : 'invalid');
      return;
    }
    if (!/^[a-z0-9_.]+$/.test(raw)) {
      setUsernameStatus('invalid');
      return;
    }
    if (raw === (profile?.username || '').toLowerCase()) {
      setUsernameStatus('idle');
      return;
    }
    if (usernameCheckRef.current) clearTimeout(usernameCheckRef.current);
    setUsernameStatus('checking');
    usernameCheckRef.current = setTimeout(async () => {
      try {
        const res = await fetch('/api/account/check-username', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username: raw, excludeUserId: currentUserId }),
        });
        const data = await res.json();
        setUsernameStatus(data.available ? 'available' : 'taken');
      } catch {
        setUsernameStatus('idle');
      }
      usernameCheckRef.current = null;
    }, 400);
    return () => {
      if (usernameCheckRef.current) clearTimeout(usernameCheckRef.current);
    };
  }, [editUsername, profileEditOpen, profile?.username, currentUserId]);

  useEffect(() => {
    if (!profileEditOpen) return;
    const raw = editDisplayName.trim();
    if (raw.length === 0) {
      setDisplayNameStatus('idle');
      return;
    }
    if (raw === (profile?.displayName || '')) {
      setDisplayNameStatus('idle');
      return;
    }
    if (displayNameCheckRef.current) clearTimeout(displayNameCheckRef.current);
    setDisplayNameStatus('checking');
    displayNameCheckRef.current = setTimeout(async () => {
      try {
        const res = await fetch('/api/account/check-display-name', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ displayName: raw, excludeUserId: currentUserId }),
        });
        const data = await res.json();
        setDisplayNameStatus(data.available ? 'available' : 'taken');
      } catch {
        setDisplayNameStatus('idle');
      }
      displayNameCheckRef.current = null;
    }, 400);
    return () => {
      if (displayNameCheckRef.current) clearTimeout(displayNameCheckRef.current);
    };
  }, [editDisplayName, profileEditOpen, profile?.displayName, currentUserId]);

  const handleSaveProfile = async () => {
    if (!currentUserId) return;
    const rawUsername = editUsername.trim().toLowerCase().replace(/^@/, '');
    const rawDisplay = editDisplayName.trim();
    if (rawUsername.length < 3) {
      toast.error(t(effectiveLang, 'Username must be at least 3 characters'));
      return;
    }
    if (usernameStatus === 'taken' || usernameStatus === 'invalid') {
      toast.error(t(effectiveLang, 'Please fix the username'));
      return;
    }
    if (displayNameStatus === 'taken') {
      toast.error(t(effectiveLang, 'Display name is already in use'));
      return;
    }
    setProfileSaving(true);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const res = await fetch('/api/account/update-profile', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {}),
        },
        body: JSON.stringify({
          username: rawUsername,
          displayName: rawDisplay || undefined,
        }),
        credentials: 'include',
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || 'Update failed');
      setProfile((p) => (p ? { ...p, username: rawUsername || p.username, displayName: rawDisplay || null } : null));
      setProfileEditOpen(false);
      toast.success(t(effectiveLang, 'Profile updated'));
    } catch (err: any) {
      toast.error(err?.message || t(effectiveLang, 'Failed to update profile'));
    } finally {
      setProfileSaving(false);
    }
  };

  const handleProfilePicChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || profilePicUploading) return;
    const { data: { user } } = await supabase.auth.getUser();
    if (!user?.id || !profile?.username) return;

    const localPreview = URL.createObjectURL(file);
    setProfilePicPreview(localPreview);
    setProfilePicUploading(true);
    try {
      const formData = new FormData();
      formData.set('id', user.id);
      formData.set('username', profile.username);
      formData.set('file', file);

      const res = await fetch('/api/update-profile-pic', {
        method: 'POST',
        body: formData,
      });
      const json = await res.json();

      if (!res.ok) throw new Error(json?.error || 'Upload failed');
      const nextUrl = withAvatarCacheBust(json.url, Date.now());
      setProfile((p) => (p ? { ...p, profile_pic_url: nextUrl } : null));
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('hanar:profile-pic-updated', { detail: { url: nextUrl, userId: user.id } }));
      }
      toast.success(t(effectiveLang, 'Profile picture updated'));
    } catch (err: any) {
      toast.error(err?.message || t(effectiveLang, 'Failed to update picture'));
    } finally {
      URL.revokeObjectURL(localPreview);
      setProfilePicPreview(null);
      setProfilePicUploading(false);
    }
  };

  const removeFavorite = async (businessId: string) => {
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

  if (loading) {
    return (
      <div className="min-h-screen w-full bg-slate-50 dark:bg-gray-950">
        <div className="mx-auto flex max-w-[1400px] flex-col lg:flex-row">
          <aside className="hidden lg:flex lg:w-[272px] lg:shrink-0 flex-col gap-5 border-r border-slate-200/80 bg-white p-5 dark:border-gray-800 dark:bg-gray-900 min-h-screen">
            <div className="flex items-center gap-3">
              <div className="skeleton h-12 w-12 rounded-full shrink-0" />
              <div className="flex-1 space-y-2">
                <div className="skeleton h-4 w-28 rounded" />
                <div className="skeleton h-3 w-20 rounded-full" />
              </div>
            </div>
            <div className="space-y-2 pt-2">
              {[...Array(4)].map((_, i) => (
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
              <div className="skeleton h-10 w-36 rounded-xl" />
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

  const displayNameLabel =
    profile?.displayName || (profile?.username ? `@${profile.username}` : t(effectiveLang, 'My Profile'));
  const totalFavoritesCount = favoriteItems.length + favorites.length;
  const sellDisabled = Boolean(listingLimits != null && !listingLimits.isBusiness && !listingLimits.canAddMore);

  const navTabs: {
    id: 'overview' | 'selling' | 'favorites' | 'profile';
    label: string;
    icon: React.ReactNode;
    badge?: number;
  }[] = [
    { id: 'overview', label: t(effectiveLang, 'Overview'), icon: <LayoutGrid className="h-[18px] w-[18px] shrink-0" /> },
    { id: 'selling', label: t(effectiveLang, 'Items for Sale'), icon: <ShoppingBag className="h-[18px] w-[18px] shrink-0" />, badge: myListings.length },
    { id: 'favorites', label: t(effectiveLang, 'Favorites'), icon: <Heart className="h-[18px] w-[18px] shrink-0" />, badge: totalFavoritesCount },
    { id: 'profile', label: t(effectiveLang, 'My Profile'), icon: <User className="h-[18px] w-[18px] shrink-0" /> },
  ];

  const tabMeta: Record<'overview' | 'selling' | 'favorites' | 'profile', { title: string; subtitle: string }> = {
    overview: {
      title: t(effectiveLang, 'Individual dashboard'),
      subtitle: t(effectiveLang, 'Marketplace, help, and account tools in one place.'),
    },
    selling: {
      title: t(effectiveLang, 'Items for Sale'),
      subtitle: t(effectiveLang, 'Manage your active marketplace listings and expiry dates.'),
    },
    favorites: {
      title: t(effectiveLang, 'Favorites'),
      subtitle: t(effectiveLang, 'Saved items and businesses linked to your account.'),
    },
    profile: {
      title: t(effectiveLang, 'My Profile'),
      subtitle: t(effectiveLang, 'Edit username & display name'),
    },
  };

  const renderAvatarUploader = (sizeClass = 'h-12 w-12', iconSize = 'h-5 w-5', badgeSize = 'h-5 w-5') => (
    <label className="relative block shrink-0 cursor-pointer group">
      <div className={`${sizeClass} overflow-hidden rounded-full border-2 border-indigo-200 bg-slate-100 ring-2 ring-transparent transition group-hover:ring-indigo-300 dark:border-indigo-500/40 dark:bg-slate-800`}>
        <Avatar
          src={profilePicPreview || profile?.profile_pic_url}
          alt="Profile"
          className="h-full w-full rounded-full"
          unframed
        />
      </div>
      <span className={`absolute bottom-0 right-0 flex ${iconSize} items-center justify-center rounded-full bg-indigo-600 text-white shadow-sm ring-2 ring-white dark:ring-slate-900`}>
        <Camera className="h-2.5 w-2.5" />
      </span>
      <input
        type="file"
        accept="image/*"
        className="sr-only"
        onChange={handleProfilePicChange}
        disabled={profilePicUploading || !profile?.username}
      />
      <span className={`sr-only ${badgeSize}`}>Upload avatar</span>
    </label>
  );

  const renderProfileEditorCard = () => (
    <div className="rounded-2xl border border-slate-200/80 bg-white p-5 sm:p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900">
      <div className="flex flex-col sm:flex-row sm:items-center gap-5 border-b border-slate-100 pb-5 dark:border-slate-800">
        {renderAvatarUploader('h-20 w-20', 'h-7 w-7', 'h-7 w-7')}
        <div className="min-w-0 flex-1">
          <h2 className="text-lg font-bold text-slate-900 dark:text-white">{displayNameLabel}</h2>
          <p className="mt-0.5 text-sm text-slate-500 dark:text-slate-400">
            {profile?.username ? `@${profile.username}` : t(effectiveLang, 'Individual dashboard')}
          </p>
          {profile?.username && (
            <Link
              href={`/profile/${profile.username}`}
              className="mt-3 inline-flex items-center gap-1.5 rounded-xl bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-indigo-600 dark:bg-indigo-600 dark:hover:bg-indigo-500"
            >
              <User className="h-3.5 w-3.5" />
              {t(effectiveLang, 'View Profile')}
              <ArrowUpRight className="h-3.5 w-3.5 opacity-75" />
            </Link>
          )}
        </div>
      </div>

      <div className="mt-5 max-w-xl space-y-4">
        <p className="text-sm font-semibold text-slate-900 dark:text-white">
          {t(effectiveLang, 'Edit username & display name')}
        </p>

        <div>
          <label className="block text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1.5">
            {t(effectiveLang, 'Username')} (@handle)
          </label>
          <div className="flex gap-2.5 items-center">
            <input
              type="text"
              value={editUsername}
              onChange={(e) => setEditUsername(e.target.value)}
              onFocus={() => {
                if (!profileEditOpen) setProfileEditOpen(true);
              }}
              placeholder={t(effectiveLang, 'username')}
              className="flex-1 rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 shadow-xs focus:border-indigo-400 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
            />
            {usernameStatus === 'available' && <span className="shrink-0 text-xs font-medium text-emerald-600 dark:text-emerald-400">✓ {t(effectiveLang, 'Available')}</span>}
            {usernameStatus === 'taken' && <span className="shrink-0 text-xs font-medium text-rose-600 dark:text-rose-400">✗ {t(effectiveLang, 'Taken')}</span>}
            {usernameStatus === 'invalid' && <span className="shrink-0 text-xs font-medium text-amber-600 dark:text-amber-400">!</span>}
            {usernameStatus === 'checking' && <span className="shrink-0 text-xs text-slate-400 animate-pulse">...</span>}
          </div>
          <p className="text-[11px] text-slate-400 mt-1">{t(effectiveLang, 'Letters, numbers, underscores, periods. 3–30 chars.')}</p>
        </div>

        <div>
          <label className="block text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1.5">
            {t(effectiveLang, 'Display name')}
          </label>
          <div className="flex gap-2.5 items-center">
            <input
              type="text"
              value={editDisplayName}
              onChange={(e) => setEditDisplayName(e.target.value)}
              onFocus={() => {
                if (!profileEditOpen) setProfileEditOpen(true);
              }}
              placeholder={t(effectiveLang, 'Name shown to others')}
              className="flex-1 rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 shadow-xs focus:border-indigo-400 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
            />
            {displayNameStatus === 'available' && <span className="shrink-0 text-xs font-medium text-emerald-600 dark:text-emerald-400">✓ {t(effectiveLang, 'Available')}</span>}
            {displayNameStatus === 'taken' && <span className="shrink-0 text-xs font-medium text-rose-600 dark:text-rose-400">✗ {t(effectiveLang, 'Taken')}</span>}
            {displayNameStatus === 'checking' && <span className="shrink-0 text-xs text-slate-400 animate-pulse">...</span>}
          </div>
          <p className="text-[11px] text-slate-400 mt-1">{t(effectiveLang, 'Must be unique. Shown in feeds and comments.')}</p>
        </div>

        <div className="flex items-center gap-2.5 pt-1">
          <button
            type="button"
            onClick={handleSaveProfile}
            disabled={profileSaving || usernameStatus === 'taken' || usernameStatus === 'invalid' || usernameStatus === 'checking' || displayNameStatus === 'taken' || displayNameStatus === 'checking'}
            className="rounded-xl bg-slate-900 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-indigo-600 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-indigo-600 dark:hover:bg-indigo-500"
          >
            {profileSaving ? t(effectiveLang, 'Saving...') : t(effectiveLang, 'Save')}
          </button>
          <button
            type="button"
            onClick={() => {
              setProfileEditOpen(false);
              setEditUsername(profile?.username || '');
              setEditDisplayName(profile?.displayName || '');
              setUsernameStatus('idle');
              setDisplayNameStatus('idle');
              setActiveTab('overview');
            }}
            className="rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-medium text-slate-600 transition hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700"
          >
            {t(effectiveLang, 'Cancel')}
          </button>
        </div>
      </div>
    </div>
  );

  const renderListingsCard = () => (
    <section className="rounded-2xl border border-slate-200/80 bg-white p-5 sm:p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4 dark:border-slate-800">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-base font-semibold text-slate-900 dark:text-white">{t(effectiveLang, 'Items for Sale')}</h2>
            {SHOW_MARKETPLACE_LISTING_PACKAGING && (
              <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700 ring-1 ring-inset ring-emerald-600/20 dark:bg-emerald-500/15 dark:text-emerald-300">
                {listingLimitsLoading || myListingLoading
                  ? '...'
                  : listingLimits?.isBusiness
                    ? `${myListings.length} ${t(effectiveLang, 'items')}`
                    : `${listingLimits?.activeCount ?? 0} / ${listingLimits?.maxAllowed ?? 1}`}
              </span>
            )}
          </div>
          {SHOW_MARKETPLACE_LISTING_PACKAGING && (
            <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
              {listingLimits?.isBusiness
                ? t(effectiveLang, 'Unlimited listings for businesses.')
                : listingLimits?.hasPack
                  ? t(effectiveLang, 'Casual Seller Pack: up to 5 listings.')
                  : t(effectiveLang, 'Free: 1 listing (expires 30 days). Buy Casual Seller Pack for up to 5 listings.')}
            </p>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {SHOW_MARKETPLACE_LISTING_PACKAGING && !listingLimits?.isBusiness && (
            <button
              type="button"
              onClick={() => setPackModalOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-xs font-semibold text-emerald-700 transition hover:bg-emerald-100 dark:border-emerald-700/60 dark:bg-emerald-950/40 dark:text-emerald-300"
            >
              <ShoppingBag className="h-3.5 w-3.5" />
              {t(effectiveLang, 'View pricing & choose package')}
            </button>
          )}
          <Link
            href="/marketplace/post"
            onClick={(e) => sellDisabled && e.preventDefault()}
            className={`inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold text-white transition ${
              activeTab === 'overview' ? 'lg:hidden ' : ''
            }${
              sellDisabled
                ? 'cursor-not-allowed bg-slate-300 dark:bg-slate-700'
                : 'bg-slate-900 hover:bg-indigo-600 dark:bg-indigo-600 dark:hover:bg-indigo-500'
            }`}
          >
            <Plus className="h-3.5 w-3.5" />
            {t(effectiveLang, 'Sell Item')}
          </Link>
        </div>
      </div>

      {SHOW_MARKETPLACE_LISTING_PACKAGING && listingLimits?.packExpiresAt && !listingLimits?.isBusiness && (
        <p className="mt-3 text-xs text-slate-500 dark:text-slate-400">
          {t(effectiveLang, 'Pack expires')} {new Date(listingLimits.packExpiresAt).toLocaleDateString()}
        </p>
      )}

      {myListingLoading ? (
        <div className="mt-5 grid gap-4 sm:grid-cols-2">
          {[...Array(2)].map((_, i) => (
            <div key={i} className="skeleton h-32 w-full rounded-xl" />
          ))}
        </div>
      ) : myListings.length > 0 ? (
        <div className="mt-5 grid gap-4 md:grid-cols-2">
          {myListings.map((listing) => {
            const days = getListingExpiryDays(listing.created_at);
            const expiryLabel =
              days === null
                ? null
                : days > 0
                  ? `${t(effectiveLang, 'Expires in')} ${days} ${t(effectiveLang, 'days')}`
                  : days === 0
                    ? t(effectiveLang, 'Expires today')
                    : t(effectiveLang, 'Expired');
            return (
              <div
                key={listing.id}
                className="flex gap-4 rounded-2xl border border-slate-200/80 bg-slate-50/40 p-3.5 transition hover:border-slate-300 hover:bg-white hover:shadow-xs dark:border-slate-800 dark:bg-slate-800/40 dark:hover:bg-slate-800"
              >
                <Link
                  href={`/marketplace/individual-${listing.id}`}
                  className="block h-24 w-24 shrink-0 overflow-hidden rounded-xl bg-slate-100 dark:bg-slate-700"
                >
                  <img
                    src={listing.imageUrls[0] || '/placeholder.jpg'}
                    alt={listing.title}
                    className="h-full w-full object-cover"
                  />
                </Link>
                <div className="flex min-w-0 flex-1 flex-col">
                  <Link
                    href={`/marketplace/individual-${listing.id}`}
                    className="truncate text-sm font-semibold text-slate-900 hover:text-indigo-600 dark:text-white dark:hover:text-indigo-400"
                  >
                    {listing.title}
                  </Link>
                  <p className="mt-0.5 text-base font-bold tabular-nums text-emerald-600 dark:text-emerald-400">
                    {typeof listing.price === 'number' ? `$${Number(listing.price).toLocaleString()}` : listing.price}
                  </p>
                  <div className="mt-1 flex flex-wrap items-center gap-1.5">
                    {listing.location && (
                      <span className="inline-flex items-center rounded-md bg-slate-200/70 px-2 py-0.5 text-[10px] font-medium text-slate-700 dark:bg-slate-700 dark:text-slate-200">
                        {listing.location}
                      </span>
                    )}
                    {expiryLabel && (
                      <span
                        className={`text-[11px] font-medium ${
                          days !== null && days < 0 ? 'text-rose-600 dark:text-rose-400' : 'text-amber-600 dark:text-amber-400'
                        }`}
                      >
                        {expiryLabel}
                      </span>
                    )}
                  </div>
                  <div className="mt-auto pt-2.5 flex items-center gap-2">
                    <Link
                      href={`/marketplace/edit/${listing.id}`}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200"
                    >
                      <Edit className="h-3 w-3" />
                      {t(effectiveLang, 'Edit')}
                    </Link>
                    <button
                      type="button"
                      onClick={() => deleteMyListing(listing.id)}
                      disabled={deletingListing === listing.id}
                      className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1 text-xs font-semibold text-rose-600 hover:bg-rose-100 disabled:opacity-50 dark:border-rose-800/60 dark:bg-rose-950/40 dark:text-rose-300"
                    >
                      <Trash2 className="h-3 w-3" />
                      {deletingListing === listing.id ? t(effectiveLang, 'Deleting...') : t(effectiveLang, 'Delete listing')}
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="mt-5 rounded-xl border border-dashed border-slate-200 bg-slate-50/50 p-10 text-center dark:border-slate-700 dark:bg-slate-800/30">
          <Tag className="mx-auto h-9 w-9 text-slate-300 dark:text-slate-600" />
          <p className="mt-2 text-sm font-medium text-slate-600 dark:text-slate-300">{t(effectiveLang, 'No items listed.')}</p>
          <Link
            href="/marketplace/post"
            className="mt-3 inline-flex items-center gap-1.5 text-xs font-semibold text-indigo-600 hover:underline dark:text-indigo-400"
          >
            {t(effectiveLang, 'Add item for sale')}
            <ArrowUpRight className="h-3.5 w-3.5" />
          </Link>
        </div>
      )}
    </section>
  );

  return (
    <div className="min-h-screen w-full bg-slate-50/90 dark:bg-gray-950">
      <div className="mx-auto flex max-w-[1440px] flex-col lg:flex-row">
        {/* Desktop Sidebar Navigation Rail */}
        <aside className="hidden lg:flex lg:w-[272px] lg:shrink-0 lg:flex-col lg:sticky lg:top-0 lg:h-screen border-r border-slate-200/80 bg-white dark:border-slate-800 dark:bg-slate-900">
          {/* User Identity */}
          <div className="border-b border-slate-100 p-5 dark:border-slate-800">
            <div className="flex items-center gap-3">
              {renderAvatarUploader('h-12 w-12', 'h-5 w-5', 'h-5 w-5')}
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-bold text-slate-900 dark:text-white">{displayNameLabel}</p>
                <p className="truncate text-xs text-slate-500 dark:text-slate-400">
                  {profile?.username ? `@${profile.username}` : t(effectiveLang, 'Individual dashboard')}
                </p>
              </div>
            </div>
            {profile?.username && (
              <Link
                href={`/profile/${profile.username}`}
                className="mt-3 flex w-full items-center justify-center gap-1.5 rounded-xl bg-slate-100 px-3 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-200/80 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
              >
                <User className="h-3.5 w-3.5" />
                {t(effectiveLang, 'View Profile')}
              </Link>
            )}
          </div>

          {/* Nav Groups */}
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
                      onClick={() => {
                        setActiveTab(tab.id);
                        if (tab.id === 'profile') setProfileEditOpen(true);
                      }}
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

            <div>
              <p className="px-3 pb-2 text-[11px] font-semibold uppercase tracking-wider text-slate-400 dark:text-slate-500">
                {t(effectiveLang, 'Account')}
              </p>
              <div className="space-y-1">
                <Link
                  href="/dashboard/blocked"
                  className="flex w-full items-center gap-3 rounded-xl px-3 py-2 text-sm font-medium text-slate-600 transition hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-white"
                >
                  <Ban className="h-[17px] w-[17px] shrink-0 text-slate-400" />
                  <span className="flex-1 truncate">{t(effectiveLang, 'Blocked accounts')}</span>
                  <ChevronRight className="h-3.5 w-3.5 text-slate-300" />
                </Link>
              </div>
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
                className="inline-flex flex-1 items-center justify-center rounded-lg py-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-800 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-200"
                title={t(effectiveLang, 'FAQ / Help')}
              >
                <CircleHelp className="h-4 w-4" />
              </Link>
              <Link
                href="/contact"
                className="inline-flex flex-1 items-center justify-center rounded-lg py-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-800 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-200"
                title={t(effectiveLang, 'Contact Us')}
              >
                <Phone className="h-4 w-4" />
              </Link>
              <Link
                href="/settings"
                className="inline-flex flex-1 items-center justify-center rounded-lg py-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-800 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-200"
                title={t(effectiveLang, 'Settings')}
              >
                <Settings className="h-4 w-4" />
              </Link>
            </div>
            <button
              type="button"
              onClick={handleHeaderLogout}
              className="flex w-full items-center justify-center gap-2 rounded-xl border border-rose-200/70 bg-rose-50/50 py-2 text-xs font-semibold text-rose-600 transition hover:bg-rose-50 dark:border-rose-900/50 dark:bg-rose-950/30 dark:text-rose-300 dark:hover:bg-rose-950/60"
            >
              <LogOut className="h-3.5 w-3.5" />
              {t(effectiveLang, 'Log Out')}
            </button>
          </div>
        </aside>

        {/* Main Workspace Area */}
        <main className="min-w-0 flex-1 px-4 py-5 sm:px-6 lg:px-8 lg:py-7 pb-16">
          {/* Mobile Compact Header Card */}
          <div className="mb-4 rounded-2xl border border-slate-200/80 bg-white p-4 shadow-sm lg:hidden dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center gap-3.5">
              {renderAvatarUploader('h-14 w-14', 'h-6 w-6', 'h-6 w-6')}
              <div className="min-w-0 flex-1">
                <h1 className="truncate text-lg font-bold text-slate-900 dark:text-white">{displayNameLabel}</h1>
                <p className="truncate text-xs text-slate-500 dark:text-slate-400">
                  {profile?.username ? `@${profile.username}` : t(effectiveLang, 'Individual dashboard')}
                </p>
              </div>
            </div>
            <div className="mt-3 flex gap-2">
              {profile?.username && (
                <Link
                  href={`/profile/${profile.username}`}
                  className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white dark:bg-indigo-600"
                >
                  <User className="h-3.5 w-3.5" />
                  {t(effectiveLang, 'View Profile')}
                </Link>
              )}
              <button
                type="button"
                onClick={() => {
                  setActiveTab('profile');
                  setProfileEditOpen(true);
                }}
                className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
              >
                <PenSquare className="h-3.5 w-3.5" />
                {t(effectiveLang, 'Edit')}
              </button>
            </div>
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
              {activeTab !== 'selling' && (
                <Link
                  href="/marketplace/post"
                  onClick={(e) => sellDisabled && e.preventDefault()}
                  className={`inline-flex items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition ${
                    sellDisabled
                      ? 'cursor-not-allowed bg-slate-300 dark:bg-slate-700'
                      : 'bg-slate-900 hover:bg-indigo-600 dark:bg-indigo-600 dark:hover:bg-indigo-500'
                  }`}
                >
                  <Plus className="h-4 w-4" />
                  {t(effectiveLang, 'Sell Item')}
                </Link>
              )}
            </div>
          </div>

          {/* TAB: OVERVIEW */}
          {activeTab === 'overview' && (
            <div className="space-y-6">
              {/* 4-Card KPI Strip */}
              <div className="grid grid-cols-2 gap-3.5 sm:gap-4 xl:grid-cols-4">
                <button
                  type="button"
                  onClick={() => setActiveTab('selling')}
                  className="group rounded-2xl border border-slate-200/80 bg-white p-4 sm:p-5 text-left shadow-sm transition hover:border-emerald-300 hover:shadow-md dark:border-slate-800 dark:bg-slate-900 dark:hover:border-emerald-500/50"
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                      {t(effectiveLang, 'Items for Sale')}
                    </span>
                    <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-50 text-emerald-600 dark:bg-emerald-500/15 dark:text-emerald-300">
                      <ShoppingBag className="h-4 w-4" />
                    </span>
                  </div>
                  <p className="mt-3 text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
                    {myListings.length}
                  </p>
                  <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                    {SHOW_MARKETPLACE_LISTING_PACKAGING && listingLimits
                      ? `${listingLimits.activeCount} / ${listingLimits.maxAllowed} ${t(effectiveLang, 'listings')}`
                      : t(effectiveLang, 'Active listings')}
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => setActiveTab('favorites')}
                  className="group rounded-2xl border border-slate-200/80 bg-white p-4 sm:p-5 text-left shadow-sm transition hover:border-rose-300 hover:shadow-md dark:border-slate-800 dark:bg-slate-900 dark:hover:border-rose-500/50"
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                      {t(effectiveLang, 'Favorite items')}
                    </span>
                    <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-rose-50 text-rose-600 dark:bg-rose-500/15 dark:text-rose-300">
                      <Heart className="h-4 w-4" />
                    </span>
                  </div>
                  <p className="mt-3 text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
                    {favoriteItems.length}
                  </p>
                  <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                    {t(effectiveLang, 'Marketplace')}
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => setActiveTab('favorites')}
                  className="group rounded-2xl border border-slate-200/80 bg-white p-4 sm:p-5 text-left shadow-sm transition hover:border-indigo-300 hover:shadow-md dark:border-slate-800 dark:bg-slate-900 dark:hover:border-indigo-500/50"
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                      {t(effectiveLang, 'Favorite businesses')}
                    </span>
                    <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-indigo-50 text-indigo-600 dark:bg-indigo-500/15 dark:text-indigo-300">
                      <Store className="h-4 w-4" />
                    </span>
                  </div>
                  <p className="mt-3 text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
                    {favorites.length}
                  </p>
                  <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                    {t(effectiveLang, 'Saved')}
                  </p>
                </button>

                <div className="rounded-2xl border border-slate-200/80 bg-white p-4 sm:p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                      {t(effectiveLang, 'Following')}
                    </span>
                    <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-violet-50 text-violet-600 dark:bg-violet-500/15 dark:text-violet-300">
                      <Users className="h-4 w-4" />
                    </span>
                  </div>
                  <p className="mt-3 text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white">
                    {followedOrgsLoading ? '—' : followedOrgs.length}
                  </p>
                  <p className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                    {t(effectiveLang, 'Organizations')}
                  </p>
                </div>
              </div>

              {/* Bento Grid */}
              <div className="grid gap-6 xl:grid-cols-3">
                <div className="space-y-6 xl:col-span-2">
                  {/* Active Listings */}
                  {renderListingsCard()}
                </div>

                {/* Right Column (1/3) */}
                <div className="space-y-6">
                  {/* Following Organizations Preview */}
                  <section className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
                    <div className="flex items-center justify-between mb-3">
                      <h3 className="text-sm font-semibold text-slate-900 dark:text-white">{t(effectiveLang, 'Following')}</h3>
                      <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                        {followedOrgs.length}
                      </span>
                    </div>
                    {followedOrgsLoading ? (
                      <div className="space-y-2">
                        <div className="skeleton h-12 w-full rounded-xl" />
                        <div className="skeleton h-12 w-full rounded-xl" />
                      </div>
                    ) : followedOrgs.length === 0 ? (
                      <p className="text-xs text-slate-500 dark:text-slate-400 py-2">
                        {t(effectiveLang, 'You are not following any organizations yet.')}
                      </p>
                    ) : (
                      <div className="space-y-2">
                        {followedOrgs.slice(0, 4).map((org) => (
                          <Link
                            key={org.user_id}
                            href={org.username ? `/organization/${org.username}` : '/organizations'}
                            className="flex items-center gap-3 rounded-xl border border-slate-100 bg-slate-50/50 p-2.5 transition hover:bg-slate-50 dark:border-slate-800 dark:bg-slate-800/40 dark:hover:bg-slate-800"
                          >
                            {org.logo_url ? (
                              <img src={org.logo_url} alt="" className="h-9 w-9 shrink-0 rounded-full object-cover" />
                            ) : (
                              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-indigo-50 text-indigo-600 dark:bg-indigo-500/15 dark:text-indigo-300">
                                <Building2 className="h-4 w-4" />
                              </span>
                            )}
                            <div className="min-w-0 flex-1">
                              <p className="truncate text-xs font-semibold text-slate-900 dark:text-white">
                                {org.full_name || org.username || 'Organization'}
                              </p>
                              {org.username && (
                                <p className="truncate text-[11px] text-slate-400">@{org.username}</p>
                              )}
                            </div>
                          </Link>
                        ))}
                      </div>
                    )}
                  </section>

                  {/* Mobile-only Support & Logout Card */}
                  <section className="rounded-2xl border border-slate-200/80 bg-white p-4 shadow-sm lg:hidden dark:border-slate-800 dark:bg-slate-900 space-y-3">
                    <div className="grid grid-cols-4 gap-2">
                      <Link
                        href="/dashboard/blocked"
                        className="flex flex-col items-center gap-1 rounded-xl bg-slate-50 py-2.5 text-[10px] font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-300"
                      >
                        <Ban className="h-4 w-4" />
                        {t(effectiveLang, 'Blocked')}
                      </Link>
                      <Link
                        href="/faq"
                        className="flex flex-col items-center gap-1 rounded-xl bg-slate-50 py-2.5 text-[10px] font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-300"
                      >
                        <CircleHelp className="h-4 w-4" />
                        {t(effectiveLang, 'FAQ')}
                      </Link>
                      <Link
                        href="/contact"
                        className="flex flex-col items-center gap-1 rounded-xl bg-slate-50 py-2.5 text-[10px] font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-300"
                      >
                        <Phone className="h-4 w-4" />
                        {t(effectiveLang, 'Contact')}
                      </Link>
                      <Link
                        href="/settings"
                        className="flex flex-col items-center gap-1 rounded-xl bg-slate-50 py-2.5 text-[10px] font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-300"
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
                      className="flex w-full items-center justify-center gap-2 rounded-xl border border-rose-200 bg-rose-50 py-2 text-xs font-semibold text-rose-600 dark:border-rose-900/50 dark:bg-rose-950/30 dark:text-rose-300"
                    >
                      <LogOut className="h-3.5 w-3.5" />
                      {t(effectiveLang, 'Log Out')}
                    </button>
                  </section>
                </div>
              </div>
            </div>
          )}

          {/* TAB: SELLING */}
          {activeTab === 'selling' && renderListingsCard()}

          {/* TAB: FAVORITES */}
          {activeTab === 'favorites' && (
            <div className="overflow-hidden rounded-2xl border border-slate-200/80 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900">
              <DashboardFavoritesSection
                loading={loading}
                favoriteItems={favoriteItems}
                favoriteBusinesses={favorites}
                onRemoveItem={removeFavoriteItem}
                onRemoveBusiness={removeFavorite}
              />
            </div>
          )}

          {/* TAB: PROFILE */}
          {activeTab === 'profile' && renderProfileEditorCard()}

        {/* Modal: Listing packages – portal so always in view */}
        {SHOW_MARKETPLACE_LISTING_PACKAGING && packModalOpen && typeof document !== 'undefined' && createPortal(
          <div className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/50 p-4" onClick={() => !packPurchasing && setPackModalOpen(false)} role="dialog" aria-modal="true" aria-label={t(effectiveLang, 'Listing packages')}>
            <div className="bg-white dark:bg-gray-900 rounded-2xl shadow-xl w-full max-w-md p-4 max-h-[90vh] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
              <h3 className="text-lg font-bold text-slate-900 dark:text-white">{t(effectiveLang, 'Listing packages')}</h3>
              <p className="mt-1 text-sm text-slate-500 dark:text-gray-400">{t(effectiveLang, 'Choose a plan to list more items for sale.')}</p>

              <div className="mt-6 space-y-4">
                {/* Free tier */}
                <div className={`rounded-2xl border-2 p-4 ${listingLimits?.hasPack ? 'border-slate-200 dark:border-gray-600 bg-slate-50/50 dark:bg-gray-800/50' : 'border-emerald-200 dark:border-emerald-700 bg-emerald-50/50 dark:bg-emerald-900/20'}`}>
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <p className="font-semibold text-slate-900 dark:text-white">{t(effectiveLang, 'Free')}</p>
                      <p className="text-sm text-slate-600 dark:text-gray-300 mt-0.5">
                        {t(effectiveLang, '1 active listing')}, {t(effectiveLang, 'expires 30 days after posting')}.
                      </p>
                    </div>
                    {!listingLimits?.hasPack && (
                      <span className="shrink-0 rounded-full bg-emerald-100 dark:bg-emerald-800/50 px-2.5 py-0.5 text-xs font-medium text-emerald-700 dark:text-emerald-300">{t(effectiveLang, 'Current')}</span>
                    )}
                  </div>
                </div>

                {/* Casual Seller Pack */}
                <div className="rounded-2xl border-2 border-emerald-300 dark:border-emerald-600 bg-emerald-50/50 dark:bg-emerald-900/20 p-4">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div>
                      <p className="font-semibold text-slate-900 dark:text-white">{t(effectiveLang, 'Casual Seller Pack')}</p>
                      <p className="text-sm text-slate-600 dark:text-gray-300 mt-0.5">
                        $19.99 {t(effectiveLang, 'for 40 days')}. {t(effectiveLang, 'Up to 5 active listings')}. {t(effectiveLang, 'Renewal extends by 40 days')}.
                      </p>
                    </div>
                    {listingLimits?.hasPack && (
                      <span className="shrink-0 rounded-full bg-emerald-100 dark:bg-emerald-800/50 px-2.5 py-0.5 text-xs font-medium text-emerald-700 dark:text-emerald-300">{t(effectiveLang, 'Active')}</span>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={purchasePack}
                    disabled={packPurchasing}
                    className="mt-3 w-full rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                  >
                    {packPurchasing ? t(effectiveLang, 'Activating...') : listingLimits?.hasPack ? t(effectiveLang, 'Renew – $19.99') : t(effectiveLang, 'Choose this package – $19.99')}
                  </button>
                </div>
              </div>

              {/* Create a business account – business packages */}
              <div className="mt-8 pt-6">
                <div className="flex items-center gap-2 mb-2">
                  <Building2 className="h-5 w-5 text-indigo-600 dark:text-indigo-400" />
                  <h4 className="font-semibold text-slate-900 dark:text-white">{t(effectiveLang, 'Create a business account')}</h4>
                </div>
                <p className="text-sm text-slate-500 dark:text-gray-400 mb-4">
                  {t(effectiveLang, 'Get a business profile with plans and services we provide. Unlimited marketplace listings, gallery, retail, and more.')}
                </p>
                {businessPlansLoading ? (
                  <p className="text-sm text-slate-500 dark:text-gray-400">{t(effectiveLang, 'Loading plans...')}</p>
                ) : businessPlans.length > 0 ? (
                  <div className="space-y-4">
                    {businessPlans.map((bp) => (
                      <div key={bp.plan} className="rounded-xl border border-slate-200 dark:border-gray-600 bg-slate-50/50 dark:bg-gray-800/50 p-3">
                        <div className="flex items-center justify-between gap-2 flex-wrap">
                          <span className="font-medium text-slate-900 dark:text-white">{bp.name}</span>
                          <span className="text-sm font-semibold text-indigo-600 dark:text-indigo-400">
                            {bp.price_yearly === '0' ? t(effectiveLang, 'Free') : `$${bp.price_yearly}/year`}
                          </span>
                        </div>
                        {bp.limits && bp.limits.length > 0 && (
                          <div className="mt-2">
                            <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-500 dark:text-gray-400 mb-1">{t(effectiveLang, 'Limits')}</p>
                            <ul className="space-y-0.5 text-xs text-slate-600 dark:text-gray-300">
                              {bp.limits.map((lim, i) => (
                                <li key={i}><span className="font-medium text-slate-700 dark:text-gray-200">{lim.label}:</span> {String(lim.value)}</li>
                              ))}
                            </ul>
                          </div>
                        )}
                        {bp.features && bp.features.length > 0 && (
                          <div className="mt-2">
                            <p className="text-[10px] font-semibold uppercase tracking-wide text-slate-500 dark:text-gray-400 mb-1">{t(effectiveLang, 'Features')}</p>
                            <ul className="space-y-0.5 text-xs text-slate-600 dark:text-gray-300">
                              {bp.features.map((f, i) => (
                                <li key={i} className={f.enabled ? '' : 'opacity-60'}>
                                  {f.enabled ? '✓' : '—'} {f.label}
                                </li>
                              ))}
                            </ul>
                          </div>
                        )}
                      </div>
                    ))}
                    <Link
                      href="/register"
                      onClick={() => setPackModalOpen(false)}
                      className="mt-3 flex items-center justify-center gap-2 w-full rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700"
                    >
                      <Building2 className="h-4 w-4" />
                      {t(effectiveLang, 'Create business account')}
                    </Link>
                  </div>
                ) : (
                  <Link
                    href="/register"
                    onClick={() => setPackModalOpen(false)}
                    className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700"
                  >
                    <Building2 className="h-4 w-4" />
                    {t(effectiveLang, 'Create business account')}
                  </Link>
                )}
              </div>

              <div className="mt-4 flex justify-end">
                <button type="button" onClick={() => !packPurchasing && setPackModalOpen(false)} className="rounded-xl border border-slate-300 dark:border-gray-600 px-4 py-2 text-sm font-semibold text-slate-700 dark:text-gray-200">
                  {t(effectiveLang, 'Close')}
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}
        </main>
      </div>
    </div>
  );
}

export default function DashboardPage() {
  const { effectiveLang } = useLanguage();
  return (
    <Suspense fallback={<div className="min-h-screen flex items-center justify-center bg-gray-50 dark:bg-gray-900">{t(effectiveLang, 'Loading...')}</div>}>
      <DashboardContent />
    </Suspense>
  );
}
