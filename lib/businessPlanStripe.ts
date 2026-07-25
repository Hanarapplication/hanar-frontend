import type { SupabaseClient } from '@supabase/supabase-js';
import type Stripe from 'stripe';

export const PREMIUM_TRIAL_DAYS = 30;

/** Cancel a Stripe subscription if present; ignore already-canceled / missing. */
export async function cancelStripeSubscriptionQuietly(
  stripe: Stripe | null | undefined,
  subscriptionId: string | null | undefined
): Promise<{ error: string | null }> {
  if (!stripe || !subscriptionId) return { error: null };
  try {
    await stripe.subscriptions.cancel(subscriptionId);
    return { error: null };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (/no such subscription|already been canceled|resource_missing/i.test(msg)) {
      return { error: null };
    }
    console.error('[stripe] cancel subscription failed:', err);
    return { error: msg };
  }
}

/** Clear Stripe / payment / cancel flags after leaving paid Premium. Keeps trial_start. */
export async function clearBusinessStripeBillingState(
  supabaseAdmin: SupabaseClient,
  businessId: string,
  extra?: Record<string, unknown>
): Promise<{ error: string | null }> {
  const { error: upErr } = await supabaseAdmin
    .from('businesses')
    .update({
      stripe_subscription_id: null,
      payment_failed_at: null,
      payment_fail_count: 0,
      cancel_at_period_end: false,
      ...extra,
    })
    .eq('id', businessId);

  if (!upErr) return { error: null };

  const { error: retryErr } = await supabaseAdmin
    .from('businesses')
    .update({
      stripe_subscription_id: null,
      ...extra,
    })
    .eq('id', businessId);

  return { error: retryErr?.message || upErr.message || 'Failed to clear billing state' };
}

/** Downgrade a business to free after trial cancel, expiry, or subscription end. Keeps trial_start so they cannot re-trial. */
export async function downgradeBusinessToFree(
  supabaseAdmin: SupabaseClient,
  businessId: string,
  options?: { stripe?: Stripe | null; cancelStripe?: boolean }
): Promise<{ error: string | null }> {
  if (options?.cancelStripe && options.stripe) {
    const { data: biz } = await supabaseAdmin
      .from('businesses')
      .select('stripe_subscription_id')
      .eq('id', businessId)
      .maybeSingle();
    const cancelErr = await cancelStripeSubscriptionQuietly(
      options.stripe,
      biz?.stripe_subscription_id
    );
    if (cancelErr.error) return cancelErr;
  }

  const { error: rpcErr } = await supabaseAdmin.rpc('apply_business_plan', {
    p_business_id: businessId,
    p_plan: 'free',
    p_years: 1,
  });
  if (rpcErr) {
    return { error: rpcErr.message || 'Failed to apply free plan' };
  }

  const nowIso = new Date().toISOString();
  const cleared = await clearBusinessStripeBillingState(supabaseAdmin, businessId, {
    plan: 'free',
    plan_selected_at: nowIso,
    trial_end: null,
    plan_expires_at: null,
    lifecycle_status: 'active',
  });
  return cleared;
}

/**
 * If Premium trial_end has passed without a successful paid conversion, move to Free.
 * (Successful payment clears trial_end via invoice.paid webhook.)
 */
export async function expirePremiumTrialIfNeeded(
  supabaseAdmin: SupabaseClient,
  businessId: string
): Promise<{ expired: boolean; error: string | null }> {
  const { data: biz, error: fetchErr } = await supabaseAdmin
    .from('businesses')
    .select('id, plan, trial_end')
    .eq('id', businessId)
    .maybeSingle();

  if (fetchErr || !biz) {
    return { expired: false, error: fetchErr?.message || 'Business not found' };
  }
  if ((biz.plan ?? '').toLowerCase() !== 'premium') {
    return { expired: false, error: null };
  }
  if (!biz.trial_end || new Date(biz.trial_end).getTime() > Date.now()) {
    return { expired: false, error: null };
  }

  const { error } = await downgradeBusinessToFree(supabaseAdmin, businessId);
  if (error) return { expired: false, error };
  return { expired: true, error: null };
}

/**
 * Batch-expire all Premium trials whose trial_end is in the past.
 * Used by cron. Returns count expired.
 */
export async function expireAllEndedPremiumTrials(
  supabaseAdmin: SupabaseClient
): Promise<{ expired: number; errors: string[] }> {
  const nowIso = new Date().toISOString();
  const { data: rows, error } = await supabaseAdmin
    .from('businesses')
    .select('id')
    .eq('plan', 'premium')
    .not('trial_end', 'is', null)
    .lt('trial_end', nowIso);

  if (error) {
    return { expired: 0, errors: [error.message] };
  }

  let expired = 0;
  const errors: string[] = [];
  for (const row of rows || []) {
    const result = await expirePremiumTrialIfNeeded(supabaseAdmin, row.id);
    if (result.error) errors.push(`${row.id}: ${result.error}`);
    else if (result.expired) expired += 1;
  }
  return { expired, errors };
}

/**
 * Downgrade Premium businesses whose cancel-at-period-end date has passed
 * (safety net if Stripe subscription.deleted webhook was missed).
 */
export async function expireCanceledPremiumPlans(
  supabaseAdmin: SupabaseClient
): Promise<{ expired: number; errors: string[] }> {
  const nowIso = new Date().toISOString();
  const { data: rows, error } = await supabaseAdmin
    .from('businesses')
    .select('id')
    .eq('plan', 'premium')
    .eq('cancel_at_period_end', true)
    .not('plan_expires_at', 'is', null)
    .lt('plan_expires_at', nowIso);

  if (error) {
    return { expired: 0, errors: [error.message] };
  }

  let expired = 0;
  const errors: string[] = [];
  for (const row of rows || []) {
    const { error: downErr } = await downgradeBusinessToFree(supabaseAdmin, row.id);
    if (downErr) errors.push(`${row.id}: ${downErr}`);
    else expired += 1;
  }
  return { expired, errors };
}

/**
 * True if this owner already used a Premium free trial (any business, or account flag).
 */
export async function ownerHasUsedPremiumTrial(
  supabaseAdmin: SupabaseClient,
  ownerId: string | null | undefined
): Promise<boolean> {
  if (!ownerId) return false;

  const [{ data: account }, { data: bizRows }] = await Promise.all([
    supabaseAdmin
      .from('registeredaccounts')
      .select('premium_trial_used_at')
      .eq('user_id', ownerId)
      .maybeSingle(),
    supabaseAdmin
      .from('businesses')
      .select('id')
      .eq('owner_id', ownerId)
      .not('trial_start', 'is', null)
      .limit(1),
  ]);

  if (account?.premium_trial_used_at) return true;
  return (bizRows?.length ?? 0) > 0;
}

async function markOwnerPremiumTrialUsed(
  supabaseAdmin: SupabaseClient,
  ownerId: string | null | undefined,
  usedAtIso: string
): Promise<void> {
  if (!ownerId) return;
  const { error } = await supabaseAdmin
    .from('registeredaccounts')
    .update({ premium_trial_used_at: usedAtIso })
    .eq('user_id', ownerId)
    .is('premium_trial_used_at', null);
  if (error) {
    console.warn('[premium-trial] could not mark owner trial used:', error.message);
  }
}

/**
 * Start a one-time 30-day Premium free trial when admin first approves a business.
 * Skips if this business or the same owner account already used a trial.
 */
export async function startPremiumTrialOnApproval(
  supabaseAdmin: SupabaseClient,
  businessId: string
): Promise<{ started: boolean; error: string | null }> {
  const { data: biz, error: fetchErr } = await supabaseAdmin
    .from('businesses')
    .select('id, owner_id, trial_start, trial_end, stripe_subscription_id, plan')
    .eq('id', businessId)
    .maybeSingle();

  if (fetchErr || !biz) {
    return { started: false, error: fetchErr?.message || 'Business not found' };
  }
  if (biz.stripe_subscription_id) {
    return { started: false, error: null };
  }
  if (isActivePremiumTrial(biz)) {
    return { started: false, error: null };
  }
  // One-time per business: trial_start kept after cancel/expiry
  if (biz.trial_start) {
    return { started: false, error: null };
  }
  // One-time per owner account across all businesses
  if (await ownerHasUsedPremiumTrial(supabaseAdmin, biz.owner_id)) {
    return { started: false, error: null };
  }

  const { error: rpcErr } = await supabaseAdmin.rpc('apply_business_plan', {
    p_business_id: businessId,
    p_plan: 'premium',
    p_years: 1,
  });
  if (rpcErr) {
    return { started: false, error: rpcErr.message || 'Failed to apply premium plan' };
  }

  const now = new Date();
  const trialEnd = new Date(now.getTime() + PREMIUM_TRIAL_DAYS * 24 * 60 * 60 * 1000);
  const nowIso = now.toISOString();
  const trialEndIso = trialEnd.toISOString();

  const { error: upErr } = await supabaseAdmin
    .from('businesses')
    .update({
      plan: 'premium',
      plan_selected_at: nowIso,
      trial_start: nowIso,
      trial_end: trialEndIso,
      plan_expires_at: trialEndIso,
      is_archived: false,
    })
    .eq('id', businessId);

  if (upErr) {
    const { error: retryErr } = await supabaseAdmin
      .from('businesses')
      .update({
        plan: 'premium',
        plan_selected_at: nowIso,
        trial_start: nowIso,
        trial_end: trialEndIso,
        plan_expires_at: trialEndIso,
        is_archived: false,
        lifecycle_status: 'active',
      })
      .eq('id', businessId);
    if (retryErr) {
      return { started: false, error: retryErr.message || upErr.message || 'Failed to set trial dates' };
    }
  } else {
    await supabaseAdmin
      .from('businesses')
      .update({ lifecycle_status: 'trial' })
      .eq('id', businessId);
  }

  await markOwnerPremiumTrialUsed(supabaseAdmin, biz.owner_id, nowIso);
  return { started: true, error: null };
}

export function isActivePremiumTrial(row: {
  plan?: string | null;
  trial_end?: string | null;
}): boolean {
  if ((row.plan ?? '').toLowerCase() !== 'premium') return false;
  if (!row.trial_end) return false;
  return new Date(row.trial_end).getTime() > Date.now();
}

export function trialDaysRemaining(trialEnd: string | null | undefined): number {
  if (!trialEnd) return 0;
  const ms = new Date(trialEnd).getTime() - Date.now();
  return Math.max(0, Math.ceil(ms / (24 * 60 * 60 * 1000)));
}
