// Joins the rules with the starting data taken from the CRM code: node supabase/make-schema.mjs
import { readFileSync as rd, writeFileSync } from 'node:fs';
const app = rd('src/app.jsx', 'utf8'), ent = rd('src/entities.jsx', 'utf8');
const pipes = new Function(app.match(/const INITIAL_PIPELINES=.*;/)[0] + 'return INITIAL_PIPELINES;')();
const def = new Function(ent.slice(ent.indexOf('function defaultEntities()'), ent.indexOf('const activeEntities')) + 'return defaultEntities();')();
const q = v => "'" + String(v).replace(/'/g, "''") + "'";
const rows = (t, list) => list.map(r => `insert into public.${t} (id, data) values (${q(r.id)}, ${q(JSON.stringify(r))}) on conflict (id) do nothing;`).join('\n');
const perms = { leads: { view: true, create: true, edit: true, delete: false, import: false, export: false }, whatsapp: { view: true, send: true }, company_structure: { view: true }, roles_permissions: { view: false } };
const base = rd('supabase/schema.part1.sql', 'utf8'), tally = rd('supabase/tally.part.sql', 'utf8');
// For a database that already exists: only what is new
writeFileSync('supabase/update-tally.sql', `-- Export CRM: adds the Tally link to your existing database.
-- Run it once: Supabase > SQL Editor > New query > paste everything > Run. Safe to run again. No data is erased.
do $$ begin if to_regclass('public.companies') is not null or to_regclass('public.app_settings') is null then raise exception 'This is not the Export CRM project. Open the Export CRM project and run it there.'; end if; end $$;

` + base.slice(base.indexOf('create or replace function public.save_rows'), base.indexOf('create or replace function public.delete_rows')) + tally + "notify pgrst, 'reload schema';\nselect 'Tally update is ready' as result;\n");
writeFileSync('supabase/schema.sql', base + '\n' + tally + `
-- 9) Starting data
insert into public.roles (name, description, record_scope, permissions, is_system) select 'Sales Agent', 'Sees and edits own leads', 'own', ${q(JSON.stringify(perms))}, true where not exists (select 1 from public.roles);
${rows('org_departments', [{ id: 'org_root', name: 'Company', parentId: null, headUserId: null, deputyUserId: null }])}
${rows('pipelines', pipes)}
${rows('entities', def.entities)}
${rows('custom_fields', def.fields)}
insert into public.company_profile (id, data) values ('one', '{"name":"Your Company Name","address":"Add your address in Settings > Company Details","gstin":"","phone":"","email":"","bank":""}') on conflict (id) do nothing;
select 'Export CRM database is ready' as result;
`);
