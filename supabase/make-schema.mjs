// Joins the rules with the starting data taken from the CRM code: node supabase/make-schema.mjs
import { readFileSync as rd, writeFileSync } from 'node:fs';
const app = rd('src/app.jsx', 'utf8'), ent = rd('src/entities.jsx', 'utf8');
const pipes = new Function(app.match(/const INITIAL_PIPELINES=.*;/)[0] + 'return INITIAL_PIPELINES;')();
const def = new Function(ent.slice(ent.indexOf('function defaultEntities()'), ent.indexOf('const activeEntities')) + 'return defaultEntities();')();
const q = v => "'" + String(v).replace(/'/g, "''") + "'";
const rows = (t, list) => list.map(r => `insert into public.${t} (id, data) values (${q(r.id)}, ${q(JSON.stringify(r))}) on conflict (id) do nothing;`).join('\n');
const perms = { leads: { view: true, create: true, edit: true, delete: false, import: false, export: false }, whatsapp: { view: true, send: true }, company_structure: { view: true }, roles_permissions: { view: false } };
writeFileSync('supabase/schema.sql', rd('supabase/schema.part1.sql', 'utf8') + `
-- 9) Starting data
insert into public.roles (name, description, record_scope, permissions, is_system) select 'Sales Agent', 'Sees and edits own leads', 'own', ${q(JSON.stringify(perms))}, true where not exists (select 1 from public.roles);
${rows('org_departments', [{ id: 'org_root', name: 'Company', parentId: null, headUserId: null, deputyUserId: null }])}
${rows('pipelines', pipes)}
${rows('entities', def.entities)}
${rows('custom_fields', def.fields)}
insert into public.company_profile (id, data) values ('one', '{"name":"Your Company Name","address":"Add your address in Settings > Company Details","gstin":"","phone":"","email":"","bank":""}') on conflict (id) do nothing;
select 'Export CRM database is ready' as result;
`);
