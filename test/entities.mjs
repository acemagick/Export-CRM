// Browser test for Custom Entities: node test/entities.mjs
import { createRequire } from 'node:module';
import { writeFileSync, readFileSync } from 'node:fs';
const require = createRequire(import.meta.url);
let pw; try { pw = require('playwright'); } catch { pw = require('/opt/npm-tools/node_modules/playwright'); }
const mod = { exports: {} }; new Function('module', 'exports', 'require', readFileSync('libraries/xlsx.full.min.js', 'utf8'))(mod, mod.exports, require); const XLSX = mod.exports;
const b = await pw.chromium.launch({ channel: 'chrome' });
const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true, timezoneId: 'Asia/Kolkata' });
const p = await ctx.newPage(); p.setDefaultTimeout(9000);
const errors = []; p.on('pageerror', e => errors.push(e.message)); p.on('console', m => m.type() === 'error' && !/file:.*dist.scan|ERR_FAILED/.test(m.text()) && errors.push(m.text()));
let bad = 0; const ok = (n, c, x = '') => { if (!c) bad++; console.log(c ? 'PASS' : 'FAIL', n, c ? '' : x); };
const menu = id => p.locator(`[data-menu="${id}"]`), nav = id => menu(id).click();
const btn = (n, s = p) => s.getByRole('button', { name: new RegExp('^\\W*' + n + '$') });
const lab = (t, s = p) => s.locator('label').filter({ has: p.locator('span', { hasText: new RegExp('^' + t) }) }).locator('input:not([type=file]),select,textarea').first();
const said = async t => { await p.getByText(t).first().waitFor({ timeout: 4000 }).catch(() => {}); return await p.getByText(t).count() > 0; };
const shot = async n => { await p.waitForTimeout(4000); await p.screenshot({ path: `test/out/${n}.png` }); };
const col = s => p.locator(`[data-stage="${s}"]`), card = t => p.locator(`[data-card="${t}"]`), F = p.locator('[data-item-form]'), D = p.locator('[data-item-detail]');
const shut = () => D.locator('button[aria-label="Close"]').click();
await p.goto('file://' + process.cwd() + '/dist/index.html?demo=1'); await p.click('#demo-enter');
ok('menu has Custom Entities group', (await p.locator('nav').innerText()).replace(/\s+/g, ' ').match(/CUSTOM ENTITIES.*Products.*Purchases.*Expenses.*Manage entities/i));
// purchases
await nav('entity:purchases'); ok('Kanban with stage totals', (await col('New bill').innerText()).includes('₹20,650.00'), await col('New bill').innerText()); await shot('e1-kanban');
await card('Cement bill').dragTo(col('Checking')); ok('drag card to stage', await col('Checking').locator('[data-card="Cement bill"]').count() === 1);
await btn('Add Purchase').click(); await lab('Title', F).fill('Tile bill'); await lab('Supplier', F).fill('Tile House'); await lab('Bill date', F).fill('2026-12-20');
await F.getByText('Add product').click(); await F.getByRole('combobox', { name: 'Product', exact: true }).fill('steel'); await p.locator('[role=option]').first().click();
const cells = F.locator('.item-row').first().locator('input'); ok('buying does not fill our selling price', await cells.nth(4).inputValue() === '0' && await cells.nth(3).inputValue() === 'Pcs');
await cells.nth(2).fill('10'); await cells.nth(4).fill('100'); ok('amount adds up with GST', await lab('Amount', F).inputValue() === '1180', await lab('Amount', F).inputValue());
await F.locator('input[type=file]').setInputFiles([{ name: 'bill1.pdf', mimeType: 'application/pdf', buffer: Buffer.alloc(3000, 1) }, { name: 'bill2.txt', mimeType: 'text/plain', buffer: Buffer.from('x') }]); await F.getByText('bill2.txt').waitFor();
await p.mouse.click(5, 450); ok('click outside does not lose the form', await F.count() === 1); await shot('e2-form'); await btn('Save', F).click();
ok('saved card shows amount and files', (await D.locator('[data-amount]').innerText()) === '₹1,180.00' && await D.getByText('bill1.pdf').count() === 1);
await D.getByPlaceholder('Add a comment').fill('Called supplier'); await btn('Send', D).click(); ok('comment in history', await D.getByText('Called supplier').count() === 1); await shot('e3-detail'); await shut();
await btn('List').click(); ok('list view', await p.locator('tr[data-row="Tile bill"]').count() === 1); await btn('All').click(); await p.getByPlaceholder('Search title').fill('tile house'); ok('search in custom fields', (await p.locator('[data-total]').innerText()).startsWith('1 records')); await p.getByPlaceholder('Search title').fill('');
// create own entity
await nav('entities'); await btn('Create entity').click(); const E = p.locator('[data-entity-form]'); await lab('Name in the menu', E).fill('Expenses'); await btn('Create', E).click(); ok('duplicate entity refused', await said('"Expenses" already exists'));
await lab('Name in the menu', E).fill('Shipments'); await lab('Name of one record', E).fill('Shipment'); await p.getByLabel('ship', { exact: true }).click(); await btn('Create', E).click();
const id = await p.locator('nav a', { hasText: 'Shipments' }).getAttribute('data-menu'); ok('new entity in menu', !!id);
await btn('Fields').click(); await btn('Add field').click(); const FE = p.locator('[data-field-editor]'); ok('no print option outside products', await FE.getByText('Print on PI').count() === 0); await lab('Field name', FE).fill('Port'); await lab('Field type', FE).selectOption('select'); await lab('Choices', FE).fill('Chennai\nMundra'); await FE.getByLabel('Show in list').check(); await btn('Save field', FE).click();
await btn('Pipelines and stages').click(); await btn('Add pipeline').click(); await p.getByLabel('Pipeline name').nth(1).fill('Returns'); await p.locator('[data-pipeline="Shipments"]').getByText('Add stage').click(); await p.locator('[data-pipeline="Shipments"]').getByLabel('Stage name').nth(4).fill('Customs');
await p.locator('[data-pipeline="Shipments"]').getByLabel('Move up').nth(4).click(); await shot('e4-stages');
await btn('Automations').click(); const R = p.locator('[data-rule-form]');
const rule = async (stage, type, fill) => { await btn('Add automation').click(); await lab('When a record enters', R).selectOption({ label: stage }); await lab('Do this', R).selectOption(type); await fill(); await btn('Save automation').click(); };
await rule('Shipments > In progress', 'assign', () => lab('Person', R).selectOption({ label: 'Demo Sales Agent' })); await rule('Shipments > In progress', 'field', async () => { await lab('Field', R).selectOption({ label: 'Port' }); await lab('Value', R).selectOption('Mundra'); });
await rule('Shipments > In progress', 'comment', () => lab('Comment', R).fill('Check papers')); await rule('Shipments > In progress', 'create', () => lab('Entity', R).selectOption({ label: 'Expenses' }));
await rule('Shipments > Done', 'move', () => lab('To stage', R).selectOption({ label: 'Returns > New' })); await rule('Shipments > Cancelled', 'copy', () => lab('To stage', R).selectOption({ label: 'Returns > New' }));
await rule('Returns > New', 'move', () => lab('To stage', R).selectOption({ label: 'Shipments > Done' })); await shot('e5-rules');
await nav(id); await btn('Add Shipment').click(); await lab('Amount', F).fill('500'); await btn('Save', F).click(); ok('empty title gets a number', await D.getByText('Shipment #1').count() > 0); await shut();
await card('Shipment #1').dragTo(col('In progress')); await card('Shipment #1').click(); let t = await D.innerText(); ok('automations: person, field, comment, create', /Demo Sales Agent/.test(t) && /Mundra/.test(t) && /Check papers/.test(t) && /Expense #2 created/.test(t), t); await shot('e6-auto');
await btn('Done', D).first().click(); await p.waitForTimeout(300); t = await D.innerText(); ok('move automation, no endless loop', /Moved to Returns > New/.test(t) && !/Moved to Shipments > Done/.test(t), t.slice(0, 700)); await shut();
await p.getByLabel('Pipeline').selectOption({ label: 'Returns' }); ok('record in second pipeline', await col('New').locator('[data-card="Shipment #1"]').count() === 1);
await nav('entity:expenses'); await card('Shipment #1').click(); ok('created expense links back', await D.getByText('Shipment #1', { exact: true }).count() > 0 && (await D.locator('[data-amount]').innerText()) === '₹500.00'); await shut();
await nav('entities'); await btn('Settings', p.locator('[data-entity="Shipments"]')).click(); await btn('Pipelines and stages').click(); await p.locator('[data-pipeline="Returns"]').getByLabel('Delete stage').first().click(); ok('stage with records cannot be deleted', await said('Move first, then delete'));
await p.locator('[data-pipeline="Shipments"]').getByLabel('Delete stage').nth(3).click(); await btn('Automations').click(); ok('rules of a deleted stage go away', !/\(deleted\)/.test(await p.locator('main').innerText()), await p.locator('main').innerText());
await nav('entities'); ok('entity with records has no Delete', await btn('Delete', p.locator('[data-entity="Shipments"]')).count() === 0); await btn('Turn off', p.locator('[data-entity="Shipments"]')).click(); ok('turned off leaves menu', await menu(id).count() === 0); await btn('Turn on', p.locator('[data-entity="Shipments"]')).click();
// menu drag
const order = () => p.locator('[data-menu]').evaluateAll(e => e.map(x => x.dataset.menu).join());
await menu('entity:expenses').dragTo(menu('leads')); ok('menu item moves', (await order()).startsWith('dashboard,entity:expenses,leads'), await order());
await p.locator('[data-group="Custom Entities"]').dragTo(p.locator('[data-group="Main"]')); ok('menu group moves', (await order()).startsWith('products,'), await order());
await p.waitForTimeout(900); await p.reload(); await p.waitForSelector('[data-menu]'); await p.waitForTimeout(300); ok('menu order stays after refresh', (await order()).startsWith('products,') && (await order()).includes('dashboard,entity:expenses,leads'), await order()); await shot('e7-menu');
await btn('Reset menu order').click(); ok('menu reset', (await order()).startsWith('dashboard,leads'));
// lead: files, linked record
await nav('leads'); await p.getByText('Sample Customer A').first().click(); const X = p.locator('#lead-products'), tab = v => p.locator(`[data-lead-tab="${v}"]`).click();
await btn('Create quotation', X).click(); ok('quotation from lead', (await p.innerText('[data-pdf]')).includes('Q-001')); await btn('Back to lead').click(); await btn('Create PI', X).click(); await btn('Back to lead').click(); await btn('Create invoice', X).click(); await btn('Back to lead').click();
await tab('docs'); ok('lead lists its quotation, PI and invoice', (await X.locator('[data-lead-doc]').evaluateAll(e => e.map(x => x.dataset.leadDoc).sort().join())) === 'INV-001,PI-001,Q-001'); await shot('e8a-docs');
await tab('files'); await X.locator('input[type=file]').setInputFiles({ name: 'quote.txt', mimeType: 'text/plain', buffer: Buffer.from('hi') }); await X.getByText('quote.txt').waitFor();
await tab('records'); const pe = X.locator('[data-lead-entity="Purchases"]'), ex = X.locator('[data-lead-entity="Expenses"]'); await btn('Add new', pe).click(); await lab('Amount', F).fill('75'); await btn('Save', F).click(); ok('new purchase linked to lead', await D.getByText('Sample Customer A').count() === 1); await D.getByText('Sample Customer A').click();
await tab('files'); ok('lead keeps file', await X.getByText('quote.txt').count() === 1); await tab('records'); ok('lead lists purchase', await pe.getByText('₹75.00').count() > 0);
await btn('Attach existing', ex).click(); await ex.getByPlaceholder('Search').fill('taxi'); await ex.locator('[data-attach-row="Taxi to customer"]').click(); ok('existing expense attached', await ex.getByLabel('Remove Taxi to customer').count() === 1 && await ex.locator('[data-attach-row]').count() === 0); await btn('Attach existing', ex).click();
await btn('Attach existing', pe).click(); await pe.locator('[data-attach-row="Cement bill"]').click(); await btn('Attach existing', pe).click(); await pe.getByLabel('Remove Cement bill').click(); ok('attached purchase can be removed', await pe.getByLabel('Remove Cement bill').count() === 0 && await pe.getByText('₹75.00').count() > 0);
await shot('e8-lead'); await p.mouse.click(5, 450);
// Excel
await nav('entity:expenses'); await btn('All').click(); let [d] = await Promise.all([p.waitForEvent('download'), btn('Export').click()]); await d.saveAs('test/out/expenses.xlsx'); const out = XLSX.utils.sheet_to_json(XLSX.read(readFileSync('test/out/expenses.xlsx')).Sheets.Records); ok('export', d.suggestedFilename() === 'Expenses.xlsx' && out.length === 2 && out.some(r => r.Title === 'Taxi to customer' && r.Amount === 850 && r.Category === 'Travel'), JSON.stringify(out));
const ws = XLSX.utils.aoa_to_sheet([['Title', 'Amount', 'Stage', 'Category', 'Bill date', 'Junk'], ['Lunch', '₹1,200', 'approved', 'food', '05/12/2026', 1], ['Bad', 5, 'Nope', '', '', ''], ['Bad2', -5, '', '', '', '']]); const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, 'S'); writeFileSync('test/out/exp-in.xlsx', XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }));
await btn('Import').click(); await p.locator('[data-import] input').setInputFiles('test/out/exp-in.xlsx'); await p.getByText('Columns not used').waitFor(); ok('import checks rows', /1 new, 2 with problems/.test(await p.locator('[data-import]').innerText())); await btn('Import the correct rows').click(); t = await p.locator('tr[data-row="Lunch"]').innerText(); ok('import values', /1,200\.00/.test(t) && /Approved/.test(t) && /Food/.test(t) && /0?5 Dec 2026/.test(t), t);
await p.locator('tr[data-row="Lunch"]').click(); await btn('Delete', D).click(); await btn('Click again to delete', D).click(); ok('admin can delete a record', await p.locator('tr[data-row="Lunch"]').count() === 0);
await p.waitForTimeout(900); await p.reload(); await p.waitForSelector('[data-menu]'); await p.waitForTimeout(300); await nav(id); ok('own entity stays after refresh', await p.locator('.kanban-col').count() === 4, await p.locator('.kanban-col').count());
// data saved by the previous version keeps working
await p.evaluate(() => { const k = 'xcrmdb_v1', d = JSON.parse(localStorage[k]); delete d.entities; delete d.entity_items; delete d.menu_orders; d.custom_fields = [{ id: 'old', data: { id: 'old', entity: 'product', name: 'OldField', type: 'text', options: [], order: 1, inList: true } }]; localStorage[k] = JSON.stringify(d); });
await p.goto('about:blank'); await p.goto('file://' + process.cwd() + '/dist/index.html?demo=1'); await p.waitForSelector('[data-menu]'); await nav('entity:purchases'); ok('older data gets Purchases', await card('Cement bill').count() === 1); await nav('products'); ok('older product fields kept', /OldField/.test(await p.locator('thead').innerText()));
// sales agent sees only own records, no settings
await p.evaluate(() => localStorage.setItem('xcrmdb_session', 'u2')); await p.reload(); await p.waitForSelector('[data-menu]'); await p.waitForTimeout(400); await nav('entity:purchases'); await p.waitForTimeout(200); ok('agent: own records only, no settings', await card('Cement bill').count() === 0 && await btn('Settings').count() === 0 && await menu('entities').count() === 0);
await p.setViewportSize({ width: 390, height: 800 }); await btn('Add Purchase').click(); await shot('e9-mobile'); ok('phone page does not overflow', await p.evaluate(() => document.documentElement.scrollWidth <= 391));
ok('no page errors', !errors.length, errors.slice(0, 4).join(' | ')); await b.close(); console.log(bad ? bad + ' FAILED' : 'ALL PASSED'); process.exit(bad ? 1 : 0);
