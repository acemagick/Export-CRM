// Wider checks: leads, settings pages, permissions, odd input, two tabs, many records, phone, dark mode.
import { createRequire } from 'node:module';
import { writeFileSync, readFileSync } from 'node:fs';
const require = createRequire(import.meta.url);
let pw; try { pw = require('playwright'); } catch { pw = require('/opt/npm-tools/node_modules/playwright'); }
const mod = { exports: {} }; new Function('module', 'exports', 'require', readFileSync('libraries/xlsx.full.min.js', 'utf8'))(mod, mod.exports, require); const XLSX = mod.exports;
const b = await pw.chromium.launch({ channel: 'chrome' }); const URL0 = 'file://' + process.cwd() + '/dist/index.html?demo=1';
let bad = 0; const ok = (n, c, x = '') => { if (!c) bad++; console.log(c ? 'PASS' : 'FAIL', n, c ? '' : String(x).slice(0, 500)); };
const errors = [];
const start = async (o = {}) => { const c = await b.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true, timezoneId: 'Asia/Kolkata', ...o }); const p = await c.newPage(); p.setDefaultTimeout(8000); p.on('pageerror', e => errors.push(e.message)); p.on('console', m => m.type() === 'error' && errors.push(m.text())); p.on('dialog', d => d.accept()); await p.goto(URL0); await p.click('#demo-enter'); await p.waitForSelector('[data-menu]'); await p.waitForTimeout(300); return p; };
const go = (p, id) => p.locator(`[data-menu="${id}"]`).click();
const btn = (p, n) => p.getByRole('button', { name: new RegExp('^\\W*' + n + '$') });
const inp = (s, t) => s.locator('div,label').filter({ has: s.page().locator(':scope > label, :scope > span', { hasText: new RegExp('^' + t) }) }).last().locator('input,select,textarea').first();
const step = async (n, f) => { try { await f(); } catch (e) { ok(n + ' (stopped)', false, e.message.split('\n')[0]); } };
const db = (p, t) => p.evaluate(k => JSON.parse(localStorage.xcrmdb_v1)[k], t);
let p = await start();
const back = async () => { await p.keyboard.press('Escape'); await p.mouse.click(5, 450); await p.waitForTimeout(100); };

await step('leads', async () => {
  await go(p, 'leads'); await btn(p, 'Add Lead').click(); await btn(p, 'Create').last().click().catch(() => {}); ok('empty lead refused', await p.getByText('Name and phone required').count() > 0);
  const f = p.locator('.fixed.inset-0 .grid').last(); await inp(f, 'Name').fill('Ravi  <img src=x onerror=window.hacked=1>'); await inp(f, 'Phone').fill('98765'); await inp(f, 'Company').fill('A & B "Co"'); await p.locator('.fixed.inset-0 button', { hasText: /Create|Add Lead/ }).last().click(); await p.waitForTimeout(300);
  ok('lead created', await p.locator('.lead-card', { hasText: 'Ravi' }).count() === 1); ok('code in a name does not run', !(await p.evaluate(() => window.hacked)));
  await p.locator('.lead-card', { hasText: 'Ravi' }).click(); await p.locator('#lead-products').getByText('Add product').click(); const c = p.locator('#lead-products .item-row input'); await c.nth(0).fill('X'); await c.nth(2).fill('3'); await c.nth(4).fill('33.33'); await c.nth(5).fill('5');
  await btn(p, 'Create invoice').dblclick().catch(() => {}); await p.waitForTimeout(900); const inv = await db(p, 'invoices'); ok('double click makes one invoice', inv.length === 1, inv.length); ok('GST paise: 99.99 @5% = 104.99', (await p.innerText('[data-grand]')) === '₹104.99', await p.innerText('[data-grand]'));
  await btn(p, 'Back to lead').click(); await btn(p, 'Won').click(); await p.waitForTimeout(800); const l = (await db(p, 'leads')).find(x => x.data.name.startsWith('Ravi')).data; ok('stage change saved with date', l.stage === 'won' && l.closedAt > 0, JSON.stringify(l).slice(0, 200)); await back();
});
await step('lead import', async () => {
  const ws = XLSX.utils.aoa_to_sheet([['Name', 'Phone', 'Company Name', 'Stage'], ['Import One', 9000011111, 'Alpha Ltd', 'Qualified'], ['Import Two', '', 'Beta Ltd', ''], ['', '99', '', '']]); const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, 'S'); writeFileSync('test/out/leads.xlsx', XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }));
  await go(p, 'leads'); await btn(p, 'Import').click(); await p.locator('.fixed.inset-0 input[type=file]').setInputFiles('test/out/leads.xlsx'); await btn(p, 'Analyze & Preview Import').click(); await p.locator('.fixed.inset-0 button', { hasText: /Import/ }).last().click(); await p.waitForTimeout(900);
  const ls = (await db(p, 'leads')).map(x => x.data); const one = ls.find(x => x.phone === '9000011111'); ok('import keeps Name and Company Name apart', one?.name === 'Import One' && one?.company === 'Alpha Ltd' && one?.stage === 'qualified', JSON.stringify(one));
  await go(p, 'leads'); await p.locator('.lead-card', { hasText: /Import Two|Beta/ }).click(); ok('lead without phone opens', await p.locator('#lead-products').count() === 1); await back();
  await btn(p, 'Export').click(); await p.getByText('Excel (.xlsx)').click(); const [d] = await Promise.all([p.waitForEvent('download'), p.locator('.fixed.inset-0 button', { hasText: /^Export$/ }).click()]); ok('lead export downloads', /\.xlsx$/.test(d.suggestedFilename())); await d.saveAs('test/out/leads-out.xlsx'); const o = XLSX.utils.sheet_to_json(XLSX.read(readFileSync('test/out/leads-out.xlsx')).Sheets.Leads); ok('lead export has amount', o.some(r => Object.values(r).some(v => /70,?000/.test(String(v)))), JSON.stringify(o[0]));
});
await step('pipelines', async () => {
  await go(p, 'pipelines'); await btn(p, 'Edit Pipelines').click(); const n0 = (await db(p, 'leads')).length; const col = p.locator('.pipeline-col').first();
  await col.locator('input:not([type=color])').nth(1).locator('xpath=..').locator('button').click(); await p.waitForTimeout(900); const st = (await db(p, 'pipelines')).flatMap(x => x.data.stages.map(s => s.id)); const lost = (await db(p, 'leads')).filter(l => !st.includes(l.data.stage)).map(l => l.data.name); ok('deleting a lead stage does not lose leads', !lost.length, 'leads now in no stage: ' + lost.join()); ok('lead count unchanged', (await db(p, 'leads')).length === n0);
});
await step('settings pages', async () => {
  await go(p, 'team'); ok('team lists members', await p.getByText('Demo Sales Agent').count() > 0); await go(p, 'org'); ok('structure opens', await p.getByText('Demo Company').count() > 0);
  await go(p, 'roles'); ok('roles open', await p.getByText('Sales Agent').count() > 0); await go(p, 'whatsapp'); ok('WhatsApp opens', (await p.innerText('main')).length > 20); await go(p, 'email'); ok('Email opens', (await p.innerText('main')).length > 10);
  await go(p, 'dashboard'); await p.locator('header button').last().click(); await p.waitForTimeout(400); ok('dark mode on', await p.evaluate(() => document.documentElement.dataset.theme === 'dark'));
  for (const [id, n] of [['products', 'd1'], ['entity:purchases', 'd2'], ['invoices', 'd3'], ['entities', 'd4']]) { await go(p, id); await p.waitForTimeout(400); await p.screenshot({ path: `test/out/${n}.png` }); }
  await go(p, 'leads'); await p.locator('.lead-card', { hasText: 'Sample Customer B' }).click(); await p.waitForTimeout(300); await p.screenshot({ path: 'test/out/d5.png' }); await back(); await go(p, 'invoices'); await btn(p, 'View / PDF').first().click(); await p.waitForTimeout(300); await p.screenshot({ path: 'test/out/d6.png' }); await back();
});
await step('invoice life', async () => {
  await go(p, 'proformas'); await btn(p, 'Create').click(); await p.locator('main select').first().selectOption('l1'); await p.getByRole('button', { name: 'Create', exact: true }).click(); await btn(p, 'Make invoice').first().click(); await back(); await go(p, 'invoices'); await p.locator('tr', { hasText: 'from PI-001' }).getByText('Mark paid').click(); await go(p, 'dashboard'); ok('dashboard counts paid invoice', (await p.innerText('main')).includes('₹82,600'), (await p.innerText('main')).slice(0, 200));
});
await step('two tabs', async () => {
  const q = await p.context().newPage(); q.setDefaultTimeout(8000); q.on('pageerror', e => errors.push('tab2 ' + e.message)); await q.goto(URL0); await q.waitForSelector('[data-menu]'); await q.waitForTimeout(400);
  const add = async (t, n) => { await go(t, 'products'); await btn(t, 'Add product').click(); await t.locator('label', { hasText: 'Product name' }).locator('input').fill(n); await t.locator('label', { hasText: 'Selling price' }).locator('input').fill('5'); await btn(t, 'Save product').click(); await t.waitForTimeout(900); };
  await add(p, 'TabOne'); await add(q, 'TabTwo'); const names = (await db(p, 'products')).map(x => x.data.name); ok('two tabs keep both products', names.includes('TabOne') && names.includes('TabTwo'), names.join());
  const mk = async t => { await go(t, 'invoices'); await btn(t, 'Create').click(); await t.locator('main select').first().selectOption('l1'); await t.getByRole('button', { name: 'Create', exact: true }).click(); await t.waitForTimeout(900); }; await mk(p); await mk(q); const nums = (await db(p, 'invoices')).map(x => x.data.number); ok('two tabs never repeat an invoice number', new Set(nums).size === nums.length, nums.join()); await q.close();
});
await step('agent rights', async () => {
  await p.evaluate(() => { localStorage.xcrmdb_session = 'u2'; }); await p.reload(); await p.waitForSelector('[data-menu]'); await p.waitForTimeout(500); await go(p, 'leads'); ok('agent does not see other leads', await p.locator('.lead-card').count() === 0, await p.locator('.lead-card').count());
  await go(p, 'invoices'); ok('agent does not see invoices of other people\'s leads', await p.locator('tr[data-doc]').count() === 0, (await p.locator('tr[data-doc]').count()) + ' invoices visible'); await go(p, 'dashboard'); ok('agent dashboard hides company totals', !(await p.innerText('main')).includes('₹82,600'), 'company revenue visible'); await go(p, 'products'); ok('agent cannot change products', await btn(p, 'Add product').count() === 0 && await btn(p, 'Edit').count() === 0);
});
await p.context().close();
await step('many records', async () => {
  p = await start(); await p.evaluate(() => { const d = JSON.parse(localStorage.xcrmdb_v1), l = d.leads[0].data, r = d.entity_items[0].data, i = Array.from({ length: 1500 }, (_, n) => n); d.leads = i.map(n => ({ id: 'L' + n, data: { ...l, id: 'L' + n, name: 'Lead ' + n } })); d.entity_items = i.slice(0, 1000).map(n => ({ id: 'E' + n, data: { ...r, id: 'E' + n, no: n + 1, title: 'Bill ' + n } })); d.products = i.map(n => ({ id: 'P' + n, data: { ...d.products[0].data, id: 'P' + n, name: 'Product ' + n, code: 'C' + n } })); localStorage.xcrmdb_v1 = JSON.stringify(d); });
  await p.goto('about:blank'); await p.goto(URL0); await p.waitForSelector('[data-menu]'); await p.waitForTimeout(800); for (const id of ['leads', 'entity:purchases', 'products']) { const t = Date.now(); await go(p, id); await p.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))); const ms = Date.now() - t; ok(`${id} opens fast with many records (${ms} ms)`, ms < 2500, ms); } await p.context().close();
});
await step('phone', async () => {
  p = await start({ viewport: { width: 375, height: 740 }, isMobile: true, hasTouch: true }); for (const id of ['leads', 'quotations', 'invoices', 'products', 'entity:purchases', 'entities', 'pipelines', 'team', 'company', 'dashboard']) { await p.locator('header button').first().click(); await go(p, id); await p.waitForTimeout(250); const w = await p.evaluate(() => { const m = document.querySelector('main'); return Math.max(document.documentElement.scrollWidth - innerWidth, m.scrollWidth - m.clientWidth); }); ok('phone: ' + id + ' fits', w <= 1, w + 'px too wide'); }
  await p.locator('header button').first().click(); await go(p, 'leads'); await p.locator('.lead-card').first().click(); await p.waitForTimeout(400); await p.screenshot({ path: 'test/out/m1.png' }); await btn(p, 'Create quotation').click(); await p.waitForTimeout(400); await p.screenshot({ path: 'test/out/m2.png' }); await p.context().close();
});
ok('no page errors', !errors.length, [...new Set(errors)].slice(0, 5).join(' | ')); await b.close(); console.log(bad ? bad + ' FAILED' : 'ALL PASSED'); process.exit(bad ? 1 : 0);
