-- Checks the monthly clean-up in a TEST project with made-up people. Everything is rolled back. Never run it on production.
-- psql "<test project>" -v ON_ERROR_STOP=1 -v staff=<a staff id there> -f scripts/smart-data/cleanup-check.sql
begin;
delete from ld_contacts where source='zzclean'; 
insert into ld_companies (id,name,name_key,domain,source) values (md5('zz1')::uuid,'One','one','one.example.net','zzclean'),(md5('zz2')::uuid,'Two','two','two.example.net','zzclean');
insert into ld_contacts (id,first_name,last_name,full_name,name_key,company_id,linkedin_key,apollo_person_id,job_title,seniority,enriched_at,hubspot_id,extra,source,last_used_at) select md5(k)::uuid, split_part(n,' ',1), split_part(n,' ',2), n, lower(n), md5(co)::uuid, li, ap, t, s, now()-(e||' days')::interval, h, x::jsonb, 'zzclean', now()-(u||' days')::interval from (values
 ('keep1','Merge One','zz1','merge-one',null,'Old title','manager',300,null,'{"a":1,"b":1}',10),
 ('dup1','Merge One','zz2',null,null,'New title','director',20,null,'{"b":2,"c":3}',20),
 ('wait-li','Wait Link','zz1','wait-link',null,'CIO',null,200,null,'{}',200),
 ('wait-ap','Wait Apollo','zz1','wait-ap','zzapollo1','CIO',null,200,null,'{}',200),
 ('wait-em','Wait Email','zz1','wait-em',null,'CIO',null,200,null,'{}',200),
 ('wait-nm','Wait Name','zz1',null,null,'CIO',null,200,null,'{}',200),
 ('seen-hs','Seen Hubspot','zz1','seen-hs',null,'CIO',null,200,'501','{}',200),
 ('sent-hs','Sent Hubspot','zz1','sent-hs',null,'CIO',null,200,'502','{}',200),
 ('sent-new','Sent Newer','zz1','sent-new',null,'CIO',null,200,'503','{}',200),
 ('phone','Phone Only','zz1','phone-only',null,'CIO',null,200,null,'{}',200),
 ('wait-raw','Wait Rawlink','zz1','wait-rawlink',null,'CIO',null,200,null,'{}',200),
 ('wait-enc','Wäit Encoded','zz1','wait-encoded',null,'CIO',null,200,null,'{}',200),
 ('paid','Paid Justnow','zz1','paid-justnow',null,'CIO',null,200,null,'{}',200),
 ('stuck','Stuck Record','zz1','stuck-record',null,'CIO',null,200,null,'{}',200),
 ('gone','Gone Away','zz1','gone-away',null,'CIO',null,200,null,'{}',200)) v(k,n,co,li,ap,t,s,e,h,x,u);
insert into ld_emails (contact_id,email,status,source,checked_at,created_at) select md5(k)::uuid, em, st, 'x', now()-(c||' days')::interval, now()-interval '200 days' from (values
 ('keep1','m@one.example.net','good',60),('dup1','m@one.example.net','invalid',7),('keep1','u@one.example.net','unknown',1),('dup1','u@one.example.net','good',30),('keep1','k@one.example.net','good',5),('dup1','k@one.example.net','unknown',1),('keep1','same@one.example.net','good',7),('keep1','before@one.example.net','good',7),('dup1','same@one.example.net','good',7),
 ('wait-em','waits@one.example.net','invalid',200),('seen-hs','s@one.example.net','good',200),('sent-hs','sh@one.example.net','good',200),('sent-new','sn@one.example.net','good',200),('gone','g@one.example.net','invalid',200)) v(k,em,st,c);
insert into ld_phones (contact_id,phone,source,created_at) values (md5('phone')::uuid,'+100','x',now()-interval '200 days'),(md5('sent-new')::uuid,'+101','x',now()-interval '100 days');
insert into ld_requests (id,name,purpose,brief,requester_id,stage,no_event_reason,created_at) select md5('zzr1')::uuid,'zz open','delegate','{}'::jsonb,:'staff'::uuid,'list_approval','t',now()-interval '200 days' union all select md5('zzr2')::uuid,'zz done','delegate','{}'::jsonb,:'staff'::uuid,'delivered','t',now()-interval '200 days';
insert into ld_request_people (request_id,key,input,status,created_at) values (md5('zzr1')::uuid,'li:wait-link','{}','listed',now()-interval '200 days'),(md5('zzr1')::uuid,'ap:zzapollo1','{"apolloId":"zzapollo1"}','listed',now()-interval '200 days'),(md5('zzr1')::uuid,'em:waits@one.example.net','{"email":"Waits@one.example.net"}','listed',now()-interval '200 days'),(md5('zzr1')::uuid,'nm:wait name|one','{"firstName":"Wait","lastName":"Name"}','listed',now()-interval '200 days');
insert into ld_request_people (request_id,key,input,status,contact_id,sent_at,created_at) values (md5('zzr2')::uuid,'li:sent-hs','{}','ready',md5('sent-hs')::uuid,now()-interval '150 days',now()-interval '200 days'),(md5('zzr2')::uuid,'li:sent-new','{}','ready',md5('sent-new')::uuid,now()-interval '150 days',now()-interval '200 days');
insert into ld_credit_log (provider,operation,call_key,status,credits,response,created_at) values ('apollo','email','apollo:email:li:gone-away','ok',1,'{"x":1}',now()-interval '30 days'),('zerobounce','verify','zerobounce:verify:g@one.example.net','ok',1,'{"x":1}',now()-interval '200 days'),('apollo','email','apollo:email:li:someone-else-zz','ok',1,'{"x":1}',now()-interval '200 days');
update ld_contacts set name_key='wait encoded' where id=md5('wait-enc')::uuid;
insert into ld_request_people (request_id,key,input,status,created_at) values (md5('zzr1')::uuid,'raw:sales-nav-zz','{"firstName":"Wait","lastName":"Rawlink"}','listed',now()-interval '200 days'),(md5('zzr1')::uuid,'li:ACwAAzz','{"firstName":"Wäit","lastName":"Encoded"}','listed',now()-interval '200 days');
create function zz_stuck() returns trigger language plpgsql as $$ begin if old.id = md5('stuck')::uuid then raise foreign_key_violation; end if; return old; end $$;
create trigger zz_stuck before delete on ld_contacts for each row execute function zz_stuck();
set local role service_role;
select ld_propose_cleanup('2098-01') is not null made;
create temp view it as select i.*, c.full_name from ld_cleanup_items i join ld_contacts c on c.id=i.contact_id where c.source='zzclean' and i.cleanup_id=(select id from ld_cleanups where month='2098-01');
\echo -- expected: Merge One ticked, Gone, Paid and Stuck ticked, Phone unticked, Sent Hubspot ticked. NOT listed: the six Wait, Seen Hubspot, Sent Newer
select full_name, kind, tick, unsure, why from it order by 1;
create temp table m as select ld_cleanup_mark((select id from ld_cleanups where month='2098-01')) a;
\echo -- expected: tick all leaves the phone number alone (f), ticking it by hand counts it (1)
select ld_tick_cleanup((select id from ld_cleanups where month='2098-01'), 'incomplete', null, true), (select tick from it where full_name='Phone Only');
select ld_tick_cleanup((select id from ld_cleanups where month='2098-01'), null, array(select id from it where full_name='Phone Only'), true);
select phones from ld_cleanup_counts((select id from ld_cleanups where month='2098-01')) where kind='incomplete';
select ld_tick_cleanup((select id from ld_cleanups where month='2098-01'), null, array(select id from it where full_name='Phone Only'), false);
\echo -- swapping one tick for another must refuse the old approval
select ld_tick_cleanup((select id from ld_cleanups where month='2098-01'), null, array(select id from it where full_name='Gone Away'), false), ld_tick_cleanup((select id from ld_cleanups where month='2098-01'), null, array(select id from it where full_name='Phone Only'), true);
select ld_approve_cleanup((select id from ld_cleanups where month='2098-01'), :'staff', (select a from m)) is null as refused;
select ld_tick_cleanup((select id from ld_cleanups where month='2098-01'), null, array(select id from it where full_name='Gone Away'), true), ld_tick_cleanup((select id from ld_cleanups where month='2098-01'), null, array(select id from it where full_name='Phone Only'), false);
\echo -- a new request between approval and the run
select ld_approve_cleanup((select id from ld_cleanups where month='2098-01'), :'staff', (select a from m)) > 0 as approved;
insert into ld_request_people (request_id,key,input,status) values (md5('zzr1')::uuid,'li:sent-hs','{}','listed');
\echo -- and a lookup being paid for right now: Paid Justnow must stay
insert into ld_credit_log (provider,operation,call_key,status,credits,contact_id,created_at) values ('apollo','email','apollo:email:li:paid-justnow','pending',1,md5('paid')::uuid,clock_timestamp()+interval '1 second');
\echo -- one record that cannot be removed (Stuck) is left alone, the others go on; the result for Stuck is "skipped"
select count(*) from (select ld_run_cleanup((select id from ld_cleanups where month='2098-01'), 100000)) x;
\echo -- expected: Merge One has the new title at two.example.net; only "before" is former, because the others are on the record with the newer job too
select full_name, job_title, seniority, (select domain from ld_companies where id=company_id) co, extra, linkedin_key, now()::date-enriched_at::date as age, (select string_agg(split_part(email,'@',1)||' '||status||case when former then ' former' else '' end,', ' order by email) from ld_emails where contact_id=c.id) em from ld_contacts c where source='zzclean' order by 1;
select full_name, result from it where full_name in ('Stuck Record', 'Paid Justnow') order by 1;
select call_key, response is null cleared from ld_credit_log where call_key in ('apollo:email:li:gone-away','zerobounce:verify:g@one.example.net','apollo:email:li:someone-else-zz') order by 1;
\echo -- expiry
select ld_propose_cleanup('2098-02') is not null made2; select ld_propose_cleanup('2098-03') is not null made3; select month, status, (select count(*) from ld_cleanup_items where cleanup_id=c.id) items from ld_cleanups c order by month;
rollback;
