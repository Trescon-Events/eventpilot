-- Email Senders: every domain the company owns is tracked for renewals ('portfolio'); only 'sending' ones get DNS/mailbox checks. Safe to re-run.
alter table email_domains add column if not exists tracking text not null default 'sending';
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'email_domains_tracking_check') then
    alter table email_domains add constraint email_domains_tracking_check check (tracking in ('sending','portfolio'));
  end if;
end $$;
