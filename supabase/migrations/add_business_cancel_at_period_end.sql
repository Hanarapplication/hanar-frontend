-- Scheduled cancel for paid Premium (keep access until period end; no refund)
ALTER TABLE public.businesses
  ADD COLUMN IF NOT EXISTS cancel_at_period_end boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN public.businesses.cancel_at_period_end IS
  'True when Premium cancel is scheduled; access continues until plan_expires_at; no refund';
