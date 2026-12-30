-- Leadership knowledge base: shared ideas, approved company direction, master documents and a fuller activity log.
-- Only adds to what is there. No existing record is changed.
-- Ideas never change the plan. An idea becomes official only as a decision an executive approves.

create table if not exists public.ecc_ideas (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.ecc_workspaces(id) on delete cascade,
  title text not null, body text,
  kind text not null default 'idea' check (kind in ('idea','strategy','question','meeting','voice','conflict')),
  status text not null default 'new' check (status in ('new','clarify','reviewed','set_aside')),
  source_url text check (source_url ~* '^https?://'),
  decision_id uuid, -- set only by ecc_propose_idea
  version int not null default 1,
  created_at timestamptz not null default now(), created_by uuid default auth.uid(),
  updated_at timestamptz not null default now(), updated_by uuid default auth.uid(),
  constraint ecc_ideas_decision_id_fk foreign key (workspace_id, decision_id) references public.ecc_decisions(workspace_id, id) on delete set null (decision_id)
);
create index if not exists ecc_ideas_ws on public.ecc_ideas(workspace_id, id);
create index if not exists ecc_ideas_decision on public.ecc_ideas(decision_id);

create table if not exists public.ecc_direction (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references public.ecc_workspaces(id) on delete cascade,
  area text not null check (area in ('vision','model')),
  section text not null default gen_random_uuid()::text,
  title text not null, body text,
  status text not null default 'draft' check (status in ('draft','approved')),
  approved_at timestamptz, approved_by uuid,
  version int not null default 1,
  created_at timestamptz not null default now(), created_by uuid default auth.uid(),
  updated_at timestamptz not null default now(), updated_by uuid default auth.uid(),
  unique (workspace_id, section)
);

-- Who pressed refresh, and what each sync found.
alter table public.ecc_connections add column if not exists requested_by uuid;
alter table public.ecc_sync_items add column if not exists first_seen timestamptz not null default now(), add column if not exists changed_at timestamptz;
alter table public.ecc_audit drop constraint if exists ecc_audit_action_check;
alter table public.ecc_audit add constraint ecc_audit_action_check check (action in ('created','updated','deleted','imported'));

create or replace function ecc_private.is_exec_only(p_entity text) returns boolean
language sql immutable set search_path = '' as $$ select p_entity in ('connections','sync_items','members','invites','workspaces','ideas','direction','knowledge') $$;

-- Rules -----------------------------------------------------------------------------------------
create or replace function ecc_private.guard_idea() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.decision_id is not null and (tg_op = 'INSERT' or new.decision_id is distinct from old.decision_id)
    and coalesce(current_setting('ecc.approval', true), '') <> '1' then
    raise exception 'Use Propose for approval to turn an idea into a decision' using errcode = 'PT403';
  end if;
  return new;
end $$;

create or replace function ecc_private.guard_direction() returns trigger language plpgsql security definer set search_path = '' as $$
declare text_changed boolean; second boolean;
begin
  if tg_op = 'DELETE' then
    if old.status = 'approved' and exists (select 1 from public.ecc_workspaces where id = old.workspace_id) then
      raise exception 'Approved company direction is kept. Return it to draft first' using errcode = 'PT403'; end if;
    return old;
  end if;
  if tg_op = 'INSERT' then
    if new.status = 'approved' then raise exception 'Save it as a draft first, then approve it' using errcode = 'PT403'; end if;
    new.approved_at := null; new.approved_by := null; return new;
  end if;
  text_changed := (new.title, new.body, new.area, new.section) is distinct from (old.title, old.body, old.area, old.section);
  new.approved_at := old.approved_at; new.approved_by := old.approved_by;
  if (old.status = 'approved' or new.status = 'approved') and (text_changed or new.status <> old.status) then
    if nullif(btrim(coalesce(current_setting('ecc.reason', true), '')), '') is null then
      raise exception 'Give a reason for changing approved company direction' using errcode = 'PT422'; end if;
    if new.status = 'approved' then
      if coalesce(btrim(new.body), '') = '' then raise exception 'Write the text before approving it' using errcode = 'PT422'; end if;
      select require_second_approver into second from public.ecc_workspaces where id = new.workspace_id;
      if second and (text_changed or old.updated_by is not distinct from auth.uid()) then
        raise exception 'The other executive has to approve this. To change approved text, return it to draft first' using errcode = 'PT403'; end if;
      new.approved_at := now(); new.approved_by := auth.uid();
    else new.approved_at := null; new.approved_by := null; end if;
  end if;
  return new;
end $$;

create or replace function ecc_private.on_direction() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.approved_at is distinct from old.approved_at then
    perform ecc_private.notify(new.workspace_id, ecc_private.executives(new.workspace_id), 'direction',
      case when new.status = 'approved' then 'Company direction approved: ' else 'Company direction returned to draft: ' end || new.title, 'direction', new.id::text);
  end if;
  return new;
end $$;

-- Edited and resolved comments keep their history under the record they belong to.
create or replace function ecc_private.audit_comment() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.body is distinct from old.body then
    insert into public.ecc_audit(workspace_id, entity_type, entity_id, action, field, old_value, new_value, actor)
      values (new.workspace_id, new.entity_type, new.entity_id, 'updated', 'comment', to_jsonb(old.body), to_jsonb(new.body), auth.uid());
  end if;
  if (new.resolved_at is null) <> (old.resolved_at is null) then
    insert into public.ecc_audit(workspace_id, entity_type, entity_id, action, field, old_value, new_value, reason, actor)
      values (new.workspace_id, new.entity_type, new.entity_id, 'updated', 'discussion', to_jsonb(case when old.resolved_at is null then 'open' else 'resolved' end),
        to_jsonb(case when new.resolved_at is null then 'open' else 'resolved' end), null, auth.uid());
  end if;
  return new;
end $$;

create or replace function ecc_private.sync_changed() returns trigger language plpgsql set search_path = '' as $$
begin
  -- Stamped with the sync's own time, so each sync can count exactly what it brought.
  if tg_op = 'INSERT' then new.first_seen := new.synced_at; new.changed_at := null; return new; end if;
  new.first_seen := old.first_seen;
  if (new.title, new.status, new.person, new.url, new.due_date, new.amount, new.occurred_at) is distinct from (old.title, old.status, old.person, old.url, old.due_date, old.amount, old.occurred_at)
    then new.changed_at := new.synced_at; else new.changed_at := old.changed_at; end if;
  return new;
end $$;

-- One line per sync that brought something in, instead of one per item.
create or replace function ecc_private.audit_connection() returns trigger language plpgsql security definer set search_path = '' as $$
declare k text; o jsonb := case when tg_op = 'UPDATE' then to_jsonb(old) else '{}' end; n jsonb := to_jsonb(new); fresh int; changed int; names jsonb;
begin
  foreach k in array array['enabled','config','interval_minutes'] loop
    if n->k is distinct from o->k and not (tg_op = 'INSERT' and k = 'interval_minutes') then
      insert into public.ecc_audit(workspace_id, entity_type, entity_id, action, field, old_value, new_value, reason, actor)
        values (new.workspace_id, 'connections', new.id, 'updated', k, o->k, n->k, new.provider, auth.uid());
    end if;
  end loop;
  if tg_op = 'UPDATE' and new.last_success_at is distinct from old.last_success_at then
    select count(*) filter (where first_seen = new.last_success_at), count(*) filter (where changed_at = new.last_success_at),
        coalesce(jsonb_agg(title order by occurred_at desc nulls last) filter (where first_seen = new.last_success_at or changed_at = new.last_success_at), '[]')
      into fresh, changed, names from public.ecc_sync_items where workspace_id = new.workspace_id and provider = new.provider;
    if fresh + changed > 0 then
      insert into public.ecc_audit(workspace_id, entity_type, entity_id, action, new_value, actor)
        values (new.workspace_id, 'connections', new.id, 'imported', jsonb_build_object('provider', new.provider, 'new', fresh, 'changed', changed,
          'titles', (select coalesce(jsonb_agg(v), '[]') from (select v from jsonb_array_elements(names) with ordinality x(v, i) order by i limit 10) t)), new.requested_by);
    end if;
  end if;
  return new;
end $$;

-- Wire them up ------------------------------------------------------------------------------------
do $$ declare t text; begin
  foreach t in array array['ideas','direction'] loop
    execute format('alter table public.ecc_%I enable row level security', t);
    execute format('revoke all on public.ecc_%I from public, anon, authenticated', t);
    execute format('grant all on public.ecc_%I to service_role', t);
    execute format('grant select, insert, update, delete on public.ecc_%I to authenticated', t);
    execute format('drop policy if exists ecc_read on public.ecc_%I', t); execute format('drop policy if exists ecc_add on public.ecc_%I', t);
    execute format('drop policy if exists ecc_edit on public.ecc_%I', t); execute format('drop policy if exists ecc_remove on public.ecc_%I', t);
    execute format('create policy ecc_read on public.ecc_%I for select to authenticated using (workspace_id in (select ecc_private.my_workspaces(''executive'')))', t);
    execute format('create policy ecc_add on public.ecc_%I for insert to authenticated with check (workspace_id in (select ecc_private.my_workspaces(''executive'')) and created_by = (select auth.uid()))', t);
    execute format('create policy ecc_edit on public.ecc_%I for update to authenticated using (workspace_id in (select ecc_private.my_workspaces(''executive''))) with check (workspace_id in (select ecc_private.my_workspaces(''executive'')))', t);
    execute format('create policy ecc_remove on public.ecc_%I for delete to authenticated using (workspace_id in (select ecc_private.my_workspaces(''executive'')))', t);
    execute format('drop trigger if exists b_touch on public.ecc_%I', t); execute format('drop trigger if exists c_audit on public.ecc_%I', t);
    execute format('create trigger b_touch before update on public.ecc_%I for each row execute function ecc_private.touch()', t);
    execute format('create trigger c_audit after insert or update or delete on public.ecc_%I for each row execute function ecc_private.audit()', t);
    if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
      and not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'ecc_' || t) then
      execute format('alter publication supabase_realtime add table public.ecc_%I', t);
    end if;
  end loop;
end $$;
drop trigger if exists a_guard on public.ecc_ideas;
create trigger a_guard before insert or update on public.ecc_ideas for each row execute function ecc_private.guard_idea();
drop trigger if exists a_guard on public.ecc_direction;
create trigger a_guard before insert or update or delete on public.ecc_direction for each row execute function ecc_private.guard_direction();
drop trigger if exists d_notify on public.ecc_direction;
create trigger d_notify after update on public.ecc_direction for each row execute function ecc_private.on_direction();
drop trigger if exists c_audit on public.ecc_comments;
create trigger c_audit after update on public.ecc_comments for each row execute function ecc_private.audit_comment();
drop trigger if exists a_changed on public.ecc_sync_items;
create trigger a_changed before insert or update on public.ecc_sync_items for each row execute function ecc_private.sync_changed();
drop trigger if exists c_audit on public.ecc_connections;
create trigger c_audit after insert or update on public.ecc_connections for each row execute function ecc_private.audit_connection();

-- Knowledge base documents are for executives. Links on finance records no longer show in history to people without finance access.
drop policy if exists ecc_read on public.ecc_documents;
create policy ecc_read on public.ecc_documents for select to authenticated using (
  workspace_id in (select ecc_private.my_workspaces('member'))
  and (not ecc_private.is_finance(entity_type) or workspace_id in (select ecc_private.my_workspaces('finance')))
  and (not ecc_private.is_exec_only(entity_type) or workspace_id in (select ecc_private.my_workspaces('executive'))));
do $$ declare p text; begin
  foreach p in array array['ecc_add','ecc_edit','ecc_remove'] loop execute format('drop policy if exists %I on public.ecc_documents', p); end loop;
end $$;
create policy ecc_add on public.ecc_documents for insert to authenticated with check (workspace_id in (select ecc_private.my_workspaces('edit'))
  and (not ecc_private.is_exec_only(entity_type) or workspace_id in (select ecc_private.my_workspaces('executive'))));
create policy ecc_edit on public.ecc_documents for update to authenticated using (workspace_id in (select ecc_private.my_workspaces('edit'))
  and (not ecc_private.is_exec_only(entity_type) or workspace_id in (select ecc_private.my_workspaces('executive'))))
  with check (workspace_id in (select ecc_private.my_workspaces('edit')) and (not ecc_private.is_exec_only(entity_type) or workspace_id in (select ecc_private.my_workspaces('executive'))));
create policy ecc_remove on public.ecc_documents for delete to authenticated using (workspace_id in (select ecc_private.my_workspaces('edit'))
  and (not ecc_private.is_exec_only(entity_type) or workspace_id in (select ecc_private.my_workspaces('executive'))));

drop policy if exists r on public.ecc_audit;
create policy r on public.ecc_audit for select to authenticated using (workspace_id in (select ecc_private.my_workspaces('member'))
  and (not ecc_private.is_finance(entity_type) or workspace_id in (select ecc_private.my_workspaces('finance')))
  and (not ecc_private.is_exec_only(entity_type) or workspace_id in (select ecc_private.my_workspaces('executive')))
  and (entity_type <> 'documents' or workspace_id in (select ecc_private.my_workspaces('executive'))
    or (action <> 'updated' and not ecc_private.is_exec_only(coalesce(new_value, old_value)->>'entity_type')
      and (not ecc_private.is_finance(coalesce(new_value, old_value)->>'entity_type') or workspace_id in (select ecc_private.my_workspaces('finance'))))));

-- Functions the app calls. ecc_save and ecc_remove only gain the two new record types. -----------------
create or replace function public.ecc_save(p_table text, p_id uuid, p_version int, p_patch jsonb, p_reason text default null) returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare cols text; vals text; res jsonb;
begin
  if p_table not in ('people','products','product_pillars','glossary','requirements','agents','agent_payments','referral_partners','referral_projects',
    'contractors','accounts','opportunities','targets','metrics','scenarios','invoices','payments','expenses','cash_balances','milestones','decisions',
    'tasks','capacity','reviews','documents','layouts','ideas','direction') then
    raise exception 'Unknown record type' using errcode = 'PT400';
  end if;
  select string_agg(quote_ident(c.column_name), ', '),
         string_agg(case when c.column_name = 'assumptions' then 't.assumptions || coalesce(r.assumptions, ''{}'')' else 'r.' || quote_ident(c.column_name) end, ', ')
    into cols, vals
  from information_schema.columns c
  where c.table_schema = 'public' and c.table_name = 'ecc_' || p_table and p_patch ? c.column_name
    and c.column_name not in ('id','workspace_id','version','created_at','created_by','updated_at','updated_by');
  if cols is null then raise exception 'Nothing to save' using errcode = 'PT400'; end if;
  perform set_config('ecc.reason', coalesce(p_reason, ''), true);
  execute format('update public.ecc_%I t set (%s) = row(%s) from jsonb_populate_record(null::public.ecc_%I, $1) r where t.id = $2 and t.version = $3 returning to_jsonb(t)',
    p_table, cols, vals, p_table) into res using p_patch, p_id, p_version;
  if res is null then
    execute format('select to_jsonb(t) from public.ecc_%I t where t.id = $1', p_table) into res using p_id;
    if res is null then raise exception 'That record is not available' using errcode = 'PT404'; end if;
    if (res->>'version')::int = p_version then raise exception 'You do not have permission to change this' using errcode = 'PT403'; end if;
    raise exception 'Someone else changed this record' using errcode = 'PT409', detail = res::text;
  end if;
  return res;
end $$;

create or replace function public.ecc_remove(p_table text, p_id uuid, p_reason text default null) returns void
language plpgsql security invoker set search_path = '' as $$
declare n int;
begin
  if p_table not in ('people','products','product_pillars','glossary','requirements','agents','agent_payments','referral_partners','referral_projects',
    'contractors','accounts','opportunities','targets','metrics','scenarios','invoices','payments','expenses','cash_balances','milestones','decisions',
    'tasks','task_dependencies','reviews','documents','ideas','direction') then raise exception 'Unknown record type' using errcode = 'PT400'; end if;
  if p_table = 'decisions' and exists (select 1 from public.ecc_decisions where id = p_id and status in ('approved','implemented')) then
    raise exception 'Approved decisions are kept' using errcode = 'PT403';
  end if;
  perform set_config('ecc.reason', coalesce(p_reason, ''), true);
  execute format('delete from public.ecc_%I where id = $1', p_table) using p_id;
  get diagnostics n = row_count;
  if n = 0 then raise exception 'You do not have permission to delete this' using errcode = 'PT403'; end if;
exception when foreign_key_violation then
  raise exception 'Other records still use this one' using errcode = 'PT409';
end $$;

-- Turns an idea into a decision and sends it for approval, in one step.
create or replace function public.ecc_propose_idea(p_id uuid, p_version int, p_recommendation text, p_impact text default null) returns uuid
language plpgsql security definer set search_path = '' as $$
declare i public.ecc_ideas; d uuid;
begin
  select * into i from public.ecc_ideas where id = p_id and workspace_id in (select ecc_private.my_workspaces('executive')) for update;
  if not found then raise exception 'Only executives can propose ideas' using errcode = 'PT403'; end if;
  if i.version <> p_version then raise exception 'Someone else changed this idea' using errcode = 'PT409', detail = to_jsonb(i)::text; end if;
  if i.decision_id is not null then raise exception 'This idea was already proposed' using errcode = 'PT409'; end if;
  if coalesce(btrim(p_recommendation), '') = '' then raise exception 'Say what you recommend' using errcode = 'PT422'; end if;
  insert into public.ecc_decisions(workspace_id, title, background, recommendation, impact)
    values (i.workspace_id, i.title, i.body, p_recommendation, nullif(btrim(p_impact), '')) returning id into d;
  perform set_config('ecc.approval', '1', true);
  update public.ecc_ideas set decision_id = d, status = 'reviewed' where id = p_id;
  perform set_config('ecc.approval', '', true);
  perform public.ecc_decide(d, 1, 'submit');
  return d;
end $$;
revoke all on function public.ecc_propose_idea(uuid, int, text, text) from public, anon;
grant execute on function public.ecc_propose_idea(uuid, int, text, text) to authenticated, service_role;

revoke all on all functions in schema ecc_private from public, anon, authenticated;
grant execute on all functions in schema ecc_private to service_role;
grant execute on function ecc_private.my_workspaces(text), ecc_private.is_finance(text), ecc_private.is_exec_only(text) to authenticated;
