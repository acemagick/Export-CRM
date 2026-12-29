-- Export CRM: adds the Tally link to your existing database.
-- Run it once: Supabase > SQL Editor > New query > paste everything > Run. Safe to run again. No data is erased.
do $$ begin if to_regclass('public.companies') is not null or to_regclass('public.app_settings') is null then raise exception 'This is not the Export CRM project. Open the Export CRM project and run it there.'; end if; end $$;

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
notify pgrst, 'reload schema';
select 'Tally update is ready' as result;
