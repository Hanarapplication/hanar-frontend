'use client';

import { Suspense, useMemo } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { CheckCircle2 } from 'lucide-react';
import { useLanguage } from '@/context/LanguageContext';
import { t } from '@/utils/translations';

function dashboardForType(type: string | null): string {
  switch ((type || '').toLowerCase()) {
    case 'business_plan':
    case 'promotion':
      return '/business-dashboard';
    case 'org_promotion':
      return '/organization/dashboard';
    case 'casual_pack':
      return '/dashboard';
    default:
      return '/dashboard';
  }
}

function PaymentCompleteContent() {
  const { effectiveLang } = useLanguage();
  const searchParams = useSearchParams();
  const type = searchParams?.get('type');
  const webDashboard = useMemo(() => dashboardForType(type), [type]);

  const isBusinessPlan = (type || '').toLowerCase() === 'business_plan';

  return (
    <div className="min-h-screen bg-gradient-to-b from-slate-50 via-white to-slate-100 px-4 py-12 dark:from-gray-900 dark:via-gray-900 dark:to-gray-950">
      <div className="mx-auto max-w-md rounded-3xl border border-slate-200 bg-white p-6 shadow-xl dark:border-gray-700 dark:bg-gray-800 sm:p-8">
        <div className="flex flex-col items-center text-center">
          <div className="flex h-16 w-16 items-center justify-center rounded-full bg-emerald-100 dark:bg-emerald-900/40">
            <CheckCircle2 className="h-9 w-9 text-emerald-600 dark:text-emerald-400" aria-hidden />
          </div>
          <h1 className="mt-4 text-2xl font-bold text-slate-900 dark:text-white">
            {t(effectiveLang, 'Payment successful!')}
          </h1>
          <p className="mt-3 text-sm leading-relaxed text-slate-600 dark:text-slate-300">
            {isBusinessPlan
              ? t(
                  effectiveLang,
                  'Your Premium plan is set. Close this Stripe / browser window, go back to the Hanar app, and tap Go Back to Dashboard.'
                )
              : t(
                  effectiveLang,
                  'Close this Stripe / browser window, go back to the Hanar app, and tap Go Back to Dashboard.'
                )}
          </p>
        </div>

        <ol className="mt-6 space-y-3 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-4 text-left text-sm text-amber-950 dark:border-amber-800/60 dark:bg-amber-950/40 dark:text-amber-100">
          <li>
            <span className="font-semibold">1.</span>{' '}
            {t(effectiveLang, 'Close this browser window (Stripe).')}
          </li>
          <li>
            <span className="font-semibold">2.</span>{' '}
            {t(effectiveLang, 'Return to the Hanar app.')}
          </li>
          <li>
            <span className="font-semibold">3.</span>{' '}
            {t(effectiveLang, 'Tap Go Back to Dashboard.')}
          </li>
        </ol>

        <div className="mt-6 space-y-3">
          <Link
            href={webDashboard}
            className="flex w-full items-center justify-center rounded-xl border border-slate-300 bg-white px-4 py-3 text-sm font-semibold text-slate-800 transition hover:bg-slate-50 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-100 dark:hover:bg-gray-600"
          >
            {t(effectiveLang, 'Continue on website instead')}
          </Link>
        </div>
      </div>
    </div>
  );
}

export default function PaymentCompletePage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center bg-slate-50 dark:bg-gray-900">
          Loading...
        </div>
      }
    >
      <PaymentCompleteContent />
    </Suspense>
  );
}
