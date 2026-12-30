-- Smart Data phase 2A, release A (docs/build_suggestions/smart-data-phase-2a.md, section 4): credits left with every paid tool.
-- Three new tables and one function. Nothing existing is changed. Server (service role) access only. Safe to run twice.

-- What people decide about a tool: who tops it up, when it renews, when to warn. The tools themselves are listed in app/lib/credits/tools.ts.
create table if not exists tool_accounts (
  tool            text primary key,
  owner_id        uuid references staff_members(id) on delete set null,   -- tops it up
  backup_id       uuid references staff_members(id) on delete set null,
  renews_on       date,                                                   -- the contract or the credits end
  low_days        int not null default 14 check (low_days between 0 and 365),
  urgent_days     int not null default 3 check (urgent_days between 0 and 365),
  low_left        numeric check (low_left >= 0),                          -- also "low" at or below this many left
  low_used_pct    int check (low_used_pct between 1 and 100),             -- also "low" at this % used
  urgent_used_pct int check (urgent_used_pct between 1 and 100),
  last_ok_at      timestamptz,                                            -- last time the tool told us its balance
  last_error      text,                                                   -- our own words, never the provider's reply
  alerts          jsonb not null default '{}',                            -- which warnings have been sent, so each goes out once
  alerts_version  int not null default 0,
  updated_by      uuid references staff_members(id) on delete set null,
  updated_at      timestamptz not null default now(),
  created_at      timestamptz not null default now()
);

-- One reading per tool per day (India day); a later reading on the same day replaces it.
create table if not exists tool_balances (
  tool        text not null references tool_accounts(tool) on delete cascade,
  day         date not null,
  amount      numeric not null check (amount >= 0),   -- credits left, or money spent for a tool that has no balance
  total       numeric,
  cycle_start timestamptz,
  cycle_end   timestamptz,
  by_hand     boolean not null default false,
  entered_by  uuid references staff_members(id) on delete set null,
  read_at     timestamptz not null default now(),
  primary key (tool, day)
);

-- How often each part of EventPilot called a shared tool.
create table if not exists tool_calls (
  tool    text not null,
  module  text not null,
  day     date not null,
  calls   int not null default 0,
  credits numeric not null default 0,
  primary key (tool, module, day)
);

create or replace function tool_count(p_tool text, p_module text, p_credits numeric) returns void language sql as $$
  insert into tool_calls (tool, module, day, calls, credits) values (p_tool, p_module, (now() at time zone 'Asia/Kolkata')::date, 1, p_credits)
  on conflict (tool, module, day) do update set calls = tool_calls.calls + 1, credits = tool_calls.credits + excluded.credits;
$$;
create or replace function tool_calls_since(p_day date) returns table (tool text, module text, calls bigint, credits numeric) language sql stable as $$
  select tool, module, sum(calls), sum(credits) from tool_calls where day >= p_day group by 1, 2 order by 1, 4 desc;
$$;

-- The Apollo and Lusha warning levels move here from Smart Data's settings, with whatever was chosen there. Lusha's cycle ends on 8 February 2027.
insert into tool_accounts (tool, low_used_pct, urgent_used_pct) values ('apollo',
  coalesce((select (value #>> '{}')::int from ld_settings where key = 'apolloAlertFirst' and (value #>> '{}')::int > 0), 70),
  coalesce((select (value #>> '{}')::int from ld_settings where key = 'apolloAlertSecond' and (value #>> '{}')::int > 0), 90)) on conflict (tool) do nothing;
insert into tool_accounts (tool, low_left, renews_on) values ('lusha',
  coalesce((select (value #>> '{}')::numeric from ld_settings where key = 'lushaAlertLeft'), 5000), '2027-02-08') on conflict (tool) do nothing;

-- ZeroBounce checks every email alone until MillionVerifier is set up, so it also warns at a fixed number. Changeable on the page.
insert into tool_accounts (tool, low_left) values ('zerobounce', 5000) on conflict (tool) do nothing;

do $$
declare t text;
begin
  foreach t in array array['tool_accounts', 'tool_balances', 'tool_calls'] loop
    execute format('alter table %I enable row level security', t);
    execute format('revoke all on table %I from anon, authenticated', t);
    execute format('grant all on table %I to service_role', t);
  end loop;
  foreach t in array array['tool_count(text, text, numeric)', 'tool_calls_since(date)'] loop
    execute format('revoke all on function %s from public, anon, authenticated', t);
    execute format('grant execute on function %s to service_role', t);
  end loop;
end $$;
