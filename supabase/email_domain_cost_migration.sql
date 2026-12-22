-- Email Senders: what a domain costs to renew (entered by hand), shown in the monthly renewal review. Safe to re-run.
alter table email_domains add column if not exists renewal_cost numeric(12,2);
alter table email_domains add column if not exists renewal_currency text;
