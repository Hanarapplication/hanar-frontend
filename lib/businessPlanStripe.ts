import type { SupabaseClient } from '@supabase/supabase-js';

/** Downgrade a business to free after trial cancel or subscription end. Keeps trial_start so they cannot re-trial. */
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
    })
    .eq('id', businessId);

  if (upErr) {
    return { error: upErr.message || 'Failed to update business after downgrade' };
  }
  return { error: null };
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

export const PREMIUM_TRIAL_DAYS = 30;
