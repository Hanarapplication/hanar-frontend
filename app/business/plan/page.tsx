// app/business/plan/page.tsx
'use client';

import { Suspense, useEffect, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import toast from 'react-hot-toast';
import { supabase } from '@/lib/supabaseClient';
import { CheckCircle, X } from 'lucide-react';
import { isAppIOS } from '@/utils/isAppIOS';
import { openExternalBrowser } from '@/utils/openExternalBrowser';
import { useLanguage } from '@/context/LanguageContext';
import { t } from '@/utils/translations';
import { filterPublicSelectableBusinessPlans } from '@/lib/businessPlanVisibility';
import ConfirmModal from '@/components/ConfirmModal';

type Plan = 'free' | 'starter' | 'growth' | 'premium';

interface BusinessPlan {
  plan: string;
  price_yearly: string;
  max_gallery_images: number;
  max_menu_items: number;
  max_retail_items: number;
  max_car_listings: number;
  max_real_estate_listings?: number;
  allow_social_links: boolean;
  allow_whatsapp: boolean;
  allow_promoted: boolean;
  allow_reviews: boolean;
  allow_qr: boolean;
  follower_notifications_enabled: boolean;
  max_follower_notifications_per_week: number;
  max_follower_notifications_per_day: number;
  min_minutes_between_notifications: number;
  max_area_blasts_per_month: number;
  area_blast_requires_admin_approval: boolean;
  max_blast_radius_miles: number;
}

function normalizePlan(value: string | null | undefined): Plan | null {
  const v = (value ?? '').trim().toLowerCase();
  if (v === 'free' || v === 'starter' || v === 'growth' || v === 'premium') return v as Plan;
  return null;
}

/** URL with external=1 for iOS app mode - helps Flutter intercept and escape WebView */
const WEB_ACCOUNT_EXTERNAL_URL = 'https://hanar.net/dashboard/account?external=1';

function BusinessPlanContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { effectiveLang } = useLanguage();
  const appIOS = isAppIOS(searchParams);

  const DASHBOARD_ROUTE = '/business-dashboard'; // ✅ your real dashboard route
  const CONTACT_ROUTE = '/contact';
  const PLAN_ORDER: Plan[] = ['free', 'starter', 'growth', 'premium'];

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState<Plan | null>(null);
  const [cancellingPlan, setCancellingPlan] = useState(false);
  const [cancelConfirmOpen, setCancelConfirmOpen] = useState(false);
  const [plans, setPlans] = useState<BusinessPlan[]>([]);

  const [biz, setBiz] = useState<{
    id: string;
    plan: Plan | null;
    plan_selected_at: string | null;
    trial_end: string | null;
    trial_start: string | null;
    plan_expires_at: string | null;
    cancel_at_period_end: boolean;
    owner_trial_used: boolean;
  } | null>(null);

  const redirectTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (searchParams?.get('success') === '1') {
      toast.success(t(effectiveLang, 'Premium free trial started! You will not be charged for 30 days. Cancel anytime during the trial.'));
      router.replace(DASHBOARD_ROUTE);
      return;
    }
  }, [searchParams, router, effectiveLang]);

  useEffect(() => {
    let isMounted = true;

    const load = async () => {
      try {
        setLoading(true);

        const { data: sessionRes, error: sessionErr } = await supabase.auth.getSession();
        if (sessionErr) throw sessionErr;

        const userId = sessionRes.session?.user?.id;
        if (!userId) {
          router.replace('/login');
          return;
        }

        // Fetch business plans from business_plans table
        const { data: plansData, error: plansError } = await supabase
          .from('business_plans')
          .select('*')
          .order('price_yearly', { ascending: true });

        if (plansError) throw plansError;

        // Fetch current business + whether this owner already used a Premium trial
        const [{ data, error }, accountRes, ownerTrialBizRes] = await Promise.all([
          supabase
            .from('businesses')
            .select('id, plan, plan_selected_at, trial_end, trial_start, plan_expires_at, cancel_at_period_end')
            .eq('owner_id', userId)
            .maybeSingle(),
          supabase
            .from('registeredaccounts')
            .select('premium_trial_used_at')
            .eq('user_id', userId)
            .maybeSingle(),
          supabase
            .from('businesses')
            .select('id')
            .eq('owner_id', userId)
            .not('trial_start', 'is', null)
            .limit(1),
        ]);

        if (error) throw error;

        if (!data?.id) {
          toast.error(t(effectiveLang, 'No business linked to your account.'));
          router.replace(DASHBOARD_ROUTE);
          return;
        }

        const currentPlan = normalizePlan(data.plan);
        const selectedAt = data.plan_selected_at ? String(data.plan_selected_at) : null;
        const trialEnd = data.trial_end ? String(data.trial_end) : null;
        const trialStart = data.trial_start ? String(data.trial_start) : null;
        const planExpiresAt = data.plan_expires_at ? String(data.plan_expires_at) : null;
        const ownerTrialUsed =
          !!accountRes.data?.premium_trial_used_at ||
          !!trialStart ||
          (ownerTrialBizRes.data?.length ?? 0) > 0;

        if (isMounted) {
          setPlans(filterPublicSelectableBusinessPlans((plansData as BusinessPlan[]) || []));
          setBiz({
            id: String(data.id),
            plan: currentPlan,
            plan_selected_at: selectedAt,
            trial_end: trialEnd,
            trial_start: trialStart,
            plan_expires_at: planExpiresAt,
            cancel_at_period_end: !!data.cancel_at_period_end,
            owner_trial_used: ownerTrialUsed,
          });
        }
      } catch (err: any) {
        toast.error(err?.message || t(effectiveLang, 'Failed to load plan page'));
        router.replace(DASHBOARD_ROUTE);
      } finally {
        if (isMounted) setLoading(false);
      }
    };

    load();

    return () => {
      isMounted = false;
      if (redirectTimerRef.current) {
        clearTimeout(redirectTimerRef.current);
        redirectTimerRef.current = null;
      }
    };
  }, [router, effectiveLang]);

  const showDowngradeToast = () => {
    toast(t(effectiveLang, 'Downgrading will remove features. Contact us to downgrade.'));
  };

  const handleCancelPremiumPlan = async () => {
    if (!biz?.id || cancellingPlan || biz.cancel_at_period_end) return;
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
        body: JSON.stringify({ businessId: biz.id }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.error || t(effectiveLang, 'Failed to cancel plan'));
      setBiz((prev) =>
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

  const choosePlan = async (plan: Plan) => {
    if (appIOS) return;
    if (!biz?.id) {
      toast.error(t(effectiveLang, 'Business not loaded yet. Refresh and try again.'));
      return;
    }
    if (biz.plan && PLAN_ORDER.indexOf(plan) < PLAN_ORDER.indexOf(biz.plan)) {
      showDowngradeToast();
      return;
    }

    if (plan === 'free') {
      try {
        setSaving(plan);
        const { error } = await supabase.rpc('apply_business_plan', {
          p_business_id: biz.id,
          p_plan: 'free',
          p_years: 1,
        });
        if (error) throw error;
        const nowIso = new Date().toISOString();
        const { error: confirmError } = await supabase
          .from('businesses')
          .update({ plan: 'free', plan_selected_at: nowIso })
          .eq('id', biz.id);
        if (confirmError) throw confirmError;
        toast.success(t(effectiveLang, 'Plan applied: FREE'));
        setBiz((prev) => (prev ? { ...prev, plan: 'free', plan_selected_at: nowIso } : prev));
        redirectTimerRef.current = window.setTimeout(() => router.replace(DASHBOARD_ROUTE), 700);
      } catch (err: any) {
        toast.error(err?.message || t(effectiveLang, 'Failed to apply plan'));
      } finally {
        setSaving(null);
      }
      return;
    }

    try {
      setSaving(plan);
      const { data: session } = await supabase.auth.getSession();
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (session?.session?.access_token) headers.Authorization = `Bearer ${session.session.access_token}`;
      const res = await fetch('/api/stripe/create-checkout-session', {
        method: 'POST',
        headers,
        body: JSON.stringify({ type: 'business_plan', plan, businessId: biz.id }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.error || t(effectiveLang, 'Checkout failed'));
      if (data?.url) {
        window.location.href = data.url;
      } else {
        throw new Error(t(effectiveLang, 'No checkout URL returned'));
      }
    } catch (err: any) {
      toast.error(err?.message || t(effectiveLang, 'Failed to start checkout'));
      setSaving(null);
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gray-100">
        <div className="text-lg font-medium text-gray-600 animate-pulse">{t(effectiveLang, 'Loading plans...')}</div>
      </div>
    );
  }

  const hasSelected = !!biz?.plan_selected_at;
  const currentPlan = biz?.plan;
  const isOnPremiumTrial =
    currentPlan === 'premium' &&
    !!biz?.trial_end &&
    new Date(biz.trial_end).getTime() > Date.now();
  const isPaidPremium = currentPlan === 'premium' && !isOnPremiumTrial;
  const isPremiumCancelScheduled = isPaidPremium && !!biz?.cancel_at_period_end;
  const eligibleForPremiumTrial = !biz?.trial_start && !biz?.owner_trial_used;
  const MS_PER_DAY = 24 * 60 * 60 * 1000;
  const daysRemaining = biz?.trial_end
    ? Math.max(0, Math.ceil((new Date(biz.trial_end).getTime() - Date.now()) / MS_PER_DAY))
    : 0;
  const planExpiresOnLabel = biz?.plan_expires_at
    ? new Date(biz.plan_expires_at).toLocaleDateString(undefined, {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
      })
    : '';

  return (
    <div className="min-h-screen bg-gradient-to-br from-gray-50 via-rose-50/30 to-indigo-50/50 px-3 py-6 sm:px-4 sm:py-8 lg:px-8">
      <div className="max-w-7xl mx-auto">
        <div className="bg-white/80 backdrop-blur-sm rounded-2xl sm:rounded-3xl shadow-2xl border border-gray-200/50 overflow-hidden">
          <div className="bg-gradient-to-r from-indigo-600 via-indigo-700 to-indigo-800 px-4 py-6 sm:px-6 sm:py-8 lg:py-10 text-white">
            <h1 className="text-2xl sm:text-3xl lg:text-4xl font-bold text-center">{t(effectiveLang, 'Choose or Upgrade Your Plan')}</h1>

            <p className="mt-2 sm:mt-3 text-sm sm:text-base text-indigo-100 text-center max-w-2xl mx-auto px-2">
              {!hasSelected
                ? t(effectiveLang, 'Please confirm a plan to continue. (Free is available.)')
                : isOnPremiumTrial
                ? `${t(effectiveLang, 'You are on Premium Free Trial')} — ${daysRemaining} ${t(effectiveLang, 'days remaining')}. ${t(effectiveLang, 'You will be charged automatically after the trial unless you cancel.')}`
                : isPremiumCancelScheduled
                ? `${t(effectiveLang, 'Premium cancel scheduled')}${
                    planExpiresOnLabel
                      ? ` — ${t(effectiveLang, 'You keep Premium until')} ${planExpiresOnLabel}.`
                      : ''
                  } ${t(effectiveLang, 'No refund. You will not be charged again.')}`
                : currentPlan === 'free'
                ? t(effectiveLang, 'You are on Free. Upgrade anytime for more features.')
                : `${t(effectiveLang, 'You are on')} ${String(currentPlan).toUpperCase()}. ${t(effectiveLang, 'You can upgrade anytime.')}`}
            </p>
            {isPaidPremium && !isPremiumCancelScheduled && (
              <div className="mt-4 flex justify-center">
                <button
                  type="button"
                  onClick={() => setCancelConfirmOpen(true)}
                  disabled={cancellingPlan}
                  className="rounded-lg border border-white/40 bg-white/10 px-4 py-2 text-sm font-medium text-white transition hover:bg-white/20 disabled:opacity-60"
                >
                  {cancellingPlan
                    ? t(effectiveLang, 'Canceling...')
                    : t(effectiveLang, 'Cancel plan')}
                </button>
              </div>
            )}
            {(!hasSelected || currentPlan === 'free' || currentPlan === 'starter' || currentPlan === 'growth') &&
              !isOnPremiumTrial &&
              eligibleForPremiumTrial && (
              <p className="mt-3 text-sm font-medium text-amber-200 text-center max-w-2xl mx-auto px-2">
                {t(effectiveLang, 'Premium free trial starts when your business is approved. Cancel anytime during the trial — you will not be charged.')}
              </p>
            )}
          </div>

          <div className="p-4 sm:p-6 md:p-8 lg:p-10">
            {appIOS ? (
              <div className="text-center py-8 sm:py-12 max-w-md mx-auto">
                <p className="text-base sm:text-lg text-gray-700 dark:text-gray-300 mb-6">
                  Plan upgrades are managed on the web.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    openExternalBrowser(WEB_ACCOUNT_EXTERNAL_URL);
                    toast.success(t(effectiveLang, 'Opening browser...'));
                  }}
                  className="inline-flex items-center justify-center gap-2 rounded-xl bg-indigo-600 px-6 py-3 text-sm font-semibold text-white hover:bg-indigo-700 transition-colors"
                >
                  {t(effectiveLang, 'Open in browser')}
                </button>
              </div>
            ) : plans.length === 0 ? (
              <div className="text-center py-10 text-gray-600">{t(effectiveLang, 'Loading plans...')}</div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 sm:gap-6 max-w-4xl mx-auto">
                {plans.map((planData) => {
                  const planName = planData.plan as Plan;
                  const isCurrentPlan = currentPlan === planName;
                  const isPopular = planName === 'premium';
                  const currentPlanIndex = currentPlan ? PLAN_ORDER.indexOf(currentPlan as Plan) : -1;
                  const isDowngrade =
                    currentPlanIndex >= 0 &&
                    PLAN_ORDER.indexOf(planName) < currentPlanIndex;
                  const showPremiumTrialOffer =
                    planName === 'premium' &&
                    eligibleForPremiumTrial &&
                    (!hasSelected || !currentPlan || currentPlan === 'free' || currentPlan === 'starter' || currentPlan === 'growth');
                  const isPremiumTrialCard = planName === 'premium' && (showPremiumTrialOffer || isOnPremiumTrial);
                  // After a plan is confirmed (including post-trial Free), Free cannot be selected again.
                  const isFreeLocked = planName === 'free' && (isCurrentPlan || hasSelected);

                  return (
                    <PlanCard
                      key={planData.plan}
                      title={planData.plan.charAt(0).toUpperCase() + planData.plan.slice(1)}
                      price={
                        showPremiumTrialOffer
                          ? `${t(effectiveLang, '30 days free, then')} $${planData.price_yearly}/${t(effectiveLang, 'year')}`
                          : isOnPremiumTrial && planName === 'premium'
                          ? `${daysRemaining} ${t(effectiveLang, 'days left in trial')}`
                          : `$${planData.price_yearly} / ${t(effectiveLang, 'year')}`
                      }
                      trialNote={
                        showPremiumTrialOffer
                          ? t(
                              effectiveLang,
                              'Card required. After 30 days you are charged automatically. Cancel anytime during the trial with no charge.'
                            )
                          : undefined
                      }
                      planData={planData}
                      effectiveLang={effectiveLang}
                      isPopular={isPopular}
                      isCurrent={isCurrentPlan}
                      isDowngrade={isDowngrade}
                      isFreeTrial={isPremiumTrialCard}
                      disabled={saving !== null || isFreeLocked}
                      loading={saving === planName}
                      onClick={() => {
                        if (isFreeLocked) return;
                        void choosePlan(planName);
                      }}
                    />
                  );
                })}
              </div>
            )}

            <div className="mt-6 sm:mt-8 lg:mt-10 text-center">
              <button
                onClick={() => router.replace(DASHBOARD_ROUTE)}
                className="px-6 sm:px-8 py-2.5 sm:py-3 bg-gray-200 hover:bg-gray-300 text-gray-800 font-medium rounded-lg transition-colors duration-200 text-sm sm:text-base"
              >
                {t(effectiveLang, 'Back to Dashboard')}
              </button>
            </div>

            <div className="mt-4 sm:mt-6 text-center text-xs sm:text-sm text-gray-600">
              <span className="font-semibold">{t(effectiveLang, 'Current:')}</span>{' '}
              {hasSelected
                ? isOnPremiumTrial
                  ? t(effectiveLang, 'PREMIUM FREE TRIAL')
                  : currentPlan
                  ? currentPlan.toUpperCase()
                  : t(effectiveLang, 'UNKNOWN')
                : t(effectiveLang, 'NOT CONFIRMED')}
            </div>
          </div>
        </div>

        <p className="mt-4 sm:mt-6 text-center text-xs sm:text-sm text-gray-500 px-4">
          {t(
            effectiveLang,
            'You can upgrade anytime. Cancel Premium anytime — you keep access until the paid year ends (no refund).'
          )}
        </p>
      </div>

      <ConfirmModal
        open={cancelConfirmOpen}
        onClose={() => setCancelConfirmOpen(false)}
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

export default function BusinessPlanPage() {
  return (
    <Suspense fallback={<div className="min-h-screen flex items-center justify-center bg-gray-50 dark:bg-gray-900">{t('en', 'Loading...')}</div>}>
      <BusinessPlanContent />
    </Suspense>
  );
}

function PlanCard({
  title,
  price,
  trialNote,
  planData,
  effectiveLang,
  isPopular = false,
  isCurrent = false,
  isDowngrade = false,
  isFreeTrial = false,
  disabled,
  loading,
  onClick,
}: {
  title: string;
  price: string;
  trialNote?: string;
  planData: BusinessPlan;
  effectiveLang: string;
  isPopular?: boolean;
  isCurrent?: boolean;
  isDowngrade?: boolean;
  isFreeTrial?: boolean;
  disabled: boolean;
  loading: boolean;
  onClick: () => void | Promise<void>;
}) {
  // Car and real estate: free 0, starter 5, growth 10, premium 999 (same as DB)
  const carListingsValue = planData.max_car_listings >= 9999 ? t(effectiveLang, 'Unlimited') : (planData.plan.toLowerCase() === 'starter' && planData.max_car_listings < 5 ? 5 : planData.max_car_listings);
  const maxRealEstate = planData.max_real_estate_listings ?? planData.max_car_listings;
  const realEstateListingsValue = maxRealEstate >= 9999 ? t(effectiveLang, 'Unlimited') : (planData.plan.toLowerCase() === 'starter' && maxRealEstate < 5 ? 5 : maxRealEstate);

  const features = [
    { label: 'Gallery Images', value: planData.max_gallery_images === 9999 ? t(effectiveLang, 'Unlimited') : planData.max_gallery_images },
    { label: 'Menu Items', value: planData.max_menu_items === 9999 ? t(effectiveLang, 'Unlimited') : planData.max_menu_items },
    { label: 'Retail Items', value: planData.max_retail_items === 9999 ? t(effectiveLang, 'Unlimited') : planData.max_retail_items },
    { label: 'Dealership Listings', value: carListingsValue },
    { label: 'Real Estate Listings', value: realEstateListingsValue },
    {
      label: 'Follower Notifications / Week',
      value: planData.max_follower_notifications_per_week || 0,
    },
    {
      label: 'Follower Notifications / Day',
      value: planData.max_follower_notifications_per_day || 0,
    },
    {
      label: 'Min Minutes Between Notifications',
      value: planData.min_minutes_between_notifications || 0,
    },
    {
      label: 'Area Blasts / Month',
      value: planData.max_area_blasts_per_month || 0,
    },
    {
      label: 'Max Blast Radius (Miles)',
      value: planData.max_blast_radius_miles || 0,
    },
    {
      label: 'Area Blast Approval',
      value: planData.area_blast_requires_admin_approval ? t(effectiveLang, 'Required') : t(effectiveLang, 'Not Required'),
    },
  ];

  // Determine which new features are available based on plan tier
  const planName = planData.plan.toLowerCase();
  const hasCustomWebsite = planName !== 'free';
  const hasCustomerNotifications = planData.follower_notifications_enabled;
  const hasBusinessAnalytics = planName === 'growth' || planName === 'premium';
  const hasAdvertisingPromotion = planName === 'premium';

  const featureFlags = [
    { label: 'Social Media Links', enabled: planData.allow_social_links },
    { label: 'WhatsApp', enabled: planData.allow_whatsapp },
    { label: 'Promoted Listing', enabled: planData.allow_promoted },
    { label: 'QR Code', enabled: planData.allow_qr },
    { label: 'Custom Website Link', enabled: hasCustomWebsite },
    { label: 'Follower Notifications', enabled: hasCustomerNotifications },
    { label: 'Business Analytics', enabled: hasBusinessAnalytics },
    { label: 'Advertising & Promotion', enabled: hasAdvertisingPromotion },
  ];

  return (
    <div
      className={`relative rounded-xl sm:rounded-2xl border-2 p-3 sm:p-4 md:p-5 lg:p-6 flex flex-col h-full transition-all duration-300 ${
        isCurrent
          ? 'border-green-500 shadow-lg sm:shadow-xl bg-gradient-to-br from-green-50 to-emerald-50 dark:from-green-900/20 dark:to-emerald-900/20'
          : isPopular
          ? 'border-indigo-500 shadow-lg sm:shadow-xl bg-white lg:scale-[1.02]'
          : 'border-gray-200 hover:border-indigo-300 hover:shadow-md bg-white/50 backdrop-blur-sm'
      }`}
    >
      {isPopular && !isFreeTrial && !isCurrent && (
        <div className="absolute -top-2.5 sm:-top-3 left-1/2 -translate-x-1/2 bg-gradient-to-r from-indigo-600 to-indigo-700 text-white text-[10px] sm:text-xs font-bold px-3 sm:px-4 py-0.5 sm:py-1 rounded-full shadow-lg z-10">
          {t(effectiveLang, 'Most Popular')}
        </div>
      )}
      {isFreeTrial && !isCurrent && (
        <div className="absolute -top-2.5 sm:-top-3 left-1/2 -translate-x-1/2 bg-gradient-to-r from-amber-500 to-orange-500 text-white text-[10px] sm:text-xs font-bold px-3 sm:px-4 py-0.5 sm:py-1 rounded-full shadow-lg z-10">
          {t(effectiveLang, '30-Day Free Trial')}
        </div>
      )}
      {isCurrent && (
        <div className="absolute -top-2.5 sm:-top-3 left-1/2 -translate-x-1/2 bg-gradient-to-r from-green-600 to-emerald-600 text-white text-[10px] sm:text-xs font-bold px-3 sm:px-4 py-0.5 sm:py-1 rounded-full shadow-lg z-10">
          {t(effectiveLang, 'Current Plan')}
        </div>
      )}

      <div className="flex-1">
        <h3 className="text-lg sm:text-xl lg:text-2xl font-bold text-gray-900 mt-1 sm:mt-2">{t(effectiveLang, title)}</h3>
        <div className="mt-1 sm:mt-2 text-2xl sm:text-3xl lg:text-4xl font-extrabold bg-gradient-to-r from-indigo-600 to-indigo-800 bg-clip-text text-transparent">
          {price}
        </div>
        {trialNote && (
          <p className="mt-2 text-xs sm:text-sm text-orange-600 leading-snug">
            {trialNote}
          </p>
        )}

        <div className="mt-4 sm:mt-5 lg:mt-6 space-y-3 sm:space-y-4 flex-grow">
          {/* Limits */}
          <div>
            <h4 className="text-xs sm:text-sm font-semibold text-gray-700 dark:text-gray-300 mb-1.5 sm:mb-2 uppercase tracking-wide">{t(effectiveLang, 'Limits')}</h4>
            <ul className="space-y-1.5 sm:space-y-2">
              {features.map((feature, idx) => (
                <li key={idx} className="flex items-start text-xs sm:text-sm text-gray-700 dark:text-gray-300">
                  <CheckCircle className="h-3.5 w-3.5 sm:h-4 sm:w-4 text-green-500 mr-1.5 sm:mr-2 mt-0.5 flex-shrink-0" />
                  <span className="leading-tight"><strong className="font-semibold">{t(effectiveLang, feature.label)}:</strong> <span className="text-gray-600">{feature.value}</span></span>
                </li>
              ))}
            </ul>
          </div>

          {/* Features */}
          <div>
            <h4 className="text-xs sm:text-sm font-semibold text-gray-700 dark:text-gray-300 mb-1.5 sm:mb-2 uppercase tracking-wide">{t(effectiveLang, 'Features')}</h4>
            <ul className="space-y-1.5 sm:space-y-2">
              {featureFlags.map((flag, idx) => (
                <li key={idx} className="flex items-start text-xs sm:text-sm text-gray-700 dark:text-gray-300">
                  {flag.enabled ? (
                    <>
                      <CheckCircle className="h-3.5 w-3.5 sm:h-4 sm:w-4 text-green-500 mr-1.5 sm:mr-2 mt-0.5 flex-shrink-0" />
                      <span className="leading-tight">{t(effectiveLang, flag.label)}</span>
                    </>
                  ) : (
                    <>
                      <X className="h-3.5 w-3.5 sm:h-4 sm:w-4 text-gray-300 mr-1.5 sm:mr-2 mt-0.5 flex-shrink-0" />
                      <span className="text-gray-400 line-through leading-tight">{t(effectiveLang, flag.label)}</span>
                    </>
                  )}
                </li>
              ))}
            </ul>
          </div>
        </div>
      </div>

      <button
        onClick={onClick}
        disabled={disabled || isCurrent}
        className={`mt-4 sm:mt-6 lg:mt-8 w-full py-2 sm:py-2.5 lg:py-3 px-4 sm:px-5 lg:px-6 rounded-lg sm:rounded-xl font-semibold text-xs sm:text-sm lg:text-base transition-all duration-200 ${
          disabled || isCurrent
            ? 'bg-gray-200 text-gray-500 cursor-not-allowed'
            : isDowngrade
            ? 'bg-gray-100 text-gray-700 hover:bg-gray-200'
            : 'bg-gradient-to-r from-indigo-600 to-indigo-700 hover:from-indigo-700 hover:to-indigo-800 text-white shadow-md hover:shadow-lg active:scale-[0.98]'
        }`}
      >
        {loading ? (
          <span className="flex items-center justify-center">
            <svg className="animate-spin h-4 w-4 sm:h-5 sm:w-5 mr-2 text-white" viewBox="0 0 24 24">
              <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" fill="none" />
              <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z" />
            </svg>
            {t(effectiveLang, 'Applying...')}
          </span>
        ) : isCurrent ? (
          t(effectiveLang, 'Current Plan')
        ) : isDowngrade ? (
          t(effectiveLang, 'Downgrade (contact us)')
        ) : disabled && planData.plan.toLowerCase() === 'free' ? (
          t(effectiveLang, 'Current Plan')
        ) : (
          t(effectiveLang, 'Select This Plan')
        )}
      </button>
    </div>
  );
}
