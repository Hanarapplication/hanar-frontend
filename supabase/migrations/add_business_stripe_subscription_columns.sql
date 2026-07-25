-- Stripe IDs for Premium subscription + 30-day free trial cancel/auto-charge
ALTER TABLE public.businesses
  ADD COLUMN IF NOT EXISTS stripe_customer_id text,
  ADD COLUMN IF NOT EXISTS stripe_subscription_id text;

CREATE INDEX IF NOT EXISTS businesses_stripe_subscription_id_idx
  ON public.businesses (stripe_subscription_id)
  WHERE stripe_subscription_id IS NOT NULL;

COMMENT ON COLUMN public.businesses.stripe_customer_id IS
  'Stripe Customer id for business plan subscriptions';
COMMENT ON COLUMN public.businesses.stripe_subscription_id IS
  'Active Stripe Subscription id for Premium (trial or paid)';
