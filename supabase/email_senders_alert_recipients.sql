-- Email Senders alerts: urgent emails and the daily digest go to Fouzan only (decided 2026-12-18), email + in-app bell. Change-approval requests go to Fouzan AND Madhu, because either one may propose and the other must approve. Idempotent.
-- Change recipients later in Admin > Super Admin > Alerts.
insert into alert_recipients (alert_type, staff_id, email, bell)
select t.k, s.id, true, true
from (values ('email_sender_critical'), ('email_sender_digest')) as t(k)
join staff_members s on s.email = 'fouzan@tresconglobal.com'
where not exists (select 1 from alert_recipients r where r.alert_type = t.k and r.staff_id = s.id);

insert into alert_recipients (alert_type, staff_id, email, bell)
select 'email_sender_change', s.id, true, true
from staff_members s
where s.email in ('fouzan@tresconglobal.com', 'md@tresconglobal.com')
  and not exists (select 1 from alert_recipients r where r.alert_type = 'email_sender_change' and r.staff_id = s.id);
