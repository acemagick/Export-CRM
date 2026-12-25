#!/bin/bash
# Tests schema.sql on an empty local PostgreSQL: supabase/test.sh <psql options>
cd "$(dirname "$0")"; P="psql $* -X -q -v ON_ERROR_STOP=1 -At"; bad=0; n=0
$P -d postgres -c 'drop database if exists xcrm' -c 'create database xcrm'; P="$P -d xcrm"
$P <<'S'
do $$ begin create role anon; exception when duplicate_object then null; end $$; do $$ begin create role authenticated; exception when duplicate_object then null; end $$;
create schema auth; create table auth.users (id uuid primary key default gen_random_uuid(), email text, raw_user_meta_data jsonb default '{}');
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
grant usage on schema auth, public to anon, authenticated; grant execute on function auth.uid() to anon, authenticated; create publication supabase_realtime;
alter default privileges in schema public grant all on tables to anon, authenticated; alter default privileges in schema public grant execute on functions to anon, authenticated;
S
ok(){ n=$((n+1)); if [[ "$2" == *"$3"* ]]; then echo "PASS $1"; else bad=$((bad+1)); echo "FAIL $1 -> $2"; fi; }
as(){ $P 2>&1 -c "set role $1" -c "set request.jwt.claim.sub='$2'" -c "$3"; }
ok 'refuses to run without an owner email' "$($P -f schema.sql 2>&1)" 'Write the owner email'
sed 's/PUT-OWNER-EMAIL-HERE/Owner@Test.example/' schema.sql > /tmp/s.sql
ok 'script runs' "$($P -f /tmp/s.sql 2>&1)" 'database is ready'; ok 'script can run twice' "$($P -f /tmp/s.sql 2>&1)" 'database is ready'
O=11111111-1111-1111-1111-111111111111; A=22222222-2222-2222-2222-222222222222; C=33333333-3333-3333-3333-333333333333; X=44444444-4444-4444-4444-444444444444; T=invite-token-aaaaaaaaaa; T2=invite-token-bbbbbbbbbb
ok 'stranger cannot sign up' "$($P -c "insert into auth.users(id,email) values ('$X','x@evil.example')" 2>&1)" NOT_INVITED
$P -c "insert into auth.users(id,email) values ('$O','owner@test.example')"; ok 'owner becomes Admin' "$($P -c "select role from public.users where id='$O'")" Admin
as authenticated $O "insert into public.invitations(email,token,expires_at) values ('a@test.example','$T',now()+interval '1 day'),('c@test.example','$T2',now()+interval '1 day')"
ok 'invited email without the link is refused' "$($P -c "insert into auth.users(id,email) values ('$A','a@test.example')" 2>&1)" NOT_INVITED
ok 'link cannot be used by another email' "$($P -c "insert into auth.users(id,email,raw_user_meta_data) values ('$X','x@evil.example','{\"invite_token\":\"$T\"}')" 2>&1)" NOT_INVITED
$P -c "insert into auth.users(id,email,raw_user_meta_data) values ('$A','a@test.example','{\"invite_token\":\"$T\",\"role\":\"Admin\"}'),('$C','c@test.example','{\"invite_token\":\"$T2\"}')"
ok 'invited person is an Agent with a role' "$($P -c "select role, role_id is not null from public.users where id='$A'")" 'Agent|t'
ok 'link works only once' "$($P -c "insert into auth.users(email,raw_user_meta_data) values ('a@test.example','{\"invite_token\":\"$T\"}')" 2>&1)" NOT_INVITED
save(){ as authenticated $1 "select save_rows('$2','$3')"; }
ok 'anonymous cannot read' "$(as anon '' 'select count(*) from leads')" 'permission denied'; ok 'anonymous cannot save' "$(as anon '' "select save_rows('leads','[]')")" 'permission denied'
ok 'agent creates own lead' "$(save $A leads "[{\"id\":\"l1\",\"data\":{\"name\":\"A lead\",\"assignedTo\":\"$A\"}}]")" '"l1"'; save $O leads "[{\"id\":\"l2\",\"data\":{\"name\":\"Owner lead\",\"assignedTo\":\"$O\"}}]" >/dev/null
ok 'agent sees only own lead' "$(as authenticated $A "select string_agg(id,',') from leads")" l1; ok 'admin sees all leads' "$(as authenticated $O 'select count(*) from leads')" 2
ok 'agent cannot change another lead' "$(save $A leads '[{"id":"l2","data":{"name":"hacked"}}]')" 'do not have the right'; ok 'agent cannot delete a lead' "$(as authenticated $A "select delete_rows('leads',array['l1'])")" 'do not have the right'
ok 'direct table write is closed' "$(as authenticated $A "update leads set data='{}' where id='l1'")" 'permission denied'
ok 'agent cannot change products' "$(save $A products '[{"id":"p","data":{"price":1}}]')" 'do not have the right'; ok 'agent cannot make himself Admin' "$(as authenticated $A "update users set role='Admin' where id='$A' returning role")" ''
ok 'agent is still Agent' "$($P -c "select role from public.users where id='$A'")" Agent; ok 'agent cannot read invitations' "$(as authenticated $A 'select count(*) from invitations')" 0
ok 'agent cannot save owner email' "$(as authenticated $A 'select * from app_settings')" 'permission denied'
ok 'first invoice' "$(save $O invoices '[{"id":"i1","data":{"number":"INV-001","leadId":"l2"}}]')" 'INV-001'; ok 'same number gets the next one' "$(save $A invoices '[{"id":"i2","data":{"number":"INV-001","leadId":"l1","total":5}}]')" 'INV-002'
ok 'number cannot be changed later' "$(save $A invoices '[{"id":"i2","data":{"number":"INV-900","leadId":"l1","total":7}}]')" 'INV-002'; ok 'maker is recorded truthfully' "$(save $A invoices "[{\"id\":\"i3\",\"data\":{\"createdBy\":\"$O\"}}]")" "$A"
ok 'agent sees only own invoices' "$(as authenticated $A "select string_agg(id,',' order by id) from invoices")" 'i2,i3'; ok 'agent cannot invoice another lead' "$(save $A invoices '[{"id":"i4","data":{"leadId":"l2"}}]')" 'do not have the right'
ok 'invoice cannot be deleted' "$(as authenticated $O "select delete_rows('invoices',array['i1'])")" 'cancelled, not deleted'; $P -c "insert into invoices(id,data) values('big','{\"number\":\"INV-1000\"}')"; ok 'numbers above 999' "$(save $O invoices '[{"id":"i5","data":{}}]')" 'INV-1001'
for i in $(seq 1 12); do save $O invoices "[{\"id\":\"z$i\",\"data\":{\"number\":\"INV-1002\"}}]" >/dev/null & done; wait; ok '12 invoices at the same moment get 12 numbers' "$($P -c "select count(distinct data->>'number') from invoices where id like 'z%'")" 12
ok 'a failed batch saves nothing' "$(save $A leads "[{\"id\":\"n1\",\"data\":{\"assignedTo\":\"$A\"}},{\"id\":\"l2\",\"data\":{}}]" >/dev/null; $P -c "select count(*) from leads where id='n1'")" 0
ok 'agent hands over own lead' "$(save $A leads "[{\"id\":\"l1\",\"data\":{\"name\":\"A lead\",\"assignedTo\":\"$C\"}}]")" '"l1"'; ok 'after that he cannot see it' "$(as authenticated $A 'select count(*) from leads')" 0; ok 'new person sees it' "$(as authenticated $C "select string_agg(id,',') from leads")" l1
ok 'unknown table refused' "$(save $O users '[]')" 'Unknown table'; ok 'odd table text refused' "$(save $O 'leads; drop table leads' '[]')" 'Unknown table'; ok 'menu order only own' "$(save $A menu_orders "[{\"id\":\"$O\",\"data\":{}}]")" 'do not have the right'
as authenticated $O "update users set status='removed' where id='$A'"; ok 'removed person reads nothing' "$(as authenticated $A 'select count(*) from products')$(as authenticated $A 'select count(*) from invoices')" 00; ok 'removed person cannot save' "$(save $A leads '[]')" 'access was removed'
ok 'last Admin cannot be removed' "$(as authenticated $O "update users set status='removed' where id='$O'")" 'At least one active Admin'
ok 'starting data' "$($P -c "select (select count(*) from pipelines)||'-'||(select count(*) from entities)||'-'||(select count(*) from custom_fields)||'-'||(select count(*) from roles)")" '2-2-7-1'
ok 'refuses the original CRM project' "$($P -c 'create table public.companies(id int)' -f /tmp/s.sql 2>&1)" 'original CRM project'
echo "$n checks, $bad failed"; exit $bad
