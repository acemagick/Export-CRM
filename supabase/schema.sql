-- Export CRM database for a NEW Supabase project.
-- Run it once: Supabase > SQL Editor > New query > paste everything > Run.
-- NEVER run this in the original Acemagick CRM project.
-- Safe to run again: it does not erase data.

-- 1) Put the owner's email here. This person becomes the first Admin.
create table if not exists public.app_settings (id text primary key default 'one' check (id = 'one'), owner_email text not null);
do $$
declare v_owner text := lower('PUT-OWNER-EMAIL-HERE');
begin
  if to_regclass('public.companies') is not null then raise exception 'This looks like the original CRM project. Use a NEW project.'; end if;
  if v_owner !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'Write the owner email near the top of this script first.'; end if;
  insert into public.app_settings (owner_email) values (v_owner) on conflict (id) do update set owner_email = excluded.owner_email;
end $$;

-- 2) People
create table if not exists public.roles (
  id uuid primary key default gen_random_uuid(), name text not null, description text default '',
  record_scope text not null default 'own', permissions jsonb not null default '{}', is_system boolean not null default false, created_at timestamptz not null default now());
create table if not exists public.users (
  id uuid primary key references auth.users (id) on delete cascade, name text not null, email text not null, phone text default '',
  role text not null default 'Agent' check (role in ('Admin', 'Agent')), role_id uuid references public.roles (id) on delete set null,
  status text not null default 'active' check (status in ('active', 'removed')), memberships jsonb not null default '[]', created_at timestamptz not null default now());
create table if not exists public.invitations (
  id uuid primary key default gen_random_uuid(), email text default '', phone text default '', token text not null unique,
  role_id uuid references public.roles (id) on delete set null, status text not null default 'pending', expires_at timestamptz not null, created_at timestamptz not null default now());

-- 3) CRM records. Every table has the same shape: an id and the record itself.
do $$
declare t text;
begin
  foreach t in array array['leads','pipelines','tunnels','org_departments','calls','email_messages','quotations','proformas','invoices','products','custom_fields','entities','entity_items','menu_orders','company_profile','email_config','whatsapp_config'] loop
    execute format('create table if not exists public.%I (id text primary key default ''one'', data jsonb not null default ''{}'', created_at timestamptz not null default now(), updated_at timestamptz not null default now())', t);
  end loop;
  foreach t in array array['quotations','proformas','invoices'] loop
    execute format('create unique index if not exists %I on public.%I ((data->>''number''))', t || '_number_key', t);
    execute format('create index if not exists %I on public.%I ((data->>''leadId''))', t || '_lead_idx', t);
  end loop;
end $$;
create index if not exists leads_assigned_idx on public.leads ((data->>'assignedTo'));
create index if not exists entity_items_entity_idx on public.entity_items ((data->>'entityId'));

-- 4) Who may do what. These helpers are used by all rules below.
create or replace function public.is_active() returns boolean language sql stable security definer set search_path = '' as
$$ select exists (select 1 from public.users where id = auth.uid() and status = 'active') $$;
create or replace function public.is_admin() returns boolean language sql stable security definer set search_path = '' as
$$ select exists (select 1 from public.users where id = auth.uid() and status = 'active' and role = 'Admin') $$;
create or replace function public.my_scope() returns text language sql stable security definer set search_path = '' as
$$ select r.record_scope from public.users u join public.roles r on r.id = u.role_id where u.id = auth.uid() and u.status = 'active' $$;
create or replace function public.has_right(p_area text, p_action text) returns boolean language sql stable security definer set search_path = '' as
$$ select public.is_admin() or coalesce((select (r.permissions->p_area->>p_action)::boolean from public.users u join public.roles r on r.id = u.role_id where u.id = auth.uid() and u.status = 'active'), false) $$;
-- Leads, purchases, expenses and other records that have a responsible person
create or replace function public.can_record(p_data jsonb, p_action text) returns boolean language sql stable security definer set search_path = '' as
$$ select public.is_admin() or (public.has_right('leads', p_action) and (coalesce(public.my_scope(), 'own') <> 'own' or p_data->>'assignedTo' = auth.uid()::text)) $$;
-- Quotations, PIs and invoices follow their lead, or the person who made them
create or replace function public.can_document(p_data jsonb) returns boolean language sql stable security definer set search_path = '' as
$$ select public.is_admin() or (public.is_active() and (p_data->>'createdBy' = auth.uid()::text or coalesce(public.my_scope(), 'own') = 'all'
     or exists (select 1 from public.leads l where l.id = p_data->>'leadId' and public.can_record(l.data, 'view')))) $$;

-- 5) New logins: only the owner, or a person with a valid invitation link
create or replace function public.handle_new_user() returns trigger language plpgsql security definer set search_path = '' as $$
declare v_name text := coalesce(nullif(trim(new.raw_user_meta_data->>'full_name'), ''), new.email); v_inv public.invitations;
begin
  if lower(new.email) = (select owner_email from public.app_settings) and not exists (select 1 from public.users where role = 'Admin') then
    insert into public.users (id, name, email, role, memberships) values (new.id, v_name, new.email, 'Admin', '[{"deptId":"org_root","role":"head","isPrimary":true}]');
    return new;
  end if;
  select * into v_inv from public.invitations where token = new.raw_user_meta_data->>'invite_token' and status = 'pending' and expires_at > now()
    and (coalesce(email, '') = '' or lower(email) = lower(new.email)) for update;
  if not found then raise exception 'NOT_INVITED'; end if;
  update public.invitations set status = 'accepted' where id = v_inv.id;
  insert into public.users (id, name, email, phone, role, role_id) values (new.id, v_name, new.email, coalesce(v_inv.phone, ''), 'Agent',
    coalesce(v_inv.role_id, (select id from public.roles where is_system order by created_at limit 1)));
  return new;
end $$;
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users for each row execute function public.handle_new_user();

create or replace function public.keep_one_admin() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if old.role = 'Admin' and old.status = 'active' and (new.role <> 'Admin' or new.status <> 'active') and not exists (select 1 from public.users where role = 'Admin' and status = 'active' and id <> old.id)
    then raise exception 'At least one active Admin is needed'; end if;
  return new;
end $$;
drop trigger if exists keep_one_admin on public.users;
create trigger keep_one_admin before update on public.users for each row execute function public.keep_one_admin();

create or replace function public.get_invitation_by_token(p_token text) returns table (id uuid, email text, phone text, status text, expires_at timestamptz) language sql stable security definer set search_path = '' as
$$ select id, email, phone, status, expires_at from public.invitations where token = p_token and length(p_token) >= 16 $$;

-- 6) Saving. All CRM records are written through these two functions, so every
--    change is checked here even if somebody bypasses the screens.
create or replace function public.save_rows(p_table text, p_rows jsonb) returns jsonb language plpgsql security definer set search_path = '' as $$
declare r jsonb; v_id text; v_new jsonb; v_old jsonb; v_ok boolean; v_out jsonb := '[]'; v_prefix text; v_no text; v_me text := auth.uid()::text;
begin
  if not public.is_active() then raise exception 'You are not signed in, or your access was removed'; end if;
  if p_table not in ('leads','pipelines','tunnels','org_departments','calls','email_messages','quotations','proformas','invoices','products','custom_fields','entities','entity_items','menu_orders','company_profile','email_config','whatsapp_config') then raise exception 'Unknown table'; end if;
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) > 5000 then raise exception 'Too many rows, or a wrong format'; end if;
  if p_table in ('quotations', 'proformas', 'invoices') then perform pg_advisory_xact_lock(hashtext('number:' || p_table)); end if;
  for r in select value from jsonb_array_elements(p_rows) loop
    v_id := case when p_table in ('company_profile', 'email_config', 'whatsapp_config') then 'one' else r->>'id' end; v_new := r->'data';
    if coalesce(v_id, '') = '' or jsonb_typeof(v_new) <> 'object' then raise exception 'A row has no id or no data'; end if;
    execute format('select data from public.%I where id = $1 for update', p_table) into v_old using v_id;
    v_ok := case
      when p_table in ('leads', 'entity_items') then case when v_old is null then public.has_right('leads', 'create') else public.can_record(v_old, 'edit') end
      when p_table in ('quotations', 'proformas', 'invoices') then case when v_old is not null then public.can_document(v_old)
        when coalesce(v_new->>'leadId', '') = '' then true else exists (select 1 from public.leads l where l.id = v_new->>'leadId' and public.can_record(l.data, 'view')) end
      when p_table = 'menu_orders' then v_id = v_me
      when p_table in ('calls', 'email_messages') then true
      else public.is_admin() end;
    if not v_ok then raise exception 'You do not have the right to change this record'; end if;
    if p_table in ('quotations', 'proformas', 'invoices') then
      if v_old is null then
        v_new := v_new || jsonb_build_object('createdBy', v_me);
        v_prefix := case p_table when 'quotations' then 'Q-' when 'proformas' then 'PI-' else 'INV-' end;
        -- If another person has just used this number, take the next free one.
        execute format('select case when coalesce($1, '''') = '''' or exists (select 1 from public.%1$I where data->>''number'' = $1) then $2 || lpad((coalesce(max((substring(data->>''number'' from ''(\d{1,9})$''))::int) filter (where coalesce(data->>''fromTally'', '''') <> ''true''), 0) + 1)::text, greatest(3, length((coalesce(max((substring(data->>''number'' from ''(\d{1,9})$''))::int) filter (where coalesce(data->>''fromTally'', '''') <> ''true''), 0) + 1)::text)), ''0'') else $1 end from public.%1$I', p_table) into v_no using v_new->>'number', v_prefix;
        v_new := v_new || jsonb_build_object('number', v_no);
      else
        v_new := v_new || jsonb_build_object('number', v_old->'number', 'createdBy', coalesce(v_old->'createdBy', 'null'));
      end if;
    end if;
    execute format('insert into public.%I (id, data) values ($1, $2) on conflict (id) do update set data = excluded.data, updated_at = now()', p_table) using v_id, v_new;
    v_out := v_out || jsonb_build_object('id', v_id, 'data', v_new);
  end loop;
  return v_out;
end $$;

create or replace function public.delete_rows(p_table text, p_ids text[]) returns int language plpgsql security definer set search_path = '' as $$
declare v_id text; v_old jsonb; v_ok boolean; n int := 0;
begin
  if not public.is_active() then raise exception 'You are not signed in, or your access was removed'; end if;
  if p_table in ('proformas', 'invoices') then raise exception 'PIs and invoices are cancelled, not deleted'; end if;
  if p_table not in ('leads','pipelines','tunnels','org_departments','calls','email_messages','quotations','products','custom_fields','entities','entity_items','menu_orders') then raise exception 'Unknown table'; end if;
  foreach v_id in array p_ids loop
    execute format('select data from public.%I where id = $1 for update', p_table) into v_old using v_id;
    continue when v_old is null;
    v_ok := case when p_table = 'leads' then public.can_record(v_old, 'delete') when p_table = 'quotations' then public.can_document(v_old) when p_table = 'menu_orders' then v_id = auth.uid()::text when p_table in ('calls', 'email_messages') then true else public.is_admin() end;
    if not v_ok then raise exception 'You do not have the right to delete this record'; end if;
    execute format('delete from public.%I where id = $1', p_table) using v_id; n := n + 1;
  end loop;
  return n;
end $$;

-- 7) Reading rules (row level security). There are no direct write rules for CRM records.
do $$
declare t text; v_rule text;
begin
  foreach t in array array['app_settings','roles','users','invitations','leads','pipelines','tunnels','org_departments','calls','email_messages','quotations','proformas','invoices','products','custom_fields','entities','entity_items','menu_orders','company_profile','email_config','whatsapp_config'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('drop policy if exists read_rows on public.%I', t);
    if t = 'app_settings' then continue; end if;
    v_rule := case when t in ('leads', 'entity_items') then 'public.can_record(data, ''view'')' when t in ('quotations', 'proformas', 'invoices') then 'public.can_document(data)'
      when t = 'menu_orders' then 'id = (select auth.uid())::text' when t = 'whatsapp_config' then '(select public.has_right(''whatsapp'', ''view''))' when t = 'invitations' then '(select public.is_admin())' else '(select public.is_active())' end;
    execute format('grant select on public.%I to authenticated', t);
    execute format('create policy read_rows on public.%I for select to authenticated using (%s)', t, v_rule);
  end loop;
  foreach t in array array['roles', 'users', 'invitations'] loop
    execute format('drop policy if exists admin_insert on public.%I', t); execute format('drop policy if exists admin_update on public.%I', t); execute format('drop policy if exists admin_delete on public.%I', t);
    execute format('grant update on public.%I to authenticated', t);
    execute format('create policy admin_update on public.%I for update to authenticated using ((select public.is_admin())) with check ((select public.is_admin()))', t);
    if t = 'users' then continue; end if; -- people are added only by the login trigger
    execute format('grant insert, delete on public.%I to authenticated', t);
    execute format('create policy admin_insert on public.%I for insert to authenticated with check ((select public.is_admin()))', t);
    execute format('create policy admin_delete on public.%I for delete to authenticated using ((select public.is_admin()))', t);
  end loop;
end $$;
revoke all on function public.save_rows(text, jsonb), public.delete_rows(text, text[]), public.get_invitation_by_token(text), public.handle_new_user(), public.keep_one_admin(), public.is_active(), public.is_admin(), public.my_scope(), public.has_right(text, text), public.can_record(jsonb, text), public.can_document(jsonb) from public, anon, authenticated;
grant execute on function public.save_rows(text, jsonb), public.delete_rows(text, text[]), public.is_active(), public.is_admin(), public.my_scope(), public.has_right(text, text), public.can_record(jsonb, text), public.can_document(jsonb) to authenticated;
grant execute on function public.get_invitation_by_token(text) to anon, authenticated;

-- 8) Live updates between users
do $$
declare t text;
begin
  foreach t in array array['users','roles','invitations','leads','pipelines','tunnels','org_departments','calls','email_messages','quotations','proformas','invoices','products','custom_fields','entities','entity_items','menu_orders','company_profile','email_config','whatsapp_config'] loop
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then execute format('alter publication supabase_realtime add table public.%I', t); end if;
  end loop;
end $$;

-- Tally link. Status and settings are read by Admins only. The link program beside Tally has its own
-- secret key; only a fingerprint of the key is stored, and the key opens nothing except these functions.
create table if not exists public.tally_state (id text primary key, data jsonb not null default '{}', updated_at timestamptz not null default now());
create table if not exists public.tally_links (id text primary key, data jsonb not null default '{}', updated_at timestamptz not null default now());
create table if not exists public.tally_key (id text primary key default 'one' check (id = 'one'), key_hash text not null, created_at timestamptz not null default now());
create index if not exists tally_links_guid_idx on public.tally_links ((data->'main'->>'guid'));
create index if not exists tally_links_bill_idx on public.tally_links ((data->>'bill'));
insert into public.tally_state (id, data) values ('version', '{"v":4}') on conflict (id) do update set data = excluded.data; -- 2 = expenses, 3 = PIs, 4 = sent when made, not only when paid
do $$
declare t text;
begin
  foreach t in array array['tally_state', 'tally_links', 'tally_key'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('drop policy if exists read_rows on public.%I', t);
    if t <> 'tally_key' then execute format('grant select on public.%I to authenticated', t); execute format('create policy read_rows on public.%I for select to authenticated using ((select public.is_admin()))', t); end if;
  end loop;
end $$;

-- For Admins, from the Integrations page
create or replace function public.tally_connect(p_key text) returns void language plpgsql security definer set search_path = '' as $$
declare v_ms bigint := (extract(epoch from clock_timestamp()) * 1000)::bigint;
begin
  if not public.is_admin() then raise exception 'Only an Admin can connect Tally'; end if;
  if p_key !~ '^[0-9a-f]{40,}$' then raise exception 'The key is too short'; end if;
  insert into public.tally_key (id, key_hash) values ('one', encode(sha256(convert_to(p_key, 'UTF8')), 'hex')) on conflict (id) do update set key_hash = excluded.key_hash, created_at = now();
  insert into public.tally_state (id, data) values ('conn', jsonb_build_object('id', left(md5(random()::text), 8), 'owner', auth.uid(), 'createdAt', v_ms, 'startedOn', to_char(now() at time zone 'Asia/Kolkata', 'YYYY-MM-DD'), 'settings', '{}'::jsonb, 'on', true))
    on conflict (id) do update set data = (public.tally_state.data - 'job' - 'seenAt' - 'tallyAt' - 'problem') || jsonb_build_object('on', true, 'owner', auth.uid()), updated_at = now();
end $$;
create or replace function public.tally_disconnect() returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'Only an Admin can do this'; end if;
  delete from public.tally_key; update public.tally_state set data = (data - 'job' - 'seenAt' - 'tallyAt') || '{"on":false}', updated_at = now() where id = 'conn';
end $$;
create or replace function public.tally_settings(p_settings jsonb, p_again boolean default false) returns void language plpgsql security definer set search_path = '' as $$
declare v_old jsonb;
begin
  if not public.is_admin() then raise exception 'Only an Admin can do this'; end if;
  if jsonb_typeof(p_settings) <> 'object' or length(p_settings::text) > 5000 then raise exception 'Wrong settings'; end if;
  select data into v_old from public.tally_state where id = 'conn' for update; if v_old is null then raise exception 'Connect Tally first'; end if;
  if coalesce(v_old->'settings'->>'company', '') <> coalesce(p_settings->>'company', '') then
    -- Another company: read its names, and start again with the entries of the CRM
    v_old := v_old - 'cursor' - 'namesOf' - 'namesGot' || jsonb_build_object('startedOn', to_char(now() at time zone 'Asia/Kolkata', 'YYYY-MM-DD')); delete from public.tally_links where coalesce(data->>'origin', '') <> 'tally'; delete from public.tally_state where id = 'names';
  elsif p_again then v_old := v_old - 'namesOf' - 'namesGot'; end if;
  update public.tally_state set data = v_old || jsonb_build_object('settings', p_settings), updated_at = now() where id = 'conn';
end $$;
create or replace function public.tally_retry(p_id text) returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then raise exception 'Only an Admin can do this'; end if;
  update public.tally_links set data = data || jsonb_build_object('docAt', '', 'status', 'sending', 'error', '') || case when data ? 'main' and coalesce(data->>'origin', '') <> 'tally' then jsonb_build_object('main', (data->'main') || '{"hash":""}') else '{}'::jsonb end, updated_at = now() where id = p_id;
end $$;

-- For the link program, with its key
create or replace function public.tally_check(p_key text) returns void language plpgsql stable security definer set search_path = '' as $$
begin if not exists (select 1 from public.tally_key where key_hash = encode(sha256(convert_to(coalesce(p_key, ''), 'UTF8')), 'hex')) then raise exception 'TALLY_KEY'; end if; end $$;
create or replace function public.tally_load(p_key text, p_names boolean default false) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_conn jsonb; v_work jsonb := '[]'; v_set jsonb; v_from bigint;
begin
  perform public.tally_check(p_key); select data into v_conn from public.tally_state where id = 'conn'; v_set := v_conn->'settings';
  if coalesce((v_set->>'ready')::boolean, false) then
    v_from := coalesce(nullif(v_set->>'fromTs', '')::numeric::bigint, (v_conn->>'createdAt')::numeric::bigint);
    select coalesce(jsonb_agg(w order by w->'doc'->'createdAt'), '[]') into v_work from (
      (select jsonb_build_object('kind', 'invoice', 'doc', i.data || jsonb_build_object('id', i.id), 'link', l.data) w from public.invoices i left join public.tally_links l on l.id = 'invoice:' || i.id
        where (i.data->>'status' = 'paid' or (i.data->>'status' = 'unpaid' and v_set->>'saleWhen' = 'made') or l.id is not null) and (l.id is null or l.data->>'docAt' is distinct from i.data->>'updatedAt')
          and (l.id is not null or greatest(coalesce(nullif(i.data->>'createdAt', '')::numeric, 0), coalesce(nullif(i.data->>'paidAt', '')::numeric, 0))   >= v_from) order by i.created_at limit 20)
      union all
      (select jsonb_build_object('kind', 'proforma', 'doc', i.data || jsonb_build_object('id', i.id), 'link', l.data) from public.proformas i left join public.tally_links l on l.id = 'proforma:' || i.id
        where coalesce(v_set->>'pi', 'made') <> 'no' and (l.id is null or l.data->>'docAt' is distinct from i.data->>'updatedAt')
          and (l.id is not null or (i.data->>'status' <> 'cancelled' and (i.data->>'status' <> 'draft' or coalesce(v_set->>'pi', 'made') = 'made') and coalesce(nullif(i.data->>'createdAt', '')::numeric, 0) >= v_from)) order by i.created_at limit 20)
      union all
      (select jsonb_build_object('kind', 'purchase', 'doc', p.data || jsonb_build_object('id', p.id), 'link', l.data) from public.entity_items p left join public.tally_links l on l.id = 'purchase:' || p.id left join lateral (select g->>'type' as type from public.entities e, jsonb_array_elements(e.data->'pipelines') f, jsonb_array_elements(f->'stages') g where e.id = 'purchases' and g->>'id' = p.data->>'stage' limit 1) g on true
        where p.data->>'entityId' = 'purchases' and (l.id is null or l.data->>'docAt' is distinct from p.data->>'updatedAt')
          and (l.id is not null or (greatest(coalesce(nullif(p.data->>'createdAt', '')::numeric, 0), case when g.type = 'success' then coalesce(nullif(p.data->>'closedAt', '')::numeric, 0) else 0 end) >= v_from
            and (coalesce(g.type, '') = 'success' or (coalesce(v_set->>'buyWhen', 'made') <> 'paid' and coalesce(g.type, '') <> 'failed')))) order by p.created_at limit 20)
      union all
      (select jsonb_build_object('kind', 'expense', 'doc', p.data || jsonb_build_object('id', p.id), 'link', l.data) from public.entity_items p left join public.tally_links l on l.id = 'expense:' || p.id left join lateral (select g->>'type' as type from public.entities e, jsonb_array_elements(e.data->'pipelines') f, jsonb_array_elements(f->'stages') g where e.id = 'expenses' and g->>'id' = p.data->>'stage' limit 1) g on true
        where p.data->>'entityId' = 'expenses' and coalesce(v_set->>'exp', 'true') <> 'false' and (l.id is null or l.data->>'docAt' is distinct from p.data->>'updatedAt')
          and (l.id is not null or (greatest(coalesce(nullif(p.data->>'createdAt', '')::numeric, 0), case when g.type = 'success' then coalesce(nullif(p.data->>'closedAt', '')::numeric, 0) else 0 end) >= v_from
            and (coalesce(g.type, '') = 'success' or (coalesce(v_set->>'buyWhen', 'made') <> 'paid' and coalesce(g.type, '') <> 'failed')))) order by p.created_at limit 20)) x;
  end if;
  return jsonb_build_object('v', 4, 'conn', v_conn, 'work', v_work, 'entity', (select data from public.entities where id = 'purchases'), 'expense', (select data from public.entities where id = 'expenses'), 'fields', (select coalesce(jsonb_agg(data || jsonb_build_object('id', id)), '[]') from public.custom_fields where data->>'entity' in ('purchases', 'expenses')))
    || case when p_names then jsonb_build_object('names', '{"ledgers":[],"items":[],"units":[],"vtypes":[],"groups":[]}'::jsonb || coalesce((select data from public.tally_state where id = 'names'), '{}')) else '{}'::jsonb end;
end $$;
create or replace function public.tally_find(p_key text, p_ids text[], p_guids text[], p_bills text[], p_products boolean) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_links jsonb; v_keys text[];
begin
  perform public.tally_check(p_key);
  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'data', data)), '[]'), coalesce(array_agg(id), '{}') into v_links, v_keys from public.tally_links where id = any(p_ids) or data->'main'->>'guid' = any(p_guids) or data->>'bill' = any(p_bills);
  v_keys := v_keys || p_ids;
  return jsonb_build_object('links', v_links, 'docs', (select coalesce(jsonb_object_agg(k, d), '{}') from (
      select 'invoice:' || id k, data || jsonb_build_object('id', id) d from public.invoices where 'invoice:' || id = any(v_keys) union all
      select 'proforma:' || id, data || jsonb_build_object('id', id) from public.proformas where 'proforma:' || id = any(v_keys) union all
      select 'purchase:' || id, data || jsonb_build_object('id', id) from public.entity_items where data->>'entityId' = 'purchases' and 'purchase:' || id = any(v_keys) union all
      select 'expense:' || id, data || jsonb_build_object('id', id) from public.entity_items where data->>'entityId' = 'expenses' and 'expense:' || id = any(v_keys)) x),
    'products', case when p_products then (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', data->'name', 'tax', data->'tax', 'hsn', data->'hsn', 'unit', data->'unit')), '[]') from public.products) else '[]'::jsonb end);
end $$;
create or replace function public.tally_save(p_key text, p_was text, p_conn jsonb, p_names jsonb, p_add jsonb, p_links jsonb, p_docs jsonb) returns boolean language plpgsql security definer set search_path = '' as $$
declare v_conn jsonb; r jsonb; v_no text; v_try text; n int;
begin
  perform public.tally_check(p_key); select data into v_conn from public.tally_state where id = 'conn' for update;
  if coalesce(v_conn->'job'->>'id', '') <> coalesce(p_was, '') then return false; end if; -- an old answer, or a second copy of the link
  update public.tally_state set data = jsonb_strip_nulls(data || (p_conn - 'settings' - 'id' - 'owner' - 'on' - 'createdAt' - 'startedOn')), updated_at = now() where id = 'conn';
  if p_names <> '{}' then insert into public.tally_state (id, data) values ('names', p_names) on conflict (id) do update set data = public.tally_state.data || excluded.data, updated_at = now(); end if;
  for r in select value from jsonb_array_elements(p_add) loop
    update public.tally_state set data = jsonb_set(data, array[r->>0], coalesce(data->(r->>0), '[]') || jsonb_build_array(r->1)), updated_at = now() where id = 'names' and r->>0 in ('ledgers', 'items', 'units');
  end loop;
  for r in select value from jsonb_array_elements(p_docs) loop
    if r->>'kind' = 'invoice' then
      if exists (select 1 from public.invoices where id = r->>'id') then update public.invoices set data = data || ((r->'data') - 'number' - 'createdBy'), updated_at = now() where id = r->>'id';
      elsif (r->>'isNew')::boolean then
        perform pg_advisory_xact_lock(hashtext('number:invoices')); v_no := r->'data'->>'number'; v_try := v_no; n := 1;
        while exists (select 1 from public.invoices where data->>'number' = v_try) loop v_try := 'T-' || v_no || case when n > 1 then '-' || n else '' end; n := n + 1; end loop;
        insert into public.invoices (id, data) values (r->>'id', (r->'data') || jsonb_build_object('number', v_try));
      end if;
    elsif r->>'kind' = 'proforma' then
      if exists (select 1 from public.proformas where id = r->>'id') then update public.proformas set data = data || ((r->'data') - 'number' - 'createdBy'), updated_at = now() where id = r->>'id';
      elsif (r->>'isNew')::boolean then
        perform pg_advisory_xact_lock(hashtext('number:proformas')); v_no := r->'data'->>'number'; v_try := v_no; n := 1;
        while exists (select 1 from public.proformas where data->>'number' = v_try) loop v_try := 'T-' || v_no || case when n > 1 then '-' || n else '' end; n := n + 1; end loop;
        insert into public.proformas (id, data) values (r->>'id', (r->'data') || jsonb_build_object('number', v_try));
      end if;
    elsif r->>'kind' = 'purchase' then
      if exists (select 1 from public.entity_items where id = r->>'id') then update public.entity_items set data = data || ((r->'data') - 'entityId' - 'no'), updated_at = now() where id = r->>'id' and data->>'entityId' = 'purchases';
      elsif (r->>'isNew')::boolean then
        insert into public.entity_items (id, data) select r->>'id', (r->'data') || jsonb_build_object('entityId', 'purchases', 'no', coalesce(max((data->>'no')::numeric), 0) + 1) from public.entity_items where data->>'entityId' = 'purchases';
      end if;
    elsif r->>'kind' = 'expense' then
      if exists (select 1 from public.entity_items where id = r->>'id') then update public.entity_items set data = data || ((r->'data') - 'entityId' - 'no'), updated_at = now() where id = r->>'id' and data->>'entityId' = 'expenses';
      elsif (r->>'isNew')::boolean then
        insert into public.entity_items (id, data) select r->>'id', (r->'data') || jsonb_build_object('entityId', 'expenses', 'no', coalesce(max((data->>'no')::numeric), 0) + 1) from public.entity_items where data->>'entityId' = 'expenses';
      end if;
    end if;
  end loop;
  for r in select value from jsonb_array_elements(p_links) loop
    insert into public.tally_links (id, data) values (r->>'id', r->'data') on conflict (id) do update set data = excluded.data, updated_at = now();
  end loop;
  return true;
end $$;
revoke all on function public.tally_connect(text), public.tally_disconnect(), public.tally_settings(jsonb, boolean), public.tally_retry(text), public.tally_check(text), public.tally_load(text, boolean), public.tally_find(text, text[], text[], text[], boolean), public.tally_save(text, text, jsonb, jsonb, jsonb, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.tally_connect(text), public.tally_disconnect(), public.tally_settings(jsonb, boolean), public.tally_retry(text) to authenticated;
grant execute on function public.tally_load(text, boolean), public.tally_find(text, text[], text[], text[], boolean), public.tally_save(text, text, jsonb, jsonb, jsonb, jsonb, jsonb) to anon;

-- 9) Starting data
insert into public.roles (name, description, record_scope, permissions, is_system) select 'Sales Agent', 'Sees and edits own leads', 'own', '{"leads":{"view":true,"create":true,"edit":true,"delete":false,"import":false,"export":false},"whatsapp":{"view":true,"send":true},"company_structure":{"view":true},"roles_permissions":{"view":false}}', true where not exists (select 1 from public.roles);
insert into public.org_departments (id, data) values ('org_root', '{"id":"org_root","name":"Company","parentId":null,"headUserId":null,"deputyUserId":null}') on conflict (id) do nothing;
insert into public.pipelines (id, data) values ('p1', '{"id":"p1","name":"Main Sales","stages":[{"id":"new","label":"New Lead","color":"#818CF8","bg":"#EEF2FF"},{"id":"contacted","label":"Contacted","color":"#38BDF8","bg":"#F0F9FF"},{"id":"qualified","label":"Qualified","color":"#10B981","bg":"#ECFDF5"},{"id":"proposal","label":"Proposal Sent","color":"#FBBF24","bg":"#FFFBEB"},{"id":"negotiation","label":"Negotiation","color":"#FB923C","bg":"#FFF7ED"},{"id":"won","label":"Won","color":"#059669","bg":"#D1FAE5","type":"success"},{"id":"lost","label":"Lost","color":"#F87171","bg":"#FEF2F2","type":"failed"}]}') on conflict (id) do nothing;
insert into public.pipelines (id, data) values ('p2', '{"id":"p2","name":"Project Onboarding","stages":[{"id":"kickoff","label":"Kickoff","color":"#818CF8","bg":"#EEF2FF"},{"id":"dev","label":"Development","color":"#38BDF8","bg":"#F0F9FF"},{"id":"review","label":"Review","color":"#FBBF24","bg":"#FFFBEB"},{"id":"deploy","label":"Deployed","color":"#059669","bg":"#D1FAE5","type":"success"}]}') on conflict (id) do nothing;
insert into public.entities (id, data) values ('purchases', '{"id":"purchases","name":"Purchases","single":"Purchase","icon":"fa-cart-shopping","system":true,"active":true,"order":1,"hasStages":true,"hasItems":true,"rules":[],"pipelines":[{"id":"pur_main","name":"Purchases","stages":[{"id":"pur_new","label":"New bill","color":"#818CF8","type":""},{"id":"pur_check","label":"Checking","color":"#38BDF8","type":""},{"id":"pur_ok","label":"Approved","color":"#FBBF24","type":""},{"id":"pur_paid","label":"Paid","color":"#059669","type":"success"},{"id":"pur_no","label":"Rejected","color":"#F87171","type":"failed"}]}]}') on conflict (id) do nothing;
insert into public.entities (id, data) values ('expenses', '{"id":"expenses","name":"Expenses","single":"Expense","icon":"fa-wallet","system":true,"active":true,"order":2,"hasStages":true,"hasItems":false,"rules":[],"pipelines":[{"id":"exp_main","name":"Expenses","stages":[{"id":"exp_new","label":"New","color":"#818CF8","type":""},{"id":"exp_ok","label":"Approved","color":"#FBBF24","type":""},{"id":"exp_paid","label":"Paid","color":"#059669","type":"success"},{"id":"exp_no","label":"Rejected","color":"#F87171","type":"failed"}]}]}') on conflict (id) do nothing;
insert into public.custom_fields (id, data) values ('f_purchases_0', '{"id":"f_purchases_0","entity":"purchases","name":"Supplier","type":"text","options":[],"required":false,"inList":true,"onPdf":false,"hidden":false,"order":1}') on conflict (id) do nothing;
insert into public.custom_fields (id, data) values ('f_purchases_1', '{"id":"f_purchases_1","entity":"purchases","name":"Supplier GSTIN","type":"text","options":[],"required":false,"inList":false,"onPdf":false,"hidden":false,"order":2}') on conflict (id) do nothing;
insert into public.custom_fields (id, data) values ('f_purchases_2', '{"id":"f_purchases_2","entity":"purchases","name":"Bill number","type":"text","options":[],"required":false,"inList":true,"onPdf":false,"hidden":false,"order":3}') on conflict (id) do nothing;
insert into public.custom_fields (id, data) values ('f_purchases_3', '{"id":"f_purchases_3","entity":"purchases","name":"Bill date","type":"date","options":[],"required":false,"inList":true,"onPdf":false,"hidden":false,"order":4}') on conflict (id) do nothing;
insert into public.custom_fields (id, data) values ('f_expenses_4', '{"id":"f_expenses_4","entity":"expenses","name":"Category","type":"select","options":["Travel","Food","Rent","Salary","Electricity","Transport","Other"],"required":false,"inList":true,"onPdf":false,"hidden":false,"order":5}') on conflict (id) do nothing;
insert into public.custom_fields (id, data) values ('f_expenses_5', '{"id":"f_expenses_5","entity":"expenses","name":"Paid to","type":"text","options":[],"required":false,"inList":true,"onPdf":false,"hidden":false,"order":6}') on conflict (id) do nothing;
insert into public.custom_fields (id, data) values ('f_expenses_6', '{"id":"f_expenses_6","entity":"expenses","name":"Bill date","type":"date","options":[],"required":false,"inList":true,"onPdf":false,"hidden":false,"order":7}') on conflict (id) do nothing;
insert into public.company_profile (id, data) values ('one', '{"name":"Your Company Name","address":"Add your address in Settings > Company Details","gstin":"","phone":"","email":"","bank":""}') on conflict (id) do nothing;
select 'Export CRM database is ready' as result;
