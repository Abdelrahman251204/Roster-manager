-- Roster Manager Supabase schema v1 (adapted from worker/schema.sql D1 draft, PRD §5-§6).
-- Architecture: the Cloudflare Worker API is the only client of this database.
-- It re-validates every intake/build/import rule server-side; browsers never
-- talk to Supabase directly and no Supabase key ships in the frontend or repo.
-- RLS is enabled on every table. Policies grant the anon/authenticated roles
-- full access because the Worker (holding the key as a secret binding) is the
-- gatekeeper that enforces room isolation, roles and rules. If the key is
-- ever exposed it must be rotated immediately.
-- NOTE 2026-12-16: live data currently runs on Cloudflare D1 (same schema)
-- because the Supabase MCP grant lacks the secrets:read scope, so the Worker
-- cannot obtain a publishable key yet. This schema is applied and ready;
-- switching is a binding change once the key is available via secure entry.

create table if not exists public.accounts (
  id text primary key,
  name text not null,
  email text unique not null,
  password_hash text not null,
  salt text not null,
  role text not null default 'admin' check (role in ('owner','admin')),
  created_at timestamptz not null default now()
);
create table if not exists public.sessions (
  token text primary key,
  account_id text not null references public.accounts(id) on delete cascade,
  created_at timestamptz not null default now()
);
create table if not exists public.rooms (
  id text primary key,
  name text not null,
  owner_id text not null references public.accounts(id),
  share_token text unique not null,
  share_state text not null default 'open' check (share_state in ('open','closed')),
  config_json jsonb not null,
  status text not null default 'open' check (status in ('open','closed','archived')),
  created_at timestamptz not null default now()
);
create table if not exists public.room_admins (
  room_id text not null references public.rooms(id) on delete cascade,
  account_id text not null references public.accounts(id) on delete cascade,
  primary key (room_id, account_id)
);
create table if not exists public.room_viewers (
  room_id text not null references public.rooms(id) on delete cascade,
  account_id text not null references public.accounts(id) on delete cascade,
  primary key (room_id, account_id)
);
create table if not exists public.projects (
  id text primary key,
  room_id text not null references public.rooms(id) on delete cascade,
  name text not null,
  month text not null,
  config_snapshot_json jsonb not null,
  status text not null default 'draft' check (status in ('draft','intake_open','intake_closed','published')),
  intake_opens_at timestamptz,
  intake_closes_at timestamptz,
  roster_version integer not null default 0,
  first_day_lock_json jsonb,
  created_at timestamptz not null default now(),
  unique (room_id, month)
);
create table if not exists public.people (
  id text primary key,
  room_id text not null references public.rooms(id) on delete cascade,
  code text not null,
  full_name text not null,
  phone text,
  protected boolean not null default false,
  mirror_of text references public.people(id),
  mirror_tolerance integer not null default 2,
  excluded boolean not null default false,
  created_at timestamptz not null default now(),
  unique (room_id, code)
);
create table if not exists public.submissions (
  id text primary key,
  room_id text not null references public.rooms(id) on delete cascade,
  project_id text not null references public.projects(id) on delete cascade,
  person_id text not null references public.people(id) on delete cascade,
  edit_code_hash text not null,
  submitted_at timestamptz not null,
  updated_at timestamptz not null,
  unique (project_id, person_id)
);
create table if not exists public.preferences (
  project_id text not null references public.projects(id) on delete cascade,
  person_id text not null references public.people(id) on delete cascade,
  day integer not null check (day between 1 and 31),
  shift text check (shift in ('L','N','M')),
  unavailable boolean not null default false,
  note text,
  updated_at timestamptz not null default now(),
  primary key (project_id, person_id, day)
);
create table if not exists public.assignments (
  project_id text not null references public.projects(id) on delete cascade,
  person_id text not null references public.people(id) on delete cascade,
  day integer not null check (day between 1 and 31),
  shift text not null check (shift in ('L','N','M')),
  department text,
  source text not null check (source in ('preference','build','manual','import')),
  version integer not null,
  primary key (project_id, person_id, day)
);
create table if not exists public.add_me_requests (
  id text primary key,
  room_id text not null references public.rooms(id) on delete cascade,
  typed_name text not null,
  phone text,
  status text not null default 'pending' check (status in ('pending','approved','rejected')),
  created_at timestamptz not null default now()
);
create table if not exists public.exceptions (
  id text primary key,
  project_id text not null references public.projects(id) on delete cascade,
  rule_code text not null,
  person_id text,
  day integer,
  reason text not null,
  actor_id text not null,
  created_at timestamptz not null default now()
);
create table if not exists public.approvals (
  id text primary key,
  room_id text not null references public.rooms(id) on delete cascade,
  project_id text references public.projects(id) on delete cascade,
  kind text not null check (kind in ('rule_change','publish')),
  payload_json jsonb not null,
  requested_by text not null,
  status text not null default 'pending' check (status in ('pending','approved','rejected')),
  decided_by text,
  created_at timestamptz not null default now(),
  decided_at timestamptz
);
create table if not exists public.export_jobs (
  id text primary key,
  project_id text not null references public.projects(id) on delete cascade,
  kind text not null check (kind in ('xlsx','pdf','messages','import')),
  version integer not null,
  file_hash text,
  diff_json jsonb,
  created_at timestamptz not null default now()
);
create table if not exists public.audit_log (
  id text primary key,
  room_id text,
  project_id text,
  actor text,
  action text not null,
  target text,
  before_json jsonb,
  after_json jsonb,
  created_at timestamptz not null default now()
);
create index if not exists idx_people_room on public.people(room_id);
create index if not exists idx_pref_project on public.preferences(project_id);
create index if not exists idx_assign_project on public.assignments(project_id);
create index if not exists idx_audit_room on public.audit_log(room_id, created_at);

alter table public.accounts enable row level security;
alter table public.sessions enable row level security;
alter table public.rooms enable row level security;
alter table public.room_admins enable row level security;
alter table public.room_viewers enable row level security;
alter table public.projects enable row level security;
alter table public.people enable row level security;
alter table public.submissions enable row level security;
alter table public.preferences enable row level security;
alter table public.assignments enable row level security;
alter table public.add_me_requests enable row level security;
alter table public.exceptions enable row level security;
alter table public.approvals enable row level security;
alter table public.export_jobs enable row level security;
alter table public.audit_log enable row level security;

do $$
declare t text;
begin
  foreach t in array array['accounts','sessions','rooms','room_admins','room_viewers','projects','people','submissions','preferences','assignments','add_me_requests','exceptions','approvals','export_jobs','audit_log']
  loop
    execute format('drop policy if exists worker_gatekeeper on public.%I', t);
    execute format('create policy worker_gatekeeper on public.%I for all to anon, authenticated using (true) with check (true)', t);
    execute format('grant select, insert, update, delete on public.%I to anon, authenticated', t);
  end loop;
end $$;
