/**
 * Notify business owners about Premium billing events:
 * missed/declined payments, successful renew/resubscribe, and Free downgrade after retries.
 * Channels: in-app notification + push + email.
 */

import type { SupabaseClient } from '@supabase/supabase-js';
import { isPushConfigured, sendPushToTokensBuilt, truncateForPushBody } from '@/lib/firebaseAdmin';
import { getPushTokensForUser, isPushEnabledForUser } from '@/lib/pushForUsers';
import { resolveBusinessContactEmail } from '@/lib/email/resolveBusinessContactEmail';
import {
  sendPremiumPaymentFailedEmail,
  sendPremiumPaymentSucceededEmail,
} from '@/lib/email/transactional';
import { MAX_PAYMENT_FAIL_ATTEMPTS } from '@/lib/businessPlanPaymentRetries';

const DASHBOARD_PATH = '/business-dashboard';
const PLAN_PATH = '/business/plan';

type BizRow = {
  id: string;
  owner_id: string | null;
  business_name: string | null;
  email?: string | null;
  slug?: string | null;
};

async function loadBusiness(
  supabaseAdmin: SupabaseClient,
  businessId: string
): Promise<BizRow | null> {
  const { data } = await supabaseAdmin
    .from('businesses')
    .select('id, owner_id, business_name, email, slug')
    .eq('id', businessId)
    .maybeSingle();
  return (data as BizRow | null) ?? null;
}

async function insertAndPush(
  supabaseAdmin: SupabaseClient,
  args: {
    ownerId: string;
    type: string;
    title: string;
    body: string;
    url: string;
    data: Record<string, unknown>;
  }
): Promise<void> {
  const { error } = await supabaseAdmin.from('notifications').insert({
    user_id: args.ownerId,
    type: args.type,
    title: args.title,
    body: args.body,
    url: args.url,
    data: args.data,
  });
  if (error) {
    console.error('[premium-billing-notify] notifications insert failed:', error.message);
  }

  try {
    if (!isPushConfigured()) return;
    if (!(await isPushEnabledForUser(args.ownerId))) return;
    const tokens = await getPushTokensForUser(args.ownerId);
    if (!tokens.length) return;
    await sendPushToTokensBuilt(
      {
        title: truncateForPushBody(args.title, 140),
        body: truncateForPushBody(args.body, 1000),
        linkPath: args.url,
        type: args.type,
      },
      tokens
    );
  } catch (err) {
    console.error('[premium-billing-notify] push failed:', err);
  }
}

/** Missed / declined Premium charge (or final downgrade after max attempts). */
export async function notifyPremiumPaymentFailed(
  supabaseAdmin: SupabaseClient,
  args: {
    businessId: string;
    failCount: number;
    downgraded: boolean;
  }
): Promise<void> {
  try {
    const biz = await loadBusiness(supabaseAdmin, args.businessId);
    if (!biz?.owner_id) return;

    const name = (biz.business_name || 'Your business').trim();
    const title = args.downgraded
      ? 'Premium ended — payment unsuccessful'
      : `Premium payment failed (${args.failCount}/${MAX_PAYMENT_FAIL_ATTEMPTS})`;
    const body = args.downgraded
      ? `We could not charge Premium for ${name} after ${MAX_PAYMENT_FAIL_ATTEMPTS} attempts. You were moved to Free. You can resubscribe anytime.`
      : `We could not process Premium payment for ${name}. Please update your card. We will retry automatically.`;

    await insertAndPush(supabaseAdmin, {
      ownerId: biz.owner_id,
      type: args.downgraded ? 'premium_payment_downgraded' : 'premium_payment_failed',
      title,
      body,
      url: PLAN_PATH,
      data: {
        business_id: biz.id,
        fail_count: args.failCount,
        max_attempts: MAX_PAYMENT_FAIL_ATTEMPTS,
        downgraded: args.downgraded,
      },
    });

    const to = await resolveBusinessContactEmail(supabaseAdmin, {
      email: biz.email,
      owner_id: biz.owner_id,
    });
    if (to) {
      await sendPremiumPaymentFailedEmail(to, {
        businessName: name,
        attempt: args.failCount,
        maxAttempts: MAX_PAYMENT_FAIL_ATTEMPTS,
        downgraded: args.downgraded,
      });
    }
  } catch (err) {
    console.error('[premium-billing-notify] payment failed notify error:', err);
  }
}

/** Successful Premium charge — renew or recover after decline/missed payment. */
export async function notifyPremiumPaymentSucceeded(
  supabaseAdmin: SupabaseClient,
  args: {
    businessId: string;
    recovered: boolean;
    planExpiresAt?: string | null;
  }
): Promise<void> {
  try {
    const biz = await loadBusiness(supabaseAdmin, args.businessId);
    if (!biz?.owner_id) return;

    const name = (biz.business_name || 'Your business').trim();
    const title = args.recovered
      ? 'Premium payment successful — resubscribed'
      : 'Premium payment received';
    const body = args.recovered
      ? `Payment for ${name} succeeded. Your Premium subscription is active again.`
      : `We received Premium payment for ${name}. Your subscription is active.`;

    await insertAndPush(supabaseAdmin, {
      ownerId: biz.owner_id,
      type: args.recovered ? 'premium_payment_recovered' : 'premium_payment_succeeded',
      title,
      body,
      url: DASHBOARD_PATH,
      data: {
        business_id: biz.id,
        recovered: args.recovered,
        plan_expires_at: args.planExpiresAt ?? null,
      },
    });

    const to = await resolveBusinessContactEmail(supabaseAdmin, {
      email: biz.email,
      owner_id: biz.owner_id,
    });
    if (to) {
      await sendPremiumPaymentSucceededEmail(to, {
        businessName: name,
        recovered: args.recovered,
        planExpiresAt: args.planExpiresAt ?? null,
      });
    }
  } catch (err) {
    console.error('[premium-billing-notify] payment succeeded notify error:', err);
  }
}
