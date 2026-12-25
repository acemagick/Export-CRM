// Turns the words of a bill (from a PDF or from OCR) into purchase values.
// Input: pages = [{ words: [{ text, x0, x1, y0, y1 }] }]. No internet, no AI service.
// It relies on the arithmetic of the bill: quantity x rate = amount, and
// products + charges + GST + round off = total. What does not fit is reported.

const BILL_GST_RATES = [0, 0.1, 0.25, 1, 1.5, 3, 5, 6, 7.5, 12, 18, 28, 40];
const BILL_UNITS = /^(nos?|pcs?|pieces?|kgs?|gms?|grams?|bags?|box(es)?|mtrs?|meters?|metres?|ltrs?|litres?|sets?|tons?|tonnes?|mt|sq\.?ft|sft|cft|rft|ft|rolls?|pkts?|packs?|doz(en)?|units?|bundles?|tins?|pairs?|cans?|drums?|sheets?|hrs?|hours?|days?|jobs?|each|ea|qtl|cum|sqm|btl|bottles?|ream|coils?|length|trips?)\.?$/i;
const BILL_CHARGE = /\b(un-?\s*loading|loading|freight|transport(ation)?|cartage|packing|forwarding|handling|hamali|coolie|insurance|delivery|courier|labou?r|p\s*&\s*f)\b/i;
const BILL_MONTHS = 'jan feb mar apr may jun jul aug sep oct nov dec'.split(' ');

function billNumber(s) {
  let t = String(s).replace(/(₹|¥|rs\.?|inr|\/-|=)/gi, '').replace(/^[|:\s]+|[|\s]+$/g, '');
  const minus = /^\(.*\)$/.test(t) || /^-|-$/.test(t) || /^\(-\)/.test(t);
  t = t.replace(/^\(-\)/, '').replace(/[()\s-]/g, '');
  if (!/^\d[\d,]*(\.\d*)?$/.test(t)) return null;
  if (!t.includes('.') && /\d,\d{2}$/.test(t)) t = t.replace(/,(\d{2})$/, '.$1'); // OCR reads 1,180.00 as 1,180,00
  const n = Number(t.replace(/,/g, ''));
  return Number.isFinite(n) ? (minus ? -n : n) : null;
}
function billDate(s) {
  const t = String(s).toLowerCase().replace(/(\d)(st|nd|rd|th)\b/g, '$1');
  let m = t.match(/\b(\d{1,2})\s*[-/. ]\s*([a-z]{3})[a-z]*\.?,?\s*[-/. ]?\s*(\d{4}|\d{2})\b/), d;
  if (m && BILL_MONTHS.includes(m[2])) d = [+m[3], BILL_MONTHS.indexOf(m[2]) + 1, +m[1]];
  else if ((m = t.match(/\b([a-z]{3})[a-z]*\.?\s+(\d{1,2}),?\s+(\d{4})\b/)) && BILL_MONTHS.includes(m[1])) d = [+m[3], BILL_MONTHS.indexOf(m[1]) + 1, +m[2]];
  else if ((m = t.match(/\b(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})\b/))) d = [+m[1], +m[2], +m[3]];
  else if ((m = t.match(/\b(\d{1,2})\s?[-/.]\s?(\d{1,2})\s?[-/.]\s?(\d{4}|\d{2})\b/))) d = [+m[3], +m[2], +m[1]]; // day first, as used in India
  if (!d) return '';
  if (d[0] < 100) d[0] += 2000;
  const x = new Date(d[0], d[1] - 1, d[2]);
  return d[0] > 2000 && d[0] < 2100 && x.getMonth() === d[1] - 1 && x.getDate() === d[2] ? `${d[0]}-${String(d[1]).padStart(2, '0')}-${String(d[2]).padStart(2, '0')}` : '';
}
// 15 characters with a check digit. Fixes letters and digits that OCR mixes up.
function billGstin(s) {
  const raw = String(s).toUpperCase().replace(/[^A-Z0-9]/g, '');
  const digit = { O: '0', Q: '0', D: '0', I: '1', L: '1', Z: '2', S: '5', G: '6', B: '8', T: '7' }, letter = { 0: 'O', 1: 'I', 2: 'Z', 5: 'S', 6: 'G', 8: 'B' }, chars = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  const tries = []; for (let at = 0; at + 15 <= raw.length; at++) tries.push(raw.slice(at, at + 15));
  if (raw.length === 16) for (let i = 1; i < 15; i++) tries.push(raw.slice(0, i) + raw.slice(i + 1)); // one character read twice
  let maybe = null;
  for (const part of tries) {
    const g = part.split('').map((c, i) => i < 2 || (i > 6 && i < 11) ? digit[c] || c : i < 7 || i === 11 ? letter[c] || c : i === 13 ? (c === '2' || c === '7' ? 'Z' : c) : c).join('');
    if (!/^[0-3]\d[A-Z]{5}\d{4}[A-Z][0-9A-Z]Z[0-9A-Z]$/.test(g)) continue;
    const check = last => { let sum = 0; for (let i = 0; i < 14; i++) { const p = chars.indexOf(g[i]) * (i % 2 ? 2 : 1); sum += Math.floor(p / 36) + p % 36; } return chars[(36 - sum % 36) % 36] === last; };
    if (check(g[14])) return { value: g, sure: true }; maybe = maybe || { value: g, sure: false };
  }
  return maybe;
}

function billLines(pages) {
  const lines = []; let top = 0;
  pages.forEach(page => {
    const words = page.words.flatMap(w => {
      const parts = [...String(w.text).matchAll(/[^\s:|]+|:/g)]; const n = String(w.text).length || 1, step = (w.x1 - w.x0) / n;
      return parts.map(p => ({ text: p[0], x0: w.x0 + p.index * step, x1: w.x0 + (p.index + p[0].length) * step, y0: w.y0, y1: w.y1 }));
    }).filter(w => /[\p{L}\p{N}₹%:#&().-]/u.test(w.text)).sort((a, b) => (a.y0 + a.y1) - (b.y0 + b.y1));
    const own = [];
    words.forEach(w => {
      const c = (w.y0 + w.y1) / 2, h = w.y1 - w.y0;
      const line = own.slice(-4).reverse().find(l => Math.abs(l.c - c) < 0.55 * Math.min(Math.max(h, 1), l.h * 1.3));
      if (line) { line.words.push(w); line.c = line.words.reduce((s, x) => s + (x.y0 + x.y1) / 2, 0) / line.words.length; line.h = Math.max(line.h, h); } else own.push({ words: [w], c, h });
    });
    const end = Math.max(0, ...words.map(w => w.y1));
    own.sort((a, b) => a.c - b.c).forEach(l => {
      l.words.sort((a, b) => a.x0 - b.x0); l.y = l.c + top; l.pageAt = end ? l.c / end : 0; l.text = l.words.map(w => w.text).join(' ').replace(/ :/g, ':');
      l.parts = []; l.words.forEach((w, i) => { const p = l.words[i - 1]; if (!p || w.x0 - p.x1 > 1.8 * l.h) l.parts.push([w]); else l.parts[l.parts.length - 1].push(w); });
      lines.push(l);
    });
    top += end + 50;
  });
  return lines;
}

// Finds the value written to the right of a label, or under it.
function billLabel(lines, label, accept, skip) {
  for (let n = 0; n < lines.length; n++) {
    const ws = lines[n].words;
    for (let i = 0; i < ws.length; i++) for (let size = 3; size >= 1; size--) {
      const last = i + size - 1; if (last >= ws.length) continue;
      const text = ws.slice(i, last + 1).map(w => w.text).join(' ').toLowerCase().replace(/\s+/g, ' ');
      if (!label.test(text) || (skip && i && skip.test(ws.slice(Math.max(0, i - 2), i).map(w => w.text).join(' ')))) continue;
      const right = ws.slice(last + 1).filter(w => !/^[:#.\-]+$/.test(w.text)).slice(0, 4);
      for (let k = Math.min(3, right.length); k >= 1; k--) { if (right[0].x0 - ws[last].x1 > 30 * lines[n].h) break; const v = accept(right.slice(0, k)); if (v) return v; }
      for (const next of lines.slice(n + 1, n + 3)) {
        const under = next.words.filter(w => w.x1 > ws[i].x0 - next.h && w.x0 < ws[last].x1 + 5 * next.h);
        for (let k = Math.min(3, under.length); k >= 1; k--) { const v = accept(under.slice(0, k)); if (v) return v; }
      }
    }
  }
  return '';
}

function billHeader(lines) {
  const kind = (t, next) => {
    if (/^(description|particulars?|items?|products?|goods|materials?|details)$/.test(t)) return 'desc';
    if (/hsn|^sac$/.test(t)) return 'hsn'; if (/^(qty|quantity|qnty|qty\.)$/.test(t)) return 'qty'; if (/^disc/.test(t)) return 'disc';
    if (/^taxable$/.test(t)) return 'taxable'; if (/^mrp$/.test(t)) return 'mrp';
    if (/^(gst|tax|igst|cgst|sgst|utgst)%?$/.test(t)) return /^(amt|amount|value)$/.test(next) ? 'taxamt' : /igst|^gst|^tax/.test(t) ? 'gst' : 'half';
    if (/^(unit|units|uom|per)$/.test(t)) return /^(price|rate|cost)$/.test(next) ? 'rate' : 'unit';
    if (/^(rate|price|cost)$/.test(t)) return 'rate'; if (/^(amount|amt|total|value)$/.test(t)) return 'amount'; if (/^(sl|sr|s\.?no|si|no|#|sno)$/.test(t)) return 'sl';
    return '';
  };
  let best = null;
  lines.forEach((l, n) => {
    const read = line => { const out = []; line.words.forEach((w, i) => { const c = x => (x || { text: '' }).text.toLowerCase().replace(/[^a-z%#.]/g, '').replace(/\.$/, ''); const key = kind(c(w), c(line.words[i + 1])); const last = out[out.length - 1]; if (!key) return; if (last && w.x0 - last.x1 < line.h * 1.2 && ((last.key === 'taxable' && key === 'amount') || (last.key === 'taxamt' && key === 'amount') || (last.key === 'rate' && key === 'rate') || last.key === key || (last.key === 'sl' && key === 'sl') || (last.key === 'gst' && key === 'rate'))) { last.x1 = w.x1; return; } if (last && last.key === 'amount' && key === 'amount' && w.x0 - last.x1 < line.h * 1.2) { last.x1 = w.x1; return; } out.push({ key, x0: w.x0, x1: w.x1 }); }); return out; };
    const cols = read(l), has = k => cols.some(c => c.key === k);
    const score = new Set(cols.map(c => c.key)).size;
    if (score >= 3 && (has('amount') || has('taxable') || has('rate')) && (has('desc') || has('qty')) && (!best || score > best.score)) {
      let end = n;
      const next = lines[n + 1];
      if (next && next.y - l.y < 2.5 * l.h && !next.words.some(w => (billNumber(w.text) || 0) > 1)) { read(next).forEach(c => { if (!cols.some(k => k.x0 < c.x1 && c.x0 < k.x1)) cols.push(c); }); if (read(next).length || next.words.length < 4) end = n + 1; }
      best = { score, at: n, end, cols: cols.sort((a, b) => a.x0 - b.x0) };
    }
  });
  return best;
}

function billRow(line, cols) {
  const words = line.words.flatMap(w => { const m = w.text.match(/^(\d[\d.,]*)([A-Za-z]{2,6})$/); if (!m || !BILL_UNITS.test(m[2])) return [w]; const cut = w.x0 + (w.x1 - w.x0) * m[1].length / w.text.length; return [{ ...w, text: m[1], x1: cut, glued: true }, { ...w, text: m[2], x0: cut, glued: true }]; });
  let i = 0; const firstText = words.findIndex(w => /[A-Za-z]{2}/.test(w.text));
  if (firstText < 0) return null;
  if (firstText > 0 && /^\(?\d{1,3}[.)]?$/.test(words[0].text)) i = 1;
  const desc = []; const colDesc = cols.find(c => c.key === 'desc'), after = colDesc && cols.find(c => c.x0 > colDesc.x1);
  for (; i < words.length; i++) {
    const w = words[i], p = desc[desc.length - 1];
    if (p && w.x0 - p.x1 > 1.5 * line.h) break;
    if (p && after && (w.x0 + w.x1) / 2 > after.x0 - line.h * 0.3 && billNumber(w.text) !== null && !(words[i + 1] && /[A-Za-z]{3}/.test(words[i + 1].text) && words[i + 1].x0 - w.x1 < line.h)) break;
    desc.push(w);
  }
  let name = desc.map(w => w.text).join('').length ? desc.map((w, n) => (n && !(w.glued && desc[n - 1].glued) ? ' ' : '') + w.text).join('').replace(/^[^\p{L}\p{N}]+|[|\s]+$/gu, '') : '';
  const colOf = w => { let hit = '', far = Infinity; cols.forEach(c => { if (c.key === 'desc' || c.key === 'sl') return; const gap = Math.max(0, c.x0 - w.x1, w.x0 - c.x1) + Math.abs((c.x0 + c.x1) - (w.x0 + w.x1)) / 200; if (gap < far) { far = gap; hit = c.key; } }); return hit; };
  const nums = [], units = [];
  words.slice(i).forEach((w, n, all) => {
    const pct = /%$/.test(w.text) || (all[n + 1] && all[n + 1].text === '%'); const v = billNumber(w.text.replace(/%$/, ''));
    if (v !== null) nums.push({ v: Math.abs(v), text: w.text, col: colOf(w), pct, i: nums.length }); else if (BILL_UNITS.test(w.text)) units.push(w.text.replace(/\.$/, ''));
  });
  return { name, nums, unit: units[0] || '', at: desc[0] && desc[0].x0 };
}

function solveRow(row, cols) {
  const plain = row.nums.filter(n => !n.pct && n.col !== 'half' && n.col !== 'taxamt'), money = plain.filter(n => n.v > 0);
  const hsnTok = row.nums.find(n => !n.pct && /^\d{4}(\d{2})?(\d{2})?$/.test(n.text) && (n.col === 'hsn' || (n.i === 0 && cols.some(c => c.key === 'hsn')))); const use = money.filter(n => n !== hsnTok);
  const disc = row.nums.find(n => n.col === 'disc'), byCol = k => use.find(n => n.col === k);
  const fits = (q, r, a, d = 0) => Math.abs(q * r * (1 - d / 100) - a) <= Math.max(0.06, a * 0.0006);
  let best = null;
  use.forEach(q => use.forEach(r => use.forEach(a => {
    if (q === r || r === a || q === a || q.i > a.i || r.i > a.i) return;
    [0, disc ? disc.v : 0].forEach(d => { if (!fits(q.v, r.v, a.v, d)) return; const score = (q.col === 'qty' ? 4 : 0) + (r.col === 'rate' ? 4 : 0) + (a.col === 'taxable' ? 5 : a.col === 'amount' ? 3 : 0) + (q.i < r.i ? 1 : 0) + (d ? 1 : 0); if (!best || score > best.score) best = { q: q.v, a: a.v, r: d ? a.v / q.v : r.v, score, sure: true }; });
  })));
  if (!best) {
    const q = byCol('qty'), r = byCol('rate'), a = byCol('taxable') || byCol('amount') || use[use.length - 1];
    if (a && q && q !== a && q.v) best = { q: q.v, a: a.v, r: a.v / q.v, sure: !r && !cols.some(c => c.key === 'rate') };
    else if (a && r && r !== a && r.v) { const n = a.v / r.v; best = Math.abs(n - Math.round(n)) < 0.01 && n >= 1 ? { q: Math.round(n), a: a.v, r: r.v, sure: false } : { q: 1, a: a.v, r: a.v, sure: false }; }
    else if (a) best = { q: 1, a: a.v, r: a.v, sure: !cols.some(c => c.key === 'qty') };
  }
  if (!best) return null;
  const pc = row.nums.filter(n => n !== disc && (n.pct || n.col === 'gst' || n.col === 'half') && BILL_GST_RATES.concat(2.5, 9, 14, 20, 0.05, 0.125, 0.75).includes(n.v));
  let tax = null; const halves = pc.filter(n => n.col === 'half');
  if (halves.length) tax = halves[0].v * 2; else if (pc.length >= 2 && pc[0].v === pc[1].v && cols.some(c => c.key === 'half')) tax = pc[0].v * 2; else if (pc.length) tax = pc[0].v;
  if (tax !== null && !BILL_GST_RATES.includes(tax)) tax = null;
  return { desc: row.name, hsn: hsnTok ? hsnTok.text : '', qty: best.q, unit: row.unit, rate: best.r, amount: best.a, tax, sure: best.sure };
}

function parseBill(pages, ourGstin = '') {
  const lines = billLines(pages), problems = []; const near = (a, b, d = 1) => Math.abs(a - b) <= d; const r2 = n => Math.round((n + Number.EPSILON) * 100) / 100;
  const out = { supplier: '', gstin: '', billNo: '', date: '', items: [], gstType: 'intra', total: 0, roundOff: 0, problems };
  if (lines.reduce((n, l) => n + l.words.length, 0) < 8) { problems.push('Almost no text could be read. Try a clearer photo, straight and in good light.'); return out; }

  // Supplier, GSTIN, number and date
  const buyerAt = lines.findIndex(l => /\b(bill(ed)?\s*to|buyer|consignee|ship(ped)?\s*to|customer\s*name|party\s*name|m\/s\.?\s*:)/i.test(l.text));
  const gst = []; lines.forEach((l, n) => { for (let i = 0; i < l.words.length; i++) for (const k of [1, 2]) { const ws = l.words.slice(i, i + k); if (ws.length < k) continue; const g = ws.map(w => w.text).join('').length < 28 && billGstin(ws.map(w => w.text).join('')); if (g && !gst.some(x => x.value === g.value)) gst.push({ ...g, line: n }); } });
  const theirs = gst.filter(g => g.value !== String(ourGstin).toUpperCase().trim());
  const seller = theirs.find(g => buyerAt < 0 || g.line < buyerAt) || (ourGstin ? theirs[0] : theirs.length > 1 || buyerAt < 0 ? theirs[0] : null);
  if (seller) { out.gstin = seller.value; if (!seller.sure) problems.push('Check the supplier GSTIN: one character may be wrong.'); }
  const clean = s => s.replace(/^(m\/s\.?|from|sold by|seller|supplier)\s*:?\s*/i, '').replace(/[|:]+/g, ' ').replace(/\s+/g, ' ').replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}).]+$/gu, '').trim();
  const notName = /invoice|original|duplicate|triplicate|recipient|\bcopy\b|gstin|estimate|challan|phone|mobile|e-?mail|www\.|@|\bdate|memo|\bpage\b|\bstate\b|\bpan\b|^\W*\d/i;
  const topParts = lines.slice(0, Math.min(lines.length, buyerAt > 0 ? buyerAt : 12)).filter(l => l.pageAt < 0.45).flatMap(l => l.parts.map(p => ({ text: clean(p.map(w => w.text).join(' ')), h: Math.max(...p.map(w => w.y1 - w.y0)), y: l.y }))).filter(p => p.text.replace(/[^\p{L}]/gu, '').length >= 4 && !notName.test(p.text));
  const tall = Math.max(0, ...topParts.map(p => p.h)); const topName = (topParts.find(p => p.h >= tall * 0.9) || { text: '' }).text;
  const signed = lines.filter(l => l.pageAt > 0.4).flatMap(l => l.parts.map(p => p.map(w => w.text).join(' '))).map(t => t.match(/^for\s*:?\s+(.{3,60})$/i)).filter(Boolean).map(m => clean(m[1])).find(t => /\p{L}{3}/u.test(t) && !/\b(any|the|your|goods|queries|terms)\b/i.test(t));
  const sold = lines.flatMap(l => l.parts.map(p => p.map(w => w.text).join(' '))).map(t => t.match(/^(?:sold by|seller|supplier)\s*:?\s+(.{3,60})$/i)).filter(Boolean)[0];
  out.supplier = sold ? clean(sold[1]) : signed && topName && signed.toLowerCase().replace(/\W/g, '').slice(0, 5) !== topName.toLowerCase().replace(/\W/g, '').slice(0, 5) && tall > lines[Math.floor(lines.length / 2)].h * 1.35 ? topName : signed || topName;
  const upper = lines.filter(l => l.pageAt < 0.6);
  const asNo = ws => { const t = ws[0].text.replace(/^[#:.\-]+|[,;.]+$/g, ''); return /\d/.test(t) && /^[A-Za-z0-9][A-Za-z0-9/\-_.()]{0,24}$/.test(t) && !billDate(ws.map(w => w.text).join(' ')) && !billGstin(t) ? t : ''; };
  out.billNo = billLabel(upper, /^(tax )?(invoice|inv|bill|memo)\.? ?(no|number|num|#)\.?$/, asNo, /way|ack|lading/i) || billLabel(upper, /^(invoice|bill) ?#?$/, asNo, /way|tax/i) || (upper.map(l => l.text.match(/(?:^|\s)#\s?([A-Za-z0-9][A-Za-z0-9/\-]*\d[A-Za-z0-9/\-]*)/)).filter(Boolean).map(m => m[1])[0] || '');
  const asDate = ws => billDate(ws.map(w => w.text).join(' '));
  out.date = billLabel(upper, /^(invoice|inv|bill)\.? ?(date|dt)\.?$/, asDate) || billLabel(upper, /^dated?\.?$/, asDate, /due|ack|order|delivery|way|supply|challan/i) || (upper.map(l => billDate(l.text)).find(Boolean) || '');

  // Products, charges and GST lines
  const head = billHeader(lines); let ended = false, stop = false; const items = [], charges = [], taxes = {}, totals = []; let round = null;
  const lastNum = l => { const v = l.words.filter(w => !/%$/.test(w.text)).map(w => billNumber(w.text)).filter(x => x !== null); return v.length ? v[v.length - 1] : null; };
  lines.slice(head ? head.end + 1 : 0).forEach(l => {
    if (stop) return; const t = l.text.toLowerCase();
    if (/amount\s*(chargeable)?\s*\(?in words|rupees .*only|declaration|terms (&|and) cond|bank (name|details)/.test(t) || (ended && /taxable/.test(t) && /(central|state|cgst|igst|hsn)/.test(t))) { if (items.length && (ended || totals.length)) stop = true; return; }
    const grand = /(grand\s*total|net\s*(amount|payable|total)|amount\s*(payable|due)|invoice\s*(total|value|amount)|bill\s*(amount|total)|total\s*(amount|payable|value|due|invoice)|^\W*total\b|balance\s*due)/.test(t), notGrand = /(sub\s*-?\s*total|taxable|before|total\s*(tax|gst|qty|quantity|discount)|tax\s*amount|gst\s*amount)/.test(t);
    const taxHits = [...t.matchAll(/\b(cgst|sgst|utgst|ugst|igst|central tax|state tax|integrated tax)\b/g)];
    if (taxHits.length && !/hsn|gstin/.test(t)) {
      taxHits.forEach((h, n) => {
        const part = t.slice(h.index + h[0].length, taxHits[n + 1] ? taxHits[n + 1].index : undefined).replace(/(\d)\s+%/g, '$1%'); const nums = part.split(/[\s@()]+/).map(x => ({ p: /%$/.test(x), v: billNumber(x.replace(/%.*$/, '')) })).filter(x => x.v !== null);
        const pct = nums.find(x => x.p), amt = nums.filter(x => !x.p).pop(); if (!amt || (!pct && nums.length > 1 && BILL_GST_RATES.concat(9, 2.5, 14, 20).includes(amt.v))) return;
        const type = /igst|integ/.test(h[1]) ? 'igst' : /cgst|central/.test(h[1]) ? 'cgst' : 'sgst', key = type + (pct ? pct.v : '?') ; if (!(key in taxes)) taxes[key] = { type, pct: pct ? pct.v : null, amount: Math.abs(amt.v) };
      }); return;
    }
    if (/round(ed|ing)?\s*-?\s*(off|up|down)?/.test(t) && /round/.test(t)) { const v = lastNum(l); if (v !== null && Math.abs(v) < 10) round = /(\(-\)|less|(^|\s)-\s*\d|-\s*$)/.test(t) ? -Math.abs(v) : v; return; }
    if (grand || notGrand) { const v = lastNum(l); if (grand && !notGrand && v) totals.push(v); if (items.length) ended = true; return; }
    if (!head) return;
    const above = items[items.length - 1];
    if (!ended && above && l.words.length < 4 && l.y - above.y < 2.2 * l.h && Math.abs(l.words[0].x0 - (above.nameAt ?? above.x)) < 1.5 * l.h && /[A-Za-z]/.test(l.text) && l.words.every(w => billNumber(w.text) === null) && !BILL_CHARGE.test(t)) { above.desc += ' ' + l.words.map(w => w.text).join(' '); above.y = l.y; return; } // the name runs on to the next line
    const row = billRow(l, head.cols), charge = BILL_CHARGE.test(t);
    if (!row) return;
    if (!ended && row.name && row.nums.some(n => !n.pct)) {
      const it = solveRow(row, head.cols); const few = row.nums.filter(n => !n.pct).length;
      if (it && !(charge && few < 2) && (it.amount > 0) && (few >= 2 || !head.cols.some(c => c.key === 'qty'))) { items.push({ ...it, y: l.y, x: l.words[0].x0, nameAt: row.at }); return; }
    }
    if (charge && lastNum(l) > 0) { const pct = row.nums.find(n => n.pct && BILL_GST_RATES.includes(n.v)); charges.push({ desc: l.text.replace(/[\d.,₹%@:()-]+/g, ' ').replace(/\b(rs|add)\b/gi, ' ').replace(/\s+/g, ' ').trim(), hsn: '', qty: 1, unit: 'Nos', rate: lastNum(l), amount: lastNum(l), tax: pct ? pct.v : null, sure: true, charge: true }); return; }
    const last = items[items.length - 1];
    if (!ended && last && !row.nums.length && l.y - last.y < 3.2 * l.h && l.words.length < 10 && !charge) { last.desc += ' ' + row.name; last.y = l.y; }
  });

  // Put the numbers together and see if they add up
  const tax = Object.values(taxes), taxSum = r2(tax.reduce((s, x) => s + x.amount, 0)); const all = [...items, ...charges];
  const igst = tax.some(x => x.type === 'igst' && x.amount > 0), cgst = tax.some(x => x.type === 'cgst' && x.amount > 0);
  out.gstType = igst ? 'inter' : cgst ? 'intra' : /^\d{2}/.test(out.gstin) && /^\d{2}/.test(ourGstin) && out.gstin.slice(0, 2) !== ourGstin.slice(0, 2) ? 'inter' : 'intra';
  const sum = list => r2(list.reduce((s, x) => s + x.amount, 0)); const rateOf = x => x.pct === null ? null : x.type === 'igst' ? x.pct : x.pct * 2; const rates = [...new Set(tax.map(rateOf).filter(x => x !== null))];
  const nearest = v => BILL_GST_RATES.reduce((b, x) => Math.abs(x - v) < Math.abs(b - v) ? x : b, 0);
  const single = rates.length === 1 ? rates[0] : !rates.length && taxSum && sum(all) ? nearest(taxSum / sum(all) * 100) : null;
  let inclusive = false;
  const guess = r2(sum(all) + taxSum);
  if (!totals.some(v => near(v, guess + (round || 0)) || near(v, sum(all)))) totals.slice().forEach(v => { const cut = Number(String(v).slice(1)); if (String(Math.floor(cut)).length >= 3 && near(cut, guess + (round || 0))) { totals.length = 0; totals.push(cut); } }); // the rupee sign read as a digit
  const total = totals.slice().reverse().find(v => near(v, guess + (round || 0)) || near(v, sum(all) + (round || 0))) || (totals.length ? Math.max(...totals) : 0);
  if (taxSum && total && near(total, sum(all) + (round || 0)) && !near(total, guess)) inclusive = true;
  all.forEach(i => { if (i.tax === null && !i.charge) { i.tax = single !== null ? single : taxSum ? null : 0; } });
  if (charges.some(c => c.tax === null)) { // are the charges taxed? take the way that matches the GST on the bill
    const base = items.reduce((s, i) => s + i.amount * (i.tax || 0) / 100, 0), open = charges.filter(c => c.tax === null), r = single !== null ? single : Math.max(0, ...items.map(i => i.tax || 0));
    const withTax = base + sum(open) * r / 100; const taxed = taxSum > 0 && Math.abs(withTax - taxSum) < Math.abs(base - taxSum); open.forEach(c => { c.tax = taxed ? r : 0; });
  }
  if (all.some(i => i.tax === null)) { problems.push('Check the GST % of each product: the bill has more than one rate.'); all.forEach(i => { if (i.tax === null) i.tax = rates.length ? Math.max(...rates) : 18; }); }
  if (!taxSum && !all.some(i => i.tax > 0)) { out.gstType = 'none'; }
  out.items = all.map(i => { const amount = inclusive ? i.amount / (1 + i.tax / 100) : i.amount; const exact = Math.abs(Math.round(i.rate * 100) - i.rate * 100) < 1e-6 && !inclusive; return { desc: i.desc.slice(0, 120), hsn: i.hsn, qty: i.qty, unit: i.unit ? i.unit[0].toUpperCase() + i.unit.slice(1).toLowerCase() : 'Nos', rate: exact ? i.rate : Math.round(amount / i.qty * 10000) / 10000, tax: i.tax }; });
  if (inclusive) problems.push('The prices on this bill include GST. The rates were changed to prices before GST.');
  if (all.some(i => !i.sure)) problems.push('Check quantity and rate of: ' + all.filter(i => !i.sure).map(i => i.desc.slice(0, 30)).join(', ') + '.');
  out.total = total;
  if (!out.items.length) problems.push('The product rows could not be read. Please add them.');
  if (!out.supplier) problems.push('Supplier name not found.'); if (!out.gstin) problems.push('Supplier GSTIN not found.'); if (!out.billNo) problems.push('Bill number not found.'); if (!out.date) problems.push('Bill date not found.'); if (!total) problems.push('Bill total not found.');
  return out;
}
