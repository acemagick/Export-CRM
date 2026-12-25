// Live mode test against a local PostgreSQL and PostgREST (the API server Supabase uses).
// The login server is a small stand-in. Env: PG="-h /tmp/pgt -p 5544 -U postgres", POSTGREST=/path/postgrest
import { createRequire } from 'node:module'; import { execFileSync, spawn } from 'node:child_process'; import { writeFileSync, readFileSync } from 'node:fs'; import { createHmac, randomUUID } from 'node:crypto'; import http from 'node:http';
const require = createRequire(import.meta.url); let pw; try { pw = require('playwright'); } catch { pw = require('/opt/npm-tools/node_modules/playwright'); }
const PG = (process.env.PG || '-h /tmp/pgt -p 5544 -U postgres').split(' '), SECRET = 'local-test-secret-local-test-secret-1234', REF = 'https://hbiisptehilfwnsjdyns.supabase.co';
const sql = (q, d = 'xlive') => execFileSync('psql', [...PG, '-X', '-q', '-At', '-v', 'ON_ERROR_STOP=1', '-d', d], { input: q, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] }).trim();
sql('drop database if exists xlive;', 'postgres'); sql('create database xlive;', 'postgres');
sql(`do $$ begin create role anon; exception when duplicate_object then null; end $$; do $$ begin create role authenticated; exception when duplicate_object then null; end $$;
create schema auth; create table auth.users (id uuid primary key default gen_random_uuid(), email text unique, raw_user_meta_data jsonb default '{}', pass text);
create function auth.uid() returns uuid language sql stable as $$ select (nullif(current_setting('request.jwt.claims', true), '')::jsonb->>'sub')::uuid $$; grant usage on schema auth, public to anon, authenticated; create publication supabase_realtime;`);
sql(readFileSync('supabase/schema.sql', 'utf8').replace('PUT-OWNER-EMAIL-HERE', 'owner@test.example'));
sql(`insert into auth.users (email, pass) values ('owner@test.example', 'owner-pass-1');`);
sql(`insert into leads (id, data) select 'L' || n, jsonb_build_object('id', 'L' || n, 'name', 'Old lead ' || n, 'phone', '9', 'stage', 'contacted', 'assignedTo', (select id from public.users limit 1), 'createdAt', 1766000000000, 'updatedAt', 1766000000000, 'items', '[]'::jsonb, 'activities', '[]'::jsonb) from generate_series(1, 1200) n;`);
const U = new URLSearchParams(); const uri = `postgres://postgres@localhost:${PG[3]}/xlive?host=${encodeURIComponent(PG[1])}`;
writeFileSync('/tmp/pgrst.conf', `db-uri = "${uri}"\ndb-schemas = "public"\ndb-anon-role = "anon"\njwt-secret = "${SECRET}"\nserver-port = 3055\ndb-max-rows = 1000\n`);
const rest = spawn(process.env.POSTGREST || '/tmp/pgrst/postgrest', ['/tmp/pgrst.conf'], { stdio: 'ignore' }); await new Promise(r => setTimeout(r, 2500));
const page = http.createServer((q, s) => { s.setHeader('content-type', 'text/html'); s.end(readFileSync('dist/index.html')); }).listen(8099);
const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url');
const jwt = sub => { const h = b64({ alg: 'HS256', typ: 'JWT' }) + '.' + b64({ sub, role: 'authenticated', aud: 'authenticated', exp: Math.floor(Date.now() / 1000) + 3600 }); return h + '.' + createHmac('sha256', SECRET).update(h).digest('base64url'); };
const q1 = v => "'" + String(v).replace(/'/g, "''") + "'"; const session = (id, email) => ({ access_token: jwt(id), token_type: 'bearer', expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, refresh_token: randomUUID(), user: { id, email, aud: 'authenticated', role: 'authenticated', app_metadata: {}, user_metadata: {} } });
let offline = false, refuse = false; const calls = [];
const route = async r => {
  const req = r.request(), u = new URL(req.url()), cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*', 'access-control-expose-headers': '*' };
  if (req.method() === 'OPTIONS') return r.fulfill({ status: 204, headers: cors }); if (offline) return r.abort('internetdisconnected');
  const json = (status, body) => r.fulfill({ status, headers: { ...cors, 'content-type': 'application/json' }, body: JSON.stringify(body) }); const body = req.postDataJSON?.bind(req);
  if (u.pathname.startsWith('/auth/v1/')) {
    const at = u.pathname.slice(9);
    if (at === 'token') { const d = body(); const id = d.email && sql(`select id from auth.users where email = ${q1(d.email)} and pass = ${q1(d.password)}`); return id ? json(200, session(id, d.email)) : json(400, { code: 'invalid_credentials', msg: 'Invalid login credentials' }); }
    if (at === 'signup') { const d = body(); try { const id = sql(`insert into auth.users (email, pass, raw_user_meta_data) values (${q1(d.email)}, ${q1(d.password)}, ${q1(JSON.stringify(d.data))}::jsonb) returning id`); return json(200, session(id, d.email)); } catch { return json(500, { code: 'unexpected_failure', msg: 'Database error saving new user' }); } }
    if (at === 'logout') return r.fulfill({ status: 204, headers: cors }); return json(200, {});
  }
  if (u.pathname.startsWith('/rest/v1/')) {
    const h = req.headers(); if (!/^Bearer eyJ/.test(h.authorization || '')) delete h.authorization; delete h.host; delete h['accept-encoding']; const res = await fetch('http://localhost:3055' + u.pathname.slice(8) + u.search, { method: req.method(), headers: h, body: ['GET', 'HEAD'].includes(req.method()) ? undefined : req.postData() });
    if (u.pathname.includes('rpc/save_rows')) calls.push(res.status); return r.fulfill({ status: res.status, headers: { ...cors, 'content-type': res.headers.get('content-type') || 'application/json', ...(res.headers.get('content-range') ? { 'content-range': res.headers.get('content-range') } : {}) }, body: Buffer.from(await res.arrayBuffer()) });
  }
  return r.abort();
};
const b = await pw.chromium.launch({ channel: 'chrome' }); let bad = 0, n = 0; const errors = [];
const ok = (t, c, x = '') => { n++; if (!c) bad++; console.log(c ? 'PASS' : 'FAIL', t, c ? '' : String(x).slice(0, 400)); };
const open = async (path = '/') => { const c = await b.newContext({ viewport: { width: 1440, height: 900 }, timezoneId: 'Asia/Kolkata' }); const p = await c.newPage(); p.setDefaultTimeout(9000); await c.route(REF + '/**', route); p.on('pageerror', e => errors.push(e.message)); p.on('dialog', d => d.accept()); await p.goto('http://localhost:8099' + path); return p; };
const login = async (p, e, w) => { await p.getByLabel('Email').fill(e); await p.getByLabel('Password', { exact: true }).fill(w); await p.getByRole('button', { name: 'Sign in' }).click(); };
const go = (p, id) => p.locator(`[data-menu="${id}"]`).click(); const btn = (p, t) => p.getByRole('button', { name: new RegExp('^\\W*' + t + '$') }); const saved = async p => { await p.waitForTimeout(900); await p.locator('[data-saving]').waitFor({ state: 'detached' }); };
const addLead = async (p, name) => { await go(p, 'leads'); await btn(p, 'Add Lead').click(); const g = p.locator('.fixed.inset-0 .grid').last(); await g.locator('input').nth(0).fill(name); await g.locator('input').nth(1).fill('98' + Date.now() % 1e8); await p.locator('.fixed.inset-0 button', { hasText: /Create|Add Lead/ }).last().click(); };
try {
  let p = await open(); ok('login page, no open sign up', await p.getByText('Sign in').count() > 0 && !/sign up|company name/i.test(await p.innerText('body'))); await p.screenshot({ path: 'test/out/v1.png' });
  await login(p, 'owner@test.example', 'wrong-pass'); await p.getByText('Wrong email or password.').waitFor(); ok('wrong password refused', true);
  await login(p, 'owner@test.example', 'owner-pass-1'); await p.waitForSelector('[data-menu]'); ok('owner signs in as Admin', await p.locator('[data-menu="entities"]').count() === 1);
  ok('all 1,200 leads load', (await p.locator('main').innerText()).includes('1200'), (await p.locator('main').innerText()).slice(0, 80)); await go(p, 'entity:purchases'); ok('Purchases ready', await p.locator('.kanban-col').count() === 5); await p.screenshot({ path: 'test/out/v2.png' });
  await go(p, 'products'); await btn(p, 'Add product').click(); await p.locator('label', { hasText: 'Product name' }).locator('input').fill('Live tile'); await p.locator('label', { hasText: 'Selling price' }).locator('input').fill('100'); await btn(p, 'Save product').click(); await saved(p); ok('product is in the database', sql(`select count(*) from products where data->>'name' = 'Live tile'`) === '1');
  await go(p, 'company'); await p.locator('main input').first().fill('Live Traders'); await btn(p, 'Save').click(); await saved(p); ok('company details saved', sql(`select data->>'name' from company_profile`) === 'Live Traders');
  await addLead(p, 'Owner lead'); await saved(p);
  // invitation
  await go(p, 'team'); await p.getByRole('button', { name: /Invite/ }).first().click(); await p.locator('.fixed.inset-0 input').last().fill('agent@test.example'); await p.locator('.fixed.inset-0 button', { hasText: /Invite|Send|Generate/ }).last().click(); await p.waitForTimeout(700);
  const token = sql(`select token from invitations limit 1`); ok('invitation made with a long code', token.length === 40, token.length);
  let a = await open('/?token=wrong-token-wrong-token'); await a.getByText('This invitation link is not valid').waitFor(); ok('wrong invitation refused', true); await a.context().close();
  a = await open('/?token=' + token); await a.getByLabel('Your name').fill('Asha Agent'); ok('invited email is fixed', await a.getByLabel('Email').inputValue() === 'agent@test.example'); await a.getByLabel(/New password/).fill('short'); await a.getByLabel('Password again').fill('short'); await btn(a, 'Create my login').click(); ok('short password refused', await a.getByText('at least 8 characters for').count() === 1);
  await a.getByLabel(/New password/).fill('agent-pass-1'); await a.getByLabel('Password again').fill('agent-pass-1'); await btn(a, 'Create my login').click(); await a.waitForSelector('[data-menu]'); ok('agent joins and signs in', (await a.innerText('body')).includes('Asha Agent')); ok('agent sees no other leads', !(await a.locator('main').innerText()).includes('1200') && await a.locator('[data-menu="entities"]').count() === 0);
  await addLead(a, 'Agent lead'); await saved(a); ok('agent lead saved', sql(`select count(*) from leads where data->>'name' = 'Agent lead'`) === '1');
  // two people make an invoice at the same time
  const inv = async (x, who) => { await go(x, 'leads'); await x.getByPlaceholder('Search name').fill(who); await x.locator('.lead-card').first().click(); await x.locator('#lead-products').getByText('Add product').click(); const c = x.locator('#lead-products .item-row input'); await c.nth(0).fill('Live'); await x.locator('[role=option]').first().click(); await saved(x); };
  await inv(p, 'Owner lead'); await inv(a, 'Agent lead'); await Promise.all([btn(p, 'Create invoice').click(), btn(a, 'Create invoice').click()]); await saved(p); await saved(a);
  const nums = sql(`select string_agg(data->>'number', ',' order by data->>'number') from invoices`); ok('two invoices at once get two numbers', nums === 'INV-001,INV-002', nums); const seen = [await p.innerText('[data-pdf]'), await a.innerText('[data-pdf]')].map(t => t.match(/INV-\d+/)[0]).sort().join(); ok('each screen shows its real number', seen === 'INV-001,INV-002', seen);
  await btn(a, 'Back to lead').click(); await a.mouse.click(5, 450); await go(a, 'invoices'); await a.waitForTimeout(200); ok('agent sees only own invoice', await a.locator('tr[data-doc]').count() === 1);
  // no internet
  await btn(p, 'Back to lead').click(); await p.mouse.click(5, 450); offline = true; await addLead(p, 'Offline lead'); await p.getByText('No internet. Your changes are kept').waitFor(); ok('offline: change is kept and user is told', await p.locator('[data-saving]').count() === 1); offline = false; await p.getByText('Internet is back').waitFor({ timeout: 12000 }); ok('saved when internet is back', sql(`select count(*) from leads where data->>'name' = 'Offline lead'`) === '1');
  // removed while working: save is refused and the user is told
  sql(`update public.users set status = 'removed' where email = 'agent@test.example'`); await addLead(a, 'Ghost lead'); await a.getByText('Not saved:').waitFor(); ok('removed person cannot save and is told', sql(`select count(*) from leads where data->>'name' = 'Ghost lead'`) === '0'); await a.reload(); await a.getByRole('button', { name: 'Sign in' }).waitFor(); ok('removed person is signed out', true); await login(a, 'agent@test.example', 'agent-pass-1'); await a.getByText('This login has no access to this CRM').waitFor(); ok('removed person cannot sign in', true);
  await p.reload(); await p.waitForSelector('[data-menu]'); ok('stays signed in after refresh', (await p.locator('main').innerText()).includes('1203'), (await p.locator('main').innerText()).slice(0, 60)); ok('customer data is not kept in the browser storage', !(await p.evaluate(() => JSON.stringify(localStorage))).includes('Old lead'));
  await p.locator('#sidebar button').last().click(); await p.getByRole('button', { name: 'Sign in' }).waitFor(); ok('sign out', true); await p.getByText('Open the demo').click(); await p.locator('#demo-enter').waitFor(); ok('demo is still available', true);
} catch (e) { ok('stopped', false, e.message + e.stack.split('\n').find(l => l.includes('live.mjs'))); }
ok('no page errors', !errors.length, [...new Set(errors)].join(' | ')); await b.close(); page.close(); rest.kill(); console.log(bad ? bad + ' FAILED' : 'ALL PASSED', n); process.exit(bad ? 1 : 0);
