-- Track failed Premium subscription charges for dashboard messaging
ALTER TABLE public.businesses
  ADD COLUMN IF NOT EXISTS payment_failed_at timestamptz;

COMMENT ON COLUMN public.businesses.payment_failed_at IS
  'Set when Stripe invoice.payment_failed fires for the business Premium subscription; cleared on successful payment or downgrade';
