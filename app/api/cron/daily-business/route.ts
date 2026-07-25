import { NextResponse } from "next/server";
import Stripe from "stripe";
import { createClient } from "@supabase/supabase-js";
import { expireAllEndedPremiumTrials, expireCanceledPremiumPlans } from "@/lib/businessPlanStripe";
import { retryFailedPremiumPayments } from "@/lib/businessPlanPaymentRetries";

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const key = searchParams.get("key");
  const secret = process.env.CRON_SECRET;

  if (!key || !secret || key !== secret) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const stripeSecret = process.env.STRIPE_SECRET_KEY;

  if (!supabaseUrl || !serviceRoleKey) {
    return NextResponse.json({ error: "Server configuration error" }, { status: 500 });
  }

  const supabase = createClient(supabaseUrl, serviceRoleKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });

  const trialExpiry = await expireAllEndedPremiumTrials(supabase);
  const canceledExpiry = await expireCanceledPremiumPlans(supabase);

  let paymentRetries: { attempted: number; paid: number; errors: string[] } = {
    attempted: 0,
    paid: 0,
    errors: [],
  };
  if (stripeSecret) {
    const stripe = new Stripe(stripeSecret);
    paymentRetries = await retryFailedPremiumPayments(supabase, stripe);
  }

  const { error } = await supabase.rpc("daily_business_maintenance");

  if (error) {
    return NextResponse.json(
      {
        error: "Cron job failed",
        trialsExpired: trialExpiry.expired,
        trialErrors: trialExpiry.errors,
        canceledExpired: canceledExpiry.expired,
        canceledErrors: canceledExpiry.errors,
        paymentRetries,
      },
      { status: 500 }
    );
  }

  return NextResponse.json({
    ok: true,
    trialsExpired: trialExpiry.expired,
    trialErrors: trialExpiry.errors,
    canceledExpired: canceledExpiry.expired,
    canceledErrors: canceledExpiry.errors,
    paymentRetries,
  });
}
