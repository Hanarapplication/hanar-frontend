import { NextResponse } from 'next/server';
import Stripe from 'stripe';
import { createClient } from '@supabase/supabase-js';
import { sendStripeCheckoutReceiptEmailSafe } from '@/lib/email/stripeCheckoutReceipt';
import { notifyBannerPromotionPaymentReceived } from '@/lib/email/bannerPromotionEmails';
import { downgradeBusinessToFree } from '@/lib/businessPlanStripe';
import {
  clearPaymentFailureState,
  recordPremiumPaymentFailure,
} from '@/lib/businessPlanPaymentRetries';
import {
  notifyPremiumPaymentFailed,
  notifyPremiumPaymentSucceeded,
} from '@/lib/notifyBusinessPremiumBilling';

const stripeSecret = process.env.STRIPE_SECRET_KEY;
const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET;
const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY!;

const stripe = stripeSecret ? new Stripe(stripeSecret) : null;
const supabaseAdmin = createClient(supabaseUrl, supabaseServiceKey, { auth: { persistSession: false } });

const PACK_DAYS = 40;

function metaRecord(meta: Stripe.Metadata | null): Record<string, string | undefined> {
  const out: Record<string, string | undefined> = {};
  if (!meta) return out;
  for (const [k, v] of Object.entries(meta)) {
    out[k] = v == null ? undefined : String(v);
  }
  return out;
}

function stripeId(
  value: string | Stripe.Customer | Stripe.Subscription | Stripe.DeletedCustomer | null | undefined
): string | null {
  if (!value) return null;
  if (typeof value === 'string') return value;
  return value.id ?? null;
}

function subscriptionIdFromInvoice(invoice: Stripe.Invoice): string | null {
  const details = invoice.parent?.subscription_details;
  if (details?.subscription) return stripeId(details.subscription);
  return null;
}

function periodEndFromSubscription(sub: Stripe.Subscription): string | null {
  const end = sub.items?.data?.[0]?.current_period_end;
  if (!end) return null;
  return new Date(end * 1000).toISOString();
}

export async function POST(req: Request) {
  if (!stripeSecret || !webhookSecret || !stripe) {
    return NextResponse.json({ error: 'Webhook not configured' }, { status: 500 });
  }
  const body = await req.text();
  const sig = req.headers.get('stripe-signature');
  if (!sig) return NextResponse.json({ error: 'Missing signature' }, { status: 400 });

  let event: Stripe.Event;
  try {
    event = stripe.webhooks.constructEvent(body, sig, webhookSecret);
  } catch (err) {
    console.error('[stripe-webhook] Signature verification failed:', err);
    return NextResponse.json({ error: 'Invalid signature' }, { status: 400 });
  }

  try {
    if (event.type === 'checkout.session.completed') {
      const session = event.data.object as Stripe.Checkout.Session;
      const meta = metaRecord(session.metadata);
      const type = meta.type;

      /** When set, send a deduped receipt after DB work (non-blocking for overall handler). */
      let receiptType: string | null = null;

      if (type === 'business_plan') {
        const businessId = meta.business_id as string;
        const plan = meta.plan as string;
        if (!businessId || !plan) {
          console.error('[stripe-webhook] Missing business_id or plan');
          return NextResponse.json({ received: true });
        }

        const { error: rpcErr } = await supabaseAdmin.rpc('apply_business_plan', {
          p_business_id: businessId,
          p_plan: plan,
          p_years: 1,
        });
        if (rpcErr) {
          console.error('[stripe-webhook] apply_business_plan failed:', rpcErr);
          return NextResponse.json({ received: true });
        }

        const nowIso = new Date().toISOString();
        const subscriptionId = stripeId(session.subscription);
        const customerId = stripeId(session.customer);

        let trialEnd: string | null = null;
        let planExpiresAt: string | null = null;

        if (subscriptionId) {
          try {
            const sub = await stripe.subscriptions.retrieve(subscriptionId);
            if (sub.trial_end) {
              // Keep approval-started trial; sync end from Stripe (card added mid-trial)
              trialEnd = new Date(sub.trial_end * 1000).toISOString();
              planExpiresAt = trialEnd;
            } else {
              planExpiresAt = periodEndFromSubscription(sub);
            }
          } catch (subErr) {
            console.error('[stripe-webhook] Failed to retrieve subscription:', subErr);
          }
        }

        await supabaseAdmin
          .from('businesses')
          .update({
            plan,
            plan_selected_at: nowIso,
            stripe_customer_id: customerId,
            stripe_subscription_id: subscriptionId,
            ...(trialEnd
              ? { trial_end: trialEnd, plan_expires_at: planExpiresAt }
              : planExpiresAt
                ? { trial_end: null, plan_expires_at: planExpiresAt }
                : {}),
          })
          .eq('id', businessId);

        receiptType = 'business_plan';
      } else if (type === 'casual_pack') {
        const userId = meta.user_id as string;
        if (!userId) {
          console.error('[stripe-webhook] Missing user_id for casual_pack');
          return NextResponse.json({ received: true });
        }

        const { data: existing } = await supabaseAdmin
          .from('individual_listing_packs')
          .select('pack_expires_at')
          .eq('user_id', userId)
          .maybeSingle();

        const now = new Date();
        const baseExpiry =
          existing?.pack_expires_at && new Date(existing.pack_expires_at) > now
            ? new Date(existing.pack_expires_at)
            : now;
        const newExpires = new Date(baseExpiry);
        newExpires.setDate(newExpires.getDate() + PACK_DAYS);

        await supabaseAdmin.from('individual_listing_packs').upsert(
          {
            user_id: userId,
            pack_expires_at: newExpires.toISOString(),
            updated_at: now.toISOString(),
          },
          { onConflict: 'user_id' }
        );

        receiptType = 'casual_pack';
      } else if (type === 'promotion') {
        const requestId = (meta.promotion_request_id ?? meta.promotionRequestId) as string | undefined;
        let promotionRecorded = false;
        if (requestId) {
          const { data: updated, error: upErr } = await supabaseAdmin
            .from('business_promotion_requests')
            .update({ status: 'pending_review', updated_at: new Date().toISOString() })
            .eq('id', requestId)
            .eq('status', 'pending_payment')
            .select('id');
          if (upErr) {
            console.error('[stripe-webhook] business promotion status update failed:', upErr);
          } else {
            const rows = updated?.length ?? 0;
            console.log(
              '[stripe-webhook] promotion updated to pending_review:',
              requestId,
              'rows:',
              rows
            );
            if (rows > 0) promotionRecorded = true;
            else
              console.warn(
                '[stripe-webhook] promotion update matched 0 rows (wrong id or not pending_payment):',
                requestId
              );
            if (rows > 0 && requestId) {
              void notifyBannerPromotionPaymentReceived(supabaseAdmin, {
                source: 'business',
                requestId,
                sessionAmountCents: session.amount_total ?? null,
              }).catch(() => {
                console.warn('[stripe-webhook] banner payment-received email failed');
              });
            }
          }
        } else {
          console.warn(
            '[stripe-webhook] promotion event but no promotion_request_id in metadata:',
            JSON.stringify(meta)
          );
        }
        if (promotionRecorded) {
          receiptType = 'promotion';
        }
      } else if (type === 'org_promotion') {
        const requestId = (meta.org_promotion_request_id ?? meta.orgPromotionRequestId) as string | undefined;
        let orgPromotionRecorded = false;
        if (requestId) {
          const { data: updated, error: upErr } = await supabaseAdmin
            .from('organization_promotion_requests')
            .update({ status: 'pending_review', updated_at: new Date().toISOString() })
            .eq('id', requestId)
            .eq('status', 'pending_payment')
            .select('id');
          if (upErr) {
            console.error('[stripe-webhook] organization promotion status update failed:', upErr);
          } else {
            const rows = updated?.length ?? 0;
            console.log(
              '[stripe-webhook] org promotion updated to pending_review:',
              requestId,
              'rows:',
              rows
            );
            if (rows > 0) orgPromotionRecorded = true;
            else
              console.warn(
                '[stripe-webhook] org promotion update matched 0 rows (wrong id or not pending_payment):',
                requestId
              );
            if (rows > 0 && requestId) {
              void notifyBannerPromotionPaymentReceived(supabaseAdmin, {
                source: 'organization',
                requestId,
                sessionAmountCents: session.amount_total ?? null,
              }).catch(() => {
                console.warn('[stripe-webhook] org banner payment-received email failed');
              });
            }
          }
        } else {
          console.warn(
            '[stripe-webhook] org_promotion event but no org_promotion_request_id in metadata:',
            JSON.stringify(meta)
          );
        }
        if (orgPromotionRecorded) {
          receiptType = 'org_promotion';
        }
      }

      if (receiptType) {
        try {
          await sendStripeCheckoutReceiptEmailSafe({
            supabase: supabaseAdmin,
            stripeEventId: event.id,
            session,
            checkoutType: receiptType,
            meta,
          });
        } catch {
          console.warn('[stripe-receipt] helper failed after checkout');
        }
      }
    }

    // After 30-day trial (or yearly renewals): mark paid period and clear active trial / payment-failed flags
    if (event.type === 'invoice.paid') {
      const invoice = event.data.object as Stripe.Invoice;
      const subscriptionId = subscriptionIdFromInvoice(invoice);
      if (subscriptionId && invoice.amount_paid > 0) {
        const { data: biz } = await supabaseAdmin
          .from('businesses')
          .select('id, payment_failed_at, payment_fail_count')
          .eq('stripe_subscription_id', subscriptionId)
          .maybeSingle();

        if (biz?.id) {
          try {
            const hadFailure =
              !!biz.payment_failed_at ||
              (typeof biz.payment_fail_count === 'number' && biz.payment_fail_count > 0);
            const sub = await stripe.subscriptions.retrieve(subscriptionId);
            const planExpiresAt = periodEndFromSubscription(sub);
            await clearPaymentFailureState(supabaseAdmin, biz.id, {
              trial_end: null,
              cancel_at_period_end: !!sub.cancel_at_period_end,
              ...(planExpiresAt ? { plan_expires_at: planExpiresAt } : {}),
            });
            // Notify on renew/resubscribe/recovery. Skip first checkout create (receipt already sent).
            const reason = invoice.billing_reason;
            const isRenew =
              reason === 'subscription_cycle' ||
              reason === 'subscription_update' ||
              reason === 'subscription_threshold';
            if (hadFailure || isRenew) {
              await notifyPremiumPaymentSucceeded(supabaseAdmin, {
                businessId: biz.id,
                recovered: hadFailure,
                planExpiresAt,
              });
            }
          } catch (err) {
            console.error('[stripe-webhook] invoice.paid business update failed:', err);
          }
        }
      }
    }

    // Yearly renew / trial conversion charge failed — count toward 3 attempts, then Free
    if (event.type === 'invoice.payment_failed') {
      const invoice = event.data.object as Stripe.Invoice;
      const subscriptionId = subscriptionIdFromInvoice(invoice);
      if (subscriptionId) {
        const { data: biz } = await supabaseAdmin
          .from('businesses')
          .select('id, stripe_subscription_id')
          .eq('stripe_subscription_id', subscriptionId)
          .maybeSingle();
        if (biz?.id) {
          const result = await recordPremiumPaymentFailure(
            supabaseAdmin,
            stripe,
            biz.id,
            biz.stripe_subscription_id
          );
          if (result.error) {
            console.error('[stripe-webhook] payment failure handling failed:', result.error);
          } else {
            if (result.downgraded) {
              console.log(
                '[stripe-webhook] downgraded to free after',
                result.failCount,
                'failed payments:',
                biz.id
              );
            }
            await notifyPremiumPaymentFailed(supabaseAdmin, {
              businessId: biz.id,
              failCount: result.failCount,
              downgraded: result.downgraded,
            });
          }
        }
      }
    }

    // Sync cancel-at-period-end from Stripe (dashboard or API)
    if (event.type === 'customer.subscription.updated') {
      const sub = event.data.object as Stripe.Subscription;
      const { data: biz } = await supabaseAdmin
        .from('businesses')
        .select('id')
        .eq('stripe_subscription_id', sub.id)
        .maybeSingle();
      if (biz?.id) {
        const planExpiresAt = periodEndFromSubscription(sub);
        await supabaseAdmin
          .from('businesses')
          .update({
            cancel_at_period_end: !!sub.cancel_at_period_end,
            ...(planExpiresAt ? { plan_expires_at: planExpiresAt } : {}),
          })
          .eq('id', biz.id);
      }
    }

    // Trial cancel or subscription ended — downgrade to free (idempotent)
    if (event.type === 'customer.subscription.deleted') {
      const sub = event.data.object as Stripe.Subscription;
      const meta = metaRecord(sub.metadata);
      let businessId = meta.business_id ?? null;

      if (!businessId) {
        const { data: biz } = await supabaseAdmin
          .from('businesses')
          .select('id')
          .eq('stripe_subscription_id', sub.id)
          .maybeSingle();
        businessId = biz?.id ?? null;
      }

      if (businessId) {
        const { error } = await downgradeBusinessToFree(supabaseAdmin, businessId);
        if (error) {
          console.error('[stripe-webhook] subscription.deleted downgrade failed:', error);
        }
      }
    }

    return NextResponse.json({ received: true });
  } catch (err) {
    console.error('[stripe-webhook]', err);
    return NextResponse.json({ error: 'Webhook handler failed' }, { status: 500 });
  }
}
