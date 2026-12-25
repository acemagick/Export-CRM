// Browser test for Products and custom fields: node test/products.mjs
import { createRequire } from 'node:module';
import { writeFileSync, readFileSync } from 'node:fs';
const require = createRequire(import.meta.url);
let pw; try { pw = require('playwright'); } catch { pw = require('/opt/npm-tools/node_modules/playwright'); }
const mod = { exports: {} }; new Function('module', 'exports', 'require', readFileSync('libraries/xlsx.full.min.js', 'utf8'))(mod, mod.exports, require); const XLSX = mod.exports;
const b = await pw.chromium.launch({ channel: 'chrome' });
const ctx = await b.newContext({ viewport: { width: 1366, height: 820 }, acceptDownloads: true, timezoneId: 'Asia/Kolkata' });
const p = await ctx.newPage(); p.setDefaultTimeout(10000);
const errors = []; p.on('pageerror', e => errors.push(e.message)); p.on('console', m => m.type() === 'error' && !/file:.*dist.scan|ERR_FAILED/.test(m.text()) && errors.push(m.text()));
let bad = 0; const ok = (n, c, x = '') => { if (!c) bad++; console.log(c ? 'PASS' : 'FAIL', n, c ? '' : x); };
const nav = l => p.locator('#sidebar a', { hasText: new RegExp('^' + l) }).first().click();
const btn = (n, s = p) => s.getByRole('button', { name: new RegExp('^\\W*' + n + '$') });
const lab = (t, s = p) => s.locator('label', { hasText: t }).locator('input,select,textarea').first();
const row = n => p.locator(`tr[data-product="${n}"]`);
const said = async t => { await p.getByText(t).first().waitFor({ timeout: 4000 }).catch(() => {}); return await p.getByText(t).count() > 0; };
const shot = async n => { await p.waitForTimeout(400); await p.screenshot({ path: `test/out/${n}.png` }); };
const addField = async (name, type, o = {}) => {
  await btn('Add field').click(); const e = p.locator('[data-field-editor]'); await lab('Field name', e).fill(name); await lab('Field type', e).selectOption(type);
  if (o.options) await lab('Choices', e).fill(o.options); if (o.req) await lab('Required', e).check(); if (o.list) await lab('Show in list', e).check(); if (o.pdf) await lab('Print on', e).check();
  await btn('Save field', e).click();
};
await p.goto('file://' + process.cwd() + '/dist/index.html?demo=1'); await p.click('#demo-enter'); await nav('Products');
ok('sample products listed', await row('Cement 50kg bag').count() === 1);
// fields
await btn('Fields').click();
await addField('Brand', 'text', { list: true, pdf: true, req: true }); await addField('Size', 'select', { options: 'Small\nLarge', list: true, pdf: true });
await addField('Expiry', 'date', { pdf: true }); await addField('Website', 'url', { list: true }); await addField('Photo', 'file', { list: true }); await addField('Imported', 'bool'); await addField('Tags', 'multi', { options: 'New\nHot' }); await addField('Dealer cost', 'money');
await btn('Add field').click(); await lab('Field name', p.locator('[data-field-editor]')).fill('price'); await btn('Save field').click();
ok('field with a fixed name refused', await said('A field called "price" already exists')); await btn('Close', p.locator('[data-field-editor]')).click();
const order = () => p.locator('[data-field]').evaluateAll(e => e.map(x => x.dataset.field).join());
await p.locator('[data-field="Size"]').dragTo(p.locator('[data-field="Brand"]')); await p.waitForTimeout(200);
ok('drag changes order', (await order()).startsWith('Size,Brand'), await order()); await shot('p1-fields');
// product
await btn('Product list').click(); await btn('Add product').click(); await lab('Product name').fill('Floor tile'); await lab('Selling price').fill('99.99'); await lab('HSN').fill('6907');
await btn('Save product').click(); ok('required custom field enforced', await said('Brand is required'));
await lab('Brand').fill('Acme'); await lab('Size').selectOption('Large'); await lab('Expiry').fill('2027-03-05'); await lab('Website').fill('javascript:alert(1)');
await btn('Save product').click(); ok('unsafe link refused', await said('Website must be a web link'));
await lab('Website').fill('example.com/tile'); await btn('Hot').click();
const big = Buffer.alloc(400 * 1024, 1); await p.locator('input[type=file]').setInputFiles({ name: 'big.pdf', mimeType: 'application/pdf', buffer: big }); ok('big file refused', await said('big.pdf is too big'));
const png = Buffer.from((await p.evaluate(() => { const c = document.createElement('canvas'); c.width = 2000; c.height = 1000; c.getContext('2d').fillRect(0, 0, 900, 900); return c.toDataURL(); })).split(',')[1], 'base64');
await p.locator('input[type=file]').setInputFiles({ name: 'tile.png', mimeType: 'image/png', buffer: png }); await p.getByText('tile.jpg').waitFor(); await shot('p2-form');
await btn('Save product').click(); ok('product saved with list fields', /Acme/.test(await row('Floor tile').innerText()) && await row('Floor tile').locator('img').count() === 1 && await row('Floor tile').locator('a[href="https://example.com/tile"]').count() === 1);
await shot('p3-list');
await btn('Add product').click(); await lab('Product name').fill('floor TILE'); await lab('Selling price').fill('1'); await btn('Save product').click(); ok('duplicate name refused', await said('already exists')); await btn('Cancel').click();
// use on lead
await nav('Leads'); await p.getByText('Sample Customer B').first().click(); const lp = p.locator('#lead-products');
await lp.getByText('Add product').click(); await lp.getByRole('combobox', { name: 'Product', exact: true }).fill('til'); await shot('p4-picker');
await lp.locator('[role=option]').first().click(); const f = lp.locator('.item-row').first().locator('input');
ok('picker fills HSN, unit, rate, GST', (await Promise.all([0, 1, 3, 4, 5].map(i => f.nth(i).inputValue()))).join('|') === 'Floor tile|6907|Nos|99.99|18');
await f.nth(2).fill('10'); ok('lead value', (await p.innerText('#lead-value')) === '₹999.90');
await lp.getByText('Add product').click(); await lp.getByRole('combobox', { name: 'Product', exact: true }).nth(1).fill('Loading charge'); await lp.locator('.item-row').nth(1).locator('input').nth(4).fill('50');
await lp.getByText('Create invoice').click(); await p.waitForSelector('[data-pdf]'); let t = await p.innerText('[data-pdf]');
ok('invoice prints custom fields and typed item', /Brand: Acme/.test(t) && /Size: Large/.test(t) && /Expiry: 0?5 Mar 2027/.test(t) && /Loading charge/.test(t) && !/Website|Tags/.test(t), t.slice(0, 600)); await shot('p5-invoice');
await p.locator('button[aria-label="Close"]').click();
await nav('Products'); ok('used product has no Delete', await btn('Delete', row('Floor tile')).count() === 0);
await btn('Edit', row('Floor tile')).click(); await lab('Selling price').fill('150'); await btn('Save changes').click();
await btn('Fields').click(); await btn('Edit field', p.locator('[data-field="Brand"]')).click(); ok('type locked when used', await lab('Field type').isDisabled());
await btn('Close', p.locator('[data-field-editor]')).click(); await btn('Edit field', p.locator('[data-field="Size"]')).click(); await lab('Choices').fill('Small'); await btn('Save field').click(); ok('used choice cannot be removed', await said('"Large" is used')); await btn('Close', p.locator('[data-field-editor]')).click();
await btn('Hide field', p.locator('[data-field="Size"]')).click(); await btn('Product list').click(); ok('hidden field leaves list', !/Size/.test(await p.innerText('thead'))); await btn('Fields').click(); await btn('Show field', p.locator('[data-field="Size"]')).click(); await btn('Product list').click(); ok('hidden data kept', /Large/.test(await row('Floor tile').innerText()));
await nav('Invoices'); await p.locator('tr[data-doc="INV-001"]').getByText('View / PDF').click(); ok('old invoice keeps old price', /₹99\.99/.test(await p.innerText('[data-pdf]')) && !/₹150/.test(await p.innerText('[data-pdf]'))); await p.locator('button[aria-label="Close"]').click();
// turned off
await nav('Products'); await btn('Turn off', row('Steel rod 12mm')).click(); await nav('Proforma'); await btn('Create').click(); await p.getByRole('combobox', { name: 'Product', exact: true }).fill('steel'); ok('turned-off product not offered', await p.locator('[role=option]').count() === 0);
await p.getByRole('combobox', { name: 'Product', exact: true }).fill('cem'); await p.keyboard.press('Enter'); ok('keyboard pick', await p.getByRole('combobox', { name: 'Product', exact: true }).inputValue() === 'Cement 50kg bag');
// Excel
const ws = XLSX.utils.aoa_to_sheet([['Item Name', 'SKU', 'HSN', 'UOM', 'Rate', 'GST', 'Brand', 'Size', 'Expiry', 'Imported', 'Colour'],
  ['Pipe 1 inch', 'PIP-1', '0391', 'Mtr', '₹1,250.50', 0.12, 'Zed', 'small', 46388, 'yes', 'red'], ['Cement 50kg bag', '', '', '', 400, '', 'Ultra', '', '', '', ''],
  ['No price', '', '', 'Nos', '', 18, 'A', '', '', '', ''], ['Bad size', '', '', 'Nos', 5, 18, 'A', 'Huge', '', '', ''], ['Bad date', '', '', 'Nos', 5, 18, 'A', '', '31/02/2026', '', ''], ['Negative', '', '', 'Nos', -5, 18, 'A', '', '', '', ''], ['pipe 1 INCH', '', '', 'Nos', 5, 18, 'A', '', '', '', '']]);
ws.F2.z = '0%'; ws.I2.z = 'dd-mm-yyyy'; const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, 'S'); writeFileSync('test/out/import.xlsx', XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }));
await nav('Products'); await btn('Import').click(); await p.locator('[data-import] input[type=file]').setInputFiles('test/out/import.xlsx'); await p.getByText('Columns not used').waitFor(); t = await p.innerText('[data-import]');
ok('import preview counts', /1 new, 1 to update, 5 with problems/.test(t) && /Columns not used: Colour/.test(t), t); await shot('p6-import');
ok('nothing saved before confirm', await row('Pipe 1 inch').count() === 0); await btn('Import the correct rows').click(); const pr = await row('Pipe 1 inch').innerText();
ok('import reads rupee price, 12% cell, choice', /1,250\.50/.test(pr) && /12%/.test(pr) && /0391/.test(pr) && /Small/.test(pr), pr); ok('import updates price, keeps unit', /400\.00 \/ Bag/.test(await row('Cement 50kg bag').innerText()));
await btn('Edit', row('Pipe 1 inch')).click(); ok('import date correct', await lab('Expiry').inputValue() === '2027-01-01', await lab('Expiry').inputValue()); await btn('Cancel').click();
let [d] = await Promise.all([p.waitForEvent('download'), btn('Download Excel').click()]); await d.saveAs('test/out/products.xlsx');
await btn('Import').click(); await p.locator('[data-import] input[type=file]').setInputFiles('test/out/products.xlsx'); await p.getByText('to update').waitFor(); t = await p.innerText('[data-import]'); ok('downloaded file imports back', /0 new, 3 to update/.test(t) || /0 new/.test(t), t); console.log('   round trip:', t.split('\n').slice(3, 8).join(' / '));
await p.reload(); await p.waitForSelector('#sidebar'); await nav('Products'); ok('all stays after refresh', await row('Pipe 1 inch').count() === 1 && /Acme/.test(await row('Floor tile').innerText()));
await p.setViewportSize({ width: 390, height: 800 }); await btn('Add product').click(); await shot('p7-mobile'); ok('phone page does not overflow', await p.evaluate(() => document.documentElement.scrollWidth <= 391));
ok('no page errors', !errors.length, errors.slice(0, 4).join(' | ')); await b.close(); console.log(bad ? bad + ' FAILED' : 'ALL PASSED'); process.exit(bad ? 1 : 0);
