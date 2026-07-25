import type { SupabaseClient } from '@supabase/supabase-js';
import type Stripe from 'stripe';
import { downgradeBusinessToFree } from '@/lib/businessPlanStripe';

/** Max failed yearly/Premium charge attempts before downgrade to Free. */
export const MAX_PAYMENT_FAIL_ATTEMPTS = 3;

/** Wait at least this long after a failure before our next-day retry cron pays again. */
export const PAYMENT_RETRY_AFTER_MS = 20 * 60 * 60 * 1000; // ~20 hours ≈ next day

export async function clearPaymentFailureState(
  supabaseAdmin: SupabaseClient,
  businessId: string,
  extra?: Record<string, unknown>
): Promise<void> {
  const { error } = await supabaseAdmin
    .from('businesses')
    .update({
      payment_failed_at: null,
      payment_fail_count: 0,
      ...extra,
    })
    .eq('id', businessId);

  if (error) {
    await supabaseAdmin
      .from('businesses')
      .update({
        payment_failed_at: null,
        ...extra,
      })
      .eq('id', businessId);
  }
}

/**
 * Record a failed Premium invoice. After MAX attempts, cancel Stripe sub and downgrade to Free.
 */
export async function recordPremiumPaymentFailure(
  supabaseAdmin: SupabaseClient,
  stripe: Stripe,
  businessId: string,
  stripeSubscriptionId: string | null
): Promise<{ failCount: number; downgraded: boolean; error: string | null }> {
  const { data: biz } = await supabaseAdmin
    .from('businesses')
    .select('id, payment_fail_count')
    .eq('id', businessId)
    .maybeSingle();

  const prev = typeof biz?.payment_fail_count === 'number' ? biz.payment_fail_count : 0;
  const nextCount = Math.min(prev + 1, MAX_PAYMENT_FAIL_ATTEMPTS);
  const nowIso = new Date().toISOString();

  const { error: upErr } = await supabaseAdmin
    .from('businesses')
    .update({
      payment_failed_at: nowIso,
      payment_fail_count: nextCount,
    })
    .eq('id', businessId);

  if (upErr) {
    // Column may not exist yet — still try timestamp-only
    await supabaseAdmin
      .from('businesses')
      .update({ payment_failed_at: nowIso })
      .eq('id', businessId);
  }

  if (nextCount < MAX_PAYMENT_FAIL_ATTEMPTS) {
    return { failCount: nextCount, downgraded: false, error: null };
  }

  if (stripeSubscriptionId) {
    try {
      await stripe.subscriptions.cancel(stripeSubscriptionId);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (!/no such subscription|already been canceled|resource_missing/i.test(msg)) {
        console.error('[payment-failure] cancel subscription failed:', err);
      }
    }
  }

  const { error } = await downgradeBusinessToFree(supabaseAdmin, businessId);
  return { failCount: nextCount, downgraded: !error, error };
}

/**
 * Pay open/past_due invoices for Premium businesses that failed yesterday (fail_count < max).
 */
export async function retryFailedPremiumPayments(
  supabaseAdmin: SupabaseClient,
  stripe: Stripe
): Promise<{ attempted: number; paid: number; errors: string[] }> {
  const cutoff = new Date(Date.now() - PAYMENT_RETRY_AFTER_MS).toISOString();

  const { data: rows, error } = await supabaseAdmin
    .from('businesses')
    .select('id, stripe_subscription_id, payment_fail_count, payment_failed_at')
    .eq('plan', 'premium')
    .not('stripe_subscription_id', 'is', null)
    .not('payment_failed_at', 'is', null)
    .lt('payment_failed_at', cutoff)
    .lt('payment_fail_count', MAX_PAYMENT_FAIL_ATTEMPTS);

  if (error) {
    return { attempted: 0, paid: 0, errors: [error.message] };
  }

  let attempted = 0;
  let paid = 0;
  const errors: string[] = [];

  for (const row of rows || []) {
    const subId = row.stripe_subscription_id as string;
    if (!subId) continue;
    attempted += 1;
    try {
      const invoices = await stripe.invoices.list({
        subscription: subId,
        status: 'open',
        limit: 3,
      });
      const openInvoice = invoices.data[0];
      if (!openInvoice?.id) {
        // Also try past_due via latest invoice on subscription
        const sub = await stripe.subscriptions.retrieve(subId);
        const latestId =
          typeof sub.latest_invoice === 'string'
            ? sub.latest_invoice
            : sub.latest_invoice?.id ?? null;
        if (!latestId) continue;
        const latest = await stripe.invoices.retrieve(latestId);
        if (latest.status !== 'open' && latest.status !== 'uncollectible') continue;
        await stripe.invoices.pay(latest.id);
        paid += 1;
        continue;
      }
      await stripe.invoices.pay(openInvoice.id);
      paid += 1;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      errors.push(`${row.id}: ${msg}`);
      // Failure will also arrive as invoice.payment_failed webhook and bump count
    }
  }

  return { attempted, paid, errors };
}
