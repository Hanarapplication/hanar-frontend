-- One Premium free trial per owner account (survives business cancel/delete)
ALTER TABLE public.registeredaccounts
  ADD COLUMN IF NOT EXISTS premium_trial_used_at timestamptz DEFAULT NULL;

COMMENT ON COLUMN public.registeredaccounts.premium_trial_used_at IS
  'Set when this account first receives a Premium free trial; never cleared so they cannot re-trial on another business';

-- Backfill from existing business trials
UPDATE public.registeredaccounts ra
SET premium_trial_used_at = b.first_trial
FROM (
  SELECT owner_id, MIN(trial_start) AS first_trial
  FROM public.businesses
  WHERE trial_start IS NOT NULL
    AND owner_id IS NOT NULL
  GROUP BY owner_id
) b
WHERE ra.user_id = b.owner_id
  AND ra.premium_trial_used_at IS NULL;
