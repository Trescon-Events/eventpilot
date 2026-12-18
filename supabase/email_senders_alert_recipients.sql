-- Email Senders alerts go to Fouzan only (decided 2026-12-18): urgent emails and the daily digest, email + in-app bell. Idempotent.
-- Change recipients later in Admin > Super Admin > Alerts.
insert into alert_recipients (alert_type, staff_id, email, bell)
select t.k, s.id, true, true
from (values ('email_sender_critical'), ('email_sender_digest')) as t(k)
join staff_members s on s.email = 'fouzan@tresconglobal.com'
where not exists (select 1 from alert_recipients r where r.alert_type = t.k and r.staff_id = s.id);
