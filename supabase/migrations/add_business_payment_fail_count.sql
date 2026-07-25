-- Count failed Premium subscription charge attempts (max 3 before Free downgrade)
ALTER TABLE public.businesses
  ADD COLUMN IF NOT EXISTS payment_fail_count integer NOT NULL DEFAULT 0;

COMMENT ON COLUMN public.businesses.payment_fail_count IS
  'Failed Premium invoice attempts; reset on successful payment; downgrade to Free at 3';
