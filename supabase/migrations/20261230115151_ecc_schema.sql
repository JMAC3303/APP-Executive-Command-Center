-- Executive Command Center: tables.
-- Every object carries the ecc_ prefix so it can live on a shared Supabase project.
-- Every business table carries workspace_id (isolation) and version (edit-conflict detection).

create schema if not exists ecc_private;

create table if not exists public.ecc_workspaces (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  is_demo boolean not null default false,
  require_second_approver boolean not null default false,
  ai_consent boolean not null default false,
  version int not null default 1,
  created_at timestamptz not null default now(), created_by uuid,
  updated_at timestamptz not null default now(), updated_by uuid
);

create table if not exists public.ecc_members (
  workspace_id uuid not null references public.ecc_workspaces(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  display_name text not null,
  role text not null check (role in ('executive','manager','viewer')),
  can_view_finance boolean not null default false,
  created_at timestamptz not null default now(),
  primary key (workspace_id, user_id)
);
create index if not exists ecc_members_user on public.ecc_members(user_id);

create table if not exists public.ecc_invites (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.ecc_workspaces(id) on delete cascade,
  email text not null, display_name text not null,
  role text not null check (role in ('executive','manager','viewer')),
  can_view_finance boolean not null default false,
  created_by uuid default auth.uid(), created_at timestamptz not null default now(),
  accepted_at timestamptz
);
create unique index if not exists ecc_invites_email on public.ecc_invites(workspace_id, lower(email));

create table if not exists public.ecc_layouts (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.ecc_workspaces(id) on delete cascade,
  user_id uuid references auth.users(id) on delete cascade, -- null = the official shared layout
  layout jsonb not null, prefs jsonb not null default '{}',
  version int not null default 1,
  created_at timestamptz not null default now(), created_by uuid,
  updated_at timestamptz not null default now(), updated_by uuid
);
create unique index if not exists ecc_layouts_user on public.ecc_layouts(workspace_id, user_id) where user_id is not null;
create unique index if not exists ecc_layouts_shared on public.ecc_layouts(workspace_id) where user_id is null;

create table if not exists public.ecc_people (
  id uuid primary key default gen_random_uuid(),
  name text not null, title text,
  kind text not null default 'team' check (kind in ('executive','team','external')),
  user_id uuid references auth.users(id) on delete set null,
  active boolean not null default true
);

create table if not exists public.ecc_products (
  id uuid primary key default gen_random_uuid(),
  name text not null, summary text, target_customer text, vision text, mvp text, scope text,
  stage text not null default 'planning' check (stage in ('planning','design','build','testing','ready','live','paused')),
  priority text not null default 'normal' check (priority in ('low','normal','high','critical')),
  owner_id uuid, contractor_id uuid,
  budget numeric check (budget >= 0),
  proposed_price numeric check (proposed_price >= 0), approved_price numeric check (approved_price >= 0),
  proposed_launch date, proposed_launch_end date, approved_launch date, go_no_go_date date,
  readiness text not null default 'not_started' check (readiness in ('not_started','at_risk','blocked','on_track','ready')),
  dependencies text, risks text, success_metrics text,
  model_key text, sort int not null default 0
);

create table if not exists public.ecc_product_pillars (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null,
  pillar text not null check (pillar in ('physical','emotional','spiritual','mental','relational','financial','vocational')),
  status text not null default 'proposed' check (status in ('proposed','confirmed'))
);
create unique index if not exists ecc_product_pillars_one on public.ecc_product_pillars(product_id, pillar);

create table if not exists public.ecc_glossary (
  id uuid primary key default gen_random_uuid(),
  term text not null, meaning text, question text,
  status text not null default 'unresolved' check (status in ('unresolved','proposed','final')),
  decision_id uuid
);

create table if not exists public.ecc_requirements (
  id uuid primary key default gen_random_uuid(),
  title text not null, area text not null, details text, product_id uuid,
  status text not null default 'open' check (status in ('open','defining','defined','built','dropped')),
  priority text not null default 'normal' check (priority in ('low','normal','high','critical')),
  owner_id uuid, due_date date, decision_id uuid
);

create table if not exists public.ecc_agents (
  id uuid primary key default gen_random_uuid(),
  name text not null, active boolean not null default true,
  agreement_status text not null default 'unknown' check (agreement_status in ('unknown','draft','signed','expired')),
  agreement_url text, commission_rate numeric check (commission_rate between 0 and 100), commission_terms text,
  follow_up date, notes text
);

create table if not exists public.ecc_agent_payments (
  id uuid primary key default gen_random_uuid(),
  agent_id uuid not null, amount numeric not null check (amount > 0), paid_on date not null, note text
);

create table if not exists public.ecc_referral_partners (
  id uuid primary key default gen_random_uuid(),
  name text not null, contact text, active boolean not null default true,
  agreement_status text not null default 'unknown' check (agreement_status in ('unknown','draft','signed','expired')),
  agreement_url text, referral_share numeric check (referral_share between 0 and 100), follow_up date, notes text
);

create table if not exists public.ecc_referral_projects (
  id uuid primary key default gen_random_uuid(),
  title text not null, partner_id uuid,
  status text not null default 'introduced' check (status in ('introduced','proposal','agreed','in_progress','paid','lost')),
  project_value numeric check (project_value >= 0), referral_share numeric check (referral_share between 0 and 100),
  milestones text, received numeric not null default 0 check (received >= 0), received_on date, follow_up date, notes text
);

create table if not exists public.ecc_contractors (
  id uuid primary key default gen_random_uuid(),
  name text not null, role text, active boolean not null default true,
  agreement_status text not null default 'unknown' check (agreement_status in ('unknown','draft','signed','expired')),
  agreement_url text, scope text, monthly_hours numeric check (monthly_hours >= 0), warranty text, notes text
);

create table if not exists public.ecc_accounts (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  category text not null check (category in ('strategic','managed','saas')),
  status text not null default 'active' check (status in ('active','paused','ended')),
  monthly_billing numeric check (monthly_billing >= 0),
  floor_decision text not null default 'none' check (floor_decision in ('none','needs_decision','grandfather','renegotiate','adjust_scope')),
  product_id uuid, agent_id uuid, owner_id uuid, started_on date, ended_on date,
  monthly_hours numeric check (monthly_hours >= 0), monthly_cost numeric check (monthly_cost >= 0), notes text
);

create table if not exists public.ecc_opportunities (
  id uuid primary key default gen_random_uuid(),
  title text not null, company text,
  stage text not null default 'new_lead' check (stage in ('new_lead','qualified','discovery','proposal','negotiation','contract_signed','payment_received','onboarding','active_customer','lost')),
  category text not null default 'managed' check (category in ('strategic','managed','saas')),
  expected_monthly numeric check (expected_monthly >= 0), contract_value numeric check (contract_value >= 0),
  owner_id uuid, agent_id uuid, product_id uuid, account_id uuid,
  deadline date, next_action text, lost_reason text, sort int not null default 0
);

create table if not exists public.ecc_targets (
  id uuid primary key default gen_random_uuid(),
  metric text not null, year int not null, quarter int not null check (quarter between 1 and 4),
  target numeric not null, status text not null default 'proposed' check (status in ('proposed','approved')),
  sort int not null default 0
);
create unique index if not exists ecc_targets_one on public.ecc_targets(id, metric, year, quarter);

create table if not exists public.ecc_metrics (
  id uuid primary key default gen_random_uuid(),
  metric text not null, period date not null, product_id uuid, value numeric not null,
  source text not null, note text
);

create table if not exists public.ecc_scenarios (
  id uuid primary key default gen_random_uuid(),
  name text not null, kind text not null default 'custom' check (kind in ('conservative','base','aggressive','custom')),
  notes text, assumptions jsonb not null, sort int not null default 0
);

create table if not exists public.ecc_plan_versions (
  id uuid primary key default gen_random_uuid(),
  number int not null, title text not null, reason text not null,
  scenario_id uuid, snapshot jsonb not null,
  status text not null default 'proposed' check (status in ('proposed','official','superseded','rejected')),
  proposed_by uuid not null, proposed_at timestamptz not null default now(),
  reviewed_by uuid, reviewed_at timestamptz, review_note text
);

create table if not exists public.ecc_invoices (
  id uuid primary key default gen_random_uuid(),
  number text not null, customer text not null, account_id uuid, product_id uuid,
  issued_on date not null, due_on date not null, amount numeric not null check (amount > 0),
  status text not null default 'open' check (status in ('open','void')), source text not null default 'manual', external_id text
);
create table if not exists public.ecc_payments (
  id uuid primary key default gen_random_uuid(),
  invoice_id uuid, received_on date not null, amount numeric not null check (amount > 0),
  note text, source text not null default 'manual', external_id text
);
create table if not exists public.ecc_expenses (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  category text not null check (category in ('payroll','software','development','commission','delivery','owner','other')),
  amount numeric not null check (amount > 0), expense_on date not null,
  status text not null default 'planned' check (status in ('planned','paid','cancelled')),
  contractor_id uuid, product_id uuid, source text not null default 'manual', external_id text
);
create table if not exists public.ecc_cash_balances (
  id uuid primary key default gen_random_uuid(),
  as_of date not null, balance numeric not null, source text not null, note text
);

create table if not exists public.ecc_milestones (
  id uuid primary key default gen_random_uuid(),
  title text not null, product_id uuid, contractor_id uuid, owner_id uuid,
  step text not null default 'build' check (step in ('vision','architecture','handoff','build','qa','ownership')),
  scope text, deliverable text, acceptance_criteria text, demo_date date, due_date date,
  dev_status text not null default 'not_started' check (dev_status in ('not_started','in_progress','blocked','delivered')),
  test_result text not null default 'not_tested' check (test_result in ('not_tested','passed','failed')), test_notes text,
  acceptance_status text not null default 'pending' check (acceptance_status in ('pending','approved','rejected')),
  payment_amount numeric check (payment_amount >= 0), payment_due date,
  payment_status text not null default 'not_requested' check (payment_status in ('not_requested','requested','approved','rejected','paid')),
  handover_done boolean not null default false, release_ready boolean not null default false, warranty_until date
);

create table if not exists public.ecc_decisions (
  id uuid primary key default gen_random_uuid(),
  title text not null, background text, options text, recommendation text, impact text,
  owner_id uuid, product_id uuid, deadline date,
  priority text not null default 'normal' check (priority in ('low','normal','high','critical')),
  status text not null default 'proposed' check (status in ('proposed','under_discussion','changes_requested','awaiting_approval','approved','rejected','implemented')),
  final_decision text, decided_at timestamptz, decided_by uuid
);

create table if not exists public.ecc_approvals (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.ecc_workspaces(id) on delete cascade,
  entity_type text not null, entity_id uuid not null, action text not null, note text,
  actor uuid not null, at timestamptz not null default now()
);

create table if not exists public.ecc_tasks (
  id uuid primary key default gen_random_uuid(),
  title text not null, details text,
  status text not null default 'todo' check (status in ('todo','doing','blocked','done')),
  priority text not null default 'normal' check (priority in ('low','normal','high','critical')),
  owner_id uuid, start_date date, due_date date, done_at timestamptz,
  product_id uuid, decision_id uuid, milestone_id uuid, comment_id uuid,
  source text not null default 'manual', source_url text, external_id text
);
create table if not exists public.ecc_task_dependencies (
  id uuid primary key default gen_random_uuid(),
  task_id uuid not null, depends_on_id uuid not null, check (task_id <> depends_on_id)
);
create unique index if not exists ecc_task_dep_one on public.ecc_task_dependencies(task_id, depends_on_id);

create table if not exists public.ecc_capacity (
  id uuid primary key default gen_random_uuid(),
  hours_strategic numeric check (hours_strategic >= 0), hours_managed numeric check (hours_managed >= 0),
  hours_church_onboarding numeric check (hours_church_onboarding >= 0), hours_church_support numeric check (hours_church_support >= 0),
  team_hours numeric check (team_hours >= 0), hourly_cost numeric check (hourly_cost >= 0), notes text,
  -- Limits and price floors. An empty limit means no fixed cap.
  max_strategic int check (max_strategic >= 0), max_managed int check (max_managed >= 0), max_saas int check (max_saas >= 0),
  floor_strategic numeric check (floor_strategic >= 0), floor_managed numeric check (floor_managed >= 0)
);

create table if not exists public.ecc_reviews (
  id uuid primary key default gen_random_uuid(),
  cadence text not null check (cadence in ('weekly','monthly','quarterly','annual')),
  held_on date not null, agenda jsonb not null default '[]', notes text, outcomes text
);

create table if not exists public.ecc_documents (
  id uuid primary key default gen_random_uuid(),
  entity_type text not null, entity_id text not null, title text not null,
  url text not null check (url ~* '^https?://')
);

create table if not exists public.ecc_comments (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.ecc_workspaces(id) on delete cascade,
  entity_type text not null, entity_id text not null, field text,
  parent_id uuid references public.ecc_comments(id) on delete cascade,
  author_id uuid not null default auth.uid() references auth.users(id),
  body text not null check (length(body) between 1 and 8000),
  mentions uuid[] not null default '{}',
  edited_at timestamptz, resolved_at timestamptz, resolved_by uuid,
  created_at timestamptz not null default now()
);
create index if not exists ecc_comments_entity on public.ecc_comments(workspace_id, entity_type, entity_id);

create table if not exists public.ecc_notifications (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.ecc_workspaces(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  kind text not null, title text not null, entity_type text, entity_id text,
  created_at timestamptz not null default now(), read_at timestamptz
);
create index if not exists ecc_notifications_user on public.ecc_notifications(user_id, created_at desc);

create table if not exists public.ecc_audit (
  id bigint generated always as identity primary key,
  workspace_id uuid not null references public.ecc_workspaces(id) on delete cascade,
  entity_type text not null, entity_id text not null,
  action text not null check (action in ('created','updated','deleted')),
  field text, old_value jsonb, new_value jsonb, reason text,
  actor uuid, at timestamptz not null default now()
);
create index if not exists ecc_audit_entity on public.ecc_audit(workspace_id, entity_type, entity_id, at desc);
create index if not exists ecc_audit_recent on public.ecc_audit(workspace_id, at desc);

create table if not exists public.ecc_connections (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.ecc_workspaces(id) on delete cascade,
  provider text not null check (provider in ('slack','clickup','google_drive','github','gohighlevel')),
  enabled boolean not null default false,
  config jsonb not null default '{}', -- identifiers only, never secrets
  interval_minutes int not null default 60 check (interval_minutes between 5 and 10080),
  status text not null default 'not_configured' check (status in ('not_configured','ok','error','running')),
  last_attempt_at timestamptz, last_success_at timestamptz, last_error text, last_count int,
  version int not null default 1,
  created_at timestamptz not null default now(), created_by uuid,
  updated_at timestamptz not null default now(), updated_by uuid,
  unique (workspace_id, provider)
);

-- Everything a sync brings in lands here and only here. Plan tables are never written by a sync.
create table if not exists public.ecc_sync_items (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.ecc_workspaces(id) on delete cascade,
  provider text not null, external_id text not null, kind text not null,
  title text not null, status text, person text, url text, due_date date, amount numeric,
  occurred_at timestamptz, synced_at timestamptz not null default now(),
  linked_type text, linked_id uuid,
  unique (workspace_id, provider, external_id)
);

create table if not exists public.ecc_findings (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.ecc_workspaces(id) on delete cascade,
  kind text not null, title text not null, body text not null,
  citations jsonb not null check (jsonb_typeof(citations) = 'array' and jsonb_array_length(citations) > 0),
  status text not null default 'proposed' check (status in ('proposed','accepted','dismissed')),
  model text, requested_by uuid, reviewed_by uuid, reviewed_at timestamptz,
  created_at timestamptz not null default now()
);

-- Columns shared by every editable business table.
do $$
declare t text;
begin
  foreach t in array array['people','products','product_pillars','glossary','requirements','agents','agent_payments','referral_partners',
    'referral_projects','contractors','accounts','opportunities','targets','metrics','scenarios','plan_versions','invoices','payments',
    'expenses','cash_balances','milestones','decisions','tasks','task_dependencies','capacity','reviews','documents'] loop
    execute format('alter table public.ecc_%I
      add column if not exists workspace_id uuid not null references public.ecc_workspaces(id) on delete cascade,
      add column if not exists version int not null default 1,
      add column if not exists created_at timestamptz not null default now(),
      add column if not exists created_by uuid default auth.uid(),
      add column if not exists updated_at timestamptz not null default now(),
      add column if not exists updated_by uuid default auth.uid()', t);
    execute format('create unique index if not exists ecc_%s_ws on public.ecc_%I(workspace_id, id)', t, t);
  end loop;
end $$;

drop index if exists public.ecc_targets_one;
create unique index if not exists ecc_targets_metric on public.ecc_targets(workspace_id, metric, year, quarter);
create unique index if not exists ecc_capacity_one on public.ecc_capacity(workspace_id);
create unique index if not exists ecc_plan_number on public.ecc_plan_versions(workspace_id, number);
create unique index if not exists ecc_plan_official on public.ecc_plan_versions(workspace_id) where status = 'official';
create unique index if not exists ecc_invoice_number on public.ecc_invoices(workspace_id, number);
create unique index if not exists ecc_payment_ext on public.ecc_payments(workspace_id, source, external_id) where external_id is not null;
create unique index if not exists ecc_expense_ext on public.ecc_expenses(workspace_id, source, external_id) where external_id is not null;
create unique index if not exists ecc_task_ext on public.ecc_tasks(workspace_id, source, external_id) where external_id is not null;

-- Links are composite (workspace_id, id), so a record can never point into another workspace.
do $$
declare r record; n text;
begin
  for r in select * from (values
    ('products','owner_id','people','null'),('products','contractor_id','contractors','null'),
    ('product_pillars','product_id','products','cascade'),('glossary','decision_id','decisions','null'),
    ('requirements','product_id','products','null'),('requirements','owner_id','people','null'),('requirements','decision_id','decisions','null'),
    ('agent_payments','agent_id','agents','restrict'),('referral_projects','partner_id','referral_partners','null'),
    ('accounts','product_id','products','null'),('accounts','agent_id','agents','null'),('accounts','owner_id','people','null'),
    ('opportunities','owner_id','people','null'),('opportunities','agent_id','agents','null'),('opportunities','product_id','products','null'),('opportunities','account_id','accounts','null'),
    ('metrics','product_id','products','cascade'),('plan_versions','scenario_id','scenarios','null'),
    ('invoices','account_id','accounts','null'),('invoices','product_id','products','null'),('payments','invoice_id','invoices','restrict'),
    ('expenses','contractor_id','contractors','null'),('expenses','product_id','products','null'),
    ('milestones','product_id','products','null'),('milestones','contractor_id','contractors','null'),('milestones','owner_id','people','null'),
    ('decisions','owner_id','people','null'),('decisions','product_id','products','null'),
    ('tasks','owner_id','people','null'),('tasks','product_id','products','null'),('tasks','decision_id','decisions','null'),('tasks','milestone_id','milestones','null'),
    ('task_dependencies','task_id','tasks','cascade'),('task_dependencies','depends_on_id','tasks','cascade')
  ) v(t,c,ref,act) loop
    n := format('ecc_%s_%s_fk', r.t, r.c);
    if not exists (select 1 from pg_constraint where conname = n) then
      execute format('alter table public.ecc_%I add constraint %I foreign key (workspace_id, %I) references public.ecc_%I(workspace_id, id) on delete %s',
        r.t, n, r.c, r.ref, case r.act when 'null' then format('set null (%I)', r.c) else r.act end);
      execute format('create index if not exists %I on public.ecc_%I(%I)', n||'_ix', r.t, r.c);
    end if;
  end loop;
end $$;
