// Voice commands for quotations, PIs, invoices, purchases and leads.
// The browser turns speech into words. Everything after that is the rules below:
// no AI service, no key, no payment. Only saved products can be added.

const V_UNITS = { // name: [other ways to say it], kind, size in the base unit of that kind
  kg: ['kgs kilo kilos kilogram kilograms kilogramme kilogrammes kgm', 'weight', 1000], g: ['gm gms gram grams', 'weight', 1], ton: ['tons tonne tonnes mt', 'weight', 1e6], quintal: ['quintals qtl', 'weight', 1e5],
  l: ['ltr ltrs litre litres liter liters lt', 'volume', 1000], ml: ['millilitre millilitres milliliter milliliters', 'volume', 1],
  m: ['mtr mtrs meter meters metre metres', 'length', 1000], ft: ['feet foot rft', 'length', 304.8], inch: ['inches', 'length', 25.4], cm: ['centimeter centimeters centimetre centimetres', 'length', 10], mm: ['millimeter millimeters millimetre millimetres mms', 'length', 1],
  sqft: ['sft', 'area', 1], sqm: ['', 'area', 10.7639], watt: ['w watts', 'power', 1],
  nos: ['no nos number numbers pc pcs piece pieces unit units each qty quantity', 'count', 1],
  bag: ['bags', 'pack'], box: ['boxes', 'pack'], tin: ['tins', 'pack'], packet: ['packets pack packs pkt pkts', 'pack'], roll: ['rolls', 'pack'], set: ['sets', 'pack'], pair: ['pairs', 'pack'], bundle: ['bundles', 'pack'], bottle: ['bottles btl', 'pack'], can: ['cans', 'pack'], drum: ['drums', 'pack'], sheet: ['sheets', 'pack'], coil: ['coils', 'pack'], ream: ['reams', 'pack'], hour: ['hours hr hrs', 'pack'], day: ['days', 'pack'], month: ['months', 'pack'], job: ['jobs', 'pack']
};
const V_UNIT = {}; Object.entries(V_UNITS).forEach(([k, [more]]) => [k, ...more.split(' ')].forEach(w => { if (w) V_UNIT[w] = k; }));
const V_NUM = { zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20, thirty: 30, forty: 40, fourty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };
const V_BIG = { hundred: 100, thousand: 1000, lakh: 1e5, lac: 1e5 };
const V_GST = [0, 0.1, 0.25, 1, 1.5, 3, 5, 6, 7.5, 12, 18, 28, 40];
const V_FILLER = new Set('ok okay please hey hi now the a an some of in into on it its this that is be should will to for by also automatically me my i want need with at as per add added adding put insert include provide give apply create enter take more product products item items invoice bill pi quotation purchase and then make set change update do just like say so rupees rupee rs worth new one\'s'.split(' '));

// "one hundred and fifty", "two and a half", "1kg", "10%" become plain numbers and words
function voiceWords(text) {
  const s = String(text).toLowerCase().replace(/(\d),(?=\d{2,3}\b)/g, '$1').replace(/₹\s*(\d+(\.\d+)?)/g, '$1 rupees').replace(/%/g, ' percent ').replace(/\bper\s?cent(age)?\b/g, 'percent').replace(/\b(rs|inr)\b\.?/g, ' rupees ')
    .replace(/\bi[\s.]*g[\s.]*s[\s.]*t\b\.?/g, ' igst ').replace(/\b(c[\s.]*g[\s.]*s[\s.]*t|s[\s.]*g[\s.]*s[\s.]*t)\b\.?/g, ' cgst ').replace(/\bg[\s.]*s[\s.]*t\b\.?|\bjst\b/g, ' gst ')
    .replace(/\b1\s*\/\s*2\b/g, '0.5').replace(/\b(dis\s?count|discounts|discounted)\b/g, 'discount').replace(/\bsq(uare)?\.?\s*(feet|foot|ft)\b/g, 'sqft').replace(/\bsq(uare)?\.?\s*(met(er|re)s?|mtr|m)\b/g, 'sqm')
    .replace(/(\d)\s*(?:x|×)\s*(?=\d)/g, '$1x').replace(/(\d)([a-z]+)/g, (m, a, b) => /^x\d?/.test(b) ? m : a + ' ' + b).replace(/([a-z])(\d)/g, (m, a, b) => a === 'x' ? m : a + ' ' + b);
  const raw = s.match(/\d+x\d+|\d+(\.\d+)?|[\p{L}\p{M}']+|[,;]|&/gu) || [], out = [];
  for (let i = 0; i < raw.length; i++) {
    const w = raw[i], next = raw[i + 1];
    if (/^(to|too)$/.test(w) && V_UNIT[next] && (!out.length || /^(add|and|,|put|insert|then)$/.test(out[out.length - 1]))) { out.push('2'); continue; } // "to kg cement" was "two kg cement"
    if (w === 'for' && V_UNIT[next] && (!out.length || /^(add|and|,|put|insert|then)$/.test(out[out.length - 1]))) { out.push('4'); continue; }
    if (w in V_NUM || w in V_BIG || (/^\d/.test(w) && !/x/.test(w) && (next in V_BIG || (next === 'and' && /^(a|half|quarter)$/.test(raw[i + 2]))))) {
      let sum = 0, now = 0, seen = false, last = 0;
      for (; i < raw.length; i++) {
        const x = raw[i], n = x in V_NUM ? V_NUM[x] : /^\d+(\.\d+)?$/.test(x) ? Number(x) : null;
        if (n !== null) { if (seen && !(last >= 20 && last < 100 && n < 10 && n > 0) && last !== 'big') break; now += n; last = n; seen = true; }
        else if (x in V_BIG) { if (x === 'hundred') now = (now || 1) * 100; else { sum += (now || 1) * V_BIG[x]; now = 0; } last = 'big'; seen = true; }
        else if (x === 'and' && last === 'big' && raw[i + 1] in V_NUM) continue;
        else if (x === 'point' && raw[i + 1] in V_NUM) { let d = ''; while (raw[i + 1] in V_NUM && V_NUM[raw[i + 1]] < 10) d += V_NUM[raw[++i]]; now = Number(`${now}.${d || 0}`); i++; break; }
        else break;
      }
      let n = sum + now; const rest = raw.slice(i, i + 3).join(' ');
      const half = rest.match(/^and (a )?(half|quarter)\b/); if (half) { n += half[2] === 'half' ? 0.5 : 0.25; i += half[1] ? 3 : 2; }
      out.push(String(n)); i--; continue;
    }
    if (w === 'half' || w === 'quarter') { if (next === 'a' || next === 'an') raw.splice(i + 1, 1); out.push(w === 'half' ? '0.5' : '0.25'); continue; }
    if (w === 'dozen') { const p = out[out.length - 1]; if (/^\d/.test(p || '')) out[out.length - 1] = String(Number(p) * 12); else out.push('12'); out.push('nos'); continue; }
    out.push(w === '&' ? 'and' : w === ';' ? ',' : w);
  }
  return out;
}

function voiceDistance(a, b) {
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) { const row = [i]; for (let j = 1; j <= b.length; j++) row[j] = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); prev = row; }
  return prev[b.length];
}
const voiceSound = w => w.replace(/^kn/, 'n').replace(/ph/g, 'f').replace(/c(?=[eiy])/g, 's').replace(/ck|q|c/g, 'k').replace(/z/g, 's').replace(/(.)\1+/g, '$1').replace(/(?!^)[aeiouyhw]/g, '');
// 1 is the same word; anything under 0.7 is treated as a different word
function voiceAlike(a, b) {
  const one = w => w.length > 3 ? w.replace(/([^s])s$/, '$1') : w; a = one(a); b = one(b); if (a === b) return 1; if (/\d/.test(a + b)) return 0;
  const near = (x, y) => 1 - voiceDistance(x, y) / Math.max(x.length, y.length); const spell = Math.min(a.length, b.length) > 3 ? near(a, b) : 0, sa = voiceSound(a), sb = voiceSound(b);
  const sound = sa[0] !== sb[0] || Math.min(sa.length, sb.length) < 3 ? 0 : sa === sb ? 0.85 : Math.max(sa.length, sb.length) > 3 && near(sa, sb) >= 0.75 ? 0.7 : 0;
  const score = Math.max(spell >= 0.75 ? spell * 0.95 : 0, sound); return score >= 0.7 ? score : 0;
}

// A phrase such as "2 bag cement 50 kg" becomes words, and numbers with their units.
function voiceParts(list) {
  const words = [], sizes = [], units = [];
  for (let i = 0; i < list.length; i++) {
    const w = list[i];
    if (/^\d+(\.\d+)?$/.test(w)) { const u = V_UNIT[list[i + 1]]; sizes.push({ n: Number(w), unit: u || '' }); if (u) i++; }
    else if (V_UNIT[w]) units.push(V_UNIT[w]); else if (/^[\p{L}\d]/u.test(w)) words.push(w);
  }
  return { words, sizes, units };
}
const unitOf = u => V_UNIT[String(u || 'nos').toLowerCase().replace(/[^a-z]/g, '')] || String(u || '').toLowerCase().trim();

// How much of this product was asked for? Returns { qty } or { no: reason }.
function voiceQty(product, said, name) {
  const mine = unitOf(product.unit), kind = u => (V_UNITS[u] || [])[1], size = u => V_UNITS[u][2], label = product.unit || 'Nos';
  if (!said) return { qty: 1 };
  if (!said.unit || said.unit === mine) return { qty: said.n };
  if (kind(said.unit) === kind(mine) && size(mine)) return { qty: Math.round(said.n * size(said.unit) / size(mine) * 1000) / 1000 };
  if (said.unit === 'nos' && ['pack', 'count'].includes(kind(mine))) return { qty: said.n };
  if (kind(said.unit) === 'pack' && mine === 'nos') return { qty: said.n };
  const pack = name.sizes.find(s => s.unit && kind(s.unit) === kind(said.unit) && size(s.unit)); // 100 kg of a 50 kg bag is 2 bags
  if (pack) { const q = said.n * size(said.unit) / (pack.n * size(pack.unit)); if (q >= 1 && Math.abs(q - Math.round(q)) < 1e-6) return { qty: Math.round(q) }; }
  return { no: `${product.name} is sold per ${label}, not per ${said.unit}. Say the quantity in ${label}, or add a product priced per ${said.unit}.` };
}

// Finds the saved product in a phrase.
function voiceFind(list, products) {
  const pairs = new Set(); products.forEach(p => { const w = voiceWords(p.name); w.forEach((x, i) => { if (/^[a-z]$/.test(x) && /^[a-z]{3,}$/.test(w[i + 1] || '')) pairs.add(x + w[i + 1]); }); }); // "M-Sand" is one word, not metres
  const glue = l => l.reduce((o, w) => { const p = o[o.length - 1]; if (p && pairs.has(p + w)) o[o.length - 1] = p + w; else o.push(w); return o; }, []); list = glue(list);
  const said = voiceParts(list.filter(w => !V_FILLER.has(w) || products.some(p => voiceWords(p.name).includes(w) && w.length > 2)));
  if (!said.words.length && !said.sizes.length) return { none: true };
  const found = products.map(p => {
    const name = voiceParts(glue(voiceWords(p.name)).filter(w => w !== 'and' && w !== ',')), code = voiceWords(p.code || '').join('');
    let hit = 0, exact = 0; const used = new Set(), missed = [];
    said.words.forEach(w => { let best = 0, at = -1; name.words.forEach((x, i) => { const s = used.has(i) ? 0 : voiceAlike(w, x); if (s > best) { best = s; at = i; } }); if (at >= 0) { used.add(at); hit++; exact += best; } else missed.push(w); });
    const a = said.words.join(''), b = name.words.filter(w => !/\d/.test(w)).join(''); if (missed.length && a.length > 4) { const s = 1 - voiceDistance(a, b) / Math.max(a.length, b.length); if (s >= 0.85) { hit = said.words.length; exact = s * hit; missed.length = 0; name.words.forEach((_, i) => used.add(i)); } } // "ply wood" and "plywood"
    if (code.length > 2 && list.filter(w => w !== 'and').join('').includes(code)) { hit = Math.max(1, said.words.length); exact = hit; missed.length = 0; }
    if (!hit) return null;
    // Numbers in the product name (12 mm, 50 kg) are not the quantity
    const mine = unitOf(p.unit), kind = u => (V_UNITS[u] || [])[1]; let rest = said.sizes.slice(), sized = 0, clash = false;
    name.sizes.forEach(s => { const i = rest.findIndex(x => x.n === s.n && (x.unit === s.unit || !x.unit || !s.unit) && !(rest.length === 1 && (!x.unit || (x.unit === mine)))); if (i >= 0) { rest.splice(i, 1); sized++; } });
    rest = rest.filter(x => { const other = x.unit && ['mm', 'inch', 'watt', 'cm'].includes(x.unit) && kind(mine) !== kind(x.unit); if (other) clash = true; return !other; });
    if (clash) return null;
    const amount = rest.length > 1 ? { no: 'More than one quantity was heard. Say one product at a time.' } : voiceQty(p, rest[0], name);
    const unitFit = said.units.includes(mine) || (rest[0] && rest[0].unit === mine) || (rest[0] && !amount.no && rest[0].unit && kind(rest[0].unit) === kind(mine)) ? 0.5 : 0;
    return { product: p, missed, extra: rest.length > 1, ...amount, score: exact - missed.length * 1.2 + sized * 0.5 + unitFit + (amount.no ? -0.4 : 0) + (used.size + sized) / Math.max(1, name.words.length + name.sizes.length + name.units.length) * 0.4 };
  }).filter(Boolean).sort((x, y) => y.score - x.score);
  if (!found.length) return { unknown: said.words.join(' ') || list.join(' ') };
  const top = found[0], same = found.filter(f => top.score - f.score < 0.15);
  if (same.length > 1 || top.missed.length) return { ask: found.filter(f => top.score - f.score < 0.6 && !f.no).slice(0, 5), words: said.words.join(' '), top };
  return top;
}

// Turns one spoken sentence into steps. Nothing is changed here.
function voiceSteps(text, products, inUse) {
  let words = voiceWords(text); const steps = [];
  const joined = words.join(' ').trim();
  if (/^(please )?(undo|undo that|undo last|go back)$/.test(joined)) return [{ do: 'undo' }];
  if (/^(please )?(stop|stop listening|mic off|close mic|that s all|thats all|that's all)$/.test(joined)) return [{ do: 'stop' }];
  if (/^(ok |okay |please |now )*(save|create|submit|generate|make)( it| this| the| an| a)*( tax| proforma)?( invoice| pi| p i| quotation| purchase| bill| performa invoice)?( now| please)?$/.test(joined) && /^(ok |okay |please |now )*(save|submit)|invoice|pi$|p i$|quotation|purchase|bill|create( it| this)|create$/.test(joined)) return [{ do: 'save' }];
  const who = joined.match(/^(?:ok |okay |please |set |change |add |the )*(?:customer|client|party)(?: name)?(?: is| as| to)? (.+)$/) || joined.match(/^(?:this )?(?:invoice |bill |pi |quotation )?(?:is )?for (?:customer|client) (.+)$/);
  if (who && !/\b(gst|discount|percent)\b/.test(who[1])) return [{ do: 'customer', name: who[1].replace(/^name (is )?/, '') }];
  products.filter(p => /\band\b|&/.test(p.name.toLowerCase())).forEach(p => { const n = voiceWords(p.name).join(' '); if (n.includes(' and ')) words = words.join(' ').split(n).join(n.replace(/ and /g, ' ')).split(' '); });
  const parts = [[]]; words.forEach((w, i) => {
    const now = parts[parts.length - 1], verb = /^(add|remove|delete|insert|provide|apply|give)$/.test(w) && now.some(x => !V_FILLER.has(x));
    if (w === 'and' || w === ',' || w === 'then' || w === 'also' || (w === 'plus' && now.length)) parts.push([]); else if (verb) parts.push([w]); else now.push(w);
  });
  let verb = 'add';
  parts.filter(p => p.some(w => !['ok', 'okay', 'please', 'now', 'the', 'a'].includes(w))).forEach(part => {
    let s = ` ${part.join(' ')} `; const cut = re => { const m = s.match(re); if (m) s = s.replace(m[0], ' '); return m; };
    const off = /\b(remove|delete|cancel|no|without|minus|clear)\b/.test(s);
    let disc = null, rupees = false, tax = null, gst = '', rate = null, m;
    if (/ (discount|off|less) /.test(s)) {
      if (off && !/\d/.test(s)) { disc = 0; s = s.replace(/ (discount|off|less) /, ' ').replace(/ (remove|delete|cancel|no|without|clear) /, ' '); }
      else if ((m = cut(/ (\d+(?:\.\d+)?) percent(?: of| the| flat)* (?:discount|off|less) /) || cut(/ (?:discount|less|off)(?: of| is| to| at| by| as)* (\d+(?:\.\d+)?) percent /))) disc = Number(m[1]);
      else if ((m = cut(/ (\d+(?:\.\d+)?) rupees(?: of| the| flat)* (?:discount|off|less) /) || cut(/ (?:discount|less)(?: of| is| to| at| by)* (?:rupees )?(\d+(?:\.\d+)?) rupees /))) rupees = true;
      else if ((m = cut(/ discount(?: of| is| to| at| by| as)* (\d+(?:\.\d+)?) /) || cut(/ (\d+(?:\.\d+)?) discount /))) disc = Number(m[1]);
      else if (/ discount /.test(s)) { steps.push({ no: 'Say how much discount, for example "10 percent discount".' }); return; }
    }
    if (/ (igst|cgst|gst|tax) /.test(s) || / (other|different|same) state /.test(s)) {
      if (/ igst /.test(s) || / (other|different) state /.test(s)) gst = 'inter'; else if (/ cgst /.test(s) || / same state /.test(s)) gst = 'intra'; else gst = 'on';
      if ((m = cut(/ (\d+(?:\.\d+)?) percent(?: of| the)* (?:igst|cgst|gst|tax) /) || cut(/ (?:igst|cgst|gst|tax)(?: of| is| to| at| as| rate)* (\d+(?:\.\d+)?)(?: percent)? /))) tax = Number(m[1]);
      else if (off) { gst = 'none'; s = s.replace(/ (remove|delete|cancel|no|without|minus|clear) /, ' '); }
      s = s.replace(/ (igst|cgst|gst|tax|other|different|same|state) /g, ' ').replace(/ (igst|cgst|gst|tax|other|different|same|state) /g, ' ');
    }
    if ((m = cut(/ (?:at|rate|price|cost|costing)(?: of| is| to| at| as| the| rate| price| rupees)* (\d+(?:\.\d+)?)(?: rupees)?(?: each| per \S+| a \S+)? $/) || cut(/ (\d+(?:\.\d+)?) rupees(?: each| per \S+| only)? /))) rate = Number(m[1]);
    const left = s.trim().split(/\s+/).filter(Boolean), about = left.filter(w => !V_FILLER.has(w) && !/^(remove|delete|cancel|all|every|everything|whole|total|full|last|quantity|qty|rate|price|clear)$/.test(w));
    if (rupees) { steps.push({ no: 'Say the discount in percent, for example "10 percent discount".' }); return; }
    const facts = { ...(disc !== null ? { disc } : {}), ...(tax !== null ? { tax } : {}), ...(gst ? { gst } : {}), ...(rate !== null ? { rate } : {}) }, any = Object.keys(facts).length > 0;
    if (disc > 100) { steps.push({ no: 'Discount cannot be more than 100 percent.' }); return; }
    if (tax !== null && !V_GST.includes(tax)) { steps.push({ no: `${tax} percent is not a GST rate. Rates are 5, 12, 18, 28 and so on.` }); return; }
    const last = / last /.test(s), said = (s.match(/\b(remove|delete|cancel)\b/) && 'remove') || (/\b(change|set|update|make)\b/.test(s) && 'change') || (/\b(add|put|insert|include)\b/.test(s) && 'add') || '';
    if (!about.length) {
      if (any) steps.push({ do: 'facts', to: last ? 'last' : 'all', ...facts });
      else if (said === 'remove' || / clear /.test(s)) steps.push({ do: 'remove', to: last ? 'last' : /\b(all|everything|every)\b/.test(s) ? 'all' : '' });
      return;
    }
    if (said) verb = said;
    const existing = inUse.length && (any || verb !== 'add');
    if (verb === 'remove') { steps.push({ do: 'remove', ...voiceFind(about, inUse), words: about.join(' ') }); return; }
    if (existing && (verb === 'change' || (any && said !== 'add' && !/\d/.test(left.join(' '))))) { // about a product already in the list
      const f = voiceFind(about, inUse), num = voiceParts(about).sizes.length > 0;
      if (f.product) { steps.push({ do: 'edit', ...f, qty: num && !f.no ? f.qty : undefined, no: num ? f.no : undefined, facts }); return; }
      if (verb === 'change') { steps.push({ no: `"${about.join(' ')}" is not in this list yet. Say "add" first.` }); return; }
    }
    // Several products can be said without "and": split at a number when that explains more words
    const adds = list => {
      const whole = voiceFind(list, products); if (whole.product && !whole.extra && !whole.no) return [whole];
      for (let i = 1; i < list.length; i++) if (/^\d/.test(list[i]) && list.slice(0, i).some(w => !V_FILLER.has(w) && !V_UNIT[w] && !/^\d/.test(w))) { const a = voiceFind(list.slice(0, i), products); if (!a.product || a.no) continue; const b = adds(list.slice(i)); if (b.every(x => x.product && !x.no)) return [a, ...b]; }
      return [whole];
    };
    adds(left).forEach(f => steps.push({ do: 'add', ...f, words: about.join(' '), facts })); verb = 'add';
  });
  return steps;
}

// Applies the steps to { items, gstType } and says what happened, in plain words.
function voiceApply(steps, doc, opt) {
  let items = (doc.items || []).map(i => ({ ...i })), gstType = doc.gstType || 'intra'; const log = [], ask = []; let good = 0;
  const ok = text => { log.push({ ok: true, text }); good++; }, bad = text => log.push({ ok: false, text });
  const put = (i, f, name) => { const say = []; if (f.disc !== undefined) { items[i].disc = f.disc; say.push(`${f.disc}% discount`); } if (f.tax !== undefined) { items[i].tax = f.tax; if (gstType === 'none') gstType = opt.gstFor(); say.push(`${f.tax}% GST`); } else if (f.gst && f.gst !== 'none') { if (gstType === 'none') gstType = opt.gstFor(); say.push(`${items[i].tax ?? 18}% GST`); } if (f.rate !== undefined) { items[i].rate = f.rate; say.push(`rate ${fmtMoney(f.rate)}`); } if (f.gst === 'inter' || f.gst === 'intra') gstType = f.gst; if (f.gst === 'none') { items[i].tax = 0; say.push('no GST'); } return say; };
  const add = f => {
    items = validItems(items); const p = f.product, q = f.qty; let i = items.findIndex(x => x.productId === p.id);
    if (i >= 0 && !Object.keys(f.facts || {}).length) { items[i].qty = Math.round((Number(items[i].qty || 0) + q) * 1000) / 1000; ok(`${p.name}: added ${q} more, now ${items[i].qty} ${items[i].unit}`); return; }
    const fresh = opt.toItem(p); items.push({ ...fresh, qty: q }); i = items.length - 1; const more = put(i, f.facts || {});
    ok(`Added ${q} ${fresh.unit} ${p.name}${opt.buying ? '' : ` at ${fmtMoney(items[i].rate)}`}${more.length ? ', ' + more.join(', ') : gstType === 'none' ? '' : `, ${items[i].tax}% GST`}`);
    if (!Number(items[i].rate)) bad(opt.buying ? `Now say the buying price: "${p.name} rate 340".` : `${p.name} has no price. Add it in Products, or say "${p.name} rate 100".`);
  };
  steps.forEach(s => {
    if (s.unknown) return bad(s.do === 'add' ? `"${s.words || s.unknown}" is not in your Products. Add it there first.` : `"${s.words || s.unknown}" is not in this list.`);
    if (s.no) return bad(s.no); if (s.none) return bad('Say the product name too.');
    if (s.ask) { if (s.do === 'add' && s.ask.length) { ask.push({ words: s.words, list: s.ask.map(a => ({ ...a, facts: s.facts })) }); return; } return bad(s.top?.no || `Which "${s.words}"? Say the full product name.`); }
    if (s.do === 'add') return add(s);
    if (s.do === 'edit') { const i = items.findIndex(x => x.productId ? x.productId === s.product.id : x.desc === s.product.name); if (i < 0) return; const say = put(i, s.facts); if (s.qty) { items[i].qty = s.qty; say.unshift(`${s.qty} ${items[i].unit}`); } if (say.length) ok(`${items[i].desc}: ${say.join(', ')}`); else bad('Say what to change, for example "change cement to 5".'); return; }
    if (s.do === 'remove') {
      const real = validItems(items); if (!real.length) return bad('There is no product to remove.');
      if (s.to === 'all') { items = []; return ok('Removed all products'); } if (s.to === 'last') { const x = real.pop(); items = real; return ok(`Removed ${x.desc}`); }
      if (!s.product) return bad('Say which product to remove.'); items = real.filter(x => !(x.productId ? x.productId === s.product.id : x.desc === s.product.name)); return ok(`Removed ${s.product.name}`);
    }
    if (s.do === 'facts') {
      const real = validItems(items); if (s.gst === 'none') { gstType = 'none'; return ok('GST removed from all products'); }
      if (!real.length && (s.disc !== undefined || s.tax !== undefined || s.rate !== undefined)) return bad('Add a product first.'); if (real.length) items = real;
      const on = s.to === 'last' ? items.slice(-1) : items, all = s.to === 'last' ? `on ${on[0].desc}` : on.length === 1 ? `on ${on[0].desc}` : 'on all products';
      if (s.disc !== undefined) { on.forEach(x => { x.disc = s.disc; }); ok(s.disc ? `${s.disc}% discount ${all}` : 'Discount removed'); }
      if (s.rate !== undefined) { if (on.length === 1) { on[0].rate = s.rate; ok(`${on[0].desc}: rate ${fmtMoney(s.rate)}`); } else bad('Say which product, for example "cement rate 400".'); }
      if (s.gst || s.tax !== undefined) {
        if (s.gst === 'inter' || s.gst === 'intra') gstType = s.gst; else if (gstType === 'none') gstType = opt.gstFor();
        if (s.tax !== undefined) on.forEach(x => { x.tax = s.tax; });
        const r = [...new Set(real.map(x => Number(x.tax ?? 18)))]; ok(`GST is on (${gstType === 'inter' ? 'IGST' : 'CGST + SGST'})${r.length ? `: ${r.join('% and ')}%` : ''}`);
      }
    }
  });
  return { items, gstType, log, ask, good, add: (f, d) => voiceApply([{ do: 'add', ...f }], d, opt) };
}

function VoiceBar({ doc, onChange, buying, gstFor, onSave, onCustomer }) {
  const { products, customFields } = useApp();
  const [on, setOn] = useState(false); const [hearing, setHearing] = useState(''); const [last, setLast] = useState(null); const [typed, setTyped] = useState(''); const [error, setError] = useState(''); const [help, setHelp] = useState(false);
  const live = useRef({}); live.current = { doc, products, onChange, onSave, onCustomer, gstFor }; const history = useRef([]); const mic = useRef(null);
  const Speech = window.SpeechRecognition || window.webkitSpeechRecognition;
  const opt = { buying, gstFor: () => (live.current.gstFor ? live.current.gstFor() : 'intra'), toItem: p => { const x = itemFromProduct(p, customFields, blankItem()); return buying ? { ...x, rate: 0, extra: undefined } : x; } };
  const change = r => { const d = live.current.doc; history.current.push({ items: d.items, gstType: d.gstType }); const next = { items: r.items, gstType: r.gstType }; live.current.doc = { ...d, ...next }; live.current.onChange(next); };
  const read = text => { const now = live.current, own = validItems(now.doc.items).map(i => now.products.find(p => p.id === i.productId) || { id: '', name: i.desc, unit: i.unit }); return voiceSteps(text, now.products.filter(p => p.active !== false), own); };
  const run = options => {
    // The browser gives a few guesses of what was said; the one that fits the products best is used.
    const tries = options.map(t => String(t).trim()).filter(Boolean).map((text, i) => { const steps = read(text), r = voiceApply(steps, live.current.doc, opt); const simple = ['undo', 'stop', 'save', 'customer'].includes(steps[0]?.do); return { text, steps, r, simple, score: (simple ? 1 : r.good) - r.log.filter(l => !l.ok).length * 0.6 - r.ask.length * 0.3 - i * 0.05 }; }).sort((a, b) => b.score - a.score);
    const t = tries[0]; if (!t) return; const kind = t.steps[0]?.do, heard = t.text; setError(''); setHearing('');
    if (kind === 'stop') { stop(); return setLast({ heard, log: [{ ok: true, text: 'Mic is off' }], ask: [] }); }
    if (kind === 'undo') { const back = history.current.pop(); if (back) { live.current.doc = { ...live.current.doc, ...back }; live.current.onChange(back); } return setLast({ heard, log: [{ ok: !!back, text: back ? 'Last change undone' : 'There is nothing to undo' }], ask: [] }); }
    if (kind === 'customer') { const said = live.current.onCustomer ? live.current.onCustomer(t.steps[0].name) : ''; return setLast({ heard, log: [said ? { ok: true, text: said } : { ok: false, text: 'The customer cannot be set here.' }], ask: [] }); }
    if (kind === 'save') { if (!live.current.onSave) return setLast({ heard, log: [{ ok: false, text: 'Saving is automatic here.' }], ask: [] }); stop(); setLast({ heard, log: [], ask: [] }); return live.current.onSave(); }
    if (t.r.good) change(t.r);
    setLast({ heard, log: t.r.log.length || t.r.ask.length ? t.r.log : [{ ok: false, text: 'I did not understand. Try "add 2 bag cement".' }], ask: t.r.ask });
  };
  const choose = f => { const r = voiceApply([{ do: 'add', ...f, missed: [] }], live.current.doc, opt); if (r.good) change(r); setLast(prev => ({ ...prev, log: [...prev.log, ...r.log], ask: prev.ask.filter(a => !a.list.includes(f)) })); };
  const stop = () => { const m = mic.current; mic.current = null; if (m) { clearTimeout(m.wait); m.rec.onend = null; m.rec.onresult = null; m.rec.onerror = null; try { m.rec.abort(); } catch (e) { /* already stopped */ } } setOn(false); setHearing(''); };
  const start = () => {
    setError(''); if (!Speech) return setError('Voice works in Chrome, Edge and Safari. In this browser, type the command below.');
    const rec = new Speech(), me = { rec, quiet: 0 }; mic.current = me; rec.lang = 'en-IN'; rec.interimResults = true; rec.maxAlternatives = 5; rec.continuous = false;
    rec.onresult = e => { if (mic.current !== me) return; me.quiet = 0; let now = ''; for (let i = e.resultIndex; i < e.results.length; i++) { const r = e.results[i]; if (r.isFinal) { if (me.done === i && me.turn === me.count) continue; me.done = i; me.turn = me.count; run(Array.from(r, x => x.transcript)); } else now += r[0].transcript; } setHearing(now); };
    rec.onerror = e => { if (e.error === 'no-speech' || e.error === 'aborted') return; const why = { 'not-allowed': 'The mic is blocked. Click the lock icon near the web address, allow the microphone, and try again.', 'service-not-allowed': 'Voice is blocked in this browser. Try Chrome, or type the command below.', 'audio-capture': 'No microphone was found.', network: 'Voice needs internet, and the connection failed. Try again, or type the command below.' }[e.error]; stop(); setError(why || 'The mic stopped. Please try again.'); };
    rec.onend = () => { if (mic.current !== me) return; me.quiet++; me.count = (me.count || 0) + 1; if (me.quiet > 4) { stop(); return; } me.wait = setTimeout(() => { if (mic.current === me) try { rec.start(); } catch (e) { stop(); } }, 250); }; // keeps listening after each sentence
    try { rec.start(); setOn(true); } catch (e) { stop(); setError('The mic could not start. Please try again.'); }
  };
  useEffect(() => stop, []);
  const Say = buying ? ['Add 10 bag cement', 'Cement rate 340', '10 percent discount', 'Remove cement', 'Undo'] : ['Add 1 kg cement', 'Add 5 bag cement and 2 steel rod', 'Add GST', '10 percent discount', '5 percent discount on cement', 'Change cement to 3', 'Remove cement', 'Undo'];
  return <div data-voice className="border border-brand-200 bg-gray-50 rounded-xl p-3 mb-3">
    <div className="flex items-center gap-3">
      <button type="button" data-mic onClick={() => on ? stop() : start()} aria-pressed={on} aria-label={on ? 'Stop the mic' : 'Speak your items'} className={'w-11 h-11 rounded-full text-white shrink-0 ' + (on ? 'bg-red-500 voice-on' : 'bg-brand-500 hover:bg-brand-600')}><i className={'fa-solid ' + (on ? 'fa-stop' : 'fa-microphone')}></i></button>
      <div className="flex-1 min-w-0"><div className="text-sm font-semibold text-gray-800">{on ? 'Listening... speak now' : 'Speak your items'}</div><div role="status" className="text-xs text-gray-600 truncate">{hearing || (on ? 'Click the red button to stop' : 'Say "add 2 bag cement", "add GST" or "10 percent discount"')}</div></div>
      <button type="button" onClick={() => setHelp(!help)} className="text-xs text-brand-500 font-medium shrink-0">{help ? 'Hide' : 'What can I say?'}</button>
    </div>
    {help && <div className="text-xs text-gray-700 mt-3 flex flex-wrap gap-1.5">{[...Say, ...(onCustomer ? ['Customer name Ravi Kumar'] : []), ...(onSave ? ['Save'] : [])].map(x => <span key={x} className="bg-white border border-gray-200 rounded-lg px-2 py-1">{x}</span>)}</div>}
    {error && <p role="alert" className="text-sm text-red-600 mt-2">{error}</p>}
    {last && <div data-voice-result aria-live="polite" className="mt-3 text-sm space-y-1">
      <p className="text-gray-600">Heard: "{last.heard}"</p>
      {last.log.map((l, i) => <p key={i} className={l.ok ? 'text-green-700' : 'text-red-600'}><i className={'fa-solid mr-2 ' + (l.ok ? 'fa-check' : 'fa-circle-exclamation')}></i>{l.text}</p>)}
      {last.ask.map((a, i) => <div key={i}><p className="text-gray-800 mb-1">Which one did you mean{a.words ? ` by "${a.words}"` : ''}?</p><div className="flex flex-wrap gap-1.5">{a.list.map(f => <button type="button" key={f.product.id} onClick={() => choose(f)} className="bg-white border border-gray-200 rounded-lg px-3 py-2 text-xs font-medium text-gray-800">{f.qty} {f.product.unit} {f.product.name}</button>)}</div></div>)}
    </div>}
    {(help || error) && <form onSubmit={e => { e.preventDefault(); if (typed.trim()) run([typed]); setTyped(''); }} className="flex gap-2 mt-3"><input value={typed} onChange={e => setTyped(e.target.value)} aria-label="Type a command" placeholder="Or type the command here" className={CELL} /><button className="bg-brand-500 text-white px-3 rounded-lg text-xs font-medium">Do it</button></form>}
  </div>;
}
