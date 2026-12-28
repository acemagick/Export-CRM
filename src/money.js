// Amounts, discount and GST. Used by the screens and by the Tally link on the server, so both always agree.

const round2 = n => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const fmtMoney = n => (Number(n) < 0 ? '-₹' : '₹') + Math.abs(Number(n || 0)).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

// Older documents have one tax % for the whole document; newer ones have it per item.
// `??` matters here: 0% must stay 0%, not turn into 18%.
const itemTax = (item, doc) => Number(item.tax ?? doc.tax ?? 18);
// Discount is in percent, for each product, and is taken off before GST.
const itemDisc = item => Math.min(100, Math.max(0, Number(item.disc) || 0));
const itemFull = item => round2(Number(item.qty || 0) * Number(item.rate || 0));
const itemAmount = item => round2(Number(item.qty || 0) * Number(item.rate || 0) * (1 - itemDisc(item) / 100));

function calcDoc(doc) {
  const type = doc.gstType || 'intra';
  const byRate = {};
  let subtotal = 0;
  (doc.items || []).forEach(item => {
    const amount = itemAmount(item);
    subtotal += amount;
    const rate = type === 'none' ? 0 : itemTax(item, doc);
    if (rate > 0) byRate[rate] = (byRate[rate] || 0) + amount;
  });
  const taxLines = [];
  Object.keys(byRate).map(Number).sort((a, b) => a - b).forEach(rate => {
    if (type === 'inter') taxLines.push({ label: `IGST ${rate}%`, amount: round2(byRate[rate] * rate / 100) });
    else {
      const half = round2(byRate[rate] * rate / 200);
      taxLines.push({ label: `CGST ${rate / 2}%`, amount: half }, { label: `SGST ${rate / 2}%`, amount: half });
    }
  });
  subtotal = round2(subtotal);
  const taxTotal = round2(taxLines.reduce((s, t) => s + t.amount, 0));
  // roundMode 'up' / 'down' / 'near' follows the total when products change; without it roundOff is a fixed amount, as printed on a bill
  const exact = round2(subtotal + taxTotal), whole = { up: Math.ceil(exact - 1e-6), down: Math.floor(exact + 1e-6), near: Math.round(exact) }[doc.roundMode];
  const roundOff = whole === undefined ? round2(Number(doc.roundOff) || 0) : round2(whole - exact);
  const full = round2((doc.items || []).reduce((s, i) => s + itemFull(i), 0));
  return { full, discount: round2(full - subtotal), subtotal, taxLines, taxTotal, roundOff, total: round2(subtotal + taxTotal + roundOff) };
}

const validItems = items => (items || []).filter(i => (i.desc || '').trim());
