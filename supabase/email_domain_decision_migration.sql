-- Email Senders: an admin can decide a domain directly ('stop' = we are letting it go, 'keep' = always renew), so it never goes to the monthly review. Safe to re-run.
alter table email_domains add column if not exists admin_decision text;
alter table email_domains add column if not exists admin_decision_note text;
alter table email_domains add column if not exists admin_decision_by uuid;
alter table email_domains add column if not exists admin_decision_at timestamptz;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'email_domains_admin_decision_check') then
    alter table email_domains add constraint email_domains_admin_decision_check check (admin_decision is null or admin_decision in ('stop','keep'));
  end if;
end $$;
