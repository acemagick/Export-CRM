// The Tally link: builds the XML that Tally understands, reads its answers, and decides what to do next.
// The same code runs on the server (real Tally) and in the demo (pretend Tally). It never talks to the
// network itself: tallyNext() gives the next request, tallyDone() turns the answer into changes to save.

const TALLY_BUSY = 120000, TALLY_CHECK = 20000, TALLY_CHUNK = 200; // a lost answer is given up after 2 minutes
const TALLY_STATES = { '01': 'Jammu & Kashmir', '02': 'Himachal Pradesh', '03': 'Punjab', '04': 'Chandigarh', '05': 'Uttarakhand', '06': 'Haryana', '07': 'Delhi', '08': 'Rajasthan', '09': 'Uttar Pradesh', 10: 'Bihar', 11: 'Sikkim', 12: 'Arunachal Pradesh', 13: 'Nagaland', 14: 'Manipur', 15: 'Mizoram', 16: 'Tripura', 17: 'Meghalaya', 18: 'Assam', 19: 'West Bengal', 20: 'Jharkhand', 21: 'Odisha', 22: 'Chhattisgarh', 23: 'Madhya Pradesh', 24: 'Gujarat', 26: 'Dadra & Nagar Haveli and Daman & Diu', 27: 'Maharashtra', 29: 'Karnataka', 30: 'Goa', 31: 'Lakshadweep', 32: 'Kerala', 33: 'Tamil Nadu', 34: 'Puducherry', 35: 'Andaman & Nicobar Islands', 36: 'Telangana', 37: 'Andhra Pradesh', 38: 'Ladakh' };
const TALLY_RATES = [0, 0.1, 0.25, 1, 1.5, 3, 5, 6, 7.5, 12, 18, 28, 40];

// ---------- XML ----------
// Only plain letters are sent (others as &#number;), so the text encoding can never go wrong.
const tx = v => Array.from(String(v ?? '')).map(c => { const n = c.codePointAt(0); return c === '&' ? '&amp;' : c === '<' ? '&lt;' : c === '>' ? '&gt;' : c === '"' ? '&quot;' : n < 32 ? ' ' : n > 126 ? `&#${n};` : c; }).join('').trim();
const tag = (name, value) => `<${name}>${value}</${name}>`;
function readXml(text) {
  const root = { tag: '', at: {}, kids: [], text: '' }, stack = [root], plain = s => s.replace(/&#x([0-9a-f]+);/gi, (m, h) => (parseInt(h, 16) < 32 ? '' : String.fromCodePoint(parseInt(h, 16)))).replace(/&#(\d+);/g, (m, d) => (+d < 32 ? '' : String.fromCodePoint(+d))).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
  const re = /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!\[CDATA\[([\s\S]*?)\]\]>|<(\/?)([A-Za-z_][\w:.-]*)((?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/g; let m;
  while ((m = re.exec(text))) {
    const top = stack[stack.length - 1];
    if (m[6] !== undefined) top.text += plain(m[6]); else if (m[1] !== undefined) top.text += m[1];
    else if (m[3] && m[2]) { const name = m[3].toUpperCase(); for (let i = stack.length - 1; i > 0; i--) if (stack[i].tag === name) { stack.length = i; break; } }
    else if (m[3]) { const node = { tag: m[3].toUpperCase(), at: {}, kids: [], text: '' }; (m[4] || '').replace(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g, (x, k, a, b) => { node.at[k.toUpperCase()] = plain(a ?? b); return ''; }); top.kids.push(node); if (!m[5]) stack.push(node); }
  }
  return root;
}
const xmlAll = (node, name, out = []) => { node.kids.forEach(k => { if (k.tag === name) out.push(k); else xmlAll(k, name, out); }); return out; };
const xmlKid = (node, name) => node.kids.find(k => k.tag === name);
const xmlText = (node, name) => (xmlKid(node, name)?.text || '').trim();
const tallyNum = s => { const m = String(s || '').replace(/,/g, '').match(/-?\d+(\.\d+)?/); return m ? Number(m[0]) : 0; };

function tallyAsk(id, type, fetch, { company, filter, from, to } = {}) {
  return `<ENVELOPE><HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Collection</TYPE><ID>${id}</ID></HEADER><BODY><DESC><STATICVARIABLES><SVEXPORTFORMAT>XML (Data Interchange)</SVEXPORTFORMAT>${company ? tag('SVCURRENTCOMPANY', tx(company)) : ''}${from ? `<SVFROMDATE TYPE="Date">${from}</SVFROMDATE><SVTODATE TYPE="Date">${to}</SVTODATE>` : ''}</STATICVARIABLES><TDL><TDLMESSAGE><COLLECTION NAME="${id}" ISMODIFY="No"><TYPE>${type}</TYPE><FETCH>${fetch}</FETCH>${filter ? '<FILTER>CrmChanged</FILTER>' : ''}</COLLECTION>${filter ? `<SYSTEM TYPE="Formulae" NAME="CrmChanged">${tx(filter)}</SYSTEM>` : ''}</TDLMESSAGE></TDL></DESC></BODY></ENVELOPE>`;
}
const tallySend = (report, company, messages) => `<ENVELOPE><HEADER><TALLYREQUEST>Import Data</TALLYREQUEST></HEADER><BODY><IMPORTDATA><REQUESTDESC><REPORTNAME>${report}</REPORTNAME><STATICVARIABLES>${tag('SVCURRENTCOMPANY', tx(company))}</STATICVARIABLES></REQUESTDESC><REQUESTDATA>${messages.map(m => `<TALLYMESSAGE xmlns:UDF="TallyUDF">${m}</TALLYMESSAGE>`).join('')}</REQUESTDATA></IMPORTDATA></BODY></ENVELOPE>`;

// Saved only if Tally says that something was created or altered, and reports no error.
function tallyResult(text) {
  const x = readXml(text), n = k => xmlAll(x, k).reduce((s, e) => s + tallyNum(e.text), 0), lines = xmlAll(x, 'LINEERROR').map(e => e.text.trim()).filter(Boolean);
  const ok = n('CREATED') + n('ALTERED') > 0 && n('ERRORS') === 0 && n('EXCEPTIONS') === 0 && !lines.length;
  return { ok, created: n('CREATED'), masterId: ok ? String(n('LASTVCHID') || '') : '', error: ok ? '' : lines.join(' ') || xmlAll(x, 'DESC').map(e => e.text.trim()).filter(Boolean)[0] || (n('EXCEPTIONS') ? 'Tally put this entry in its exceptions list. Open Tally and check it.' : /<(ENVELOPE|RESPONSE)/i.test(text) ? 'Tally did not save the entry and gave no reason.' : 'Tally gave an answer that could not be read: ' + String(text).replace(/<[^>]*>/g, ' ').trim().slice(0, 150)) };
}

// ---------- CRM record -> one simple form ----------
const tallyDay = ts => new Date(Number(ts) + 19800000).toISOString().slice(0, 10); // Indian time, also on a server elsewhere
const tallyDate = iso => iso.replace(/-/g, '');
const tallyHash = s => { let a = 5381, b = 52711; for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); a = (a * 33) ^ c; b = (b * 33) ^ c; } return (a >>> 0).toString(36) + (b >>> 0).toString(36); };
const sameName = (a, b) => String(a).trim().toLowerCase().replace(/\s+/g, ' ') === String(b).trim().toLowerCase().replace(/\s+/g, ' ');
const unitKey = u => { const k = String(u || 'nos').toLowerCase().replace(/[^a-z]/g, ''); return { kgs: 'kg', kilogram: 'kg', kilograms: 'kg', no: 'nos', number: 'nos', numbers: 'nos', bags: 'bag', mtrs: 'mtr', meter: 'mtr', metre: 'mtr', m: 'mtr', ltrs: 'ltr', litre: 'ltr', liter: 'ltr', l: 'ltr', tons: 'ton', tonne: 'ton', mt: 'ton', pc: 'pcs', piece: 'pcs', pieces: 'pcs', boxes: 'box', tins: 'tin', sheets: 'sheet', sets: 'set', rolls: 'roll' }[k] || k; };
const isCharge = i => !i.productId && /\b(un-?loading|loading|freight|transport|cartage|packing|forwarding|handling|hamali|coolie|courier|delivery|insurance|charges?|cess|apmc|mandi|commission|brokerage)\b/i.test(i.desc || '');
const purchaseField = (s, n, name) => { const own = (s.fields || []).filter(f => f.entity === 'purchases'); return (own.find(f => f.id === 'f_purchases_' + n) || own.find(f => sameName(f.name, name)) || { id: 'f_purchases_' + n }).id; };
const purchaseStages = s => (s.entity?.pipelines || []).flatMap(p => p.stages);
// Expenses: one Payment entry in Tally (expense ledger, paid from cash or bank). s.expense = the Expenses entity.
const stageType = (stages, id) => stages.find(x => x.id === id)?.type || '';
const expenseStages = s => (s.expense?.pipelines || []).flatMap(p => p.stages);
const expenseField = (s, n, name) => { const own = (s.fields || []).filter(f => f.entity === 'expenses'); return own.find(f => f.id === 'f_expenses_' + n) || own.find(f => sameName(f.name, name)) || { id: 'f_expenses_' + n }; };
const expenseLedger = (cat, set) => String((set.cats || {})[cat] || cat || '').trim();
// Is this ledger under Direct or Indirect Expenses, also through groups of the company's own?
function isExpenseLedger(name, names, set) {
  if (['round', 'cgst', 'sgst', 'igst', 'bank'].some(k => set[k] && sameName(set[k], name))) return false; let g = (names.ledgers || []).find(l => sameName(l[0], name))?.[1] || '';
  for (let i = 0; g && i < 15; i++) { if (/^((in)?direct expenses|expenses \((in)?direct\))$/i.test(g.trim())) return true; g = (names.groups || []).find(x => sameName(x[0], g))?.[1] || ''; }
  return false;
}
function expenseDoc(d, s) {
  const items = validItems(d.items), get = (n, name) => String((d.custom || {})[expenseField(s, n, name).id] || '').trim(), day = get(6, 'Bill date'), cat = get(4, 'Category');
  const o = { kind: 'expense', id: d.id, number: `E-${d.no}`, category: cat, to: get(5, 'Paid to'), title: String(d.title || '').trim(), items: [], gstin: '', total: round2(items.length ? calcDoc({ ...d, items }).total : Number(d.amount) || 0), paid: stageType(expenseStages(s), d.stage) === 'success', off: stageType(expenseStages(s), d.stage) === 'failed' };
  // Paid on a later day than it was entered: the money left on that later day. Otherwise the date on the bill.
  const later = o.paid && d.closedAt && d.createdAt && tallyDay(d.closedAt) > tallyDay(d.createdAt); o.date = later ? tallyDay(d.closedAt) : /^\d{4}-\d{2}-\d{2}$/.test(day) ? day : tallyDay((o.paid && d.closedAt) || d.createdAt || d.updatedAt || Date.now());
  o.said = o.off ? 'REJECTED in CRM. ' : o.paid ? '' : 'NOT PAID YET. ';
  o.party = o.to || o.title || cat; o.paidDate = o.date; o.hash = tallyHash(JSON.stringify(['expense', o.date, cat, o.total, ...(o.paid ? [] : [o.said])])); return o;
}
// The expense lines of a Payment made in Tally: [{ name, amount }]. GST and round off in the same entry belong to the first one.
function expenseLines(v, names, set) {
  const paid = v.ledgers.filter(l => l.amount < 0), out = []; paid.filter(l => isExpenseLedger(l.name, names, set)).forEach(l => { const same = out.find(x => sameName(x.name, l.name)); if (same) same.amount = round2(same.amount - l.amount); else out.push({ name: l.name, amount: round2(-l.amount) }); });
  if (out.length) { const tax = v.ledgers.filter(l => ['round', 'cgst', 'sgst', 'igst'].some(k => set[k] && sameName(set[k], l.name))).reduce((a, l) => a - l.amount, 0); out[0].amount = round2(out[0].amount + tax); }
  return out;
}

function tallyDoc(kind, d, s) {
  if (kind === 'expense') return expenseDoc(d, s);
  const items = validItems(d.items), c = calcDoc({ ...d, items }), buy = kind === 'purchase', get = (n, name) => String((d.custom || {})[purchaseField(s, n, name)] || '').trim();
  const bill = get(3, 'Bill date'), tax = re => round2(c.taxLines.filter(t => re.test(t.label)).reduce((x, t) => x + t.amount, 0)), paidAt = buy ? d.closedAt || d.updatedAt : d.paidAt || d.updatedAt;
  const o = { kind, id: d.id, number: buy ? get(2, 'Bill number') || `P-${d.no}` : String(d.number || ''), date: buy && /^\d{4}-\d{2}-\d{2}$/.test(bill) ? bill : tallyDay(d.createdAt), party: (buy ? get(0, 'Supplier') : d.customerCompany || d.customerName || '').trim(), gstin: (buy ? get(1, 'Supplier GSTIN') : d.customerGstin || '').toUpperCase().replace(/\s/g, ''), address: buy ? '' : d.customerAddress || '', items, gstType: d.gstType || 'intra', net: c.subtotal, cgst: tax(/^CGST/), sgst: tax(/^SGST/), igst: tax(/^IGST/), round: c.roundOff, total: c.total, billTotal: Number(d.billTotal) || 0, amountOnly: buy && !items.length && Number(d.amount) > 0, paid: buy ? purchaseStages(s).find(x => x.id === d.stage)?.type === 'success' : d.status === 'paid', paidDate: tallyDay(paidAt || Date.now()) };
  if (o.paidDate < o.date) o.paidDate = o.date;
  // Cancelled or rejected here after it went to Tally: it becomes Optional there, so it no longer counts
  o.off = buy ? stageType(purchaseStages(s), d.stage) === 'failed' : kind === 'invoice' && d.status === 'cancelled'; if (o.off) o.said = buy ? 'REJECTED in CRM. ' : 'CANCELLED in CRM. ';
  // A PI is an Optional sale in Tally: it never counts as a sale. The words in the entry say when it must not be made a sale any more.
  if (kind === 'proforma') Object.assign(o, { paid: false, said: d.status === 'invoiced' ? 'INVOICE ALREADY MADE in CRM, do not make this regular. ' : d.status === 'cancelled' ? 'CANCELLED in CRM. ' : '', off: d.status === 'cancelled' });
  o.hash = tallyHash(JSON.stringify([...(kind === 'proforma' ? ['pi', o.said] : o.off ? ['off'] : []), o.number, o.date, o.party, o.gstType, o.total, o.round, items.map(i => [i.desc.trim(), Number(i.qty), i.unit || '', Number(i.rate), itemDisc(i), itemTax(i, d)])]));
  return o;
}

// Reasons not to send. They are shown in the CRM, in plain words.
function tallyProblem(o, set, names) {
  const has = n => n && names.ledgers.some(l => sameName(l[0], n)), buy = o.kind === 'purchase', need = (key, what) => (has(set[key]) ? '' : `Choose the ${what} ledger in the Tally settings.`);
  if (o.kind === 'expense') {
    if (!(o.total > 0)) return 'The amount is 0.'; if (!o.category) return 'Choose a category for this expense.';
    const name = expenseLedger(o.category, set), l = names.ledgers.find(x => sameName(x[0], name)); if (!l && set.make === false) return `There is no ledger "${name}" in Tally. Choose one for ${o.category} in the Tally settings.`;
    if (l && !isExpenseLedger(name, names, set)) return `"${l[0]}" in Tally is not an expense ledger (it is under ${l[1] || 'another group'}). Choose another ledger for ${o.category} in the Tally settings.`; return need('bank', 'cash or bank');
  }
  if (!o.party) return buy ? 'Supplier name is missing.' : 'Customer name is missing.';
  if (o.amountOnly) return 'This purchase has only an amount. Add its products and GST first, otherwise the GST would be wrong in Tally.';
  if (!o.items.length || !(o.total > 0)) return 'There are no products, or the total is 0.';
  if (buy && o.billTotal && Math.abs(o.billTotal - o.total) > 0.01) return `The products add up to ${o.total}, but the bill total is ${o.billTotal}. Correct it first.`;
  if (o.items.some(i => !(Number(i.qty) > 0))) return 'A product has no quantity.';
  const sum = round2(o.net + o.cgst + o.sgst + o.igst + o.round); if (Math.abs(sum - o.total) > 0.001) return 'The amounts do not add up.';
  if (set.items) for (const i of o.items.filter(x => !(buy && isCharge(x)))) { const t = names.items.find(x => sameName(x[0], i.desc)); if (t && t[1] && unitKey(t[1]) !== unitKey(i.unit)) return `"${i.desc}" is counted in ${t[1]} in Tally, but in ${i.unit || 'Nos'} here. Make both the same.`; if (!t && set.make === false) return `"${i.desc}" is not a stock item in Tally.`; }
  return need(buy ? 'purchase' : 'sales', buy ? 'purchase' : 'sales') || (o.cgst ? need('cgst', 'CGST') : '') || (o.sgst ? need('sgst', 'SGST') : '') || (o.igst ? need('igst', 'IGST') : '') || (o.round ? need('round', 'round off') : '') || (buy && o.items.some(isCharge) ? need('charges', 'loading and freight') : '') || (o.paid ? need('bank', 'cash or bank') : '');
}

// Customers, suppliers, units and stock items that Tally does not have yet
function tallyMasters(o, set, names) {
  if (o.kind === 'expense') { const name = expenseLedger(o.category, set); return names.ledgers.some(l => sameName(l[0], name)) ? [] : [{ kind: 'ledgers', row: [name, 'Indirect Expenses'], xml: `<LEDGER NAME="${tx(name)}" ACTION="Create"><NAME.LIST TYPE="String"><NAME>${tx(name)}</NAME></NAME.LIST><PARENT>Indirect Expenses</PARENT><ISBILLWISEON>No</ISBILLWISEON><AFFECTSSTOCK>No</AFFECTSSTOCK></LEDGER>` }]; }
  const out = [], buy = o.kind === 'purchase', group = buy ? 'Sundry Creditors' : 'Sundry Debtors', state = TALLY_STATES[o.gstin.slice(0, 2)] || '', reg = /^\d{2}[A-Z]{5}\d{4}[A-Z][0-9A-Z]Z[0-9A-Z]$/.test(o.gstin);
  if (!names.ledgers.some(l => sameName(l[0], o.party))) out.push({ kind: 'ledgers', row: [o.party, group], xml: `<LEDGER NAME="${tx(o.party)}" ACTION="Create"><NAME.LIST TYPE="String"><NAME>${tx(o.party)}</NAME></NAME.LIST><PARENT>${group}</PARENT><ISBILLWISEON>Yes</ISBILLWISEON><AFFECTSSTOCK>No</AFFECTSSTOCK><COUNTRYOFRESIDENCE>India</COUNTRYOFRESIDENCE>${state ? tag('LEDSTATENAME', tx(state)) : ''}${o.address ? `<ADDRESS.LIST TYPE="String">${o.address.split(/\n/).slice(0, 5).map(a => tag('ADDRESS', tx(a))).join('')}</ADDRESS.LIST>` : ''}<GSTREGISTRATIONTYPE>${reg ? 'Regular' : 'Unregistered/Consumer'}</GSTREGISTRATIONTYPE>${reg ? tag('PARTYGSTIN', o.gstin) : ''}</LEDGER>` });
  if (set.items) o.items.filter(i => !(buy && isCharge(i))).forEach(i => {
    const name = i.desc.trim(); if (names.items.some(x => sameName(x[0], name)) || out.some(m => m.kind === 'items' && sameName(m.row[0], name))) return;
    let unit = names.units.find(u => unitKey(u) === unitKey(i.unit)) || out.find(m => m.kind === 'units' && unitKey(m.row) === unitKey(i.unit))?.row;
    if (!unit) { unit = String(i.unit || 'Nos').trim().slice(0, 8); out.push({ kind: 'units', row: unit, xml: `<UNIT NAME="${tx(unit)}" ACTION="Create"><NAME>${tx(unit)}</NAME><ISSIMPLEUNIT>Yes</ISSIMPLEUNIT><DECIMALPLACES>${['kg', 'ltr', 'mtr', 'ton'].includes(unitKey(unit)) ? 3 : 2}</DECIMALPLACES></UNIT>` }); }
    const rate = Number(i.tax ?? 18), head = (h, r) => `<RATEDETAILS.LIST><GSTRATEDUTYHEAD>${h}</GSTRATEDUTYHEAD><GSTRATEVALUATIONTYPE>Based on Value</GSTRATEVALUATIONTYPE><GSTRATE>${r}</GSTRATE></RATEDETAILS.LIST>`;
    out.push({ kind: 'items', row: [name, unit], xml: `<STOCKITEM NAME="${tx(name)}" ACTION="Create"><NAME.LIST TYPE="String"><NAME>${tx(name)}</NAME></NAME.LIST><BASEUNITS>${tx(unit)}</BASEUNITS>${o.gstType === 'none' ? '' : `<GSTAPPLICABLE>Applicable</GSTAPPLICABLE><GSTTYPEOFSUPPLY>Goods</GSTTYPEOFSUPPLY><GSTDETAILS.LIST><APPLICABLEFROM>20170701</APPLICABLEFROM><TAXABILITY>${rate ? 'Taxable' : 'Exempt'}</TAXABILITY><SRCOFGSTDETAILS>Specify Details Here</SRCOFGSTDETAILS><STATEWISEDETAILS.LIST><STATENAME>Any</STATENAME>${head('CGST', rate / 2)}${head('SGST/UTGST', rate / 2)}${head('IGST', rate)}</STATEWISEDETAILS.LIST></GSTDETAILS.LIST>`}${i.hsn ? `<HSNDETAILS.LIST><APPLICABLEFROM>20170701</APPLICABLEFROM><HSNCODE>${tx(i.hsn)}</HSNCODE><SRCOFHSNDETAILS>Specify Details Here</SRCOFHSNDETAILS></HSNDETAILS.LIST>` : ''}</STOCKITEM>` });
  });
  return out;
}

const tallyMark = (kind, id) => `[CRM ${kind}:${id}]`; // stays in the narration, so the entry is always recognised
const money2 = n => (Math.round(n * 100) / 100).toFixed(2);
const longDate = iso => `${+iso.slice(8)}-${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][+iso.slice(5, 7) - 1]}-${iso.slice(0, 4)}`;
// One ledger line. In Tally a debit is "Yes" with a minus amount, a credit is "No" with a plain amount.
const ledgerLine = (list, name, amount, isDebit, more = '', party) => amount < 0 ? ledgerLine(list, name, -amount, !isDebit, more, party) : `<${list}.LIST><LEDGERNAME>${tx(name)}</LEDGERNAME><ISDEEMEDPOSITIVE>${isDebit ? 'Yes' : 'No'}</ISDEEMEDPOSITIVE>${party ? '<ISPARTYLEDGER>Yes</ISPARTYLEDGER>' : ''}<AMOUNT>${money2(isDebit ? -amount : amount)}</AMOUNT>${more}</${list}.LIST>`;
const vchHead = (type, conn, mark, old) => (old?.masterId ? `<VOUCHER DATE="${longDate(old.date)}" TAGNAME="MASTER ID" TAGVALUE="${tx(old.masterId)}" VCHTYPE="${type}" ACTION="Alter">` : `<VOUCHER REMOTEID="crm-${tx(conn)}-${tx(mark)}" VCHTYPE="${type}" ACTION="Create">`);

function tallyVoucher(o, set, names, conn, old) {
  if (o.kind === 'expense') {
    const cat = expenseLedger(o.category, set), name = names.ledgers.find(l => sameName(l[0], cat))?.[0] || cat, about = [o.title, o.to && !sameName(o.to, o.title) ? 'paid to ' + o.to : ''].filter(Boolean).join(', ');
    return `${vchHead('Payment', conn, `expense:${o.id}`, old)}<DATE>${tallyDate(o.date)}</DATE><VOUCHERTYPENAME>Payment</VOUCHERTYPENAME><PARTYLEDGERNAME>${tx(name)}</PARTYLEDGERNAME>${tag('ISOPTIONAL', o.paid ? 'No' : 'Yes')}<NARRATION>${tx(`${o.said}${about || 'Expense'} (${o.number} from CRM) ${tallyMark('expense', o.id)}`)}</NARRATION><PERSISTEDVIEW>Accounting Voucher View</PERSISTEDVIEW>${ledgerLine('ALLLEDGERENTRIES', name, o.total, true)}${ledgerLine('ALLLEDGERENTRIES', set.bank, o.total, false)}</VOUCHER>`;
  }
  const buy = o.kind === 'purchase', pi = o.kind === 'proforma', type = buy ? 'Purchase' : pi ? names.vtypes?.find(x => sameName(x[0], set.piType || '') && /^sales$/i.test(x[1] || x[0]))?.[0] || 'Sales' : 'Sales', inv = set.items, list = inv ? 'LEDGERENTRIES' : 'ALLLEDGERENTRIES', main = buy ? set.purchase : set.sales, goods = inv ? o.items.filter(i => !(buy && isCharge(i))) : [], fees = buy ? o.items.filter(isCharge) : [];
  const line = (name, amount) => (amount ? ledgerLine(list, name, Math.abs(amount), buy ? amount > 0 : amount < 0) : '');
  const party = ledgerLine(list, o.party, o.total, !buy, `<BILLALLOCATIONS.LIST><NAME>${tx(o.number)}</NAME><BILLTYPE>New Ref</BILLTYPE><AMOUNT>${money2(buy ? o.total : -o.total)}</AMOUNT></BILLALLOCATIONS.LIST>`, true);
  const stock = goods.map(i => {
    const t = names.items.find(x => sameName(x[0], i.desc)) || [i.desc.trim(), i.unit || 'Nos'], a = itemAmount(i), sign = money2(buy ? -a : a), pos = buy ? 'Yes' : 'No', qty = ` ${Number(i.qty)} ${tx(t[1])}`;
    return `<ALLINVENTORYENTRIES.LIST><STOCKITEMNAME>${tx(t[0])}</STOCKITEMNAME><ISDEEMEDPOSITIVE>${pos}</ISDEEMEDPOSITIVE><RATE>${Number(i.rate)}/${tx(t[1])}</RATE>${itemDisc(i) ? tag('DISCOUNT', itemDisc(i)) : ''}<AMOUNT>${sign}</AMOUNT><ACTUALQTY>${qty}</ACTUALQTY><BILLEDQTY>${qty}</BILLEDQTY><BATCHALLOCATIONS.LIST><GODOWNNAME>Main Location</GODOWNNAME><BATCHNAME>Primary Batch</BATCHNAME><AMOUNT>${sign}</AMOUNT><ACTUALQTY>${qty}</ACTUALQTY><BILLEDQTY>${qty}</BILLEDQTY></BATCHALLOCATIONS.LIST><ACCOUNTINGALLOCATIONS.LIST><LEDGERNAME>${tx(main)}</LEDGERNAME><ISDEEMEDPOSITIVE>${pos}</ISDEEMEDPOSITIVE><AMOUNT>${sign}</AMOUNT></ACCOUNTINGALLOCATIONS.LIST></ALLINVENTORYENTRIES.LIST>`;
  }).join('');
  const feeSum = round2(fees.reduce((x, i) => x + itemAmount(i), 0)), state = TALLY_STATES[o.gstin.slice(0, 2)], mark = `${o.kind}:${o.id}`;
  return `${vchHead(type, conn, mark, old)}<DATE>${tallyDate(o.date)}</DATE><VOUCHERTYPENAME>${type}</VOUCHERTYPENAME>${buy ? '' : tag('VOUCHERNUMBER', tx(o.number))}<REFERENCE>${tx(o.number)}</REFERENCE>${buy ? tag('REFERENCEDATE', tallyDate(o.date)) : ''}<PARTYNAME>${tx(o.party)}</PARTYNAME><PARTYLEDGERNAME>${tx(o.party)}</PARTYLEDGERNAME>${o.gstin ? tag('PARTYGSTIN', tx(o.gstin)) : ''}${state ? tag('STATENAME', tx(state)) + tag('PLACEOFSUPPLY', tx(state)) : ''}${tag('ISOPTIONAL', pi || o.off ? 'Yes' : 'No')}<NARRATION>${tx(`${o.said || ''}${buy ? 'Purchase bill' : pi ? 'Proforma invoice' : 'Invoice'} ${o.number} from CRM ${tallyMark(o.kind, o.id)}`)}</NARRATION><PERSISTEDVIEW>${inv ? 'Invoice' : 'Accounting'} Voucher View</PERSISTEDVIEW><ISINVOICE>${inv ? 'Yes' : 'No'}</ISINVOICE><OBJVIEW>${inv ? 'Invoice' : 'Accounting'} Voucher View</OBJVIEW>${party}${inv ? '' : line(main, round2(o.net - feeSum))}${line(set.charges, feeSum)}${line(set.cgst, o.cgst)}${line(set.sgst, o.sgst)}${line(set.igst, o.igst)}${line(set.round, o.round)}${stock}</VOUCHER>`;
}
// The money: a receipt for an invoice, a payment for a purchase
function tallyPayment(o, set, conn, old, off) { // off = moved back from Paid: the payment becomes Optional
  const buy = o.kind === 'purchase', type = buy ? 'Payment' : 'Receipt', kind = buy ? 'payment' : 'receipt';
  return `${vchHead(type, conn, `${kind}:${o.id}`, old)}<DATE>${tallyDate(o.paidDate)}</DATE><VOUCHERTYPENAME>${type}</VOUCHERTYPENAME><PARTYLEDGERNAME>${tx(o.party)}</PARTYLEDGERNAME>${tag('ISOPTIONAL', off ? 'Yes' : 'No')}<NARRATION>${tx(`${off ? 'NOT PAID in CRM any more. ' : ''}${type} for ${o.number} from CRM ${tallyMark(kind, o.id)}`)}</NARRATION><PERSISTEDVIEW>Accounting Voucher View</PERSISTEDVIEW>${ledgerLine('ALLLEDGERENTRIES', o.party, o.total, buy, `<BILLALLOCATIONS.LIST><NAME>${tx(o.number)}</NAME><BILLTYPE>Agst Ref</BILLTYPE><AMOUNT>${money2(buy ? -o.total : o.total)}</AMOUNT></BILLALLOCATIONS.LIST>`, true)}${ledgerLine('ALLLEDGERENTRIES', set.bank, o.total, !buy)}</VOUCHER>`;
}

// ---------- Tally voucher -> CRM ----------
function readVoucher(v, names) {
  const t = k => xmlText(v, k), yes = k => /^yes$/i.test(t(k)), type = t('VOUCHERTYPENAME') || v.at.VCHTYPE || '';
  let led = v.kids.filter(k => k.tag === 'ALLLEDGERENTRIES.LIST'); if (!led.some(l => xmlText(l, 'LEDGERNAME'))) led = v.kids.filter(k => k.tag === 'LEDGERENTRIES.LIST');
  let inv = v.kids.filter(k => k.tag === 'ALLINVENTORYENTRIES.LIST'); if (!inv.some(l => xmlText(l, 'STOCKITEMNAME'))) inv = v.kids.filter(k => /^INVENTORYENTRIES(IN|OUT)?\.LIST$/.test(k.tag));
  const d = t('DATE').replace(/\D/g, ''), base = (names.vtypes || []).find(x => sameName(x[0], type));
  return { guid: t('GUID') || v.at.REMOTEID || '', masterId: t('MASTERID'), alterId: tallyNum(t('ALTERID')), type: (base && base[1]) || type, date: d.length === 8 ? `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6)}` : '', number: t('VOUCHERNUMBER'), ref: t('REFERENCE'), party: t('PARTYLEDGERNAME') || t('PARTYNAME'), gstin: t('PARTYGSTIN'), narration: t('NARRATION'), cancelled: yes('ISCANCELLED'), optional: yes('ISOPTIONAL'),
    ledgers: led.map(l => ({ name: xmlText(l, 'LEDGERNAME'), amount: tallyNum(xmlText(l, 'AMOUNT')), bills: l.kids.filter(k => k.tag === 'BILLALLOCATIONS.LIST').map(b => ({ name: xmlText(b, 'NAME'), type: xmlText(b, 'BILLTYPE'), amount: tallyNum(xmlText(b, 'AMOUNT')) })).filter(b => b.name) })).filter(l => l.name),
    stock: inv.map(i => ({ name: xmlText(i, 'STOCKITEMNAME'), qty: Math.abs(tallyNum(xmlText(i, 'BILLEDQTY') || xmlText(i, 'ACTUALQTY'))), unit: (xmlText(i, 'BILLEDQTY') || xmlText(i, 'ACTUALQTY')).replace(/^[\s\d.,-]+/, '').split(/[\s=(]/)[0], rate: Math.abs(tallyNum(xmlText(i, 'RATE'))), disc: Math.abs(tallyNum(xmlText(i, 'DISCOUNT'))), amount: Math.abs(tallyNum(xmlText(i, 'AMOUNT'))), via: xmlAll(i, 'ACCOUNTINGALLOCATIONS.LIST').map(a => xmlText(a, 'LEDGERNAME')) })).filter(i => i.name) };
}
// Items, GST type and total of a Tally sale or purchase. The total always ends up the same as in Tally.
function voucherLines(v, set, products) {
  const party = v.ledgers.find(l => sameName(l.name, v.party)) || v.ledgers[0], total = round2(Math.abs(party?.amount || 0)), is = (l, key, re) => (set[key] && sameName(l.name, set[key])) || re.test(l.name), rest = v.ledgers.filter(l => l !== party);
  const igst = rest.filter(l => is(l, 'igst', /\bigst\b|integrated tax/i)), cs = rest.filter(l => is(l, 'cgst', /\bcgst\b|central tax/i) || is(l, 'sgst', /\b(sgst|utgst)\b|state tax/i)), round = rest.filter(l => is(l, 'round', /round/i)), taxSum = [...igst, ...cs].reduce((s, l) => s + Math.abs(l.amount), 0), via = v.stock.flatMap(i => i.via);
  const others = rest.filter(l => !igst.includes(l) && !cs.includes(l) && !round.includes(l) && !(v.stock.length && (via.some(n => sameName(n, l.name)) || sameName(l.name, set.sales || '') || sameName(l.name, set.purchase || ''))));
  const gstType = igst.length ? 'inter' : cs.length ? 'intra' : 'none', raw = [...v.stock.map(i => { const p = products.find(x => sameName(x.name, i.name)), qty = i.qty || 1, exact = Math.abs(qty * i.rate * (1 - i.disc / 100) - i.amount) < 0.011; return { desc: i.name, ...(p ? { productId: p.id, hsn: p.hsn || '' } : { hsn: '' }), qty, unit: i.unit || p?.unit || 'Nos', rate: exact ? i.rate : Math.round(i.amount / qty * 1e6) / 1e6, ...(exact && i.disc ? { disc: i.disc } : {}), tax: p ? Number(p.tax) : null }; }), ...others.map(l => ({ desc: l.name, hsn: '', qty: 1, unit: 'Nos', rate: Math.abs(l.amount), tax: null }))];
  const net = raw.reduce((s, i) => s + itemAmount(i), 0), eff = net ? taxSum / net * 100 : 0, near = TALLY_RATES.reduce((a, b) => (Math.abs(b - eff) < Math.abs(a - eff) ? b : a), 0);
  for (const items of [raw.map(i => ({ ...i, tax: gstType === 'none' ? 0 : i.tax ?? near })), raw.map(i => ({ ...i, tax: near }))]) { const gap = round2(total - calcDoc({ items, gstType }).total); if (items.length && Math.abs(gap) <= 1) return { items, gstType, roundOff: gap, total }; }
  return { items: [{ desc: `As per Tally ${v.number || ''}`.trim(), hsn: '', qty: 1, unit: 'Nos', rate: total, tax: 0 }], gstType: 'none', roundOff: 0, total, rough: true };
}

// ---------- What to do next ----------
const TALLY_NAMES = ['ledgers', 'items', 'units', 'vtypes', 'groups'];
const tallyKey = (kind, id) => `${kind}:${id}`;
// main = the sale or purchase, pay = the receipt or payment. Entries born in Tally are never sent back.
function tallyStep(o, link) {
  if (link?.regular) return ''; // this PI became a sale in Tally
  if (o.off && (!link?.main || link.main.gone)) return ''; // never went there, or is already cancelled there
  if (link?.origin !== 'tally' && (!link?.main || link.main.hash !== o.hash)) return 'main';
  if (['purchase', 'invoice'].includes(o.kind) && !o.paid && link?.pay && link.pay.origin !== 'tally' && !link.pay.off) return 'unpay';
  return o.kind !== 'expense' && o.paid && (!link?.pay || link.pay.off || (link.pay.origin !== 'tally' && link.pay.total !== undefined && Math.abs(link.pay.total - o.total) > 0.001)) ? 'pay' : '';
}

// s = { conn, names, work: [{ kind, doc, link }], entity, fields }. Returns { xml, conn } or { wait, conn }.
function tallyNext(s, now = Date.now(), id = Math.random().toString(36).slice(2, 10)) {
  const c = s.conn, set = c.settings || {}, wait = (secs, conn) => ({ wait: secs, conn }), ask = (kind, xml, job = {}, conn = {}) => ({ xml, conn: { job: { id, kind, at: now, ...job }, seenAt: now, ...conn } });
  if (c.job && now - c.job.at < TALLY_BUSY) return wait(5);
  const lost = c.job && ['voucher', 'masters'].includes(c.job.kind) ? { checkAt: 0 } : {};
  const companies = () => ask('companies', tallyAsk('CRM Companies', 'Company', 'Name,StartingFrom,BooksFrom,AltVchId,AltMstId'), {}, lost);
  if (!c.companies || lost.checkAt === 0 || now - (c.checkAt || 0) > TALLY_CHECK) return companies();
  if (!set.company) return wait(8);
  if (!c.companies.some(x => x.name === set.company)) return wait(10);
  if (c.namesOf !== set.company) { const list = { ledgers: ['Ledger', 'Name,Parent'], items: ['StockItem', 'Name,BaseUnits'], units: ['Unit', 'Name'], vtypes: ['VoucherType', 'Name,Parent'], groups: ['Group', 'Name,Parent'] }, part = TALLY_NAMES.find(k => !(c.namesGot || []).includes(k)); return ask('names', tallyAsk('CRM ' + part, list[part][0], list[part][1], { company: set.company }), { part }); }
  if (!set.ready) return wait(8);
  const max = c.companies.find(x => x.name === set.company).max;
  if (c.cursor === undefined || c.cursor === null) return ask('companies', tallyAsk('CRM Companies', 'Company', 'Name,StartingFrom,BooksFrom,AltVchId,AltMstId'), { start: true }); // entries made before this moment are not brought in
  if (c.cursor < max) { const y = new Date(now).getFullYear(), upto = Math.min(max, c.cursor + TALLY_CHUNK); return ask('pull', tallyAsk('CRM Vouchers', 'Voucher', '*,AllLedgerEntries.*,AllLedgerEntries.BillAllocations.*,LedgerEntries.*,LedgerEntries.BillAllocations.*,AllInventoryEntries.*,AllInventoryEntries.AccountingAllocations.*', { company: set.company, filter: `$AlterID > ${c.cursor} AND $AlterID <= ${upto}`, from: `${y - 2}0401`, to: `${y + 1}0331` }), { upto }); }
  if (!s.work.length) return wait(10);
  if (!s.names) return { needNames: true };
  const links = [];
  for (const w of s.work) {
    const o = tallyDoc(w.kind, w.doc, s), key = tallyKey(w.kind, w.doc.id), link = w.link || {}, step = tallyStep(o, w.link), save = more => links.push({ id: key, data: { ...link, kind: w.kind, number: o.number, party: o.party, total: o.total, paid: o.paid, docAt: w.doc.updatedAt, at: now, ...more } });
    if (!step) { const back = o.kind === 'purchase' && !o.paid && !o.off && link.pay?.origin === 'tally'; save(back ? { status: 'error', error: 'It is paid in Tally, but not here. Move it to Paid, or correct the payment in Tally.' } : { status: o.off && !link.main && link.origin !== 'tally' ? 'skip' : 'ok', error: '' }); continue; }
    const why = step === 'unpay' ? '' : tallyProblem(o, set, s.names); if (why) { save({ status: 'error', error: why }); continue; }
    const job = { key, step, hash: o.hash, docAt: w.doc.updatedAt, date: step === 'pay' ? o.paidDate : step === 'unpay' ? link.pay.date : o.date, last: step === 'pay' || step === 'unpay' || !tallyStep(o, { ...link, main: { ...(link.main || {}), hash: o.hash } }), bill: o.number, info: { kind: w.kind, number: o.number, party: o.party, total: o.total, paid: o.paid } };
    if (step === 'unpay') return { ...ask('voucher', tallySend('Vouchers', set.company, [tallyPayment({ ...o, paidDate: link.pay.date || o.paidDate, total: link.pay.total || o.total, ...(link.origin === 'tally' ? { number: link.bill || o.number, party: link.party || o.party } : {}) }, set, c.id, link.pay, true)]), job), links };
    if (step === 'pay') return { ...ask('voucher', tallySend('Vouchers', set.company, [tallyPayment(link.origin === 'tally' ? { ...o, number: link.bill || o.number, party: link.party || o.party } : o, set, c.id, link.pay)]), job), links };
    const masters = tallyMasters(o, set, s.names);
    if (masters.length) return { ...ask('masters', tallySend('All Masters', set.company, masters.map(m => m.xml)), { ...job, add: masters.map(m => [m.kind, m.row]) }), links };
    return { ...ask('voucher', tallySend('Vouchers', set.company, [tallyVoucher(o, set, s.names, c.id, link.main)]), job), links };
  }
  return { ...wait(1), links };
}

// What must be looked up in the CRM before a "pull" answer can be used
function tallyNeeds(job, text, names) {
  if (job.kind !== 'pull') return { ids: job.key ? [job.key] : [], guids: [], bills: [] };
  const list = xmlAll(readXml(text), 'VOUCHER').map(v => readVoucher(v, names || {})), marks = list.map(v => v.narration.match(/\[CRM (\w+):([\w-]+)\]/)).filter(Boolean);
  return { ids: marks.map(m => tallyKey({ receipt: 'invoice', payment: 'purchase' }[m[1]] || m[1], m[2])), guids: list.map(v => v.guid).filter(Boolean), bills: [...new Set(list.flatMap(v => v.ledgers.flatMap(l => l.bills.map(b => b.name))))] };
}

// f = { links: [{id, data}], docs: { 'invoice:1': {...} }, products }. Returns the changes to save.
function tallyDone(s, text, f, now = Date.now()) {
  const c = s.conn, job = c.job, set = c.settings || {}, out = { conn: { job: null, seenAt: now, tallyAt: now, problem: '' }, links: [], docs: [] };
  const links = Object.fromEntries((f.links || []).map(l => [l.id, l.data])), keep = (key, more) => { links[key] = { ...(links[key] || {}), ...more, at: now }; const i = out.links.findIndex(l => l.id === key); if (i >= 0) out.links[i].data = links[key]; else out.links.push({ id: key, data: links[key] }); };
  const x = readXml(text);
  if (job.kind === 'companies') {
    const list = xmlAll(x, 'COMPANY').map(k => ({ name: (k.at.NAME || xmlText(k, 'NAME')).trim(), max: tallyNum(xmlText(k, 'ALTVCHID')), books: xmlText(k, 'BOOKSFROM') })).filter(k => k.name);
    Object.assign(out.conn, { companies: list, checkAt: now }); if (job.start) { const own = list.find(k => k.name === set.company); if (own) out.conn.cursor = own.max; } if (!list.length) out.conn.problem = 'Tally is open, but no company is open in it.'; else if (set.company && !list.some(k => k.name === set.company)) out.conn.problem = `Open the company "${set.company}" in Tally.`;
    return out;
  }
  if (job.kind === 'names') {
    const el = { ledgers: 'LEDGER', items: 'STOCKITEM', units: 'UNIT', vtypes: 'VOUCHERTYPE', groups: 'GROUP' }[job.part], rows = xmlAll(x, el).map(k => { const n = (k.at.NAME || xmlText(k, 'NAME') || xmlAll(k, 'NAME')[0]?.text || '').trim(); return job.part === 'units' ? n : [n, xmlText(k, job.part === 'items' ? 'BASEUNITS' : 'PARENT')]; }).filter(r => (Array.isArray(r) ? r[0] : r));
    const got = [...(c.namesGot || []), job.part]; if (job.part === 'ledgers' && !rows.length) { out.conn.problem = 'The ledgers of this company could not be read.'; out.conn.checkAt = now; return out; }
    out.names = { [job.part]: rows }; Object.assign(out.conn, got.length === TALLY_NAMES.length ? { namesOf: set.company, namesGot: [], namesAt: now } : { namesGot: got }); return out;
  }
  if (job.kind === 'masters' || job.kind === 'voucher') {
    const r = tallyResult(text), base = { ...job.info, docAt: job.docAt };
    if (!r.ok) { keep(job.key, { ...base, status: 'error', error: r.error }); return out; }
    if (job.kind === 'masters') { out.addNames = job.add; return out; }
    const part = job.step === 'main' ? 'main' : 'pay';
    keep(job.key, { ...base, bill: (job.step !== 'main' && links[job.key]?.bill) || job.bill, status: job.last ? 'ok' : 'sending', error: '', docAt: job.last ? job.docAt : '', [part]: { ...(links[job.key]?.[part] || {}), hash: job.hash, date: job.date, total: job.info.total, echo: true, off: job.step === 'unpay', ...(r.masterId ? { masterId: r.masterId } : {}) } });
    out.conn.checkAt = 0; return out; // read it back at once
  }
  // pull: everything that changed in Tally since the last time
  const vouchers = xmlAll(x, 'VOUCHER').map(v => readVoucher(v, s.names || {})).filter(v => v.date).sort((a, b) => a.alterId - b.alterId), docs = { ...(f.docs || {}) }, products = f.products || [], started = c.startedOn || tallyDay(c.createdAt || now);
  const put = (key, patch, isNew) => { docs[key] = { ...(docs[key] || {}), ...patch, updatedAt: now }; const [kind, id] = [key.slice(0, key.indexOf(':')), key.slice(key.indexOf(':') + 1)], old = out.docs.find(d => d.id === id && d.kind === kind); if (old) Object.assign(old.data, patch, { updatedAt: now }); else out.docs.push({ kind, id, isNew: !!isNew, data: { ...patch, updatedAt: now } }); };
  const paidStage = purchaseStages(s).find(z => z.type === 'success')?.id, openStage = (purchaseStages(s).find(z => z.id === 'pur_ok') || purchaseStages(s).find(z => !z.type))?.id, note = t => ({ type: 'note', text: t, at: now, author: 'Tally' });
  const markPaid = (key, date, guid) => { const d = docs[key], buy = key.startsWith('purchase:'); if (!d) return; const at = new Date(date + 'T12:00:00+05:30').getTime(); if (!buy && d.status !== 'cancelled' && d.status !== 'paid') put(key, { status: 'paid', paidAt: at }); if (buy && paidStage && purchaseStages(s).find(z => z.id === d.stage)?.type !== 'success') put(key, { stage: paidStage, closedAt: at, activities: [...(d.activities || []), note('Payment found in Tally')] }); keep(key, { pay: { origin: 'tally', guid }, paid: true, docAt: docs[key].updatedAt, status: 'ok', error: '' }); };
  const shape = v => { const l = voucherLines(v, set, products); return { items: l.items, gstType: l.gstType, roundOff: l.roundOff, roundMode: '' }; };
  const catOf = name => { const list = expenseField(s, 4, 'Category').options || []; return Object.keys(set.cats || {}).find(k => sameName(set.cats[k], name) && list.includes(k)) || list.find(k => sameName(k, name)) || ''; };
  // A Payment made in Tally: every expense ledger in it is one expense here
  const takeExpenses = v => {
    if (!s.expense || set.exp === false) return; const stage = t => expenseStages(s).find(z => z.type === t)?.id, lines = v.cancelled ? [] : expenseLines(v, s.names || {}, set).filter(l => l.amount > 0), at = new Date(v.date + 'T12:00:00+05:30').getTime(), idOf = l => 't' + tallyHash(c.id + v.guid + '|' + l.name.trim().toLowerCase()), list = expenseField(s, 4, 'Category').options || [], had = Object.keys(links).filter(k => k.startsWith('expense:') && links[k].main?.guid === v.guid);
    had.filter(k => !lines.some(l => tallyKey('expense', idOf(l)) === k)).forEach(k => { const d = docs[k]; if (!d) return; if (expenseStages(s).find(z => z.id === d.stage)?.type !== 'failed' && stage('failed')) put(k, { stage: stage('failed'), closedAt: now, activities: [...(d.activities || []), note('Cancelled or removed in Tally')] }); keep(k, { status: 'ok', error: '', docAt: docs[k].updatedAt }); });
    if (!had.length && v.date < started) return;
    lines.forEach(l => {
      const id = idOf(l), key = tallyKey('expense', id), old = docs[key], base = { amount: l.amount, items: [], stage: stage('success'), closedAt: at }, dayId = expenseField(s, 6, 'Bill date').id; if (links[key] && !old) return; // deleted here
      if (old) put(key, { ...base, custom: { ...old.custom, [dayId]: v.date } });
      else put(key, { id, entityId: 'expenses', title: (v.narration.replace(/\s+/g, ' ').trim() || l.name).slice(0, 80), assignedTo: c.owner || '', leadId: '', files: [], custom: { [expenseField(s, 4, 'Category').id]: catOf(l.name) || (list.includes('Other') ? 'Other' : ''), [dayId]: v.date }, createdAt: at, fromTally: true, activities: [note(`Created from Tally: ${l.name}`)], ...base }, true);
      keep(key, { origin: 'tally', kind: 'expense', number: v.number, party: l.name, total: l.amount, status: 'ok', error: '', docAt: docs[key].updatedAt, main: { guid: v.guid, masterId: v.masterId, alterId: v.alterId, date: v.date } });
    });
  };
  vouchers.forEach(v => {
    const m = v.narration.match(/\[CRM (invoice|purchase|receipt|payment|expense|proforma):([\w-]+)\]/), sale = v.type.toLowerCase() === 'sales', ownPi = 't' + tallyHash(c.id + v.guid + '|pi');
    // A PI that was made regular in Tally is a real sale now
    const piKey = !sale ? '' : m?.[1] === 'proforma' ? tallyKey('proforma', m[2]) : !m && links[tallyKey('proforma', ownPi)] ? tallyKey('proforma', ownPi) : '', from = piKey && !v.optional && s.v >= 3 ? docs[piKey] : null, mainKey = Object.keys(links).find(k => k.startsWith('invoice:') && links[k].main?.guid === v.guid);
    if (from && set.two && !mainKey && !v.cancelled && ['invoiced', 'cancelled'].includes(from.status)) { keep(piKey, { status: 'error', error: from.status === 'invoiced' ? 'This PI was made a regular sale in Tally, but the CRM already has an invoice for it. Make it Optional again in Tally, otherwise the sale is counted twice.' : 'This PI is cancelled here, but it was made a regular sale in Tally. Check it.', docAt: from.updatedAt, main: { ...(links[piKey].main || {}), alterId: v.alterId } }); return; }
    if (from && !set.two) { keep(piKey, { status: 'error', error: 'Made a regular sale in Tally. Two-way sync is off, so make the invoice here yourself.', docAt: from.updatedAt }); return; }
    if (m && !(from && (mainKey || !v.cancelled))) { // we made this one
      const pay = m[1] === 'receipt' || m[1] === 'payment', kind = { receipt: 'invoice', payment: 'purchase' }[m[1]] || m[1], key = tallyKey(kind, m[2]), d = docs[key], link = links[key], part = pay ? 'pay' : 'main', had = link?.[part]; if (!d) return;
      const o = tallyDoc(kind, d, s), party = v.ledgers.find(l => sameName(l.name, v.party)) || v.ledgers[0], cost = kind === 'expense', total = cost ? round2(-v.ledgers.filter(l => l.amount < 0).reduce((a, l) => a + l.amount, 0)) : round2(Math.abs(party?.amount || 0)), info = { kind, number: o.number, party: o.party, total: o.total, paid: o.paid, ...(pay || cost ? {} : { tallyNumber: v.number }) };
      const mine = { ...(had || {}), hash: had?.hash || (Math.abs(total - o.total) < 0.01 ? o.hash : 'unknown'), date: v.date, masterId: v.masterId || had?.masterId, guid: v.guid, alterId: v.alterId, echo: false, gone: v.cancelled };
      const moved = had && !had.echo && had.alterId !== v.alterId;
      if (pay && moved && had.off && !v.optional && !v.cancelled) { markPaid(key, v.date, v.guid); return; }
      if (pay && moved && !had.off && v.optional) { keep(key, { ...info, [part]: mine, status: 'error', error: `${m[1] === 'receipt' ? 'The receipt' : 'The payment'} was made Optional in Tally, so it does not count there. It is still paid here.`, docAt: d.updatedAt }); return; }
      if (o.off && moved && kind !== 'proforma' && !pay && !v.optional && !v.cancelled && had.hash === o.hash) { keep(key, { ...info, [part]: mine, status: 'error', error: `This is ${kind === 'invoice' ? 'cancelled' : 'rejected'} here, but it was made a regular entry in Tally. Check it.`, docAt: d.updatedAt }); return; }
      if (v.optional && !o.off && ['invoice', 'purchase'].includes(kind) && !pay && had?.hash === o.hash) { keep(key, { ...info, [part]: mine, status: 'error', error: `This ${kind} was made Optional in Tally, so it does not count there.`, docAt: d.updatedAt }); return; }
      if (kind === 'proforma' && mainKey) { if (docs[mainKey]) keep(mainKey, { status: 'error', error: 'This sale was made Optional again in Tally, so it does not count there. Cancel the invoice here if it is not a sale.', docAt: docs[mainKey].updatedAt, main: { ...links[mainKey].main, alterId: v.alterId } }); return; }
      if (v.cancelled) { keep(key, { ...info, [part]: mine, status: 'error', error: `${pay ? m[1] === 'receipt' ? 'The receipt' : 'The payment' : 'This entry'} was cancelled in Tally. It is unchanged here.`, docAt: d.updatedAt }); return; }
      if (!had || had.echo || had.alterId === v.alterId || pay) { const off = !pay && Math.abs(total - o.total) > 0.01 && had?.hash === o.hash; keep(key, { ...info, [part]: mine, bill: link?.bill || o.number, ...(off ? { status: 'error', error: `Tally saved ${total}, but the CRM has ${o.total}. Check the entry in Tally.` } : {}), ...(!had ? { status: 'sending', docAt: '' } : {}) }); return; }
      // Somebody changed it in Tally
      if (!set.two) { keep(key, { ...info, [part]: mine, status: 'error', error: 'Changed in Tally, but not here. Two-way sync is off.', docAt: d.updatedAt }); return; }
      if (had.hash !== o.hash) { keep(key, { ...info, [part]: mine, status: 'error', error: 'Changed both here and in Tally. "Try again" sends the CRM version to Tally.', docAt: d.updatedAt }); return; }
      if (cost) {
        const e = expenseLines(v, s.names || {}, set); if (e.length !== 1) { keep(key, { ...info, [part]: mine, status: 'error', error: `Changed in Tally: it now has ${e.length ? 'more than one' : 'no'} expense ledger. Please change it here too.`, docAt: d.updatedAt }); return; }
        const custom = { ...d.custom }, cat = expenseLedger(o.category, set); if (!sameName(cat, e[0].name)) custom[expenseField(s, 4, 'Category').id] = catOf(e[0].name) || o.category;
        const next = { custom, ...(Math.abs(e[0].amount - o.total) > 0.001 ? { amount: e[0].amount, items: [] } : {}) }, day = new Date(v.date + 'T12:00:00+05:30').getTime(), go = t => expenseStages(s).find(z => (t ? z.type === t : z.id === 'exp_ok')) || expenseStages(s).find(z => (z.type || '') === t);
        if (!v.optional && !o.paid) Object.assign(next, { stage: go('success')?.id || d.stage, closedAt: day }); else if (v.optional && o.paid) Object.assign(next, { stage: go('')?.id || d.stage, closedAt: null }); else if (o.paid && v.date !== o.date) next.closedAt = day; // regular = paid, Optional = not paid yet
        let after = tallyDoc(kind, { ...d, ...next }, s); if (after.date !== v.date) { custom[expenseField(s, 6, 'Bill date').id] = v.date; after = tallyDoc(kind, { ...d, ...next }, s); }
        if (after.hash !== o.hash) put(key, { ...next, activities: [...(d.activities || []), note(after.paid && !o.paid ? 'Paid in Tally' : o.paid && !after.paid ? 'Made Optional in Tally: not paid' : 'Changed in Tally')] });
        const lost = !sameName(expenseLedger(after.category, set), e[0].name); keep(key, { ...info, total: after.total, paid: after.paid, [part]: { ...mine, hash: after.hash }, status: lost ? 'error' : 'ok', error: lost ? `The ledger was changed to "${e[0].name}" in Tally, but no category here uses it. Choose the category here.` : '', docAt: docs[key].updatedAt }); return;
      }
      const l = voucherLines(v, set, products), next = { ...shape(v), ...(kind === 'purchase' ? { billTotal: l.total } : {}) }, after = tallyDoc(kind, { ...d, ...next }, s);
      if (l.rough) { keep(key, { ...info, [part]: mine, status: 'error', error: `Changed in Tally to ${l.total}, but the products could not be read. Please change it here too.`, docAt: d.updatedAt }); return; }
      if (after.hash !== o.hash) put(key, { ...next, ...(d.activities ? { activities: [...d.activities, note('Changed in Tally')] } : {}) });
      keep(key, { ...info, total: after.total, [part]: { ...mine, hash: after.hash }, status: 'ok', error: '', docAt: docs[key].updatedAt }); return;
    }
    if (!set.two || !v.guid) return;
    const type = v.type.toLowerCase();
    if (v.optional) { // typed in Tally as Optional: a sale is a PI here, everything else is only a draft
      if (type !== 'sales' || !(s.v >= 3)) return;
      if (mainKey) { if (docs[mainKey]) keep(mainKey, { status: 'error', error: 'This invoice was made Optional in Tally, so it does not count as a sale there. Cancel it here if it is not a sale.', docAt: docs[mainKey].updatedAt, main: { ...links[mainKey].main, alterId: v.alterId } }); return; }
      if (set.pi === 'no') return; const key = tallyKey('proforma', ownPi), d = docs[key], l = voucherLines(v, set, products), had = links[key], at = new Date(v.date + 'T12:00:00+05:30').getTime(), main = { guid: v.guid, masterId: v.masterId, alterId: v.alterId, date: v.date };
      if (had) { if (!d) return; if (v.cancelled) { if (d.status !== 'cancelled') put(key, { status: 'cancelled', cancelledAt: now }); } else put(key, shape(v)); keep(key, { total: l.total, status: 'ok', error: '', docAt: docs[key].updatedAt, main }); return; }
      if (v.cancelled || v.date < started || !(l.total > 0)) return;
      put(key, { id: ownPi, number: v.number || v.ref || 'Tally', leadId: '', customerName: v.party, customerCompany: v.party, customerGstin: v.gstin || '', status: 'sent', notes: '', validUntil: at + 30 * 864e5, createdAt: at, createdBy: c.owner || '', fromTally: true, ...shape(v) }, true);
      keep(key, { origin: 'tally', kind: 'proforma', number: v.number || v.ref, party: v.party, total: l.total, status: 'ok', error: '', docAt: now, main }); return;
    }
    if (type === 'receipt' || type === 'payment') {
      v.ledgers.forEach(l => l.bills.filter(b => /agst/i.test(b.type)).forEach(b => {
        const kind = type === 'receipt' ? 'invoice' : 'purchase', key = Object.keys(links).find(k => k.startsWith(kind + ':') && links[k].bill === b.name && sameName(links[k].party || '', l.name)); if (!key || !docs[key] || links[key].pay) return;
        const got = { ...(links[key].got || {}), [v.guid]: v.cancelled ? 0 : Math.abs(b.amount) }; keep(key, { got });
        if (Object.values(got).reduce((a, z) => a + z, 0) >= tallyDoc(kind, docs[key], s).total - 0.5) markPaid(key, v.date, v.guid);
      })); if (type === 'payment') takeExpenses(v); return;
    }
    if (type !== 'sales' && type !== 'purchase') return;
    const kind = type === 'sales' ? 'invoice' : 'purchase', known = Object.keys(links).find(k => k.startsWith(kind + ':') && links[k].main?.guid === v.guid), l = voucherLines(v, set, products), buy = kind === 'purchase';
    if (known) { const d = docs[known]; if (!d) return; if (v.cancelled) { if (!buy && d.status !== 'cancelled') put(known, { status: 'cancelled', cancelledAt: now }); keep(known, { status: buy ? 'error' : 'ok', error: buy ? 'This purchase was cancelled in Tally. Move it to Rejected here.' : '', docAt: docs[known].updatedAt, main: { ...links[known].main, alterId: v.alterId } }); return; } put(known, { ...shape(v), ...(buy ? { billTotal: l.total } : {}) }); keep(known, { total: l.total, docAt: docs[known].updatedAt, status: 'ok', error: '', main: { ...links[known].main, alterId: v.alterId } }); return; }
    if (v.cancelled || (v.date < started && !from) || !(l.total > 0)) return;
    const id = 't' + tallyHash(c.id + v.guid), key = tallyKey(kind, id), at = new Date(v.date + 'T12:00:00+05:30').getTime(), cash = (s.names?.ledgers || []).some(n => sameName(n[0], v.party) && /cash|bank/i.test(n[1])), bill = v.ledgers.flatMap(z => z.bills).find(b => /new/i.test(b.type))?.name || v.ref || v.number;
    if (!buy) put(key, { id, number: v.number || v.ref || 'Tally', leadId: '', customerName: v.party, customerCompany: v.party, customerGstin: v.gstin || '', status: cash ? 'paid' : 'unpaid', ...(cash ? { paidAt: at } : {}), notes: '', dueDate: at + 30 * 864e5, createdAt: at, createdBy: c.owner || '', fromTally: true, ...(from ? { ...Object.fromEntries(['leadId', 'customerName', 'customerCompany', 'customerEmail', 'customerPhone', 'customerAddress', 'customerGstin', 'notes'].map(k => [k, from[k] || ''])), sourceId: from.id || piKey.slice(9), sourceNumber: from.number } : {}), ...shape(v) }, true);
    else put(key, { id, entityId: 'purchases', title: `${v.party} ${v.ref || v.number}`.trim().slice(0, 80), amount: '', stage: cash ? paidStage : openStage, ...(cash ? { closedAt: at } : {}), assignedTo: c.owner || '', leadId: '', files: [], billTotal: l.total, custom: { [purchaseField(s, 0, 'Supplier')]: v.party, [purchaseField(s, 1, 'Supplier GSTIN')]: v.gstin || '', [purchaseField(s, 2, 'Bill number')]: v.ref || v.number, [purchaseField(s, 3, 'Bill date')]: v.date }, createdAt: at, fromTally: true, activities: [note('Created from Tally')], ...shape(v) }, true);
    keep(key, { origin: 'tally', kind, number: v.number || v.ref, party: v.party, total: l.total, bill, status: 'ok', error: '', docAt: now, main: { guid: v.guid, masterId: v.masterId, alterId: v.alterId, date: v.date }, ...(cash ? { pay: { origin: 'tally', guid: v.guid } } : {}) });
    if (from) { put(piKey, { status: 'invoiced' }); keep(piKey, { regular: true, status: 'ok', error: '', docAt: docs[piKey].updatedAt }); }
  });
  out.conn.cursor = job.upto; return out;
}
// Tally did not answer at all
const tallyOffline = (now = Date.now()) => ({ conn: { job: null, seenAt: now, checkAt: 0, problem: 'Tally is closed, or its connection setting is off.' }, links: [], docs: [] });
