'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { supabase } from '@/lib/supabaseClient';
import { useLanguage } from '@/context/LanguageContext';
import { t } from '@/utils/translations';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  Legend,
  AreaChart,
  Area,
  PieChart,
  Pie,
  Cell,
} from 'recharts';
import { BarChart3, Crown, ArrowLeft, Eye, Megaphone, Bell, Image, ShoppingBag } from 'lucide-react';
import toast from 'react-hot-toast';

type Plan = 'free' | 'starter' | 'growth' | 'premium';

function normalizePlan(value: string | null | undefined): Plan | null {
  const v = (value ?? '').trim().toLowerCase();
  if (v === 'free' || v === 'starter' || v === 'growth' || v === 'premium') return v as Plan;
  return null;
}

type InsightsData = {
  businessViews: number;
  retailItemViews: number;
  dealershipViews: number;
  totalItemViews: number;
  feedBanners: { id: string; view_count: number }[];
  totalAdBannerViews: number;
  notificationsSent: number;
  notificationsSentBlast: number;
  notificationsSentFollower: number;
  totalBlastRecipients: number;
  notificationsViewed: number;
  blastViewed: number;
  sentByDay: { date: string; sent: number; blast: number; follower: number }[];
  plan: string | null;
};

const CHART_COLORS = ['#6366f1', '#8b5cf6', '#ec4899', '#f59e0b', '#10b981', '#06b6d4'];

export default function BusinessInsightsPage() {
  const router = useRouter();
  const { effectiveLang } = useLanguage();
  const [loading, setLoading] = useState(true);
  const [business, setBusiness] = useState<{
    id: string;
    business_name: string;
    slug: string;
    plan: Plan | null;
  } | null>(null);
  const [insights, setInsights] = useState<InsightsData | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let mounted = true;

    const load = async () => {
      try {
        setLoading(true);
        setError(null);

        const { data: sessionRes, error: sessionErr } = await supabase.auth.getSession();
        if (sessionErr) throw sessionErr;

        const userId = sessionRes.session?.user?.id;
        if (!userId) {
          router.replace('/login');
          return;
        }

        const { data: bizData, error: bizError } = await supabase
          .from('businesses')
          .select('id, business_name, slug, plan')
          .eq('owner_id', userId)
          .maybeSingle();

        if (bizError) throw bizError;
        if (!bizData?.id || !bizData.slug) {
          router.replace('/business-dashboard');
          return;
        }

        if (mounted) {
          setBusiness({
            id: String(bizData.id),
            business_name: bizData.business_name ?? t(effectiveLang, 'Your Business'),
            slug: String(bizData.slug),
            plan: normalizePlan(bizData.plan),
          });
        }

        const session = sessionRes.session;
        const businessId = typeof bizData.id === 'string' ? bizData.id : String(bizData.id);
        const res = await fetch(
          `/api/business/insights?business_id=${encodeURIComponent(businessId)}`,
          {
            credentials: 'include',
            headers: session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {},
          }
        );
        const insightsJson = await res.json().catch(() => ({}));

        if (!res.ok) {
          throw new Error(insightsJson?.error || t(effectiveLang, 'Failed to load insights'));
        }

        if (mounted) setInsights(insightsJson as InsightsData);
      } catch (err: any) {
        if (mounted) {
          setError(err?.message || t(effectiveLang, 'Failed to load insights'));
          toast.error(err?.message || t(effectiveLang, 'Failed to load insights'));
        }
      } finally {
        if (mounted) setLoading(false);
      }
    };

    load();
  }, [router, effectiveLang]);

  if (loading) {
    return (
      <div className="min-h-screen bg-slate-50/90 dark:bg-gray-950">
        <div className="mx-auto max-w-6xl px-4 py-8 space-y-6">
          <div className="skeleton h-10 w-48 rounded-xl" />
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {[...Array(4)].map((_, i) => (
              <div key={i} className="skeleton h-28 w-full rounded-2xl" />
            ))}
          </div>
          <div className="skeleton h-80 w-full rounded-2xl" />
        </div>
      </div>
    );
  }

  if (error || !business || !insights) {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-gray-900 flex items-center justify-center p-4">
        <div className="rounded-2xl border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-800 p-8 text-center max-w-md">
          <p className="text-slate-600 dark:text-gray-400 mb-4">{error || t(effectiveLang, 'Could not load insights.')}</p>
          <Link
            href="/business-dashboard"
            className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2 text-white hover:bg-indigo-500"
          >
            <ArrowLeft className="h-4 w-4" />
            {t(effectiveLang, 'Back to dashboard')}
          </Link>
        </div>
      </div>
    );
  }

  const isPremium = business.plan === 'premium';

  const overviewBars = [
    {
      name: t(effectiveLang, 'Profile views'),
      value: insights.businessViews,
      desc: t(effectiveLang, 'From home feed, businesses page, profile'),
      fill: CHART_COLORS[0],
    },
    { name: t(effectiveLang, 'Retail item views'), value: insights.retailItemViews, fill: CHART_COLORS[1] },
    { name: t(effectiveLang, 'Car listing views'), value: insights.dealershipViews, fill: CHART_COLORS[2] },
    { name: t(effectiveLang, 'Ad banner views'), value: insights.totalAdBannerViews, fill: CHART_COLORS[3] },
    { name: t(effectiveLang, 'Notifications sent'), value: insights.notificationsSent, fill: CHART_COLORS[4] },
    { name: t(effectiveLang, 'Notifications viewed'), value: insights.notificationsViewed, fill: CHART_COLORS[5] },
  ].filter((r) => isPremium || (r.name === t(effectiveLang, 'Ad banner views') && r.value > 0));

  const viewBreakdownPie = [
    { name: t(effectiveLang, 'Profile'), value: insights.businessViews, color: CHART_COLORS[0] },
    { name: t(effectiveLang, 'Retail items'), value: insights.retailItemViews, color: CHART_COLORS[1] },
    { name: t(effectiveLang, 'Car listings'), value: insights.dealershipViews, color: CHART_COLORS[2] },
    { name: t(effectiveLang, 'Ad banners'), value: insights.totalAdBannerViews, color: CHART_COLORS[3] },
  ].filter((s) => s.value > 0);

  const hasNotificationData = insights.sentByDay.length > 0;

  return (
    <div className="min-h-screen bg-slate-50/90 dark:bg-gray-950">
      <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6">
        <div className="mb-8 flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-slate-200/80 bg-white px-5 py-4 shadow-sm dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center gap-3.5">
            <Link
              href="/business-dashboard"
              className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-slate-200 bg-slate-50 text-slate-600 transition hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-gray-300 dark:hover:bg-slate-700"
              aria-label={t(effectiveLang, 'Back to dashboard')}
            >
              <ArrowLeft className="h-4 w-4" />
            </Link>
            <div>
              <div className="flex items-center gap-2">
                <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-indigo-50 text-indigo-600 dark:bg-indigo-500/15 dark:text-indigo-300">
                  <BarChart3 className="h-4 w-4" />
                </span>
                <h1 className="text-xl font-bold tracking-tight text-slate-900 dark:text-white">{t(effectiveLang, 'Insights')}</h1>
              </div>
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400" data-no-translate>
                {business.business_name}
              </p>
            </div>
          </div>
          {!isPremium && (
            <Link
              href="/business/plan"
              className="inline-flex items-center gap-2 rounded-xl bg-slate-900 px-4 py-2.5 text-xs font-semibold text-white transition hover:bg-indigo-600 dark:bg-indigo-600 dark:hover:bg-indigo-500"
            >
              <Crown className="h-4 w-4 text-amber-400" />
              {t(effectiveLang, 'Upgrade to Premium for full analytics')}
            </Link>
          )}
        </div>

        {!isPremium && (
          <div className="mb-6 rounded-2xl border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-900/20 p-4 text-amber-900 dark:text-amber-200">
            <p className="text-sm font-medium">
              {t(effectiveLang, 'Premium analytics include: profile views (home feed, businesses page, profile), item views, ad banner performance, and notification stats with charts.')}
            </p>
          </div>
        )}

        {/* Summary cards */}
        <div className="mb-8 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {isPremium && (
            <>
              <div className="rounded-2xl border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-800 p-5 shadow-sm">
                <div className="flex items-center gap-2 text-slate-500 dark:text-gray-400">
                  <Eye className="h-5 w-5" />
                  <span className="text-xs font-medium uppercase tracking-wider">{t(effectiveLang, 'Profile views')}</span>
                </div>
                <p className="mt-2 text-3xl font-bold text-slate-900 dark:text-white">
                  {insights.businessViews.toLocaleString()}
                </p>
                <p className="mt-0.5 text-xs text-slate-500 dark:text-gray-400">
                  {t(effectiveLang, 'Home feed, businesses page, profile')}
                </p>
              </div>
              <div className="rounded-2xl border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-800 p-5 shadow-sm">
                <div className="flex items-center gap-2 text-slate-500 dark:text-gray-400">
                  <ShoppingBag className="h-5 w-5" />
                  <span className="text-xs font-medium uppercase tracking-wider">{t(effectiveLang, 'Item views')}</span>
                </div>
                <p className="mt-2 text-3xl font-bold text-slate-900 dark:text-white">
                  {insights.totalItemViews.toLocaleString()}
                </p>
                <p className="mt-0.5 text-xs text-slate-500 dark:text-gray-400">
                  {t(effectiveLang, 'Retail + car listings')}
                </p>
              </div>
            </>
          )}
          <div className="rounded-2xl border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-800 p-5 shadow-sm">
            <div className="flex items-center gap-2 text-slate-500 dark:text-gray-400">
              <Image className="h-5 w-5" />
              <span className="text-xs font-medium uppercase tracking-wider">{t(effectiveLang, 'Ad banner views')}</span>
            </div>
            <p className="mt-2 text-3xl font-bold text-slate-900 dark:text-white">
              {insights.totalAdBannerViews.toLocaleString()}
            </p>
          </div>
          <div className="rounded-2xl border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-800 p-5 shadow-sm">
            <div className="flex items-center gap-2 text-slate-500 dark:text-gray-400">
              <Megaphone className="h-5 w-5" />
              <span className="text-xs font-medium uppercase tracking-wider">{t(effectiveLang, 'Notifications')}</span>
            </div>
            <p className="mt-2 text-3xl font-bold text-slate-900 dark:text-white">
              {t(effectiveLang, 'Sent')}: {insights.notificationsSent.toLocaleString()}
            </p>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-gray-400">
              {t(effectiveLang, 'Blasts')}: {insights.notificationsSentBlast} · {t(effectiveLang, 'Follower')}: {insights.notificationsSentFollower}
            </p>
            {insights.notificationsViewed > 0 && (
              <p className="mt-0.5 text-xs text-slate-500 dark:text-gray-400">
                {t(effectiveLang, 'Viewed')}: {insights.notificationsViewed.toLocaleString()}
              </p>
            )}
          </div>
        </div>

        {/* Chart: Overview bars (premium or ad-only) */}
        {overviewBars.length > 0 && (
          <section className="mb-8 rounded-2xl border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-800 p-6 shadow-sm">
            <h2 className="mb-4 text-lg font-semibold text-slate-900 dark:text-white">{t(effectiveLang, 'Overview')}</h2>
            <div className="h-80">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={overviewBars} margin={{ top: 12, right: 12, left: 0, bottom: 60 }}>
                  <CartesianGrid strokeDasharray="3 3" className="stroke-slate-200 dark:stroke-gray-600" />
                  <XAxis
                    dataKey="name"
                    tick={{ fontSize: 12, fill: 'currentColor' }}
                    className="text-slate-600 dark:text-gray-400"
                    angle={-25}
                    textAnchor="end"
                    height={60}
                  />
                  <YAxis
                    tick={{ fontSize: 12, fill: 'currentColor' }}
                    className="text-slate-600 dark:text-gray-400"
                    tickFormatter={(v) => (v >= 1000 ? `${(v / 1000).toFixed(1)}k` : String(v))}
                  />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: 'var(--tooltip-bg, #fff)',
                      border: '1px solid #e2e8f0',
                      borderRadius: '8px',
                    }}
                    formatter={(value?: number) => [(value ?? 0).toLocaleString(), t(effectiveLang, 'Count')]}
                    labelFormatter={(label) => label}
                  />
                  <Bar dataKey="value" name={t(effectiveLang, 'Count')} radius={[4, 4, 0, 0]}>
                    {overviewBars.map((entry, index) => (
                      <Cell key={index} fill={entry.fill} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          </section>
        )}

        {/* Chart: View breakdown pie (premium only, when we have views) */}
        {isPremium && viewBreakdownPie.length > 0 && (
          <section className="mb-8 rounded-2xl border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-800 p-6 shadow-sm">
            <h2 className="mb-4 text-lg font-semibold text-slate-900 dark:text-white">{t(effectiveLang, 'View breakdown')}</h2>
            <div className="h-80">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={viewBreakdownPie}
                    dataKey="value"
                    nameKey="name"
                    cx="50%"
                    cy="50%"
                    outerRadius={100}
                    label={({ name, value }) => `${name}: ${value.toLocaleString()}`}
                  >
                    {viewBreakdownPie.map((entry, index) => (
                      <Cell key={index} fill={entry.color} />
                    ))}
                  </Pie>
                  <Tooltip formatter={(value?: number) => (value ?? 0).toLocaleString()} />
                  <Legend />
                </PieChart>
              </ResponsiveContainer>
            </div>
          </section>
        )}

        {/* Chart: Notifications sent over time */}
        {hasNotificationData && (
          <section className="mb-8 rounded-2xl border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-800 p-6 shadow-sm">
            <h2 className="mb-4 text-lg font-semibold text-slate-900 dark:text-white">{t(effectiveLang, 'Notifications sent over time')}</h2>
            <div className="h-80">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={insights.sentByDay} margin={{ top: 12, right: 12, left: 0, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" className="stroke-slate-200 dark:stroke-gray-600" />
                  <XAxis
                    dataKey="date"
                    tick={{ fontSize: 11, fill: 'currentColor' }}
                    className="text-slate-600 dark:text-gray-400"
                  />
                  <YAxis
                    tick={{ fontSize: 12, fill: 'currentColor' }}
                    className="text-slate-600 dark:text-gray-400"
                    allowDecimals={false}
                  />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: 'var(--tooltip-bg, #fff)',
                      border: '1px solid #e2e8f0',
                      borderRadius: '8px',
                    }}
                    formatter={(value?: number) => [value ?? 0, '']}
                    labelFormatter={(label) => `${t(effectiveLang, 'Date')}: ${label}`}
                  />
                  <Legend />
                  <Area
                    type="monotone"
                    dataKey="blast"
                    name={t(effectiveLang, 'Blast notifications')}
                    stackId="1"
                    stroke="#8b5cf6"
                    fill="#8b5cf6"
                    fillOpacity={0.6}
                  />
                  <Area
                    type="monotone"
                    dataKey="follower"
                    name={t(effectiveLang, 'Follower notifications')}
                    stackId="1"
                    stroke="#10b981"
                    fill="#10b981"
                    fillOpacity={0.6}
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </section>
        )}

        {/* Ad banners per-banner (if any) */}
        {insights.feedBanners.length > 0 && (
          <section className="rounded-2xl border border-slate-200 dark:border-gray-700 bg-white dark:bg-gray-800 p-6 shadow-sm">
            <h2 className="mb-4 text-lg font-semibold text-slate-900 dark:text-white">{t(effectiveLang, 'Ad banner performance')}</h2>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-gray-600 text-left text-slate-500 dark:text-gray-400">
                    <th className="pb-2 pr-4 font-medium">{t(effectiveLang, 'Banner')}</th>
                    <th className="pb-2 font-medium">{t(effectiveLang, 'Views')}</th>
                  </tr>
                </thead>
                <tbody>
                  {insights.feedBanners.map((b, i) => (
                    <tr key={b.id} className="border-b border-slate-100 dark:border-gray-700">
                      <td className="py-2 pr-4 text-slate-700 dark:text-gray-300">{t(effectiveLang, 'Banner')} {i + 1}</td>
                      <td className="py-2 font-medium text-slate-900 dark:text-white">
                        {b.view_count.toLocaleString()}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}

        <div className="mt-8">
          <Link
            href="/business-dashboard"
            className="inline-flex items-center gap-2 rounded-xl border border-slate-300 dark:border-gray-600 bg-white dark:bg-gray-800 px-4 py-2 text-slate-700 dark:text-gray-200 hover:bg-slate-50 dark:hover:bg-gray-700"
          >
            <ArrowLeft className="h-4 w-4" />
            {t(effectiveLang, 'Back to dashboard')}
          </Link>
        </div>
      </div>
    </div>
  );
}
