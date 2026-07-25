import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { getAuthenticatedUserId } from '@/lib/authApi';
import { startPremiumTrialOnApproval, expirePremiumTrialIfNeeded } from '@/lib/businessPlanStripe';

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY!;
const supabaseAdmin = createClient(supabaseUrl, supabaseServiceKey, { auth: { persistSession: false } });

/**
 * POST: If the owner's business is approved and eligible, start the one-time
 * 30-day Premium free trial (idempotent). Used to backfill trials for businesses
 * approved before trial-on-approval existed, and to recover failed starts.
 */
export async function POST(req: Request) {
  try {
    const userId = await getAuthenticatedUserId(req);
    if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    const body = await req.json().catch(() => ({}));
    const businessId = String(body.businessId || '').trim();
    if (!businessId) {
      return NextResponse.json({ error: 'businessId is required' }, { status: 400 });
    }

    const { data: biz, error } = await supabaseAdmin
      .from('businesses')
      .select('id, owner_id, moderation_status, plan, trial_start, trial_end, stripe_subscription_id, payment_failed_at')
      .eq('id', businessId)
      .maybeSingle();

    if (error || !biz) {
      return NextResponse.json({ error: 'Business not found' }, { status: 404 });
    }
    if (biz.owner_id !== userId) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }
    if (biz.moderation_status !== 'active') {
      return NextResponse.json({ ok: true, started: false, reason: 'not_approved' });
    }

    // Trial ended without successful payment → Free
    const expired = await expirePremiumTrialIfNeeded(supabaseAdmin, businessId);
    if (expired.error) {
      return NextResponse.json({ error: expired.error }, { status: 500 });
    }
    if (expired.expired) {
      return NextResponse.json({
        ok: true,
        started: false,
        expired: true,
        plan: 'free',
        trial_end: null,
      });
    }

    // Already on an active trial — return current dates for the UI
    const { data: fresh } = await supabaseAdmin
      .from('businesses')
      .select('id, owner_id, moderation_status, plan, trial_start, trial_end, stripe_subscription_id, payment_failed_at')
      .eq('id', businessId)
      .maybeSingle();

    const current = fresh || biz;

    if (
      (current.plan || '').toLowerCase() === 'premium' &&
      current.trial_end &&
      new Date(current.trial_end).getTime() > Date.now()
    ) {
      return NextResponse.json({
        ok: true,
        started: false,
        alreadyActive: true,
        plan: 'premium',
        trial_end: current.trial_end,
        trial_start: current.trial_start,
        payment_failed_at: (current as { payment_failed_at?: string | null }).payment_failed_at ?? null,
      });
    }

    const result = await startPremiumTrialOnApproval(supabaseAdmin, businessId);
    if (result.error) {
      return NextResponse.json({ error: result.error }, { status: 500 });
    }

    if (!result.started) {
      return NextResponse.json({ ok: true, started: false, reason: 'not_eligible' });
    }

    const { data: updated } = await supabaseAdmin
      .from('businesses')
      .select('plan, trial_start, trial_end, plan_selected_at')
      .eq('id', businessId)
      .maybeSingle();

    return NextResponse.json({
      ok: true,
      started: true,
      plan: updated?.plan ?? 'premium',
      trial_start: updated?.trial_start ?? null,
      trial_end: updated?.trial_end ?? null,
      plan_selected_at: updated?.plan_selected_at ?? null,
    });
  } catch (err: unknown) {
    console.error('[ensure-premium-trial]', err);
    const message = err instanceof Error ? err.message : 'Server error';
    return NextResponse.json({ error: String(message) }, { status: 500 });
  }
}
