-- Signals phase 2 (2026-12-27): every needs-human signal also becomes a Task Manager task for its one owner.
alter table signal_items add column if not exists task_id uuid;
insert into task_manager_task_types (label, sort_order, active)
select 'Signals', coalesce((select max(sort_order) from task_manager_task_types), 0) + 1, true
where not exists (select 1 from task_manager_task_types where label = 'Signals');
