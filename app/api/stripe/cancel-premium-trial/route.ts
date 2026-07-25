import { NextResponse } from 'next/server';
import Stripe from 'stripe';
import { createClient } from '@supabase/supabase-js';
import { getAuthenticatedUserId } from '@/lib/authApi';
import { downgradeBusinessToFree, isActivePremiumTrial } from '@/lib/businessPlanStripe';

const stripeSecret = process.env.STRIPE_SECRET_KEY;
const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY!;

if (!stripeSecret) throw new Error('Missing STRIPE_SECRET_KEY');

const stripe = new Stripe(stripeSecret);
const supabaseAdmin = createClient(supabaseUrl, supabaseServiceKey, { auth: { persistSession: false } });

/** POST: cancel Premium free trial during the 30-day window (no charge). */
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
      .select('id, owner_id, plan, trial_end, stripe_subscription_id')
      .eq('id', businessId)
      .maybeSingle();

    if (bizErr || !biz) {
      return NextResponse.json({ error: 'Business not found' }, { status: 404 });
    }
    if (biz.owner_id !== userId) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }
    if (!isActivePremiumTrial(biz)) {
      return NextResponse.json(
        { error: 'No active Premium free trial to cancel' },
        { status: 400 }
      );
    }
    if (!biz.stripe_subscription_id) {
      return NextResponse.json(
        { error: 'Missing subscription. Contact support to cancel your trial.' },
        { status: 400 }
      );
    }

    try {
      await stripe.subscriptions.cancel(biz.stripe_subscription_id);
    } catch (stripeErr: unknown) {
      const msg = stripeErr instanceof Error ? stripeErr.message : 'Stripe cancel failed';
      // Already canceled in Stripe — still downgrade locally
      if (!/no such subscription|already been canceled|resource_missing/i.test(msg)) {
        console.error('[cancel-premium-trial] Stripe cancel failed:', stripeErr);
        return NextResponse.json({ error: msg }, { status: 500 });
      }
    }

    const { error } = await downgradeBusinessToFree(supabaseAdmin, businessId);
    if (error) {
      console.error('[cancel-premium-trial] downgrade failed:', error);
      return NextResponse.json({ error }, { status: 500 });
    }

    return NextResponse.json({ ok: true, plan: 'free' });
  } catch (err: unknown) {
    console.error('[cancel-premium-trial]', err);
    const message = err instanceof Error ? err.message : 'Server error';
    return NextResponse.json({ error: String(message) }, { status: 500 });
  }
}
