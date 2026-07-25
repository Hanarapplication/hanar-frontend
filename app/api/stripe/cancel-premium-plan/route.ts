import { NextResponse } from 'next/server';
import Stripe from 'stripe';
import { createClient } from '@supabase/supabase-js';
import { getAuthenticatedUserId } from '@/lib/authApi';
import { isActivePremiumTrial } from '@/lib/businessPlanStripe';

const stripeSecret = process.env.STRIPE_SECRET_KEY;
const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY!;

const stripe = stripeSecret ? new Stripe(stripeSecret) : null;
const supabaseAdmin = createClient(supabaseUrl, supabaseServiceKey, {
  auth: { persistSession: false },
});

function periodEndIso(sub: Stripe.Subscription): string | null {
  const end = sub.items?.data?.[0]?.current_period_end ?? (sub as { current_period_end?: number }).current_period_end;
  if (!end) return null;
  return new Date(end * 1000).toISOString();
}

/**
 * POST: cancel paid Premium at period end.
 * Keeps Premium until the paid year ends. No refund.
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

    const { data: biz, error: bizErr } = await supabaseAdmin
      .from('businesses')
      .select(
        'id, owner_id, plan, trial_end, stripe_subscription_id, plan_expires_at, cancel_at_period_end'
      )
      .eq('id', businessId)
      .maybeSingle();

    if (bizErr || !biz) {
      return NextResponse.json({ error: 'Business not found' }, { status: 404 });
    }
    if (biz.owner_id !== userId) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }
    if ((biz.plan ?? '').toLowerCase() !== 'premium') {
      return NextResponse.json({ error: 'Not on Premium plan' }, { status: 400 });
    }
    if (isActivePremiumTrial(biz)) {
      return NextResponse.json(
        { error: 'Use cancel trial during your free trial' },
        { status: 400 }
      );
    }
    if (biz.cancel_at_period_end) {
      return NextResponse.json({
        ok: true,
        alreadyScheduled: true,
        plan_expires_at: biz.plan_expires_at,
        cancel_at_period_end: true,
      });
    }
    if (!biz.stripe_subscription_id) {
      return NextResponse.json(
        { error: 'No active Premium subscription to cancel' },
        { status: 400 }
      );
    }
    if (!stripe) {
      return NextResponse.json({ error: 'Stripe is not configured' }, { status: 500 });
    }

    let sub: Stripe.Subscription;
    try {
      sub = await stripe.subscriptions.update(biz.stripe_subscription_id, {
        cancel_at_period_end: true,
      });
    } catch (stripeErr: unknown) {
      const msg = stripeErr instanceof Error ? stripeErr.message : 'Stripe cancel failed';
      console.error('[cancel-premium-plan] Stripe update failed:', stripeErr);
      return NextResponse.json({ error: msg }, { status: 500 });
    }

    const planExpiresAt = periodEndIso(sub) || biz.plan_expires_at || null;

    const { error: upErr } = await supabaseAdmin
      .from('businesses')
      .update({
        cancel_at_period_end: true,
        ...(planExpiresAt ? { plan_expires_at: planExpiresAt } : {}),
      })
      .eq('id', businessId);

    if (upErr) {
      console.error('[cancel-premium-plan] DB update failed:', upErr);
      return NextResponse.json(
        { error: upErr.message || 'Failed to save cancel schedule' },
        { status: 500 }
      );
    }

    return NextResponse.json({
      ok: true,
      cancel_at_period_end: true,
      plan_expires_at: planExpiresAt,
      refund: false,
    });
  } catch (err: unknown) {
    console.error('[cancel-premium-plan]', err);
    const message = err instanceof Error ? err.message : 'Server error';
    return NextResponse.json({ error: String(message) }, { status: 500 });
  }
}
