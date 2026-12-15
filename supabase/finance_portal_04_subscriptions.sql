-- Finance Portal, step 9 (subscriptions). Safe to run more than once.
-- One automatic renewal request per subscription per renewal date: if the scheduled job ever runs twice at once, the second insert is refused.
CREATE UNIQUE INDEX IF NOT EXISTS fp_requests_one_renewal_per_date
  ON fp_requests (subscription_id, due_date)
  WHERE kind = 'subscription_renewal';
