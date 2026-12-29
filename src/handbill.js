// Handwritten bills. An AI model only copies what is written on the photo (see src/aibill.js, on the server).
// The meaning is worked out here: which number is the quantity, rate per kg or per 100 kg, and whether it all adds up.
const AI_NUM = v => { if (v === null || v === undefined || v === '') return 0; if (typeof v === 'number') return Number.isFinite(v) ? v : 0; const t = String(v).replace(/(rs\.?|inr|₹|,|\s|\/-|=)/gi, ''), m = t.match(/-?\d+(\.\d+)?/); return m ? Number(m[0]) : 0; };

function handBill(raw, ourGstin = '') {
  const r = raw && typeof raw === 'object' ? raw : {}, text = (v, n = 120) => (typeof v === 'string' || typeof v === 'number' ? String(v).replace(/\s+/g, ' ').trim().slice(0, n) : ''), near = (a, b, d = 0.6) => Math.abs(a - b) <= d, problems = [], list = v => (Array.isArray(v) ? v.slice(0, 60).filter(x => x && typeof x === 'object') : []);
  const out = { supplier: text(r.supplier), gstin: '', billNo: text(r.bill_number, 30), date: '', items: [], gstType: 'none', total: Math.abs(AI_NUM(r.grand_total)), roundOff: 0, problems, ai: true, photo: true };
  const g = billGstin(text(r.supplier_gstin, 20).toUpperCase().replace(/\s/g, '')); if (g && g.value !== String(ourGstin).toUpperCase().trim()) { out.gstin = g.value; if (!g.sure) problems.push('Check the supplier GSTIN: one character may be wrong.'); }
  const day = text(r.date, 30); out.date = /^\d{4}-\d{2}-\d{2}$/.test(day) ? (billDate(day.split('-').reverse().join('/')) || '') : billDate(day) || '';
  const cgst = AI_NUM(r.cgst), sgst = AI_NUM(r.sgst), igst = AI_NUM(r.igst), gst = round2(cgst + sgst + igst), round = AI_NUM(r.round_off), sub = AI_NUM(r.first_total); out.gstType = igst ? 'inter' : cgst || sgst ? 'intra' : 'none';
  const extra = list(r.charges).map(c => ({ name: text(c.name, 60) || 'Charges', amount: AI_NUM(c.amount) })).filter(c => c.amount), less = extra.filter(c => c.amount < 0 || /\b(disc\w*|less|vatav|kasar)\b/i.test(c.name)), plus = extra.filter(c => !less.includes(c));
  const lines = list(r.items).map(i => ({ desc: text(i.description), hsn: text(i.hsn, 10).replace(/\D/g, ''), unit: text(i.unit, 10), weight: AI_NUM(i.weight), qty: AI_NUM(i.quantity), rate: AI_NUM(i.rate), amount: AI_NUM(i.amount) })).filter(i => i.desc || i.rate || i.amount);
  const sum = l => round2(l.reduce((a, x) => a + x.amount, 0)), goods = sub || (out.total ? round2(out.total - sum(plus) + Math.abs(sum(less)) - gst - round) : 0);
  lines.forEach(i => {
    const kg = /k\.?g|kilo/i.test(i.unit) || (i.weight && !i.unit), aim = [...(i.amount ? [i.amount] : []), ...(lines.length === 1 && goods ? [goods] : [])]; let hit = null;
    // 78/900 is 78 kg 900 g; a rate of 7500 is often for 100 kg. Only a pair that gives the written amount is taken.
    for (const a of aim) for (const [q, w] of [[i.weight, true], [i.qty, false]]) for (const per of [1, 100, 1000, 20, 40]) for (const cut of w ? [1, 1000] : [1]) { if (hit || !q || !i.rate) continue; const v = round2(q / cut * i.rate / per); if (near(v, a, Math.max(0.6, 0))) hit = { qty: q / cut, rate: i.rate / per, amount: a, weight: w }; }
    const q = hit ? hit.qty : i.weight || i.qty || 1, amount = hit ? hit.amount : i.amount || (lines.length === 1 ? goods : 0), rate = hit ? hit.rate : amount ? amount / q : i.rate;
    if (!hit) problems.push(`Check quantity and rate of: ${i.desc.slice(0, 30) || 'the product'}.`);
    out.items.push({ desc: i.desc, hsn: [4, 6, 8].includes(i.hsn.length) ? i.hsn : '', qty: Math.round(q * 1000) / 1000, unit: (hit ? hit.weight : i.weight) && (kg || !i.unit) ? 'Kgs' : i.unit ? i.unit[0].toUpperCase() + i.unit.slice(1).toLowerCase() : 'Nos', rate: Math.round(rate * 10000) / 10000, tax: 0, amount });
  });
  plus.forEach(c => out.items.push({ desc: c.name + (/charge|cess|fee|packing|freight|commission|tax/i.test(c.name) ? '' : ' Charges'), hsn: '', qty: 1, unit: 'Nos', rate: c.amount, tax: 0, amount: c.amount, charge: true }));
  const off = Math.abs(sum(less)), own0 = out.items.filter(i => !i.charge); if (off && own0.length && sum(own0) > off) out.items = [...shareDiscount(own0, off).map(({ gross, ...i }) => i), ...out.items.filter(i => i.charge)];
  if (gst && out.items.length) { // which rate gives the GST on the bill: on the goods alone, or on the charges too
    const own = sum(out.items.filter(i => !i.charge)), all = sum(out.items), pick = base => BILL_GST_RATES.find(x => x && near(base * x / 100, gst, 1)), a = pick(all), b = pick(own); if (a) out.items.forEach(i => { i.tax = a; }); else if (b) out.items.forEach(i => { i.tax = i.charge ? 0 : b; }); else problems.push('Check the GST %: it could not be matched with the GST amount on the bill.');
  }
  out.items = out.items.map(({ amount, charge, ...i }) => i); const whole = calcDoc({ items: out.items, gstType: out.gstType }).total, gap = round2(out.total - whole); if (out.total && Math.abs(gap) <= 1) out.roundOff = gap; out.fits = out.total > 0 && out.items.length > 0 && Math.abs(gap) <= 1;
  if (less.length && !out.fits) problems.push(`The bill has a deduction: ${less.map(c => `${c.name} ${fmtMoney(Math.abs(c.amount))}`).join(', ')}. Enter it as a discount.`);
  if (!out.items.length) problems.push('The product rows could not be read. Please add them.'); if (!out.supplier) problems.push('Supplier name not found.'); if (!out.billNo) problems.push('Bill number not found.'); if (!out.date) problems.push('Bill date not found.'); if (!out.total) problems.push('Bill total not found.');
  return out;
}

// Sends one photo to our own server, only after somebody clicked the button.
async function askHandwriting(photo) {
  const img = await loadImage(photo), k = Math.min(1, 1800 / Math.max(img.naturalWidth, img.naturalHeight)), c = document.createElement('canvas'); c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k); const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.imageSmoothingQuality = 'high'; x.drawImage(img, 0, 0, c.width, c.height);
  const { data } = await supabase.auth.getSession(), token = data?.session?.access_token; if (!token) throw new Error('Please sign in again.');
  let r; try { r = await fetch('/ai/bill', { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + token }, body: JSON.stringify({ image: c.toDataURL('image/jpeg', 0.88) }) }); } catch { throw new Error('No connection. Check your internet and try again, or type the values.'); }
  const body = await r.json().catch(() => ({})); if (!r.ok) throw new Error(body.error || 'The handwriting could not be read. Try again, or type the values.'); return body.bill;
}
