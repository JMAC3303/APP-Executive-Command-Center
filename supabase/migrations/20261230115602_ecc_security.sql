-- Executive Command Center: who may read and write what, enforced in the database.
-- executive: everything. manager: operational records. viewer: read only.
-- Finance records need the executive role or can_view_finance. Approvals only through the functions below.

create or replace function ecc_private.my_workspaces(p_need text) returns setof uuid
language sql stable security definer set search_path = '' as $$
  select workspace_id from public.ecc_members
  where user_id = (select auth.uid()) and case p_need
    when 'member' then true
    when 'edit' then role in ('executive','manager')
    when 'finance' then role = 'executive' or can_view_finance
    when 'executive' then role = 'executive'
    else false end
$$;

create or replace function ecc_private.is_finance(p_entity text) returns boolean
language sql immutable set search_path = '' as $$
  select p_entity in ('scenarios','plan_versions','invoices','payments','expenses','cash_balances','agents','agent_payments',
    'referral_partners','referral_projects','capacity','findings','reviews','finance_widget')
$$;

create or replace function ecc_private.is_exec_only(p_entity text) returns boolean
language sql immutable set search_path = '' as $$ select p_entity in ('connections','sync_items','members','invites','workspaces') $$;

revoke all on schema ecc_private from public;
grant usage on schema ecc_private to authenticated, service_role;
revoke all on all functions in schema ecc_private from public, anon;
grant execute on all functions in schema ecc_private to authenticated, service_role;

-- Version, stamps and field-level history -------------------------------------------------
create or replace function ecc_private.touch() returns trigger language plpgsql set search_path = '' as $$
begin
  new.version := old.version + 1; new.updated_at := now(); new.updated_by := auth.uid();
  new.created_at := old.created_at; new.created_by := old.created_by;
  if to_jsonb(new)->>'workspace_id' is distinct from to_jsonb(old)->>'workspace_id' then
    raise exception 'A record cannot move to another workspace' using errcode = 'PT400';
  end if;
  return new;
end $$;

create or replace function ecc_private.audit() returns trigger language plpgsql security definer set search_path = '' as $$
declare
  o jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) else '{}' end;
  n jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) else '{}' end;
  r jsonb := case when tg_op = 'DELETE' then o else n end;
  ws uuid := case when tg_table_name = 'ecc_workspaces' then (r->>'id')::uuid else (r->>'workspace_id')::uuid end;
  ent text := substr(tg_table_name, 5);
  eid text := coalesce(r->>'id', r->>'user_id');
  why text := nullif(current_setting('ecc.reason', true), '');
  k text; k2 text;
begin
  if tg_op = 'DELETE' and not exists (select 1 from public.ecc_workspaces where id = ws) then return old; end if;
  if tg_op = 'INSERT' then
    insert into public.ecc_audit(workspace_id, entity_type, entity_id, action, new_value, reason, actor)
      values (ws, ent, eid, 'created', n - 'assumptions' - 'snapshot', why, auth.uid());
  elsif tg_op = 'DELETE' then
    insert into public.ecc_audit(workspace_id, entity_type, entity_id, action, old_value, reason, actor)
      values (ws, ent, eid, 'deleted', o, why, auth.uid());
    return old;
  else
    for k in select jsonb_object_keys(n) loop
      continue when k in ('version','updated_at','updated_by','last_attempt_at','last_success_at','last_count') or n->k is not distinct from o->k;
      if k = 'assumptions' then
        for k2 in select jsonb_object_keys((o->k) || (n->k)) loop
          if o->k->k2 is distinct from n->k->k2 then
            insert into public.ecc_audit(workspace_id, entity_type, entity_id, action, field, old_value, new_value, reason, actor)
              values (ws, ent, eid, 'updated', k2, o->k->k2, n->k->k2, why, auth.uid());
          end if;
        end loop;
      else
        insert into public.ecc_audit(workspace_id, entity_type, entity_id, action, field, old_value, new_value, reason, actor)
          values (ws, ent, eid, 'updated', k, o->k, n->k, why, auth.uid());
      end if;
    end loop;
  end if;
  return new;
end $$;

-- Rules that hold whichever way a write arrives ---------------------------------------------
create or replace function ecc_private.guard() returns trigger language plpgsql security definer set search_path = '' as $$
declare
  approving boolean := coalesce(current_setting('ecc.approval', true), '') = '1';
  why text := nullif(btrim(coalesce(current_setting('ecc.reason', true), '')), '');
  n jsonb := to_jsonb(new); o jsonb := case when tg_op = 'UPDATE' then to_jsonb(old) else '{}' end;
  t text := substr(tg_table_name, 5); k text;
  exec_ boolean := auth.uid() is null or (n->>'workspace_id')::uuid in (select ecc_private.my_workspaces('executive'));
begin
  if t = 'decisions' and not approving then
    if n->>'status' in ('approved','rejected','implemented') and n->>'status' is distinct from o->>'status'
      or o->>'status' in ('approved','rejected','implemented') and n->>'status' is distinct from o->>'status'
      or n->>'decided_at' is distinct from o->>'decided_at' or n->>'decided_by' is distinct from o->>'decided_by' then
      raise exception 'Decisions are approved, rejected or reopened with the approval buttons' using errcode = 'PT403';
    end if;
    if o->>'status' in ('approved','implemented') then
      foreach k in array array['title','background','options','recommendation','impact','final_decision'] loop
        if n->k is distinct from o->k then raise exception 'This decision is approved. Reopen it before changing it' using errcode = 'PT403'; end if;
      end loop;
    end if;
  elsif t = 'milestones' and not approving then
    if (tg_op = 'INSERT' and (n->>'acceptance_status' <> 'pending' or n->>'payment_status' <> 'not_requested'))
      or (tg_op = 'UPDATE' and (n->'acceptance_status' is distinct from o->'acceptance_status'
        or (n->'payment_status' is distinct from o->'payment_status' and not (o->>'payment_status' = 'not_requested' and n->>'payment_status' = 'requested')))) then
      raise exception 'Acceptance and payment are approved with the approval buttons' using errcode = 'PT403';
    end if;
    if o->>'payment_status' in ('approved','paid') and n->'payment_amount' is distinct from o->'payment_amount' then
      raise exception 'This payment is already approved, so its amount is locked' using errcode = 'PT403';
    end if;
  elsif t = 'products' then
    foreach k in array array['approved_price','approved_launch'] loop
      if n->k is distinct from coalesce(o->k, 'null'::jsonb) then
        if not exec_ then raise exception 'Only executives can change an approved price or date' using errcode = 'PT403'; end if;
        if why is null then raise exception 'Give a reason for changing an approved price or date' using errcode = 'PT422'; end if;
      end if;
    end loop;
  elsif t = 'targets' and (tg_op = 'UPDATE' and (o->>'status' = 'approved' or n->>'status' = 'approved') or tg_op = 'INSERT' and n->>'status' = 'approved') then
    if not exec_ then raise exception 'Only executives can change approved targets' using errcode = 'PT403'; end if;
    if why is null then raise exception 'Give a reason for changing an approved target' using errcode = 'PT422'; end if;
  elsif t = 'agents' and tg_op = 'UPDATE' and n->'commission_rate' is distinct from o->'commission_rate' and why is null then
    raise exception 'Give a reason for changing a commission rate' using errcode = 'PT422';
  end if;
  return new;
end $$;

-- The workspace row is locked so two executives stepping down at once cannot leave none.
create or replace function ecc_private.keep_executive() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if old.role = 'executive' and (tg_op = 'DELETE' or new.role <> 'executive') then
    perform 1 from public.ecc_workspaces where id = old.workspace_id for update;
    if found and not exists (select 1 from public.ecc_members where workspace_id = old.workspace_id and user_id <> old.user_id and role = 'executive') then
      raise exception 'A workspace needs at least one executive' using errcode = 'PT409';
    end if;
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;

create or replace function ecc_private.notify(p_ws uuid, p_users uuid[], p_kind text, p_title text, p_type text, p_id text) returns void
language sql security definer set search_path = '' as $$
  insert into public.ecc_notifications(workspace_id, user_id, kind, title, entity_type, entity_id)
  select p_ws, m.user_id, p_kind, left(p_title, 300), p_type, p_id from public.ecc_members m
  where m.workspace_id = p_ws and m.user_id = any(p_users) and m.user_id is distinct from auth.uid()
    and (not ecc_private.is_finance(p_type) or m.role = 'executive' or m.can_view_finance)
    and (not ecc_private.is_exec_only(p_type) or m.role = 'executive')
$$;
create or replace function ecc_private.executives(p_ws uuid) returns uuid[] language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(user_id), '{}') from public.ecc_members where workspace_id = p_ws and role = 'executive' $$;

create or replace function ecc_private.on_comment() returns trigger language plpgsql security definer set search_path = '' as $$
declare who text; root uuid := coalesce(new.parent_id, new.id); others uuid[];
begin
  select display_name into who from public.ecc_members where workspace_id = new.workspace_id and user_id = new.author_id;
  perform ecc_private.notify(new.workspace_id, new.mentions, 'mention', who || ' mentioned you: ' || new.body, new.entity_type, new.entity_id);
  if new.parent_id is not null then
    select array_agg(distinct author_id) into others from public.ecc_comments
      where (id = root or parent_id = root) and not author_id = any(new.mentions);
    perform ecc_private.notify(new.workspace_id, coalesce(others,'{}'), 'reply', who || ' replied: ' || new.body, new.entity_type, new.entity_id);
  end if;
  return new;
end $$;

create or replace function ecc_private.comment_guard() returns trigger language plpgsql security definer set search_path = '' as $$
declare p public.ecc_comments;
begin
  if tg_op = 'INSERT' then
    new.resolved_at := null; new.resolved_by := null; new.edited_at := null; new.created_at := now();
    if new.parent_id is not null then
      select * into p from public.ecc_comments where id = new.parent_id;
      if p.workspace_id is distinct from new.workspace_id or p.entity_type <> new.entity_type or p.entity_id <> new.entity_id or p.parent_id is not null then
        raise exception 'A reply must belong to a comment on the same record' using errcode = 'PT400';
      end if;
    end if;
  elsif coalesce(current_setting('ecc.approval', true), '') <> '1' then
    if (to_jsonb(new) - 'body' - 'mentions' - 'edited_at') is distinct from (to_jsonb(old) - 'body' - 'mentions' - 'edited_at') then
      raise exception 'Only the text of a comment can be edited' using errcode = 'PT400';
    end if;
    new.edited_at := now();
  end if;
  return new;
end $$;

create or replace function ecc_private.on_task() returns trigger language plpgsql set search_path = '' as $$
begin
  if new.status = 'done' and new.done_at is null then new.done_at := now(); elsif new.status <> 'done' then new.done_at := null; end if;
  return new;
end $$;

create or replace function ecc_private.no_cycle() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if exists (with recursive up as (select new.depends_on_id as id union select d.depends_on_id from public.ecc_task_dependencies d join up on d.task_id = up.id)
             select 1 from up where id = new.task_id) then
    raise exception 'That would make the tasks wait on each other' using errcode = 'PT409';
  end if;
  return new;
end $$;

-- Wire triggers, policies and explicit grants ------------------------------------------------
do $$
declare t text; cls text; need_read text; need_write text;
begin
  for t in select substr(tablename, 5) from pg_tables where schemaname = 'public' and tablename like 'ecc\_%' loop
    execute format('alter table public.ecc_%I enable row level security', t);
    execute format('revoke all on public.ecc_%I from public, anon, authenticated', t);
    execute format('grant all on public.ecc_%I to service_role', t);
  end loop;

  foreach t in array array['people','products','product_pillars','glossary','requirements','agents','agent_payments','referral_partners',
    'referral_projects','contractors','accounts','opportunities','targets','metrics','scenarios','plan_versions','invoices','payments',
    'expenses','cash_balances','milestones','decisions','tasks','task_dependencies','capacity','reviews','documents'] loop
    execute format('drop trigger if exists a_guard on public.ecc_%I', t);
    execute format('drop trigger if exists b_touch on public.ecc_%I', t);
    execute format('drop trigger if exists c_audit on public.ecc_%I', t);
    execute format('create trigger a_guard before insert or update on public.ecc_%I for each row execute function ecc_private.guard()', t);
    execute format('create trigger b_touch before update on public.ecc_%I for each row execute function ecc_private.touch()', t);
    execute format('create trigger c_audit after insert or update or delete on public.ecc_%I for each row execute function ecc_private.audit()', t);

    cls := case when ecc_private.is_finance(t) then 'finance' else 'general' end;
    need_read := case cls when 'finance' then 'finance' else 'member' end;
    need_write := case when cls = 'finance' or t in ('targets','glossary') then 'executive' else 'edit' end;
    execute format('drop policy if exists ecc_read on public.ecc_%I', t);
    execute format('create policy ecc_read on public.ecc_%I for select to authenticated using (workspace_id in (select ecc_private.my_workspaces(%L)))', t, need_read);
    execute format('grant select on public.ecc_%I to authenticated', t);
    if t <> 'plan_versions' then
      execute format('drop policy if exists ecc_add on public.ecc_%I', t);
      execute format('drop policy if exists ecc_edit on public.ecc_%I', t);
      execute format('drop policy if exists ecc_remove on public.ecc_%I', t);
      execute format('create policy ecc_add on public.ecc_%I for insert to authenticated with check (workspace_id in (select ecc_private.my_workspaces(%L)))', t, need_write);
      execute format('create policy ecc_edit on public.ecc_%I for update to authenticated using (workspace_id in (select ecc_private.my_workspaces(%L))) with check (workspace_id in (select ecc_private.my_workspaces(%L)))', t, need_write, need_write);
      execute format('create policy ecc_remove on public.ecc_%I for delete to authenticated using (workspace_id in (select ecc_private.my_workspaces(%L)))', t,
        case when t in ('task_dependencies','product_pillars','documents') then need_write else 'executive' end);
      execute format('grant insert, update, delete on public.ecc_%I to authenticated', t);
    end if;
  end loop;
end $$;

-- Links and documents on finance records follow the finance rule.
drop policy if exists ecc_read on public.ecc_documents;
create policy ecc_read on public.ecc_documents for select to authenticated using (
  workspace_id in (select ecc_private.my_workspaces('member')) and
  (not ecc_private.is_finance(entity_type) or workspace_id in (select ecc_private.my_workspaces('finance'))));

drop trigger if exists d_done on public.ecc_tasks;
create trigger d_done before insert or update on public.ecc_tasks for each row execute function ecc_private.on_task();
drop trigger if exists d_cycle on public.ecc_task_dependencies;
create trigger d_cycle before insert or update on public.ecc_task_dependencies for each row execute function ecc_private.no_cycle();

do $$ declare t text; begin
  foreach t in array array['workspaces','layouts','connections'] loop
    execute format('drop trigger if exists b_touch on public.ecc_%I', t);
    execute format('create trigger b_touch before update on public.ecc_%I for each row execute function ecc_private.touch()', t);
  end loop;
  foreach t in array array['members','invites'] loop
    execute format('drop trigger if exists c_audit on public.ecc_%I', t);
    execute format('create trigger c_audit after insert or update or delete on public.ecc_%I for each row execute function ecc_private.audit()', t);
  end loop;
end $$;
drop trigger if exists c_audit on public.ecc_workspaces;
create trigger c_audit after update on public.ecc_workspaces for each row execute function ecc_private.audit();
drop trigger if exists a_keep on public.ecc_members;
create trigger a_keep before update or delete on public.ecc_members for each row execute function ecc_private.keep_executive();
drop trigger if exists a_guard on public.ecc_comments;
create trigger a_guard before insert or update on public.ecc_comments for each row execute function ecc_private.comment_guard();
drop trigger if exists z_notify on public.ecc_comments;
create trigger z_notify after insert on public.ecc_comments for each row execute function ecc_private.on_comment();

do $$ begin
  -- workspaces
  drop policy if exists r on public.ecc_workspaces; drop policy if exists u on public.ecc_workspaces;
  create policy r on public.ecc_workspaces for select to authenticated using (id in (select ecc_private.my_workspaces('member')));
  create policy u on public.ecc_workspaces for update to authenticated using (id in (select ecc_private.my_workspaces('executive'))) with check (id in (select ecc_private.my_workspaces('executive')));
  grant select, update (name, require_second_approver, ai_consent) on public.ecc_workspaces to authenticated;
  -- members, invites
  drop policy if exists r on public.ecc_members; drop policy if exists u on public.ecc_members; drop policy if exists d on public.ecc_members;
  create policy r on public.ecc_members for select to authenticated using (workspace_id in (select ecc_private.my_workspaces('member')));
  create policy u on public.ecc_members for update to authenticated using (workspace_id in (select ecc_private.my_workspaces('executive'))) with check (workspace_id in (select ecc_private.my_workspaces('executive')));
  create policy d on public.ecc_members for delete to authenticated using (workspace_id in (select ecc_private.my_workspaces('executive')));
  grant select, delete, update (display_name, role, can_view_finance) on public.ecc_members to authenticated;
  drop policy if exists a on public.ecc_invites;
  create policy a on public.ecc_invites for all to authenticated using (workspace_id in (select ecc_private.my_workspaces('executive'))) with check (workspace_id in (select ecc_private.my_workspaces('executive')));
  grant select, delete, insert (workspace_id, email, display_name, role, can_view_finance) on public.ecc_invites to authenticated;
  -- layouts: your own, plus the shared one (executives write it)
  drop policy if exists r on public.ecc_layouts; drop policy if exists i on public.ecc_layouts; drop policy if exists u on public.ecc_layouts;
  create policy r on public.ecc_layouts for select to authenticated using (workspace_id in (select ecc_private.my_workspaces('member')) and (user_id is null or user_id = (select auth.uid())));
  create policy i on public.ecc_layouts for insert to authenticated with check (user_id = (select auth.uid()) and workspace_id in (select ecc_private.my_workspaces('member')) or user_id is null and workspace_id in (select ecc_private.my_workspaces('executive')));
  create policy u on public.ecc_layouts for update to authenticated
    using (user_id = (select auth.uid()) and workspace_id in (select ecc_private.my_workspaces('member')) or user_id is null and workspace_id in (select ecc_private.my_workspaces('executive')))
    with check (user_id = (select auth.uid()) and workspace_id in (select ecc_private.my_workspaces('member')) or user_id is null and workspace_id in (select ecc_private.my_workspaces('executive')));
  grant select, insert, update on public.ecc_layouts to authenticated;
  -- comments
  drop policy if exists r on public.ecc_comments; drop policy if exists i on public.ecc_comments; drop policy if exists u on public.ecc_comments;
  create policy r on public.ecc_comments for select to authenticated using (workspace_id in (select ecc_private.my_workspaces('member'))
    and (not ecc_private.is_finance(entity_type) or workspace_id in (select ecc_private.my_workspaces('finance')))
    and (not ecc_private.is_exec_only(entity_type) or workspace_id in (select ecc_private.my_workspaces('executive'))));
  create policy i on public.ecc_comments for insert to authenticated with check (author_id = (select auth.uid()) and workspace_id in (select ecc_private.my_workspaces('edit'))
    and (not ecc_private.is_finance(entity_type) or workspace_id in (select ecc_private.my_workspaces('finance')))
    and (not ecc_private.is_exec_only(entity_type) or workspace_id in (select ecc_private.my_workspaces('executive'))));
  create policy u on public.ecc_comments for update to authenticated using (author_id = (select auth.uid()) and workspace_id in (select ecc_private.my_workspaces('edit'))) with check (author_id = (select auth.uid()));
  grant select, insert on public.ecc_comments to authenticated;
  grant update (body, mentions) on public.ecc_comments to authenticated;
  -- notifications
  drop policy if exists r on public.ecc_notifications; drop policy if exists u on public.ecc_notifications;
  create policy r on public.ecc_notifications for select to authenticated using (user_id = (select auth.uid()));
  create policy u on public.ecc_notifications for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
  grant select, update (read_at) on public.ecc_notifications to authenticated;
  -- audit and approvals are append-only and written by functions
  drop policy if exists r on public.ecc_audit;
  create policy r on public.ecc_audit for select to authenticated using (workspace_id in (select ecc_private.my_workspaces('member'))
    and (not ecc_private.is_finance(entity_type) or workspace_id in (select ecc_private.my_workspaces('finance')))
    and (not ecc_private.is_exec_only(entity_type) or workspace_id in (select ecc_private.my_workspaces('executive'))));
  grant select on public.ecc_audit to authenticated;
  drop policy if exists r on public.ecc_approvals;
  create policy r on public.ecc_approvals for select to authenticated using (workspace_id in (select ecc_private.my_workspaces('member'))
    and (not ecc_private.is_finance(entity_type) or workspace_id in (select ecc_private.my_workspaces('finance'))));
  grant select on public.ecc_approvals to authenticated;
  -- connections and synced items: executives
  drop policy if exists r on public.ecc_connections; drop policy if exists i on public.ecc_connections; drop policy if exists u on public.ecc_connections;
  create policy r on public.ecc_connections for select to authenticated using (workspace_id in (select ecc_private.my_workspaces('executive')));
  create policy i on public.ecc_connections for insert to authenticated with check (workspace_id in (select ecc_private.my_workspaces('executive')));
  create policy u on public.ecc_connections for update to authenticated using (workspace_id in (select ecc_private.my_workspaces('executive'))) with check (workspace_id in (select ecc_private.my_workspaces('executive')));
  grant select, insert (workspace_id, provider, enabled, config, interval_minutes), update (enabled, config, interval_minutes) on public.ecc_connections to authenticated;
  drop policy if exists r on public.ecc_sync_items; drop policy if exists u on public.ecc_sync_items;
  create policy r on public.ecc_sync_items for select to authenticated using (workspace_id in (select ecc_private.my_workspaces('executive')));
  create policy u on public.ecc_sync_items for update to authenticated using (workspace_id in (select ecc_private.my_workspaces('executive'))) with check (workspace_id in (select ecc_private.my_workspaces('executive')));
  grant select, update (linked_type, linked_id) on public.ecc_sync_items to authenticated;
  -- findings: written by the assistant, judged by executives
  drop policy if exists r on public.ecc_findings;
  create policy r on public.ecc_findings for select to authenticated using (workspace_id in (select ecc_private.my_workspaces('finance')));
  grant select on public.ecc_findings to authenticated;
end $$;

-- Functions the app calls ---------------------------------------------------------------------

-- One door for edits: applies a partial change only if the record is still the version the editor saw.
create or replace function public.ecc_save(p_table text, p_id uuid, p_version int, p_patch jsonb, p_reason text default null) returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare cols text; vals text; res jsonb;
begin
  if p_table not in ('people','products','product_pillars','glossary','requirements','agents','agent_payments','referral_partners','referral_projects',
    'contractors','accounts','opportunities','targets','metrics','scenarios','invoices','payments','expenses','cash_balances','milestones','decisions',
    'tasks','capacity','reviews','documents','layouts') then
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
    'tasks','task_dependencies','reviews','documents') then raise exception 'Unknown record type' using errcode = 'PT400'; end if;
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

create or replace function public.ecc_decide(p_id uuid, p_version int, p_action text, p_note text default null, p_final text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare d public.ecc_decisions; s text;
begin
  select * into d from public.ecc_decisions where id = p_id and workspace_id in (select ecc_private.my_workspaces('edit')) for update;
  if not found then raise exception 'That decision is not available' using errcode = 'PT404'; end if;
  if d.version <> p_version then raise exception 'Someone else changed this decision' using errcode = 'PT409', detail = to_jsonb(d)::text; end if;
  if p_action <> 'submit' and d.workspace_id not in (select ecc_private.my_workspaces('executive')) then
    raise exception 'Only executives can decide' using errcode = 'PT403'; end if;
  s := case
    when p_action = 'submit' and d.status in ('proposed','under_discussion','changes_requested') then 'awaiting_approval'
    when p_action = 'approve' and d.status = 'awaiting_approval' then 'approved'
    when p_action = 'reject' and d.status = 'awaiting_approval' then 'rejected'
    when p_action = 'request_changes' and d.status = 'awaiting_approval' then 'changes_requested'
    when p_action = 'implement' and d.status = 'approved' then 'implemented'
    when p_action = 'reopen' and d.status in ('approved','rejected','implemented') then 'under_discussion' end;
  if s is null then raise exception 'That step is not available from the current status' using errcode = 'PT409'; end if;
  if p_action = 'approve' and coalesce(btrim(p_final),'') = '' then raise exception 'Write the final decision before approving' using errcode = 'PT422'; end if;
  if p_action in ('reject','request_changes','reopen') and coalesce(btrim(p_note),'') = '' then raise exception 'Add a note saying why' using errcode = 'PT422'; end if;
  perform set_config('ecc.approval','1',true); perform set_config('ecc.reason', coalesce(p_note,''), true);
  update public.ecc_decisions set status = s,
    final_decision = case when p_action = 'approve' then p_final when p_action = 'reopen' then null else final_decision end,
    decided_at = case when p_action in ('approve','reject') then now() when p_action = 'reopen' then null else decided_at end,
    decided_by = case when p_action in ('approve','reject') then auth.uid() when p_action = 'reopen' then null else decided_by end
  where id = p_id;
  perform set_config('ecc.approval','',true);
  insert into public.ecc_approvals(workspace_id, entity_type, entity_id, action, note, actor) values (d.workspace_id,'decisions',p_id,p_action,coalesce(p_final,p_note),auth.uid());
  perform ecc_private.notify(d.workspace_id, ecc_private.executives(d.workspace_id), 'decision',
    case p_action when 'submit' then 'Needs approval: ' else 'Decision ' || replace(s,'_',' ') || ': ' end || d.title, 'decisions', p_id::text);
end $$;

create or replace function public.ecc_propose_plan(p_scenario uuid, p_version int, p_title text, p_reason text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare s public.ecc_scenarios; pid uuid; snap jsonb;
begin
  select * into s from public.ecc_scenarios where id = p_scenario and workspace_id in (select ecc_private.my_workspaces('executive'));
  if not found then raise exception 'Only executives can propose the official plan' using errcode = 'PT403'; end if;
  if s.version <> p_version then raise exception 'Someone else changed this scenario' using errcode = 'PT409', detail = to_jsonb(s)::text; end if;
  if coalesce(btrim(p_title),'') = '' or coalesce(btrim(p_reason),'') = '' then raise exception 'Give the plan a title and a reason' using errcode = 'PT422'; end if;
  perform 1 from public.ecc_workspaces where id = s.workspace_id for update;
  snap := jsonb_build_object('scenario', s.name, 'assumptions', s.assumptions,
    'targets', (select coalesce(jsonb_agg(jsonb_build_object('metric',metric,'year',year,'quarter',quarter,'target',target) order by sort, year, quarter),'[]') from public.ecc_targets where workspace_id = s.workspace_id),
    'products', (select coalesce(jsonb_agg(jsonb_build_object('name',name,'proposed_price',proposed_price,'approved_price',approved_price,'proposed_launch',proposed_launch,'approved_launch',approved_launch,'budget',budget) order by sort),'[]') from public.ecc_products where workspace_id = s.workspace_id));
  insert into public.ecc_plan_versions(workspace_id, number, title, reason, scenario_id, snapshot, proposed_by)
    select s.workspace_id, coalesce(max(number),0)+1, p_title, p_reason, s.id, snap, auth.uid() from public.ecc_plan_versions where workspace_id = s.workspace_id
    returning id into pid;
  insert into public.ecc_approvals(workspace_id, entity_type, entity_id, action, note, actor) values (s.workspace_id,'plan_versions',pid,'propose',p_reason,auth.uid());
  perform ecc_private.notify(s.workspace_id, ecc_private.executives(s.workspace_id), 'plan', 'Plan needs approval: ' || p_title, 'plan_versions', pid::text);
  return pid;
end $$;

create or replace function public.ecc_review_plan(p_id uuid, p_action text, p_note text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare v public.ecc_plan_versions; w public.ecc_workspaces;
begin
  select * into v from public.ecc_plan_versions where id = p_id and workspace_id in (select ecc_private.my_workspaces('executive'));
  if not found then raise exception 'Only executives can review the plan' using errcode = 'PT403'; end if;
  select * into w from public.ecc_workspaces where id = v.workspace_id for update;
  select * into v from public.ecc_plan_versions where id = p_id for update;
  if v.status <> 'proposed' then raise exception 'This version was already reviewed' using errcode = 'PT409'; end if;
  if p_action not in ('approve','reject') then raise exception 'Unknown action' using errcode = 'PT400'; end if;
  if p_action = 'approve' and w.require_second_approver and v.proposed_by = auth.uid() then
    raise exception 'The other executive has to approve this plan' using errcode = 'PT403'; end if;
  if p_action = 'reject' and coalesce(btrim(p_note),'') = '' then raise exception 'Add a note saying why' using errcode = 'PT422'; end if;
  perform set_config('ecc.reason', coalesce(p_note,''), true);
  if p_action = 'approve' then update public.ecc_plan_versions set status = 'superseded' where workspace_id = v.workspace_id and status = 'official'; end if;
  update public.ecc_plan_versions set status = case p_action when 'approve' then 'official' else 'rejected' end, reviewed_by = auth.uid(), reviewed_at = now(), review_note = p_note where id = p_id;
  insert into public.ecc_approvals(workspace_id, entity_type, entity_id, action, note, actor) values (v.workspace_id,'plan_versions',p_id,p_action,p_note,auth.uid());
  perform ecc_private.notify(v.workspace_id, ecc_private.executives(v.workspace_id), 'plan', 'Plan ' || case p_action when 'approve' then 'approved: ' else 'rejected: ' end || v.title, 'plan_versions', p_id::text);
end $$;

create or replace function public.ecc_review_milestone(p_id uuid, p_version int, p_kind text, p_action text, p_note text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare m public.ecc_milestones;
begin
  select * into m from public.ecc_milestones where id = p_id and workspace_id in (select ecc_private.my_workspaces('executive')) for update;
  if not found then raise exception 'Only executives can approve milestones and payments' using errcode = 'PT403'; end if;
  if m.version <> p_version then raise exception 'Someone else changed this milestone' using errcode = 'PT409', detail = to_jsonb(m)::text; end if;
  if p_action = 'reject' and coalesce(btrim(p_note),'') = '' then raise exception 'Add a note saying why' using errcode = 'PT422'; end if;
  perform set_config('ecc.approval','1',true); perform set_config('ecc.reason', coalesce(p_note,''), true);
  if p_kind = 'acceptance' and p_action in ('approve','reject') then
    if p_action = 'approve' then
      if coalesce(btrim(m.acceptance_criteria),'') = '' or m.owner_id is null or m.due_date is null then
        raise exception 'Set an owner, a deadline and acceptance criteria first' using errcode = 'PT422'; end if;
      if m.dev_status <> 'delivered' or m.test_result <> 'passed' then raise exception 'It has to be delivered and pass testing first' using errcode = 'PT422'; end if;
    end if;
    update public.ecc_milestones set acceptance_status = case p_action when 'approve' then 'approved' else 'rejected' end where id = p_id;
  elsif p_kind = 'payment' and p_action in ('approve','reject') and m.payment_status = 'requested' then
    if p_action = 'approve' and m.payment_amount is null then raise exception 'Enter the payment amount first' using errcode = 'PT422'; end if;
    update public.ecc_milestones set payment_status = case p_action when 'approve' then 'approved' else 'rejected' end where id = p_id;
  elsif p_kind = 'payment' and p_action = 'paid' and m.payment_status = 'approved' then
    update public.ecc_milestones set payment_status = 'paid' where id = p_id;
  elsif p_kind = 'payment' and p_action = 'reopen' and m.payment_status = 'rejected' then
    update public.ecc_milestones set payment_status = 'not_requested' where id = p_id;
  else raise exception 'That step is not available from the current status' using errcode = 'PT409'; end if;
  perform set_config('ecc.approval','',true);
  insert into public.ecc_approvals(workspace_id, entity_type, entity_id, action, note, actor) values (m.workspace_id,'milestones',p_id,p_kind||'_'||p_action,p_note,auth.uid());
end $$;

create or replace function public.ecc_resolve_comment(p_id uuid, p_resolved boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare c public.ecc_comments;
begin
  select * into c from public.ecc_comments where id = p_id and parent_id is null and workspace_id in (select ecc_private.my_workspaces('edit'));
  if not found or (ecc_private.is_finance(c.entity_type) and c.workspace_id not in (select ecc_private.my_workspaces('finance')))
    or (ecc_private.is_exec_only(c.entity_type) and c.workspace_id not in (select ecc_private.my_workspaces('executive'))) then
    raise exception 'That discussion is not available' using errcode = 'PT404'; end if;
  perform set_config('ecc.approval','1',true);
  update public.ecc_comments set resolved_at = case when p_resolved then now() end, resolved_by = case when p_resolved then auth.uid() end where id = p_id;
  perform set_config('ecc.approval','',true);
end $$;

create or replace function public.ecc_review_finding(p_id uuid, p_accept boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  update public.ecc_findings set status = case when p_accept then 'accepted' else 'dismissed' end, reviewed_by = auth.uid(), reviewed_at = now()
  where id = p_id and workspace_id in (select ecc_private.my_workspaces('executive'));
  if not found then raise exception 'Only executives can review findings' using errcode = 'PT403'; end if;
end $$;

-- Joins the caller to workspaces that invited their confirmed email address.
create or replace function public.ecc_accept_invites() returns int
language plpgsql security definer set search_path = '' as $$
declare i public.ecc_invites; e text; n int := 0;
begin
  select lower(email) into e from auth.users where id = auth.uid() and email_confirmed_at is not null;
  if e is null then return 0; end if;
  for i in select * from public.ecc_invites where lower(email) = e and accepted_at is null for update loop
    insert into public.ecc_members(workspace_id, user_id, display_name, role, can_view_finance)
      values (i.workspace_id, auth.uid(), i.display_name, i.role, i.can_view_finance) on conflict do nothing;
    update public.ecc_invites set accepted_at = now() where id = i.id;
    update public.ecc_people set user_id = auth.uid() where workspace_id = i.workspace_id and name = i.display_name and user_id is null;
    n := n + 1;
  end loop;
  return n;
end $$;

do $$ declare f record; begin
  for f in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname like 'ecc\_%' loop
    execute format('revoke all on function %s from public, anon', f.sig);
    execute format('grant execute on function %s to authenticated, service_role', f.sig);
  end loop;
  -- Trigger bodies and the notifier are internal.
  revoke all on all functions in schema ecc_private from public, anon, authenticated;
  grant execute on function ecc_private.my_workspaces(text), ecc_private.is_finance(text), ecc_private.is_exec_only(text) to authenticated;
end $$;

-- Realtime: both executives see each other's edits. Row security still applies to every message.
do $$ declare t text; begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    for t in select tablename from pg_tables where schemaname = 'public' and tablename like 'ecc\_%' loop
      if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
        execute format('alter publication supabase_realtime add table public.%I', t);
      end if;
    end loop;
  end if;
end $$;
