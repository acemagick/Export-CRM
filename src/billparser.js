// Turns the words of a bill (from a PDF or from OCR) into purchase values.
// Input: pages = [{ words: [{ text, x0, x1, y0, y1 }] }]. No internet, no AI service.
// It relies on the arithmetic of the bill: quantity x rate = amount, and
// products + charges + GST + round off = total. What does not fit is reported.

const BILL_GST_RATES = [0, 0.1, 0.25, 1, 1.5, 3, 5, 6, 7.5, 12, 18, 28, 40];
const BILL_UNITS = /^(nos?|pcs?|pieces?|kgs?|gms?|grams?|bags?|box(es)?|mtrs?|meters?|metres?|ltrs?|litres?|sets?|tons?|tonnes?|mt|sq\.?ft|sft|cft|rft|ft|rolls?|pkts?|packs?|doz(en)?|units?|bundles?|tins?|pairs?|cans?|drums?|sheets?|hrs?|hours?|days?|jobs?|each|ea|qtl|cum|sqm|btl|bottles?|ream|coils?|length|trips?)\.?$/i;
const BILL_CHARGE = /\b(un-?\s*loading|loading|freight|transport(ation)?|cartage|packing|forwarding|handling|hamali|coolie|insurance|delivery|courier|labou?r|p\s*&\s*f|charges?|cess|commission|brokerage|apmc|mandi|hamali|market fees?|tolls?)\b/i;
const BILL_MONTHS = 'jan feb mar apr may jun jul aug sep oct nov dec'.split(' ');

function billNumber(s) {
  let t = String(s).replace(/^[^\d\s(.-]{1,2}(?=(\d{1,3}(,\d{2,3})+|\d+)\.\d{2}$|\d{1,3}(,\d{2,3})+$)/, '').replace(/(₹|¥|rs\.?|inr|\/-|=)/gi, '').replace(/^[|:\s]+|[|\s]+$/g, '');
  const minus = /^\(.*\)$/.test(t) || /^-|-$/.test(t) || /^\(-\)/.test(t);
  t = t.replace(/^\(-\)/, '').replace(/[()\s-]/g, '');
  t = t.replace(/^(\d{1,3})\.(\d{3}\.\d{0,2})$/, '$1$2'); // 2.308.48 is 2,308.48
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
  const digit = { O: '0', Q: '0', D: '0', I: '1', L: '1', Z: '2', S: '5', G: '6', B: '8', T: '7', J: '3', A: '4' }, letter = { 0: 'O', 1: 'I', 2: 'Z', 5: 'S', 6: 'G', 8: 'B' }, chars = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  const tries = []; for (let at = 0; at + 15 <= raw.length; at++) tries.push(raw.slice(at, at + 15));
  if (raw.length === 16) for (let i = 1; i < 15; i++) tries.push(raw.slice(0, i) + raw.slice(i + 1)); // one character read twice
  let maybe = null;
  for (const part of tries) {
    const g = part.split('').map((c, i) => i < 2 || (i > 6 && i < 11) ? digit[c] || c : i < 7 || i === 11 ? letter[c] || c : i === 13 ? (c === '2' || c === '7' ? 'Z' : c) : c).join('');
    if (!/^[0-3]\d[A-Z]{5}\d{4}[A-Z][0-9A-Z]Z[0-9A-Z]$/.test(g)) continue;
    const g0 = g; const check = last => { let sum = 0; for (let i = 0; i < 14; i++) { const p = chars.indexOf(g[i]) * (i % 2 ? 2 : 1); sum += Math.floor(p / 36) + p % 36; } return chars[(36 - sum % 36) % 36] === last; };
    if (part.split('').filter((c, i) => c !== g[i]).length > 4) continue; if (check(g[14])) return { value: g, sure: true }; const twin = ['2ZQ', '0OQD', '5S', '8B', '1IL7T', '6G', 'UV', 'KX', 'MN', 'EF', 'PR', 'CG'].filter(x => x.includes(g0[14])).join('').split('').find(check); if (twin) return { value: g0.slice(0, 14) + twin, sure: true }; // one letter that is often misread: the check character tells which one it was
    const swap = { O: 'DQ', D: 'O', Q: 'O', I: 'TJL', V: 'YU', U: 'V', E: 'F', F: 'EP', P: 'FR', R: 'PK', C: 'G', G: 'C', H: 'M', M: 'HN', N: 'M', B: 'R', K: 'X', X: 'K' }, end = c => ['2Z', '0OQD', '5S', '8B', '1IT', '6G'].find(x => x.includes(c)) || c, sumOf = t => { let m = 0; for (let i = 0; i < 14; i++) { const p = chars.indexOf(t[i]) * (i % 2 ? 2 : 1); m += Math.floor(p / 36) + p % 36; } return chars[(36 - m % 36) % 36]; }, found = [];
    [2, 3, 4, 5, 6, 11].forEach(i => (swap[g0[i]] || '').split('').filter(Boolean).forEach(c => { const t = g0.slice(0, i) + c + g0.slice(i + 1, 14), last = sumOf(t); if (last === g0[14] || end(g0[14]).includes(last)) found.push(t + last); }));
    if (found.length === 1) { maybe = { value: found[0], sure: false }; continue; }
    const changed = part.split('').filter((c, i) => c !== g[i]).length; if (changed < 3 && +g.slice(0, 2) < 39 && +g.slice(0, 2) > 0) maybe = maybe || { value: g, sure: false };
  }
  return maybe;
}

// "Thirteen Thousand Three Hundred Seventy Three and Fifty paise" -> 13373.5, or 0. One wrong letter in a long word is accepted.
const BILL_WORDS = Object.fromEntries('zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(' ').map((w, i) => [w, i]).concat('twenty thirty forty fifty sixty seventy eighty ninety'.split(' ').map((w, i) => [w, 20 + i * 10]), [['fourty', 40], ['hundred', 100], ['thousand', 1e3], ['lakh', 1e5], ['lakhs', 1e5], ['lac', 1e5], ['crore', 1e7], ['crores', 1e7]]));
function billWords(text) {
  const off = (a, b) => { if (Math.abs(a.length - b.length) > 1) return false; let i = 0; while (i < a.length && a[i] === b[i]) i++; let j = 0; while (j < Math.min(a.length, b.length) - i && a[a.length - 1 - j] === b[b.length - 1 - j]) j++; return Math.max(a.length, b.length) - i - j <= 1; };
  const read = part => { let sum = 0, now = 0, seen = 0; for (const w of part.split(/[^a-z]+/).filter(Boolean)) {
    if (/^(and|only|rs|inr|rupees?|paise|paisa|indian|in|words|amount|chargeable|total|e|oe|o)$/.test(w)) continue; const long = w.length > 4 && !(w in BILL_WORDS) && !/^weights?$/.test(w) ? Object.keys(BILL_WORDS).filter(k => off(k, w)) : [];
    const v = w in BILL_WORDS ? BILL_WORDS[w] : long.length === 1 ? BILL_WORDS[long[0]] : null; if (v === null) return null; seen++; if (v === 100) now = (now || 1) * 100; else if (v > 100) { sum += (now || 1) * v; now = 0; } else now += v; } return seen ? sum + now : null; };
  const t = String(text).toLowerCase().replace(/^.*?in words\)?/, ''), cut = t.match(/^(.*?)(?:\band\s+)?((?:\S+\s+){1,2}|)pais[ea]/); const main = read(cut ? cut[1] : t), cents = cut && cut[2].trim() ? read(cut[2]) : 0;
  return main && cents !== null && cents < 100 ? main + cents / 100 : 0;
}

function billLines(pages) {
  const lines = []; let top = 0;
  pages.forEach((page, pageNo) => {
    const words = page.words.flatMap(w => {
      const parts = [...String(w.text).matchAll(/[^\s:|]+|:/g)]; const n = String(w.text).length || 1, step = (w.x1 - w.x0) / n;
      return parts.map(p => ({ text: p[0], sure: w.sure, x0: w.x0 + p.index * step, x1: w.x0 + (p.index + p[0].length) * step, y0: w.y0, y1: w.y1 }));
    }).filter(w => /[\p{L}\p{N}₹%:#&().-]/u.test(w.text)).sort((a, b) => (a.y0 + a.y1) - (b.y0 + b.y1));
    const own = [];
    words.forEach(w => {
      const c = (w.y0 + w.y1) / 2, h = w.y1 - w.y0;
      const line = own.slice(-4).reverse().find(l => Math.abs(l.c - c) < 0.55 * Math.min(Math.max(h, 1), l.h * 1.3));
      if (line) { line.words.push(w); line.c = line.words.reduce((s, x) => s + (x.y0 + x.y1) / 2, 0) / line.words.length; line.h = Math.max(line.h, h); } else own.push({ words: [w], c, h });
    });
    const end = Math.max(0, ...words.map(w => w.y1));
    own.sort((a, b) => a.c - b.c).forEach(l => {
      l.words.sort((a, b) => a.x0 - b.x0); l.words = joinAmounts(l); l.y = l.c + top; l.pageAt = end ? l.c / end : 0; l.text = l.words.map(w => w.text).join(' ').replace(/ :/g, ':');
      l.parts = []; l.words.forEach((w, i) => { const p = l.words[i - 1]; if (!p || w.x0 - p.x1 > 1.8 * l.h) l.parts.push([w]); else l.parts[l.parts.length - 1].push(w); });
      l.page = pageNo; l.top = top; lines.push(l);
    });
    top += end + 50;
  });
  return lines;
}

// OCR sometimes splits one amount: 77,952 42 or 1,559 .98 or 69, 787.70
function joinAmounts(line) {
  const out = [];
  line.words.forEach((w, i) => {
    const p = out[out.length - 1], gap = p ? w.x0 - p.x1 : 99, end = i === line.words.length - 1;
    const cents = p && /^\D?\d[\d,]*$/.test(p.text) && (/^\.\d{1,2}$/.test(w.text) || (/^\d{2}$/.test(w.text) && (/,\d{3}$/.test(p.text) || (end && /\d{3}$/.test(p.text)))));
    if (p && gap < line.h * (cents && end ? 1.7 : 0.9) && (cents || (/^\D?\d{1,3}(,\d{2,3})*,$/.test(p.text) && /^\d{2,3}([,.]\d+)*$/.test(w.text)) || (/^(\D?\d[\d,]*|\d{1,3}\.\d{3})\.$/.test(p.text) && /^\d{2}$/.test(w.text)))) out[out.length - 1] = { ...p, text: p.text + (cents && w.text[0] !== '.' ? '.' : '') + w.text, x1: w.x1, y0: Math.min(p.y0, w.y0), y1: Math.max(p.y1, w.y1) };
    else out.push(w);
  });
  return out;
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
      for (const next of lines.slice(n + 1, n + 6)) {
        if (next.y - lines[n].y > 6 * lines[n].h) break;
        const under = next.words.filter(w => w.x1 > ws[i].x0 - next.h && w.x0 < ws[last].x1 + 5 * next.h);
        for (let k = Math.min(3, under.length); k >= 1; k--) { const v = accept(under.slice(0, k)); if (v) return v; }
      }
    }
  }
  return '';
}

function billHeader(lines) {
  const kind = (t, next, near) => {
    if (/^(nos|pcs|unit|bags?)?(qty|quantity|qnty)(nos|pcs|unit|kgs?)?$/.test(t)) return 'qty'; if (/^(rate|price|cost|mrp)(unit|per|rs|inr|nos|each|kg|pcs)+$|^(rate|price|cost).?unit$|^(unit|net|basic|list|sale|selling)(rate|price|cost)$/.test(t)) return 'rate'; if (/^(amount|amt|value|total)(rs|inr)+$/.test(t)) return 'amount'; if (/^(goods|services|item|product|material)+(name|services?|description)?$|^nameof/.test(t)) return 'desc'; if (/^gross$|^net$/.test(t) && /^(amt|amount|value)$/.test(next)) return 'amount';
    if (/^(description|particulars?|items?|products?|goods|materials?|details)$/.test(t)) return 'desc';
    if (/hsn|^sac$/.test(t)) return 'hsn'; if (/^(qty|quantity|qnty|qty\.)$/.test(t)) return 'qty'; if (/^disc/.test(t)) return 'disc';
    if (/^taxable$/.test(t)) return 'taxable'; if (/^mrp$/.test(t)) return 'mrp';
    if (/^(gst|tax|igst|cgst|sgst|utgst)%?$/.test(t)) return near && /^(amt|amount|value)$/.test(next) ? 'taxamt' : /igst|^gst|^tax/.test(t) ? 'gst' : 'half';
    if (/^(unit|units|uom|per)$/.test(t)) return /^(price|rate|cost)$/.test(next) ? 'rate' : 'unit';
    if (/^(rate|price|cost)$/.test(t)) return 'rate'; if (/^(amount|amt|total|value)$/.test(t)) return 'amount'; if (/^(sl|sr|s\.?no|si|no|#|sno)$/.test(t)) return 'sl';
    return '';
  };
  let best = null;
  lines.forEach((l, n) => {
    const read = line => { const out = []; line.words.forEach((w, i) => { const c = x => (x || { text: '' }).text.toLowerCase().replace(/[^a-z%#.]/g, '').replace(/\.$/, ''); const after = line.words[i + 1]; const key = kind(c(w), c(after), after && after.x0 - w.x1 < line.h * 1.2); const last = out[out.length - 1]; if (!key) return; if (last && w.x0 - last.x1 < line.h * 1.2 && ((last.key === 'taxable' && key === 'amount') || (last.key === 'taxamt' && key === 'amount') || (last.key === 'rate' && key === 'rate') || last.key === key || (last.key === 'sl' && key === 'sl') || (last.key === 'gst' && key === 'rate') || (last.key === 'rate' && key === 'unit'))) { last.x1 = w.x1; return; } if (last && last.key === 'amount' && key === 'amount' && w.x0 - last.x1 < line.h * 1.2) { last.x1 = w.x1; return; } out.push({ key, x0: w.x0, x1: w.x1 }); }); return out; };
    const cols = read(l), has = k => cols.some(c => c.key === k);
    const score = new Set(cols.map(c => c.key)).size;
    if (score >= 3 && (has('amount') || has('taxable') || has('rate') || cols[cols.length - 1].key === 'taxamt') && (has('desc') || has('qty')) && (!best || score > best.score)) {
      let end = n;
      const next = lines[n + 1];
      if (next && next.y - l.y < 2.5 * l.h && !next.words.some(w => (billNumber(w.text) || 0) > 1)) { read(next).forEach(c => { const over = cols.find(k => k.x0 < c.x1 && c.x0 < k.x1); if (over && over.key === 'unit' && c.key === 'rate') over.key = 'rate'; if (!cols.some(k => k.x0 < c.x1 && c.x0 < k.x1)) cols.push(c); }); if (read(next).length || next.words.length < 4) end = n + 1; }
      best = { score, at: n, end, cols: cols.sort((a, b) => a.x0 - b.x0) };
    }
  });
  if (best && !best.cols.some(c => c.key === 'amount' || c.key === 'taxable')) { const last = best.cols[best.cols.length - 1]; if (last.key === 'taxamt') last.key = 'amount'; } // "GST" and "Amount" printed close together
  return best;
}

function billRow(line, cols) {
  const words = line.words.flatMap(w => { const m = w.text.match(/^(\d[\d.,]*)([A-Za-z]{2,6})$/); if (!m || !BILL_UNITS.test(m[2])) return [w]; const cut = w.x0 + (w.x1 - w.x0) * m[1].length / w.text.length; return [{ ...w, text: m[1], x1: cut, glued: true }, { ...w, text: m[2], x0: cut, glued: true }]; });
  const h = cols.find(c => c.key === 'hsn'); if (h) for (let k = 1; k < words.length; k++) { const a = words[k - 1], b = words[k], mid = (a.x0 + b.x1) / 2; if (/^\d{2,6}$/.test(a.text) && /^\d{2,6}$/.test(b.text) && [6, 8].includes(a.text.length + b.text.length) && b.x0 - a.x1 < line.h && mid > h.x0 - line.h && mid < h.x1 + line.h) words.splice(k - 1, 2, { ...a, text: a.text + b.text, x1: b.x1 }); }
  let i = 0; const firstText = words.findIndex(w => /[A-Za-z]{2}/.test(w.text));
  if (firstText < 0) return null;
  if (firstText > 0 && /^\(?\d{1,3}[.)]?$/.test(words[0].text)) i = 1;
  const desc = []; const colDesc = cols.find(c => c.key === 'desc'), after = colDesc && cols.find(c => c.key !== 'desc' && c.x0 > colDesc.x1);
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
    if (v !== null) nums.push({ v: Math.abs(v), text: w.text, col: colOf(w), pct, i: nums.length, unit: Boolean(all[n + 1] && BILL_UNITS.test(all[n + 1].text)) }); else if (BILL_UNITS.test(w.text)) units.push(w.text.replace(/\.$/, ''));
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
    const cut = /^\d[\d,]*\.\d{2}$/.test(a.text) ? billNumber(a.text.slice(1).replace(/^,/, '')) : 0;
    if (cut && !fits(q.v, r.v, a.v) && fits(q.v, r.v, cut)) { const score = 3 + (q.col === 'qty' ? 4 : 0) + (r.col === 'rate' ? 4 : 0) + (q.unit && !r.unit ? 3 : 0); if (!best || score > best.score) best = { q: q.v, a: cut, r: r.v, score, sure: true }; }
    [0, disc ? disc.v : 0].forEach(d => { if (!fits(q.v, r.v, a.v, d)) return; const score = (q.col === 'qty' ? 4 : 0) + (r.col === 'rate' ? 4 : 0) + (q.unit && !r.unit ? 3 : 0) + (a.col === 'taxable' ? 5 : a.col === 'amount' ? 3 : 0) + (q.i < r.i ? 1 : 0) + (d ? 1 : 0); if (!best || score > best.score) best = { q: q.v, a: a.v, r: d ? a.v / q.v : r.v, score, sure: (q.col === 'qty' && r.col === 'rate') || (q.unit && !r.unit) || (q.unit && q.i < r.i && Number.isInteger(q.v) && !Number.isInteger(r.v)) || ((q.col === 'qty' || r.col === 'rate') && Number.isInteger(q.v) && !Number.isInteger(r.v)) }; });
  })));
  // market bills: weight in kg, rate for 100 kg. 78.900 x 7500 = 5,917.50, so the rate is 75 per kg
  if (!best) use.forEach(q => use.forEach(r => use.forEach(a => { if (!best && q !== r && r !== a && q !== a && q.i < a.i && r.i < a.i && r.v >= 500 && r.v % 5 === 0 && (q.text.includes('.') || (r.v >= 1000 && r.v % 50 === 0)) && Math.abs(q.v * r.v / 100 - a.v) < 0.011) best = { q: q.v, a: a.v, r: r.v / 100, sure: false, kg: true }; })));
  if (best && best.kg && !row.unit) row.unit = 'Kgs';
  if (!best) {
    const q = byCol('qty'), r = byCol('rate'), a = byCol('taxable') || byCol('amount') || use[use.length - 1]; const shift = q && r && a && q !== a && r !== a && !q.text.includes('.') && [10, 100].find(k => fits(q.v / k, r.v, a.v));
    const exact = q && r && a && q !== a && r !== a && r.v ? Math.round(a.v / r.v * 100) / 100 : 0;
    const paise = q && a && q !== a && q.v ? Math.round(a.v / q.v * 100) / 100 : 0, lost = r && r !== a && Number.isInteger(r.v) && Math.floor(paise) === r.v && Math.abs(paise * q.v - a.v) < 0.0051; // 172 x 469 90 = 80,822.80
    if (lost) best = { q: q.v, a: a.v, r: paise, sure: true };
    else if (exact && !shift && String(exact).startsWith(q.text.replace(/\D.*$/, '')) && fits(exact, r.v, a.v) && Math.abs(exact - q.v) < 1) best = { q: exact, a: a.v, r: r.v, sure: false };
    else if (shift) best = { q: q.v / shift, a: a.v, r: r.v, sure: false };
    else if (a && q && q !== a && q.v) best = { q: q.v, a: a.v, r: a.v / q.v, sure: !r && !cols.some(c => c.key === 'rate') };
    else if (a && r && r !== a && r.v) { const n = a.v / r.v; best = Math.abs(n - Math.round(n)) < 0.01 && n >= 1 ? { q: Math.round(n), a: a.v, r: r.v, sure: false } : { q: 1, a: a.v, r: a.v, sure: false }; }
    else if (a && a.unit && !['amount', 'taxable'].includes(a.col) && cols.some(c => c.key === 'amount' || c.key === 'taxable')) return null; // only a quantity, as in "Batch 110   2 NOS"
    else if (a) best = { q: 1, a: a.v, r: a.v, sure: !cols.some(c => c.key === 'qty') && use.length < 2 && !row.nums.some(n => n.col === 'taxamt' || n.unit) };
  }
  if (!best) return null;
  // 2 x 457 is not 914.28: the paise were lost from the rate (or from the quantity). The amount tells what they were.
  if (Math.abs(best.q * best.r * (1 - (disc && Math.abs(best.q * best.r * (1 - disc.v / 100) - best.a) < Math.abs(best.q * best.r - best.a) ? disc.v : 0) / 100) - best.a) > 0.011 + best.q * 0.0051) {
    const rate = Math.round(best.a / best.q * 100) / 100, qty = Math.round(best.a / best.r * 1000) / 1000;
    if (Math.floor(rate) === best.r && Math.abs(rate * best.q - best.a) <= 0.011 + best.q * 0.0051) best.r = rate; else if (Math.floor(qty) === best.q && Math.abs(qty * best.r - best.a) <= 0.011) { best.q = qty; best.sure = false; } else best.sure = false;
  }
  const pc = row.nums.filter(n => n !== disc && (n.pct || n.col === 'gst' || n.col === 'half') && BILL_GST_RATES.concat(2.5, 9, 14, 20, 0.05, 0.125, 0.75).includes(n.v));
  let tax = null; const halves = pc.filter(n => n.col === 'half');
  if (halves.length) tax = halves[0].v * 2; else if (pc.length >= 2 && pc[0].v === pc[1].v && cols.some(c => c.key === 'half')) tax = pc[0].v * 2; else if (pc.length) tax = pc[0].v;
  if (tax !== null && !BILL_GST_RATES.includes(tax)) tax = null;
  return { desc: row.name.replace(/\bs[gq]{1,3}m{1,3}\b/i, m => /mm/.test(m) ? 'sqmm' : 'sqm'), hsn: hsnTok ? hsnTok.text : '', qty: best.q, unit: row.unit, rate: best.r, amount: best.a, tax, sure: best.sure };
}

// Many printed bills have bank details and notes on the left of the totals box, on the same rows.
// The box is found by its labels standing one under the other. What is left of it is set apart: { lines, notes, at }.
const BILL_BOX = /^(cgst|sgst|utgst|ugst|igst|gross|sub-?total|sub|grand|net|total|taxable|basic|bill|invoice|amount|round(ed|ing)?|r\/?off|r\/o|disc(ount)?|transport\w*|transportation.*|freight|loading|unloading|packing|cartage|hamali|labou?r|tcs|add|less|other|output|final|p&f|insurance|apmc|commission|forwarding|courier|delivery|handling|cess|balance)$/i, BILL_BOX_SURE = /^(cgst|sgst|utgst|ugst|igst|gross|sub-?total|sub|grand|taxable|total|net|bill|invoice|round(ed|ing)?|r\/?off)$/i;
function billBox(pages, head) {
  const whole = billLines(pages); if (!head) return { lines: whole, notes: [] };
  const from = whole[head.end], marks = []; whole.slice(head.end + 1).forEach((l, n) => { const ok = l.words.map(w => w.text.replace(/[^A-Za-z&/-]/g, '')); l.words.forEach((w, i) => { if (!BILL_BOX.test(ok[i]) || !/^[A-Z]/.test(w.text)) return; let b = i; while (b && l.words[b].x0 - l.words[b - 1].x1 < 0.9 * l.h && (BILL_BOX.test(ok[b - 1]) || !ok[b - 1]) && billNumber(l.words[b - 1].text) === null) b--; if (b === i || b === 0 || BILL_BOX.test(ok[b])) marks.push({ x: l.words[b].x0, y: l.y, h: l.h, n, page: l.page, sure: BILL_BOX_SURE.test(ok[i]), left: i > 0 }); }); });
  let best = null; marks.forEach(m => { const own = marks.filter(k => k.page === m.page && k.x > m.x - 0.4 * m.h && k.x < m.x + 1.1 * m.h), rows = new Set(own.map(k => k.n)).size, sure = new Set(own.filter(k => k.sure).map(k => k.n)).size, score = rows + 2 * sure; if (rows >= 2 && sure >= 2 && (!best || score > best.score)) best = { score, x: Math.min(...own.map(k => k.x)), y: Math.min(...own.map(k => k.y)), end: Math.max(...own.map(k => k.y)), h: m.h, page: m.page }; });
  if (!best) return { lines: whole, notes: [] };
  const rows = whole.filter(l => l.page === best.page && l.y > best.y - 1.2 * best.h && l.y > from.y + 0.5 * from.h), cut = best.x - 0.5 * best.h, top = whole.find(l => l.page === best.page).top;
  if (!rows.some(l => l.words.some(w => (w.x0 + w.x1) / 2 < cut && /[A-Za-z]{2}/.test(w.text)))) return { lines: whole, notes: [] }; // nothing beside it
  // a last product row that reaches down to the box stays with the products: it has numbers under the columns on both sides
  const inBox = new Set(rows.filter(l => l.y > best.y - 0.5 * best.h || !l.words.some(w => w.x0 >= cut && billNumber(w.text) !== null) || !l.words.some(w => w.x1 < cut && billNumber(w.text) !== null))), right = [], left = []; inBox.forEach(l => l.words.forEach(w => ((w.x0 + w.x1) / 2 < cut ? left : right).push(w)));
  const again = (words, box) => billLines([{ words }]).map(l => ({ ...l, y: l.y + top, page: best.page, box })); const box = again(right, true);
  // a label on two lines: "UNLOADING" above "CHARGES 1,400.00"
  for (let i = 0; i < box.length - 1; i++) { const a = box[i], b = box[i + 1], first = b.words[0].text.replace(/\W/g, ''), lastWord = a.words[a.words.length - 1].text.replace(/[^\w&]/g, ''); if (a.words.some(w => billNumber(w.text) !== null) || !BILL_BOX.test(a.words[0].text.replace(/[^\w&/-]/g, '')) || b.y - a.y > 2 * Math.max(a.h, b.h) || !b.words.some(w => billNumber(w.text) !== null)) continue; if (/^(charges?|tax|before|off|forwarding|hamali|fees?|expenses)$/i.test(first) || (/^(amount|value|payable)$/i.test(first) && /^(total|net|bill|gross|invoice|grand|taxable|sub)$/i.test(lastWord)) || lastWord === '&') { const words = [...a.words, ...b.words]; box.splice(i, 2, { ...b, words, text: words.map(w => w.text).join(' '), parts: [...a.parts, ...b.parts] }); } }
  // label in the upper part of its cell, number in the lower part
  for (let i = 0; i < box.length - 1; i++) { const a = box[i], b = box[i + 1], word = l => l.words.some(w => /[A-Za-z]{2}/.test(w.text)), money = l => l.words.some((w, n) => billNumber(w.text) !== null && !(l.words[n + 1] && l.words[n + 1].text === '%')); if (word(a) && !money(a) && !word(b) && money(b) && b.y - a.y < 2.6 * Math.max(a.h, b.h)) { const words = [...a.words, ...b.words]; box.splice(i, 2, { ...b, words, text: words.map(w => w.text).join(' '), parts: [...a.parts, ...b.parts] }); } }
  const at = whole.findIndex(l => inBox.has(l)); return { lines: [...whole.slice(0, at), ...box, ...whole.slice(at).filter(l => !inBox.has(l))], notes: again(left, false) };
}
const BILL_NOTE = /\b(ifsc|a\/c|bank|branch|cheque|rtgs|neft|whatsapp|jurisdiction|goods (once|sold|leave)|our risk|premises|will be|shall|if payment|within \w+ days|per day|per annum|certify|warranted|declare|subject to|e\s*&\s*o|terms|responsib\w*|interest)\b/i;

// A discount below the products is shared over them as Discount %, so that GST comes on the lower price, as on the bill.
function shareDiscount(items, less) {
  const goods = items.reduce((s, i) => s + i.amount, 0), r2 = n => Math.round((n + Number.EPSILON) * 100) / 100; if (!(less > 0) || !(goods > less)) return items; let left = r2(less); const big = items.reduce((b, i, n) => (i.amount > items[b].amount ? n : b), 0);
  const cuts = items.map((i, n) => { if (n === big) return 0; const c = r2(i.amount * less / goods); left = r2(left - c); return c; }); cuts[big] = left;
  return items.map((i, n) => ({ ...i, gross: i.amount, amount: r2(i.amount - cuts[n]), disc: Math.round(cuts[n] / i.amount * 1e10) / 1e8 }));
}
const BILL_LESS = /\b(disc(ount)?|rebate|vatav|kasar)\b|^\W*less\b/i, BILL_BATCH = /^\W*(batch|lot|mfg|mfd|exp|expiry|serial|sl|sr|imei)\b\s*(no|date|dt|#)?\W*/i;

function parseBill(pages, ourGstin = '') {
  const split = billBox(pages, billHeader(billLines(pages))), lines = split.lines, problems = []; const near = (a, b, d = 1) => Math.abs(a - b) <= d; const r2 = n => Math.round((n + Number.EPSILON) * 100) / 100;
  const out = { supplier: '', gstin: '', billNo: '', date: '', items: [], gstType: 'intra', total: 0, roundOff: 0, problems };
  if (lines.reduce((n, l) => n + l.words.length, 0) < 8) { problems.push('Almost no text could be read. Try a clearer photo, straight and in good light.'); return out; }

  // Supplier, GSTIN, number and date
  const buyerAt = lines.findIndex(l => /\b(bill(ed)?\s*to|buyer|consignee|ship(ped)?\s*to|customer\s*name|party\s*name|m\/s\.?\s*:)/i.test(l.text));
  const gst = []; lines.forEach((l, n) => { for (let i = 0; i < l.words.length; i++) for (const k of [1, 2]) { const ws = l.words.slice(i, i + k); if (ws.length < k) continue; const g = ws.map(w => w.text).join('').length < 28 && billGstin(ws.map(w => w.text).join('')); if (g && !gst.some(x => x.value === g.value)) gst.push({ ...g, line: n }); } });
  const ours = String(ourGstin).toUpperCase().trim(), theirs = gst.filter(g => !ours || g.value.split('').filter((c, i) => c !== ours[i]).length > 2); // ours, even if one letter was misread
  const seller = theirs.find(g => buyerAt < 0 || g.line < buyerAt) || (ourGstin ? theirs[0] : theirs.length > 1 || buyerAt < 0 ? theirs[0] : null);
  if (seller) { out.gstin = seller.value; if (!seller.sure) problems.push('Check the supplier GSTIN: one character may be wrong.'); }
  const clean = s => s.replace(/^(m\/s\.?|from|sold by|seller|supplier)\s*:?\s*/i, '').replace(/[|:]+/g, ' ').replace(/\s+/g, ' ').replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}).]+$/gu, '').trim();
  const notName = /^\W*(batch|exp(iry)?|mfg|lot)\b\s*(no|date)?\W|invoice|\bqty\b|\bhsn\b|\bbank account\b|original|duplicate|triplicate|recipient|\bcopy\b|gstin|estimate|challan|phone|mobile|e-?mail|www\.|@|\bdate|memo|\bpage\b|\bstate\b|\bpan\b|^\W*\d|^gst\b|^(number|no|date|value|to)\W*$|\bcash\b|\bcredit\b|bill of|e-?\s?way|^\W*bill\b|\b(po|order|vehicle|due|terms|ship|deliver\w*)\b\s*(no|to|date|:|$)|(?=.*[\d,])\b(road|street|nagar|estate|phase|plot|floor|near|opp|door|colony|layout|salai|dist|sector)\b/i;
  const tailOf = /^((pvt|private)\.?\s*)?(ltd|limited|llp|co|company|corp|inc)\.?$/i; // the end of a company name on its own line
  const topParts = lines.slice(0, Math.min(lines.length, buyerAt > 0 ? buyerAt : 12)).filter(l => l.pageAt < 0.45).flatMap(l => l.parts.map(p => ({ x: p[0].x0, text: clean(p.map(w => w.text).join(' ').replace(/^((tax|gst|retail|sales)\s+)*invoice(\s*\([^)]*\))?\s+(?=\S{2})/i, '').replace(/(.{4,}?)\s+(bill|invoice|inv|tax invoice|date|dated|phone|gstin|gst)\b\s*(no|number|num|date|#|:|$).*$/i, '$1')), h: Math.max(...p.map(w => w.y1 - w.y0)), y: l.y, sure: p.reduce((m, w) => m + (w.sure ?? 100), 0) / p.length }))).filter(p => (p.text.replace(/[^\p{L}]/gu, '').length >= 4 || tailOf.test(p.text)) && !notName.test(p.text) && p.sure > 55);
  const tall = Math.max(0, ...topParts.filter(p => !tailOf.test(p.text)).map(p => p.h)); const first = topParts.find(p => p.h >= tall * 0.9 && !tailOf.test(p.text)), more = first && topParts.find(p => p !== first && Math.abs(p.x - first.x) < 6 * first.h && p.y > first.y && p.y - first.y < 1.7 * first.h && (tailOf.test(p.text) || (Math.abs(p.h - first.h) < 0.12 * first.h && p.h > 1.25 * lines[Math.floor(lines.length / 2)].h))); // a long name can take two lines
  const topName = first ? first.text + (more ? ' ' + more.text : '') : '';
  const signed = lines.filter(l => l.pageAt > 0.4).flatMap(l => l.parts.map(p => p.map(w => w.text).join(' '))).map(t => t.match(/^for\s*:?\s+(.{3,60})$/i)).filter(Boolean).map(m => clean(m[1])).find(t => /\p{L}{3}/u.test(t) && !/\b(any|the|your|goods|queries|terms)\b/i.test(t));
  const caps = [...lines, ...split.notes].filter(l => l.pageAt > 0.4 || l.box).map(l => l.text.match(/(?:^|\s)(?:for|For|FOR)\s*:?\s+([A-Z][A-Za-z0-9.&'()-]*(?:\s+[A-Z&][A-Za-z0-9.&'()-]*){1,7})\s*$/)).filter(Boolean).map(m => clean(m[1])).find(t => !/\b(RTGS|NEFT|ANY|THE|YOUR|GOODS|QUERIES|TERMS)\b/i.test(t));
  const sold = lines.flatMap(l => l.parts.map(p => p.map(w => w.text).join(' '))).map(t => t.match(/^(?:sold by|seller|supplier)\s*:?\s+(.{3,60})$/i)).filter(Boolean)[0];
  const bare = t => t.toLowerCase().replace(/[^a-z]/g, ''), bareLines = lines.map(l => bare(l.text)); // the seller's name is often on the bill again: at the bank details, the stamp or the signature
  const again = topParts.map(p => ({ text: p.text, n: bare(p.text).length > 6 ? bareLines.filter(b => b.includes(bare(p.text))).length : 0 })).sort((a, b) => b.n - a.n)[0];
  // the same name, one of them misread or cut off? Then the signature is the better one
  const alike = (a, b) => { a = bare(a); b = bare(b); const n = Math.min(a.length, b.length); if (n < 6) return false; for (let len = n; len >= Math.max(6, n * 0.55); len--) for (let i = 0; i + len <= a.length; i++) if (b.includes(a.slice(i, i + len))) return true; return false; };
  const clear = t => { let s = 0, n = 0; lines.concat(split.notes).filter(l => l.pageAt > 0.4 || l.box).forEach(l => { if (bare(l.text).endsWith(bare(t))) l.words.slice(-t.split(' ').length).forEach(w => { s += w.sure ?? 100; n++; }); }); return n ? s / n : 0; };
  const sign = signed || caps || '', blur = first && (first.sure < 78 || /[=<>~{}\[\]“”"*_\\]/.test(first.text)) && sign && clear(sign) > (first.sure < 78 ? Math.max(80, first.sure + 10) : 80); const twin = sign && topParts.find(p => alike(p.text, sign));
  out.supplier = blur && !sold ? sign : twin && !sold ? (bare(topName).includes(bare(sign)) ? topName : bare(twin.text).includes(bare(sign)) ? twin.text : sign) : sold ? clean(sold[1]) : signed && topName && signed.toLowerCase().replace(/\W/g, '').slice(0, 5) !== topName.toLowerCase().replace(/\W/g, '').slice(0, 5) && tall > lines[Math.floor(lines.length / 2)].h * 1.35 ? topName : signed || (again && again.n > 1 ? again.text : topName);
  const upper = lines.filter(l => l.pageAt < 0.6);
  const asNo = ws => { const t = ws[0].text.replace(/^[#:.\-]+|[,;.]+$/g, ''); return /\d/.test(t) && /^[A-Za-z0-9][A-Za-z0-9/\-_.()]{0,24}$/.test(t) && !billDate(ws.map(w => w.text).join(' ')) && !billGstin(t) ? t : ''; };
  out.billNo = billLabel(upper, /^(tax )?(invoice|inv|bill|memo)\.? ?(no|number|num|#)\.?$/, asNo, /way|ack|lading/i) || billLabel(upper, /^(invoice|bill) ?#?$/, asNo, /way|tax/i) || (upper.map(l => l.text.match(/(?:^|\s)#\s?([A-Za-z0-9][A-Za-z0-9/\-]*\d[A-Za-z0-9/\-]*)/)).filter(Boolean).map(m => m[1])[0] || '');
  out.billNo = out.billNo.replace(/^0(?=[A-Z]{1,4}[-/])/, 'O'); // OS-002511 read as 0S-002511
  if (/[-/]$/.test(out.billNo)) { // the number goes on to the next line
    const n = upper.findIndex(l => l.words.some(w => w.text === out.billNo)), w = n >= 0 && upper[n].words.find(x => x.text === out.billNo), rest = w && upper.slice(n + 1, n + 3).flatMap(l => l.words).find(x => Math.abs(x.x0 - w.x0) < upper[n].h && /^\d[\w/-]*$/.test(x.text)); if (rest) out.billNo += rest.text;
  }
  const asDate = ws => billDate(ws.map(w => w.text).join(' '));
  out.date = billLabel(upper, /^(invoice|inv|bill)\.? ?(date|dt)\.?$/, asDate) || billLabel(upper, /^dated?\.?$/, asDate, /due|ack|order|delivery|way|supply|challan/i) || (upper.map(l => billDate(l.text)).find(Boolean) || '');

  // Products, charges and GST lines
  const head = billHeader(lines); let ended = false, stop = false; const items = [], charges = [], less = [], taxes = {}, totals = []; let round = null;
  const label = /^(add|less|total|grand|net|gross|invoice|bill|amount|amt|payable|value|balance|due|rounded|rounding|round|off|sub|before|after|tax|taxable|inr|rs|incl|of|final|[₹:.()|&\s-])+$/i, noNum = l => l.words.every(w => billNumber(w.text) === null);
  for (let n = head ? head.end + 1 : 0; n < lines.length - 1; n++) { // a total whose label or value goes on to the next line
    const a = lines[n], b = lines[n + 1]; if (/(rs\.?|₹|inr)$/i.test(a.text) && b.y - a.y < 2.5 * a.h) { // the amount went under its Rs. sign
      const under = b.words.filter(w => billNumber(w.text) !== null && w.x1 > a.words[a.words.length - 1].x0 - a.h), rest = b.words.filter(w => !under.includes(w));
      if (under.length === 1 && !(rest.length && label.test(rest.map(w => w.text).join(' ')))) { const join = (l, words) => ({ ...l, words, text: words.map(w => w.text).join(' ') }); lines.splice(n, 2, join(a, [...a.words, ...under]), ...(rest.length ? [join(b, rest)] : [])); continue; }
    }
    if (!/total|amount|value|payable|round/i.test(a.text) || !label.test(a.text) || !noNum(a) || noNum(b) || b.y - a.y > 3 * a.h) continue;
    if (!label.test(b.words.filter(w => billNumber(w.text) === null).map(w => w.text).join(' ') || '.') || b.words.filter(w => billNumber(w.text) !== null).length !== 1) continue;
    const num = b.words.find(w => billNumber(w.text) !== null), words = [...a.words, ...b.words.filter(w => w !== num), num]; lines.splice(n, 2, { ...b, words, text: words.map(w => w.text).join(' '), parts: [...a.parts, ...b.parts] });
  }
  const lastNum = l => { const v = l.words.filter(w => !/%$/.test(w.text)).map(w => billNumber(w.text)).filter(x => x !== null); return v.length ? v[v.length - 1] : null; };
  const inWords = Math.max(0, ...lines.concat(split.notes).map((l, n, every) => /tax|gst/i.test(l.text) || (n && /tax.*words/i.test(every[n - 1].text)) || !/rupees|inr|\brs\b|only|words/i.test(l.text) ? 0 : l.parts.map(p => billWords(p.map(w => w.text).join(' '))).concat(billWords(l.text)).reduce((a, b) => Math.max(a, b), 0)));
  lines.slice(head ? head.end + 1 : 0).forEach((l, n, rest) => {
    if (stop) return; const t = l.text.toLowerCase().replace(/\b(rs\.?|inr)(?=\s|$)|₹/g, ' ').replace(/\s+/g, ' ');
    if (/amount\s*(chargeable)?\s*\(?in words|rupees .*only|declaration|terms (&|and) cond|bank (name|details)/.test(t) || (ended && /taxable/.test(t) && /(central|state|cgst|igst|hsn)/.test(t))) { if (items.length && (ended || totals.length)) stop = true; return; }
    if (BILL_NOTE.test(t) && !(l.box && lastNum(l) !== null && /^\W*(bill|net|grand|total|invoice)/.test(t))) return;
    const grand = /(grand\s*total|net\s*(amount|payable|total)|amount\s*(payable|due)|invoice\s*(total|value|amount)|bill\s*(amount|total)|total\s*(amount|payable|value|due|invoice|bill)|final\s*(amount|total)|^\W*total\b|balance\s*due)/.test(t), notGrand = /(sub\s*-?\s*total|taxable|before|basic\s*(amount|value|total)|gross|total\s*(tax\b|gst|qty|quantity|discount)|tax\s*amount|gst\s*amount)/.test(t);
    const taxHits = [...t.matchAll(/\b(cgst|sgst|utgst|ugst|igst|central tax|state tax|integrated tax)\b/g)];
    if (taxHits.length && !/hsn|gstin/.test(t)) {
      taxHits.forEach((h, n) => {
        const part = t.slice(h.index + h[0].length, taxHits[n + 1] ? taxHits[n + 1].index : undefined).replace(/(\d)\s+%/g, '$1%'); const nums = part.split(/[\s@()]+/).map(x => ({ p: /%$/.test(x), v: billNumber(x.replace(/%.*$/, '')) })).filter(x => x.v !== null);
        const pct = nums.find(x => x.p), amt = nums.filter(x => !x.p).pop(); if (!amt || (!pct && nums.length > 1 && BILL_GST_RATES.concat(9, 2.5, 14, 20).includes(amt.v))) return;
        const type = /igst|integ/.test(h[1]) ? 'igst' : /cgst|central/.test(h[1]) ? 'cgst' : 'sgst', key = type + (pct ? pct.v : '?') ; if (!(key in taxes)) taxes[key] = { type, pct: pct ? pct.v : null, amount: Math.abs(amt.v) };
      }); return;
    }
    if (/\bround|\br\s*\/?\s*[o0]ff\b/.test(t)) { const v = lastNum(l); if (v !== null && Math.abs(v) < 10) round = /(\(-\)|less|(^|\s)-\s*\d|-\s*$)/.test(t) ? -Math.abs(v) : v; return; }
    const under = rest[n + 1], split2 = under && under.y - l.y < 2.6 * l.h && /^\W*disc(ount)?\W*$/i.test(under.text) && /^\W*(less\W*)?(trade|special|cash|quantity|scheme|additional)\b/.test(t); // TRADE above DISCOUNT
    if ((split2 || BILL_LESS.test(t)) && !/\b(within|days|if|terms)\b/.test(t)) { // a discount below the products
      const nums = l.words.filter((w, n) => billNumber(w.text) !== null && !/%$/.test(w.text) && !(l.words[n + 1] && l.words[n + 1].text === '%')); if (nums.length === 1 && items.length) { less.push(Math.abs(billNumber(nums[0].text))); return; }
      if (!nums.length && /^\W*less\W*$/.test(t)) return;
    }
    if (grand || notGrand) { const v = lastNum(l); if (grand && !notGrand && v) totals.push(v); if (items.length) ended = true; return; }
    if (!head) return;
    const amountCol = head.cols.find(c => c.key === 'taxable') || head.cols.find(c => c.key === 'amount'); if (items.length && BILL_BATCH.test(l.text) && amountCol && !l.words.some(w => w.x1 > amountCol.x0 - l.h && billNumber(w.text) !== null)) return; // batch, expiry: not a product
    const above = items[items.length - 1], colDesc = head.cols.find(c => c.key === 'desc'), nextCol = colDesc && head.cols.find(c => c.key !== 'desc' && c.x0 > colDesc.x1);
    const fee = charges[charges.length - 1]; if (fee && noNum(l) && l.words.length < 4 && l.y - fee.y < 2.2 * l.h && Math.abs(l.words[0].x0 - fee.x) < 1.5 * l.h && !/total|amount|tax|gst|round|bank|rupee|for\b/.test(t)) { fee.desc += ' ' + l.text; fee.y = l.y; return; }
    if (!ended && above && l.h < 1.6 * above.h && l.words.length < 4 && l.y - above.y < 2.2 * l.h && Math.abs(l.words[0].x0 - (above.nameAt ?? above.x)) < 1.5 * l.h && /[A-Za-z]/.test(l.text) && (noNum(l) || (nextCol && l.words.every(w => w.x1 < nextCol.x0))) && !BILL_CHARGE.test(t)) { above.desc += ' ' + l.words.map(w => w.text).join(' '); above.y = l.y; return; } // the name runs on to the next line
    const row = billRow(l, head.cols), charge = BILL_CHARGE.test(t);
    if (!row) return;
    if (l.box && !charge) { if (items.length) ended = true; return; }
    if (!ended && !l.box && row.name && row.nums.some(n => !n.pct)) {
      const it = solveRow(row, head.cols); const few = row.nums.filter(n => !n.pct).length;
      if (it && !(charge && few < 2) && (it.amount > 0) && (few >= 2 || !head.cols.some(c => c.key === 'qty'))) {
        if (items.length > 1 && few < 2 && near(it.amount, items.reduce((s, i) => s + i.amount, 0), 0.02)) { ended = true; return; } items.push({ ...it, h: l.h, y: l.y, x: l.words[0].x0, nameAt: row.at }); return; }
    }
    if (charge && lastNum(l) > 0) { const share = items.reduce((s, i) => s + i.amount, 0), pct = row.nums.find(n => n.pct && BILL_GST_RATES.includes(n.v) && !near(share * n.v / 100, lastNum(l), 0.06)); charges.push({ desc: l.text.replace(/[\d.,₹%@:()-]+/g, ' ').replace(/^\W+|[^\w&]+$/g, '').replace(/\b(rs|add)\b/gi, ' ').replace(/\s+/g, ' ').trim(), hsn: '', qty: 1, unit: 'Nos', rate: lastNum(l), amount: lastNum(l), tax: pct ? pct.v : null, sure: true, charge: true, y: l.y, x: (l.words.find(w => /[A-Za-z]{2}/.test(w.text)) || l.words[0]).x0 }); return; }
    const last = items[items.length - 1];
    if (!ended && last && l.h < 1.6 * last.h && !row.nums.length && l.y - last.y < 3.2 * l.h && l.words.length < 10 && !charge) { last.desc += ' ' + row.name; last.y = l.y; }
  });

  // Does it add up as labelled? If not, look for the total and the GST among the numbers under the products, whatever the labels say.
  function billSolve() {
    const sumOf = l => r2(l.reduce((a, x) => a + x.amount, 0)), taxNow = sumOf(Object.values(taxes)), every = sumOf([...items, ...charges]); if (!items.length || totals.some(v => near(v, every + taxNow + (round || 0)) || (!taxNow && near(v, every)))) return;
    const lastItem = Math.max(...items.map(i => i.y)), nums = lines.filter(l => l.y > lastItem && !BILL_NOTE.test(l.text)).flatMap(l => l.words.map((w, n) => (/%$/.test(w.text) || (l.words[n + 1] && l.words[n + 1].text === '%') ? null : { v: Math.abs(billNumber(w.text) || 0), cents: /[.,]\d{2}$/.test(w.text) })).filter(x => x && x.v > 0 && x.v < 1e9));
    const has = (v, d = 0.03) => nums.filter(x => near(x.v, v, d)).length, sure = items.filter(i => i.sure), sets = [[items, charges], [sure, charges], [items, []], [sure, []]].filter(x => x[0].length); let best = null;
    for (const [its, chs] of sets) for (const taxed of chs.length ? [true, false] : [true]) { const goods = sumOf(its), extra = sumOf(chs), base = r2(goods + (taxed ? extra : 0)); for (const rate of BILL_GST_RATES) {
      const half = r2(base * rate / 200), full = r2(base * rate / 100), raw = r2(goods + extra + (rate ? full : 0)), hit = nums.concat(inWords ? [{ v: inWords, cents: true }] : []).filter(x => near(x.v, raw, 1)).sort((a, b) => Math.abs(a.v - raw) - Math.abs(b.v - raw))[0]; if (!hit) continue;
      const halves = rate ? has(half) : 0, one = rate ? has(full) : 0; if (rate && !halves && !one) continue; if (!rate && (has(goods) + (inWords ? 1 : 0) < 2 || taxNow > 0)) continue; const score = Math.min(halves, 2) * 2 + Math.min(one, 1) + (its === items ? 1 : 0) + (chs.length ? 1 : 0) + (near(hit.v, inWords, 0.5) ? 2 : 0); if (!best || score > best.score) best = { score, its, chs, rate, half, full, total: hit.v, intra: halves >= 1 && (halves > 1 || !one) };
    } }
    if (!best) return; items.splice(0, items.length, ...best.its); charges.splice(0, charges.length, ...best.chs); Object.keys(taxes).forEach(k => delete taxes[k]);
    if (best.rate && best.intra) { taxes.c = { type: 'cgst', pct: best.rate / 2, amount: best.half }; taxes.s = { type: 'sgst', pct: best.rate / 2, amount: best.half }; } else if (best.rate) taxes.i = { type: 'igst', pct: best.rate, amount: best.full };
    totals.splice(0, totals.length, best.total); items.forEach(i => { if (best.rate) i.tax = best.rate; });
  }

  // Put the numbers together and see if they add up
  // CGST and SGST are always the same amount: a half that was missed or cut off is taken from the other one
  // A discount line counts only if the bill does not add up without it
  const plus = (its, d) => r2([...its, ...charges].reduce((s, x) => s + x.amount, 0) - d + Object.values(taxes).reduce((s, x) => s + x.amount, 0) + (round || 0)), adds = d => (inWords ? [inWords] : totals).concat(totals).some(v => near(v, plus(items, d))), taxOk = its => { const t = Object.values(taxes).reduce((s, x) => s + x.amount, 0), b = its.reduce((s, x) => s + x.amount, 0) + charges.reduce((s, x) => s + x.amount, 0), g = its.reduce((s, x) => s + x.amount, 0); return !t || BILL_GST_RATES.some(x => near(b * x / 100, t, 0.06) || near(g * x / 100, t, 0.06)) || new Set(items.map(i => i.tax)).size > 1; };
  let cut = 0; const lessAll = r2(less.reduce((a, b) => a + b, 0)); if (less.length && items.length && !adds(0)) { cut = [lessAll, ...less].find(d => adds(d) && taxOk(shareDiscount(items, d))) || 0; if (!cut && !less.some(d => adds(d))) cut = lessAll; if (cut) items.splice(0, items.length, ...shareDiscount(items, cut)); if (!cut) problems.push(`The bill has a discount of ₹${lessAll.toLocaleString('en-IN')} after GST. Check the amounts.`); }
  const known = inWords ? [inWords] : totals, base0 = r2([...items, ...charges].reduce((s, x) => s + x.amount, 0));
  Object.values(taxes).filter(x => x.type === 'cgst' || x.type === 'sgst').forEach(x => {
    const twinKey = (x.type === 'cgst' ? 'sgst' : 'cgst') + (x.pct ?? '?'), twin = taxes[twinKey]; if (twin && near(twin.amount, x.amount, 0.011)) return;
    const rest = r2(Object.values(taxes).filter(y => y !== x && y !== twin).reduce((s, y) => s + y.amount, 0)); if (known.some(v => near(v, base0 + rest + 2 * x.amount))) taxes[twinKey] = { ...x, type: x.type === 'cgst' ? 'sgst' : 'cgst' };
  });
  billSolve();
  const tax = Object.values(taxes).filter(x => x.amount > 0), taxSum = r2(tax.reduce((s, x) => s + x.amount, 0)); const all = [...items, ...charges];
  const igst = tax.some(x => x.type === 'igst' && x.amount > 0), cgst = tax.some(x => x.type === 'cgst' && x.amount > 0);
  out.gstType = igst ? 'inter' : cgst ? 'intra' : /^\d{2}/.test(out.gstin) && /^\d{2}/.test(ourGstin) && out.gstin.slice(0, 2) !== ourGstin.slice(0, 2) ? 'inter' : 'intra';
  const sum = list => r2(list.reduce((s, x) => s + x.amount, 0)); const rateOf = x => x.pct === null ? null : x.type === 'igst' ? x.pct : x.pct * 2; const rates = [...new Set(tax.map(rateOf).filter(x => x !== null))];
  const nearest = v => BILL_GST_RATES.reduce((b, x) => Math.abs(x - v) < Math.abs(b - v) ? x : b, 0);
  const single = rates.length === 1 ? rates[0] : !rates.length && taxSum && sum(all) ? nearest(taxSum / sum(all) * 100) : null;
  let inclusive = false;
  const guess = r2(sum(all) + taxSum);
  if (!totals.some(v => near(v, guess + (round || 0)) || near(v, sum(all)))) totals.slice().forEach(v => { const cut = Number(String(v).slice(1)); if (String(Math.floor(cut)).length >= 3 && near(cut, guess + (round || 0))) { totals.length = 0; totals.push(cut); } }); // the rupee sign read as a digit
  if (inWords && (near(inWords, guess + (round || 0)) || near(inWords, sum(all) + (round || 0)) || totals.some(v => near(v, inWords)) || !totals.length)) { totals.length = 0; totals.push(inWords); }
  const total = totals.slice().reverse().find(v => near(v, guess + (round || 0)) || near(v, sum(all) + (round || 0))) || (totals.length ? Math.max(...totals) : 0);
  if (taxSum && total && near(total, sum(all) + (round || 0)) && !near(total, guess)) inclusive = true;
  all.forEach(i => { if (i.tax === null && !i.charge) { i.tax = single !== null ? single : taxSum ? null : 0; } });
  if (charges.some(c => c.tax === null)) { // are the charges taxed? take the way that matches the GST on the bill
    const base = items.reduce((s, i) => s + i.amount * (i.tax || 0) / 100, 0), open = charges.filter(c => c.tax === null), r = single !== null ? single : Math.max(0, ...items.map(i => i.tax || 0));
    const withTax = base + sum(open) * r / 100; const taxed = taxSum > 0 && Math.abs(withTax - taxSum) < Math.abs(base - taxSum); open.forEach(c => { c.tax = taxed ? r : 0; });
  }
  if (all.some(i => i.tax === null)) { problems.push('Check the GST % of each product: the bill has more than one rate.'); all.forEach(i => { if (i.tax === null) i.tax = rates.length ? Math.max(...rates) : 18; }); }
  if (!taxSum && !all.some(i => i.tax > 0)) { out.gstType = 'none'; }
  out.items = all.map(i => { const whole = i.gross ?? i.amount, amount = inclusive ? whole / (1 + i.tax / 100) : whole; const exact = Math.abs(Math.round(i.rate * 100) - i.rate * 100) < 1e-6 && !inclusive; return { desc: i.desc.slice(0, 120), hsn: i.hsn, qty: i.qty, unit: i.unit ? i.unit[0].toUpperCase() + i.unit.slice(1).toLowerCase() : 'Nos', rate: exact ? i.rate : Math.round(amount / i.qty * 10000) / 10000, tax: i.tax, ...(i.disc ? { disc: i.disc } : {}) }; });
  if (inclusive) problems.push('The prices on this bill include GST. The rates were changed to prices before GST.');
  if (all.some(i => !i.sure)) problems.push('Check quantity and rate of: ' + all.filter(i => !i.sure).map(i => i.desc.slice(0, 30)).join(', ') + '.');
  out.total = total;
  const byRate = {}; let whole = 0; out.items.forEach(i => { const v = r2(i.qty * i.rate * (1 - (i.disc || 0) / 100)); whole += v; byRate[i.tax] = (byRate[i.tax] || 0) + v; }); if (out.gstType !== 'none') Object.entries(byRate).forEach(([r, v]) => { whole += v * r / 100; });
  out.fits = total > 0 && out.items.length > 0 && near(whole, total); out.clear = all.every(i => i.sure); // used to choose between two readings of a photo
  if (!out.fits && inWords && total && !near(inWords, total)) problems.push(`The total in words on the bill reads as ₹${inWords.toLocaleString('en-IN')}, but the total was read as ₹${total.toLocaleString('en-IN')}. Check it.`);
  const supply = lines.some(l => /\bbill of supply\b|composition (taxable|scheme|dealer)/i.test(l.text)); if (supply && !taxSum) out.gstType = 'none';
  // Printed labels are there but there is nothing beside them: the values are written by hand
  const labels = [/description|particulars|goods/i, /\b(qty|quantity|bags|weight|nos)\b/i, /\brate\b/i, /\bamount\b/i, /\btotal\b/i].filter(x => lines.concat(split.notes).some(l => x.test(l.text))).length;
  // Handwriting is sometimes read as a stray number. Such numbers do not add up, no row proves itself, and the reader is not sure of them.
  const inked = lines.flatMap(l => (l.box || items.some(i => i.y === l.y) || /\btotal\b/i.test(l.text) ? l.words : [])).filter(w => w.sure !== undefined && billNumber(w.text) !== null).map(w => w.sure), proven = items.some(i => i.qty !== 1 && i.sure && near(i.qty * i.rate, i.gross ?? i.amount, 0.02 + i.amount * 0.001));
  const scribble = pages.some(g => g.sure !== undefined) && !out.fits && !taxSum && !proven && (!inked.length || inked.reduce((a, b) => a + b, 0) / inked.length < 80 || items.every(i => i.amount < 100 && Number.isInteger(i.amount))); if (scribble && labels >= 3 && !inWords) out.items = [];
  if (!out.items.length && labels >= 3 && !inWords) { out.hand = true; if (total && lines.some(l => /total|amount/i.test(l.text) && l.words.some(w => /\.\d{2}$/.test(w.text) && near(billNumber(w.text) || 0, total, 0.01) && (w.sure ?? 100) >= 80))) out.seen = total; const noAt = upper.find(l => l.words.some(w => w.text === out.billNo)); if (out.billNo.length < 3 || (noAt && (noAt.words.find(w => w.text === out.billNo).sure ?? 100) < 80)) out.billNo = ''; out.total = 0; out.noGst = supply; out.fits = false; problems.length = 0; return out; }
  if (!out.items.length) problems.push('The product rows could not be read. Please add them.');
  if (!out.supplier) problems.push('Supplier name not found.'); if (!out.gstin && !supply) problems.push('Supplier GSTIN not found.'); if (!out.billNo) problems.push('Bill number not found.'); if (!out.date) problems.push('Bill date not found.'); if (!total) problems.push('Bill total not found.');
  return out;
}
