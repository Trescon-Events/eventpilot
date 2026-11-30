-- Session video job reliability (2026-11-30): after a deploy or crash a job is picked up again within minutes (heartbeat), never twice at once,
-- and the log is appended in one statement (parallel parts no longer lose lines).
--  * heartbeat_at: the worker touches it every minute while the job runs; a running job with no heartbeat for 5 minutes is requeued.
--  * requeues: how often a job was put back after its worker vanished (does not use up a real attempt; capped so a crashing job stops).
--  * one QUEUED job per video and kind (a new request while one is RUNNING still queues; the worker waits for the running one).
--  * video_job_log(): atomic append, keeps the last 200 lines.
alter table video_jobs add column if not exists heartbeat_at timestamptz;
alter table video_jobs add column if not exists requeues integer not null default 0;

with d as (
  select id, row_number() over (partition by session_video_id, kind order by created_at desc) as rn
  from video_jobs where status = 'queued'
)
update video_jobs set status = 'failed', error = 'Duplicate queued request removed (a newer one is queued).', finished_at = now()
where id in (select id from d where rn > 1);

create unique index if not exists uq_video_jobs_one_queued on video_jobs (session_video_id, kind) where status = 'queued';

create or replace function video_job_log(p_job uuid, p_line text) returns void language sql as $$
  update video_jobs
  set log = (
    select coalesce(jsonb_agg(e order by i), '[]'::jsonb)
    from jsonb_array_elements(coalesce(log, '[]'::jsonb) || jsonb_build_array(jsonb_build_object(
      'at', to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'), 'line', p_line))) with ordinality as t(e, i)
    where i > jsonb_array_length(coalesce(log, '[]'::jsonb)) + 1 - 200
  )
  where id = p_job;
$$;
revoke all on function video_job_log(uuid, text) from public, anon, authenticated;
grant execute on function video_job_log(uuid, text) to service_role;
