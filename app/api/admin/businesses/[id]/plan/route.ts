import { NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { createRouteHandlerClient } from '@supabase/auth-helpers-nextjs';
import { createClient } from '@supabase/supabase-js';
import Stripe from 'stripe';
import {
  cancelStripeSubscriptionQuietly,
  clearBusinessStripeBillingState,
  downgradeBusinessToFree,
} from '@/lib/businessPlanStripe';

const SUPABASE_URL = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
const SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
const ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
const stripeSecret = process.env.STRIPE_SECRET_KEY;

if (!SUPABASE_URL || !SERVICE_ROLE_KEY) throw new Error('Missing Supabase env');

const supabaseAdmin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
  auth: { persistSession: false },
});

const stripe = stripeSecret ? new Stripe(stripeSecret) : null;

const allowedRoles = [
  'owner',
  'ceo',
  'topmanager',
  'manager',
  'reviewer',
  'moderator',
  'support',
  'editor',
  'readonly',
  'business',
];

const ALLOWED_PLANS = new Set(['free', 'starter', 'growth', 'premium']);

async function verifyAdmin(req: Request): Promise<boolean> {
  // Primary: admin panel sets adminRole cookie (same as notifications / other admin APIs)
  const cookieStore = await cookies();
  const cookieRole = cookieStore.get('adminRole')?.value;
  if (cookieRole && allowedRoles.includes(cookieRole)) return true;

  let user: { id: string; email?: string } | null = null;

  const supabaseServer = createRouteHandlerClient({ cookies });
  const {
    data: { user: cookieUser },
    error,
  } = await supabaseServer.auth.getUser();
  if (!error && cookieUser) user = cookieUser;

  if (!user && ANON_KEY) {
    const authHeader = req.headers.get('authorization') || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    if (token) {
      const { data: adminUserData } = await supabaseAdmin.auth.getUser(token);
      if (adminUserData?.user) user = adminUserData.user;
    }
  }

  if (!user?.id || !user?.email) return false;

  const { data: adminData } = await supabaseAdmin
    .from('adminaccounts')
    .select('role')
    .eq('user_id', user.id)
    .maybeSingle();
  const roleData =
    adminData ??
    (
      await supabaseAdmin
        .from('adminaccounts')
        .select('role')
        .eq('email', user.email.toLowerCase())
        .maybeSingle()
    ).data;

  const role = String(roleData?.role || '').toLowerCase();
  return !!role && allowedRoles.includes(role);
}

type RouteContext = { params: Promise<{ id: string }> };

/**
 * Admin: apply a plan. Leaving Premium cancels Stripe and clears billing so the
 * business shows as Free/Starter/Growth everywhere and can upgrade again later.
 */
export async function POST(req: Request, context: RouteContext) {
  try {
    if (!(await verifyAdmin(req))) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    const { id: businessId } = await context.params;
    if (!businessId) {
      return NextResponse.json({ error: 'business id required' }, { status: 400 });
    }

    const body = await req.json().catch(() => ({}));
    const plan = String(body.plan || '')
      .trim()
      .toLowerCase();
    const years = Math.max(1, Math.min(10, Number(body.years) || 1));

    if (!ALLOWED_PLANS.has(plan)) {
      return NextResponse.json({ error: 'Invalid plan' }, { status: 400 });
    }

    const { data: biz, error: bizErr } = await supabaseAdmin
      .from('businesses')
      .select('id, plan, stripe_subscription_id')
      .eq('id', businessId)
      .maybeSingle();

    if (bizErr || !biz) {
      return NextResponse.json({ error: 'Business not found' }, { status: 404 });
    }

    const previousPlan = String(biz.plan || '').toLowerCase();
    const leavingPremium =
      previousPlan === 'premium' || !!biz.stripe_subscription_id;

    if (plan === 'free') {
      const { error } = await downgradeBusinessToFree(supabaseAdmin, businessId, {
        stripe,
        cancelStripe: true,
      });
      if (error) {
        return NextResponse.json({ error }, { status: 500 });
      }
      return NextResponse.json({
        ok: true,
        plan: 'free',
        stripeCanceled: leavingPremium,
      });
    }

    // Leaving Premium for starter/growth/premium: cancel Stripe so they are not
    // double-billed and can check out again if needed.
    if (leavingPremium && plan !== 'premium') {
      const cancelErr = await cancelStripeSubscriptionQuietly(
        stripe,
        biz.stripe_subscription_id
      );
      if (cancelErr.error) {
        return NextResponse.json({ error: cancelErr.error }, { status: 500 });
      }
    }

    // Admin grant of Premium (or re-apply): cancel old Stripe sub so a stale ID
    // does not block a future self-serve upgrade if admin later downgrades.
    if (plan === 'premium' && biz.stripe_subscription_id) {
      await cancelStripeSubscriptionQuietly(stripe, biz.stripe_subscription_id);
    }

    const { error: rpcErr } = await supabaseAdmin.rpc('apply_business_plan', {
      p_business_id: businessId,
      p_plan: plan,
      p_years: years,
    });
    if (rpcErr) {
      return NextResponse.json(
        { error: rpcErr.message || 'Failed to apply plan' },
        { status: 500 }
      );
    }

    const nowIso = new Date().toISOString();
    if (plan !== 'premium') {
      const cleared = await clearBusinessStripeBillingState(supabaseAdmin, businessId, {
        plan,
        plan_selected_at: nowIso,
        trial_end: null,
      });
      if (cleared.error) {
        return NextResponse.json({ error: cleared.error }, { status: 500 });
      }
    } else {
      // Admin-granted Premium: no Stripe sub; clear cancel/fail flags; keep trial_start.
      const expires = new Date();
      expires.setFullYear(expires.getFullYear() + years);
      await clearBusinessStripeBillingState(supabaseAdmin, businessId, {
        plan: 'premium',
        plan_selected_at: nowIso,
        trial_end: null,
        plan_expires_at: expires.toISOString(),
      });
    }

    return NextResponse.json({
      ok: true,
      plan,
      years,
      stripeCanceled: leavingPremium && plan !== 'premium',
    });
  } catch (err) {
    console.error('[admin apply plan]', err);
    const message = err instanceof Error ? err.message : 'Server error';
    return NextResponse.json({ error: String(message) }, { status: 500 });
  }
}
