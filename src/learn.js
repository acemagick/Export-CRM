// Learning from what the user has saved. No AI: the newest saved records are looked up when they are needed,
// so a correction made once is used the next time, for every user who can see that record.
const learnKey = s => String(s ?? '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
const learnNewest = rows => rows.slice().sort((a, b) => (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0));
const learnGstin = v => { const g = billGstin(String(v || '').toUpperCase().replace(/\s/g, '')); return g && g.sure ? g.value : ''; };

// get(row, n): n = 0 supplier, 1 GSTIN, 2 bill number, 3 bill date
function learnSupplier(rows, get, name, gstin = '') {
  const key = learnKey(name), list = learnNewest(rows).filter(r => String(get(r, 0) || '').trim()), g = learnGstin(gstin);
  const hit = (g && list.find(r => learnGstin(get(r, 1)) === g)) || (key.length > 3 && (list.find(r => learnKey(r.readSupplier) === key) || list.find(r => learnKey(get(r, 0)) === key))) || null; if (!hit) return null;
  const own = String(get(hit, 0)).trim(), same = list.filter(r => learnKey(get(r, 0)) === learnKey(own)); return { name: own, gstin: same.map(r => learnGstin(get(r, 1))).find(Boolean) || '', rows: same };
}
function learnPurchase(bill, rows, get) {
  const known = learnSupplier(rows, get, bill.supplier, bill.gstin), out = { ...bill, problems: bill.problems.slice(), items: bill.items.map(i => ({ ...i, read: i.desc })), readSupplier: bill.supplier, learnt: [] }; if (!known) return out;
  if (known.name !== bill.supplier) { out.supplier = known.name; out.learnt.push('supplier name'); out.problems = out.problems.filter(p => p !== 'Supplier name not found.'); }
  if (known.gstin && !learnGstin(bill.gstin)) { out.gstin = known.gstin; out.learnt.push('supplier GSTIN'); out.problems = out.problems.filter(p => !/^(Supplier GSTIN not found|Check the supplier GSTIN)/.test(p)); }
  else if (known.gstin && learnGstin(bill.gstin) !== known.gstin) out.problems.push(`The GSTIN is not the same as on earlier bills of this supplier (${known.gstin}). Check it.`);
  const past = known.rows.flatMap(r => validItems(r.items)); let names = 0, hsn = 0;
  out.items.forEach(i => {
    const key = learnKey(i.read), p = key.length > 2 && (past.find(x => learnKey(x.read) === key) || past.find(x => learnKey(x.desc) === key)); if (!p) return;
    if (p.desc !== i.desc) { i.desc = p.desc; names++; } if (!i.hsn && p.hsn) { i.hsn = p.hsn; hsn++; }
    const a = Number(i.rate), b = Number(p.rate); if (a > 0 && b > 0 && learnKey(i.unit) === learnKey(p.unit) && (a > b * 1.5 || a < b / 1.5)) out.problems.push(`Rate of ${i.desc.slice(0, 40)} is ${fmtMoney(a)}. On the last bill it was ${fmtMoney(b)}. Check it.`);
  });
  if (names) out.learnt.push('product names'); if (hsn) out.learnt.push('HSN'); return out;
}

// Expenses. get(row, n): 4 category, 5 paid to, 6 bill date
const EXPENSE_WORDS = { Travel: /petrol|diesel|fuel|filling station|petroleum|indian ?oil|\bh\.?p\.?c\.?l|\bb\.?p\.?c\.?l|\buber\b|\bola\b|rapido|taxi|\bcab\b|railway|irctc|airline|indigo|boarding|toll|fastag|parking|hotel stay|lodg(e|ing)/i, Food: /restaurant|\bcafe\b|caf[eé]|bakery|sweets|\btea\b|coffee|biryani|\bmeals?\b|kitchen|swiggy|zomato|dhaba|canteen|\bfoods?\b|juice|\bveg\b/i, Electricity: /electricity|\bkwh\b|power distribution|tangedco|bescom|msedcl|discom|meter reading/i, Transport: /transport|courier|logistics|freight|lorry|parcel|cargo|consignment|\bl\.?r\.? no/i, Rent: /\brent\b|lease/i, Salary: /salary|wages|payslip/i };
function learnCategory(rows, get, payee, options, text = '') {
  const key = learnKey(payee), hit = key.length > 2 && learnNewest(rows).find(r => get(r, 4) && options.includes(get(r, 4)) && (learnKey(get(r, 5)) === key || learnKey(r.readSupplier) === key)); if (hit) return { category: get(hit, 4), learnt: true };
  const word = Object.keys(EXPENSE_WORDS).find(k => options.includes(k) && EXPENSE_WORDS[k].test(`${payee} ${text}`)); return { category: word || '', learnt: false };
}
function learnPayee(rows, get, read) { const key = learnKey(read), hit = key.length > 3 && learnNewest(rows).find(r => get(r, 5) && learnKey(r.readSupplier) === key); return hit ? String(get(hit, 5)).trim() : read; }

// Customers: details are filled only when every earlier document with this name agrees, because two people can have the same name.
const CUSTOMER_FIELDS = ['customerCompany', 'customerEmail', 'customerPhone', 'customerAddress', 'customerGstin'];
function learnCustomer(docs, name) {
  const key = learnKey(name), list = key.length > 2 ? learnNewest(docs).filter(d => d.status !== 'cancelled' && learnKey(d.customerName) === key) : []; if (!list.length) return null;
  const clash = k => new Set(list.map(d => learnKey(d[k])).filter(Boolean)).size > 1; if (clash('customerGstin') || clash('customerPhone') || clash('customerCompany')) return null;
  const out = { from: list[0].number, gstType: '' }; CUSTOMER_FIELDS.forEach(k => { const d = list.find(x => String(x[k] || '').trim()); if (d) { out[k] = d[k]; if (k === 'customerGstin') out.gstType = d.gstType; } }); return out;
}
// The last time this product was on a document of the same customer or supplier
function learnItem(docs, item, same) {
  const key = learnKey(item.desc); if (key.length < 3) return null;
  for (const d of learnNewest(docs)) { if (d.status === 'cancelled' || !same(d)) continue; const x = validItems(d.items).find(i => (item.productId && i.productId === item.productId) || learnKey(i.desc) === key); if (x && Number(x.rate) > 0) return { rate: Number(x.rate), hsn: x.hsn || '', unit: x.unit || '', tax: x.tax, number: d.number || (d.no ? '#' + d.no : ''), at: d.createdAt }; }
  return null;
}
