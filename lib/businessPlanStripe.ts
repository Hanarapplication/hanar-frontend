import type { SupabaseClient } from '@supabase/supabase-js';

export const PREMIUM_TRIAL_DAYS = 30;

/** Downgrade a business to free after trial cancel, expiry, or subscription end. Keeps trial_start so they cannot re-trial. */
export async function downgradeBusinessToFree(
  supabaseAdmin: SupabaseClient,
  businessId: string
): Promise<{ error: string | null }> {
  const { error: rpcErr } = await supabaseAdmin.rpc('apply_business_plan', {
    p_business_id: businessId,
    p_plan: 'free',
    p_years: 1,
  });
  if (rpcErr) {
    return { error: rpcErr.message || 'Failed to apply free plan' };
  }

  const nowIso = new Date().toISOString();
  const { error: upErr } = await supabaseAdmin
    .from('businesses')
    .update({
      plan: 'free',
      plan_selected_at: nowIso,
      trial_end: null,
      stripe_subscription_id: null,
      plan_expires_at: null,
      payment_failed_at: null,
      payment_fail_count: 0,
      lifecycle_status: 'active',
    })
    .eq('id', businessId);

  if (upErr) {
    // Retry without newer payment columns if not migrated yet
    const { error: retryErr } = await supabaseAdmin
      .from('businesses')
      .update({
        plan: 'free',
        plan_selected_at: nowIso,
        trial_end: null,
        stripe_subscription_id: null,
        plan_expires_at: null,
        lifecycle_status: 'active',
      })
      .eq('id', businessId);
    if (retryErr) {
      return { error: retryErr.message || upErr.message || 'Failed to update business after downgrade' };
    }
  }
  return { error: null };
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
 * Start a one-time 30-day Premium free trial when admin first approves a business.
 * Skips if they already used a trial or have an active Stripe subscription.
 */
export async function startPremiumTrialOnApproval(
  supabaseAdmin: SupabaseClient,
  businessId: string
): Promise<{ started: boolean; error: string | null }> {
  const { data: biz, error: fetchErr } = await supabaseAdmin
    .from('businesses')
    .select('id, trial_start, trial_end, stripe_subscription_id, plan')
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
  if (biz.trial_start && biz.trial_end) {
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
