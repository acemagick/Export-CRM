// Browser test for Module 1. Needs Playwright and Chrome: node test/module1.mjs
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
const require = createRequire(import.meta.url);
let pw; try { pw = require('playwright'); } catch { pw = require('/opt/npm-tools/node_modules/playwright'); }
const b = await pw.chromium.launch({ channel: 'chrome' });
const ctx = await b.newContext({ viewport: { width: 1366, height: 820 }, acceptDownloads: true });
const p = await ctx.newPage();
const errors = [], outside = [];
p.on('pageerror', e => errors.push(e.message)); p.on('console', m => m.type() === 'error' && errors.push(m.text()));
p.on('request', r => /^https?:/.test(r.url()) && outside.push(r.url()));
let bad = 0; const ok = (n, c, x = '') => { if (!c) bad++; console.log(c ? 'PASS' : 'FAIL', n, x); };
const nav = l => p.locator('#sidebar a', { hasText: new RegExp('^' + l) }).first().click();
const row = n => p.locator(`tr[data-doc="${n}"]`);
const close = () => p.locator('button[aria-label="Close"]').click();
const shot = n => p.screenshot({ path: `test/out/${n}.png` });
await p.goto('file://' + process.cwd() + '/dist/index.html?demo=1');
await p.click('#demo-enter'); await p.waitForSelector('#sidebar'); await p.waitForTimeout(500); await shot('1-dashboard');
ok('dashboard shows pipeline value 70,000', (await p.innerText('main')).includes('₹70,000'));
await nav('Leads'); await p.getByText('Sample Customer B').first().click();
await p.waitForSelector('#lead-products');
await p.locator('#lead-products').getByText('Create PI').click();
ok('PI without products is refused', await p.getByText('Add at least one product first').count() > 0);
const add = async (i, d, q, r, t) => { await p.locator('#lead-products').getByText('Add product').click(); const f = p.locator('#lead-products .item-row').nth(i).locator('input'); await f.nth(0).fill(d); await f.nth(2).fill(String(q)); await f.nth(4).fill(String(r)); await f.nth(5).fill(String(t)); };
await add(0, 'Floor tile 2x2', 10, 99.99, 18); await add(1, 'Export sample', 1, 500, 0);
ok('lead value adds up', (await p.innerText('#lead-value')) === '₹1,499.90', await p.innerText('#lead-value')); await shot('2-lead');
await p.locator('#lead-products').getByText('Create PI').click(); await p.waitForSelector('[data-pdf]');
// 999.90 @18% = 89.99+89.99; 500 @0% = 0; total 1679.88
ok('PI total with 18% and 0% GST', (await p.innerText('[data-grand]')) === '₹1,679.88', await p.innerText('[data-grand]')); await shot('3-pi');
let [d] = await Promise.all([p.waitForEvent('download', { timeout: 60000 }), p.getByText('Download PDF').click()]);
await d.saveAs('test/out/PI-001.pdf'); ok('PI PDF downloads', d.suggestedFilename() === 'PI-001.pdf' && readFileSync('test/out/PI-001.pdf').length > 5000);
await p.getByRole('button', { name: 'Make invoice' }).last().click(); await p.waitForTimeout(300);
ok('invoice made from PI, same total', (await p.innerText('[data-pdf]')).includes('INV-001') && (await p.innerText('[data-grand]')) === '₹1,679.88');
await close(); await nav('Proforma'); ok('PI is marked invoiced', (await row('PI-001').innerText()).toLowerCase().includes('invoiced')); await p.waitForTimeout(500); await shot('4-pi-list');
await nav('Invoices'); ok('invoice links back to PI', (await row('INV-001').innerText()).includes('from PI-001'));
await row('INV-001').getByText('Edit').click(); await p.locator('select').last().selectOption('inter'); await shot('5-edit'); await p.getByText('Save changes').click();
await row('INV-001').getByText('View / PDF').click(); ok('edit to other state shows IGST', (await p.innerText('[data-pdf]')).includes('IGST 18%')); await close();
await row('INV-001').getByText('Cancel').click(); await row('INV-001').getByText('Click again').click();
ok('cancelled invoice is kept', (await row('INV-001').innerText()).toLowerCase().includes('cancelled'));
await nav('Proforma'); await row('PI-001').getByText('Make invoice').click(); ok('new invoice gets next number', (await p.innerText('[data-pdf]')).includes('INV-002')); await close();
// quotation -> PI -> number reuse
await nav('Quotations'); await p.getByRole('button', { name: 'Create' }).click(); await p.locator('main select').first().selectOption('l1'); await p.getByRole('button', { name: 'Create', exact: true }).click();
await row('Q-001').getByText('Mark accepted').click(); await row('Q-001').getByText('Make invoice').click(); ok('quotation to invoice', (await p.innerText('[data-grand]')) === '₹82,600.00', await p.innerText('[data-grand]')); await close();
await row('Q-001').getByText('Make invoice').click(); ok('second invoice for same quotation refused', await p.getByText('already exists').count() > 0 && !(await p.locator('[data-pdf]').count()));
await nav('Invoices'); await row('INV-003').getByText('Mark paid').click(); await p.locator('main button', { hasText: /^paid/i }).click(); ok('paid filter works', await row('INV-003').count() === 1 && await row('INV-002').count() === 0);
await nav('Company Details'); await p.locator('main input').first().fill('Test Traders'); await p.getByRole('button', { name: 'Save' }).click();
await p.reload(); await p.waitForSelector('#sidebar'); await nav('Invoices');
ok('data stays after refresh', await row('INV-003').count() === 1); await row('INV-003').getByText('View / PDF').click(); ok('company name on PDF', (await p.innerText('[data-pdf]')).includes('Test Traders'));
await close();
// long invoice pages properly
await p.getByRole('button', { name: 'Create' }).click(); await p.locator('main input').nth(2).waitFor();
await p.locator('label', { hasText: 'Customer name' }).locator('input').fill('Long list'); 
for (let i = 0; i < 35; i++) { if (i) await p.getByText('Add product').click(); await p.locator('.item-row').nth(i).locator('input').first().fill('Item ' + (i + 1)); }
await p.getByRole('button', { name: 'Create', exact: true }).click(); await row('INV-004').getByText('View / PDF').click();
[d] = await Promise.all([p.waitForEvent('download', { timeout: 60000 }), p.getByText('Download PDF').click()]); await d.saveAs('test/out/long.pdf'); await close();
for (const v of ['Dashboard', 'WhatsApp', 'Email', 'Pipelines', 'Team', 'Company Structure', 'Roles']) { await nav(v); await p.waitForTimeout(120); ok('opens ' + v, (await p.innerText('main')).length > 20); }
await p.setViewportSize({ width: 390, height: 800 }); await p.locator('button[title="Menu"]').click(); await nav('Leads'); await p.getByText('Sample Customer B').first().click(); await p.waitForTimeout(300); await p.locator('#lead-products').scrollIntoViewIfNeeded(); await shot('6-mobile');
ok('no page errors', !errors.length, errors.slice(0, 5).join(' | ')); ok('no calls to any server', !outside.length, outside.slice(0, 3).join(' '));
await b.close(); console.log(bad ? bad + ' FAILED' : 'ALL PASSED'); process.exit(bad ? 1 : 0);
