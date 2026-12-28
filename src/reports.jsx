// Reports on the dashboard: product-wise sale, overall sale, purchase and expense, by day or by month.
// Sale = every invoice that is not cancelled. Quotations and PIs are not sales.
// Purchase and expense = every record that is not in a "failed" stage, on its bill date.

const REPORTS = [['product', 'Product-wise sale'], ['sale', 'Overall sale'], ['purchase', 'Overall purchase'], ['expense', 'Overall expense']];
const REPORT_DATES = [['today', 'Today'], ['yesterday', 'Yesterday'], ['7days', 'Last 7 days'], ['30days', 'Last 30 days'], ['month', 'This month'], ['last_month', 'Last month'], ['fy', 'This financial year'], ['last_fy', 'Last financial year'], ['all', 'All dates'], ['custom', 'Choose dates']];
const monthName = m => new Date(m + '-01T00:00:00').toLocaleDateString('en-IN', { month: 'short', year: 'numeric' });
const dayName = d => new Date(d + 'T00:00:00').toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
const dayAfter = (iso, n) => { const d = new Date(iso + 'T00:00:00'); d.setDate(d.getDate() + n); return isoDate(d.getTime()); };

// First and last day of a choice, as yyyy-mm-dd. Empty means open.
function reportRange(preset, from, to, today = isoDate(Date.now())) {
  const y = +today.slice(0, 4), m = +today.slice(5, 7), first = (yy, mm) => isoDate(new Date(yy, mm - 1, 1).getTime()), fy = m >= 4 ? y : y - 1; // April to March
  return { today: [today, today], yesterday: [dayAfter(today, -1), dayAfter(today, -1)], '7days': [dayAfter(today, -6), today], '30days': [dayAfter(today, -29), today], month: [first(y, m), dayAfter(first(y, m + 1), -1)], last_month: [first(y, m - 1), dayAfter(first(y, m), -1)], fy: [`${fy}-04-01`, `${fy + 1}-03-31`], last_fy: [`${fy - 1}-04-01`, `${fy}-03-31`], all: ['', ''], custom: [from || '', to || ''] }[preset];
}

// One line per product of an invoice. The few paise lost by rounding go to the largest line,
// so that the products always add up to the invoice total.
function saleLines(doc) {
  const items = validItems(doc.items), c = calcDoc({ ...doc, items }), none = doc.gstType === 'none';
  const lines = items.map(i => { const net = itemAmount(i); return { item: i, net, gst: none ? 0 : round2(net * itemTax(i, doc) / 100) }; });
  const gap = round2(c.taxTotal - lines.reduce((s, l) => s + l.gst, 0));
  if (gap) { const big = lines.filter(l => l.gst > 0).sort((a, b) => b.net - a.net)[0]; if (big) big.gst = round2(big.gst + gap); }
  if (c.roundOff && lines.length) { const big = lines.slice().sort((a, b) => b.net - a.net)[0]; big.net = round2(big.net + c.roundOff); }
  return lines;
}

// All records as flat rows: { date, name, qty, unit, net, gst, total, who, state }
function reportRows(kind, { invoices, entityItems, entities, customFields, products }) {
  if (kind === 'sale' || kind === 'product') return invoices.filter(d => d.status !== 'cancelled').flatMap(d => {
    const base = { id: d.id, date: isoDate(d.createdAt), who: d.customerCompany || d.customerName || 'No name', state: d.status === 'paid' ? 'Paid' : 'Unpaid' };
    if (kind === 'sale') { const c = calcDoc(d); return [{ ...base, net: round2(c.total - c.taxTotal), gst: c.taxTotal, total: c.total }]; }
    return saleLines(d).map(l => { const p = l.item.productId && products.find(x => x.id === l.item.productId); const name = p ? p.name : l.item.desc.trim(); return { ...base, key: p ? p.id : name.toLowerCase(), name, qty: Number(l.item.qty) || 0, unit: l.item.unit || '', net: l.net, gst: l.gst, total: round2(l.net + l.gst) }; });
  });
  const id = kind === 'purchase' ? 'purchases' : 'expenses', entity = entities.find(e => e.id === id); if (!entity) return [];
  const stages = stagesOf(entity), field = (fid, name) => { const own = customFields.filter(f => f.entity === id); return own.find(f => f.id === fid) || own.find(f => sameText(f.name, name)); };
  const dateField = kind === 'purchase' ? field('f_purchases_3', 'Bill date') : field('f_expenses_6', 'Bill date'), whoField = kind === 'purchase' ? field('f_purchases_0', 'Supplier') : field('f_expenses_4', 'Category');
  return itemsOf(entityItems, id).filter(r => stages.find(s => s.id === r.stage)?.type !== 'failed').map(r => {
    const bill = dateField && (r.custom || {})[dateField.id], items = validItems(r.items), gst = items.length ? calcDoc({ ...r, items }).taxTotal : 0, total = itemValue(r);
    return { id: r.id, date: /^\d{4}-\d{2}-\d{2}$/.test(bill || '') ? bill : isoDate(r.createdAt), who: String((whoField && (r.custom || {})[whoField.id]) || '').trim() || (kind === 'purchase' ? 'No supplier' : 'No category'), state: stages.find(s => s.id === r.stage)?.label || '', gst, net: round2(total - gst), total, plain: !items.length };
  });
}

const reportSum = rows => ({ count: new Set(rows.map(r => r.id)).size, qty: Math.round(rows.reduce((s, r) => s + (r.qty || 0), 0) * 1000) / 1000, net: round2(rows.reduce((s, r) => s + r.net, 0)), gst: round2(rows.reduce((s, r) => s + r.gst, 0)), total: round2(rows.reduce((s, r) => s + r.total, 0)) });
function reportGroup(rows, keyOf) { const map = new Map(); rows.forEach(r => { const k = keyOf(r); if (!map.has(k)) map.set(k, []); map.get(k).push(r); }); return [...map].map(([key, list]) => ({ key, first: list[0], ...reportSum(list) })); }

// Clean numbers for the side of a chart
function chartTicks(max) { if (!(max > 0)) return [0, 1]; const raw = max / 3, p = 10 ** Math.floor(Math.log10(raw)), step = [1, 2, 2.5, 5, 10].map(x => x * p).find(x => x >= raw); return Array.from({ length: Math.ceil(max / step) + 1 }, (_, i) => i * step); }
const shortMoney = n => n >= 1e7 ? `₹${+(n / 1e7).toFixed(2)} Cr` : n >= 1e5 ? `₹${+(n / 1e5).toFixed(2)} L` : n >= 1e4 ? `₹${+(n / 1e3).toFixed(1)}K` : `₹${Number(n.toFixed(2)).toLocaleString('en-IN')}`;

function TimeChart({ points, title }) {
  const [at, setAt] = useState(null); const max = Math.max(0, ...points.map(p => p.total)), ticks = chartTicks(max), top = ticks[ticks.length - 1], every = Math.ceil(points.length / 8), hot = at !== null && points[at];
  return <figure data-chart="time" className="mb-5"><figcaption className="text-xs text-gray-500 mb-3">{title}</figcaption>
    <div className="flex"><div className="relative shrink-0 w-16 text-[11px] text-gray-500" style={{ height: 180 }}>{ticks.map(t => <span key={t} className="absolute right-2 whitespace-nowrap" style={{ bottom: `calc(${t / top * 100}% - 8px)` }}>{shortMoney(t)}</span>)}</div>
      <div className="flex-1 min-w-0 overflow-x-auto"><div style={{ minWidth: points.length * 5 }}>
        <div className="relative" style={{ height: 180 }} onMouseLeave={() => setAt(null)}>
          {ticks.map(t => <div key={t} className="absolute left-0 right-0 border-t border-gray-100" style={{ bottom: `${t / top * 100}%` }}></div>)}
          <div className="absolute inset-0 flex">{points.map((p, i) => <div key={p.key} role="img" aria-label={`${p.label}: ${fmtMoney(p.total)}`} onMouseEnter={() => setAt(i)} onClick={() => setAt(i)} className="flex-1 h-full flex items-end justify-center" style={{ padding: '0 1px', minWidth: 0 }}><div className="report-bar w-full" style={{ maxWidth: 24, height: `${p.total / top * 100}%`, minHeight: p.total > 0 ? 2 : 0, opacity: hot && at !== i ? 0.55 : 1 }}></div></div>)}</div>
          {hot && <div role="status" className="absolute z-10 bg-white border border-gray-200 rounded-lg shadow-lg px-3 py-2 text-xs pointer-events-none whitespace-nowrap" style={{ top: 0, left: `${(at + 0.5) / points.length * 100}%`, transform: `translateX(${at < points.length / 3 ? 8 : at > points.length * 2 / 3 ? -108 : -50}${at < points.length / 3 ? 'px' : '%'})` }}><div className="text-gray-500">{hot.label}</div><div className="font-semibold text-gray-800">{fmtMoney(hot.total)}</div></div>}
        </div>
        <div className="flex border-t border-gray-200 pt-1.5 text-[11px] text-gray-500">{points.map((p, i) => <div key={p.key} className="flex-1 min-w-0 relative" style={{ height: 16 }}>{i % every === 0 && <span className="absolute whitespace-nowrap" style={points.length > 12 ? { left: 0 } : { left: '50%', transform: 'translateX(-50%)' }}>{p.short}</span>}</div>)}</div>
      </div></div></div></figure>;
}
function ProductChart({ list }) {
  const top = list.slice(0, 10), max = Math.max(1, ...top.map(p => p.total));
  return <figure data-chart="product" className="mb-5"><figcaption className="text-xs text-gray-500 mb-3">{list.length > 10 ? `Top 10 of ${list.length} products` : 'Products'} by sale, with GST</figcaption>
    <div className="space-y-2">{top.map(p => <div key={p.key} title={`${p.first.name}: ${p.qty} ${p.first.unit}, ${fmtMoney(p.total)}`} className="flex items-center gap-3 text-xs"><span className="w-28 md:w-44 shrink-0 truncate text-gray-700">{p.first.name}</span><div className="flex-1 min-w-0 flex items-center gap-2"><div className="report-bar report-bar-side" style={{ height: 16, width: `${p.total / max * 78}%`, minWidth: 2 }}></div><span className="text-gray-800 font-medium whitespace-nowrap">{shortMoney(p.total)}</span></div></div>)}</div></figure>;
}

function ReportsCard() {
  const app = useApp(); const { leads, invoices, setInvoices, entityItems, setEntityItems, entities, customFields, products, currentUser, roles, toast } = app;
  const [kind, setKind] = useState('product'), [by, setBy] = useState('day'), [preset, setPreset] = useState('month'), [from, setFrom] = useState(''), [to, setTo] = useState(''), [filter, setFilter] = useState({}), [full, setFull] = useState(false);
  // People see here only what they can open elsewhere in the CRM.
  const all = useMemo(() => reportRows(kind, { entities, customFields, products, invoices: invoices.filter(d => canSeeDoc(d, leads, currentUser, roles)), entityItems: entityItems.filter(r => canUserAccessLead(r, currentUser, roles, 'view')) }), [kind, invoices, entityItems, entities, customFields, products, leads, currentUser, roles]);
  const [first, last] = reportRange(preset, from, to), wrong = first && last && first > last;
  const rows = useMemo(() => all.filter(r => (!first || r.date >= first) && (!last || r.date <= last) && (!filter.who || r.who === filter.who) && (!filter.state || r.state === filter.state) && (!filter.product || r.key === filter.product)), [all, first, last, filter]);
  const sale = kind === 'sale' || kind === 'product', total = reportSum(rows), step = by === 'month' ? 7 : 10, name = k => by === 'month' ? monthName(k) : dayName(k);
  const periods = reportGroup(rows, r => r.date.slice(0, step)).sort((a, b) => a.key < b.key ? -1 : 1);
  const unitKey = r => `${r.key}|${r.unit.toLowerCase()}`, byProduct = kind === 'product' ? reportGroup(rows, unitKey).sort((a, b) => b.total - a.total) : [];
  const table = kind !== 'product' ? periods : by === 'total' ? byProduct : reportGroup(rows, r => `${r.date.slice(0, step)}|${unitKey(r)}`).sort((a, b) => a.key.slice(0, step) < b.key.slice(0, step) ? -1 : a.key.slice(0, step) > b.key.slice(0, step) ? 1 : b.total - a.total);
  // The chart also shows the empty days or months in between
  const points = useMemo(() => {
    if (!periods.length) return []; const a = preset === 'all' || !first ? periods[0].key : first.slice(0, step), today = isoDate(Date.now()).slice(0, step), end = [periods[periods.length - 1].key, last && last.slice(0, step) < today ? last.slice(0, step) : today].sort().pop(), z = last && end > last.slice(0, step) ? last.slice(0, step) : end, map = Object.fromEntries(periods.map(p => [p.key, p.total])), out = [];
    for (let k = a, n = 0; k <= z && n < 800; n++) { out.push({ key: k, total: map[k] || 0, label: name(k), short: by === 'month' ? monthName(k).replace(/ \d\d(\d\d)$/, " '$1") : dayName(k).slice(0, 6) }); k = by === 'month' ? isoDate(new Date(+k.slice(0, 4), +k.slice(5, 7), 1).getTime()).slice(0, 7) : dayAfter(k, 1); }
    return out;
  }, [rows, by, first, last, preset]);
  const options = key => [...new Set(all.map(r => r[key]))].filter(Boolean).sort((a, b) => a.localeCompare(b));
  const goods = useMemo(() => kind === 'product' ? [...new Map(all.map(r => [r.key, r.name]))].sort((a, b) => a[1].localeCompare(b[1])) : [], [all, kind]);
  const pickBy = v => { setBy(v); setFull(false); if (v === 'month' && !['fy', 'last_fy', 'all', 'custom'].includes(preset)) setPreset('fy'); if (v === 'day' && ['fy', 'last_fy', 'all'].includes(preset)) setPreset('month'); };
  const pickKind = v => { setKind(v); setFilter({}); setFull(false); if (v !== 'product' && by === 'total') setBy('day'); };
  const count = { product: 'Invoices', sale: 'Invoices', purchase: 'Bills', expense: 'Expenses' }[kind], plain = kind === 'purchase' ? rows.filter(r => r.plain).length : 0;
  const cols = [...(by === 'total' ? [] : [[by === 'month' ? 'Month' : 'Date', r => name(r.key.slice(0, step)), 'left']]), ...(kind === 'product' ? [['Product', r => r.first.name, 'left'], ['Quantity', r => `${r.qty.toLocaleString('en-IN')} ${r.first.unit}`, 'right', r => r.qty], ['Unit', null, 'left', r => r.first.unit]] : [[count, r => r.count, 'right', r => r.count]]),
    ...(kind === 'expense' ? [] : [['Before GST', r => fmtMoney(r.net), 'right', r => r.net], ['GST', r => fmtMoney(r.gst), 'right', r => r.gst]]), [kind === 'expense' ? 'Amount' : 'Total', r => fmtMoney(r.total), 'right', r => r.total]], seen = cols.filter(c => c[1]);
  const title = REPORTS.find(r => r[0] === kind)[1], when = preset === 'custom' || preset === 'all' ? (first || last ? `${first ? dayName(first) : 'Start'} to ${last ? dayName(last) : 'today'}` : 'All dates') : first === last ? dayName(first) : `${dayName(first)} to ${dayName(last)}`;
  const chosen = [filter.product && goods.find(g => g[0] === filter.product)?.[1], filter.who, filter.state].filter(Boolean);
  const download = () => {
    const wb = XLSX.utils.book_new(), sheet = (list, cs) => XLSX.utils.aoa_to_sheet([[title], [when + (chosen.length ? ` | ${chosen.join(', ')}` : '')], [], cs.map(c => c[0]), ...list.map(r => cs.map(c => c[3] ? c[3](r) : c[1](r))), cs.map((c, i) => i === 0 ? 'Total' : { 'Before GST': total.net, GST: total.gst, Total: total.total, Amount: total.total, [count]: total.count }[c[0]] ?? '')]);
    XLSX.utils.book_append_sheet(wb, sheet(table, cols), by === 'month' ? 'Month wise' : by === 'day' ? 'Day wise' : 'Products'); if (kind === 'product' && by !== 'total') XLSX.utils.book_append_sheet(wb, sheet(byProduct, cols.slice(1)), 'Product totals');
    XLSX.writeFile(wb, `${title} ${isoDate(Date.now())}.xlsx`); toast('Report downloaded');
  };
  const Pick = (label, key, list) => list.length > 0 && <select aria-label={label} value={filter[key] || ''} onChange={e => { setFilter({ ...filter, [key]: e.target.value }); setFull(false); }} className="border border-gray-200 rounded-lg px-3 py-1.5 text-sm bg-white max-w-[190px]"><option value="">{label}</option>{list.map(o => Array.isArray(o) ? <option key={o[0]} value={o[0]}>{o[1]}</option> : <option key={o} value={o}>{o}</option>)}</select>;
  const Tile = (label, value) => <div className="border border-gray-100 rounded-xl px-4 py-3"><div className="text-xs text-gray-500">{label}</div><div className="text-lg font-bold text-gray-800">{value}</div></div>;
  const show = full ? table : table.slice(0, 100);
  return <section data-reports className="bg-white rounded-2xl border border-gray-100 shadow-sm p-4 md:p-6 mb-6">
    <div className="flex flex-wrap items-center justify-between gap-3 mb-4"><h3 className="text-lg font-bold text-gray-800">Reports</h3><button onClick={download} disabled={!rows.length} className="border border-gray-200 bg-white text-gray-700 px-3 py-2 rounded-lg text-xs font-medium disabled:opacity-50"><i className="fa-solid fa-file-excel mr-2"></i>Download Excel</button></div>
    <div className="flex flex-wrap gap-2 mb-4">{REPORTS.map(([v, l]) => <button key={v} data-report={v} aria-pressed={kind === v} onClick={() => pickKind(v)} className={'px-3 py-2 rounded-lg text-xs font-medium ' + (kind === v ? 'bg-brand-500 text-white' : 'bg-gray-100 text-gray-600')}>{l}</button>)}</div>
    <div className="flex flex-wrap items-center gap-2 mb-5">
      <div className="flex gap-1 bg-gray-100 rounded-lg p-1">{[['day', 'Day wise'], ['month', 'Month wise'], ...(kind === 'product' ? [['total', 'Total']] : [])].map(([v, l]) => <button key={v} data-by={v} aria-pressed={by === v} onClick={() => pickBy(v)} className={'px-3 py-1.5 rounded-md text-xs font-medium ' + (by === v ? 'bg-white shadow text-gray-800' : 'text-gray-500')}>{l}</button>)}</div>
      <select aria-label="Report dates" value={preset} onChange={e => { setPreset(e.target.value); setFull(false); }} className="border border-gray-200 rounded-lg px-3 py-1.5 text-sm bg-white">{REPORT_DATES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
      {preset === 'custom' && <div className="flex items-center gap-2"><input type="date" aria-label="From" value={from} onChange={e => setFrom(e.target.value)} className="border border-gray-200 rounded-lg px-2 py-1.5 text-sm" /><span className="text-xs text-gray-500">to</span><input type="date" aria-label="To" value={to} onChange={e => setTo(e.target.value)} className="border border-gray-200 rounded-lg px-2 py-1.5 text-sm" /></div>}
      {kind === 'product' && Pick('All products', 'product', goods)}{Pick({ product: 'All customers', sale: 'All customers', purchase: 'All suppliers', expense: 'All categories' }[kind], 'who', options('who'))}{Pick(sale ? 'Paid and unpaid' : 'All stages', 'state', options('state'))}
      {chosen.length > 0 && <button onClick={() => setFilter({})} className="text-xs text-brand-500 font-medium px-2 py-1.5">Clear filters</button>}
    </div>
    {wrong ? <p role="alert" className="text-sm text-red-600 py-8 text-center">The first date is after the last date. Please change it.</p> : !rows.length ? <div className="text-center py-10"><p className="text-sm text-gray-500">{all.length ? `Nothing found for ${when}${chosen.length ? ' with these filters' : ''}. Try other dates.` : sale ? 'No invoice yet. Sales appear here when you create invoices.' : `No ${kind} yet.`}</p>
      {DEMO_MODE && !invoices.length && <button onClick={() => { const s = sampleReportData(products, invoices, entityItems, currentUser); setInvoices(p => [...p, ...s.invoices]); setEntityItems(p => [...p, ...s.items]); toast('Sample data added'); }} className="mt-4 bg-brand-500 text-white px-4 py-2 rounded-lg text-xs font-medium">Fill the demo with sample data</button>}</div> : <>
      <div data-report-total className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-6">{Tile({ product: 'Sale with GST', sale: 'Sale with GST', purchase: 'Purchase with GST', expense: 'Total expense' }[kind], fmtMoney(total.total))}{kind !== 'expense' && Tile('Before GST', fmtMoney(total.net))}{kind !== 'expense' && Tile('GST', fmtMoney(total.gst))}{Tile(count, total.count)}</div>
      {kind === 'product' && !filter.product ? <ProductChart list={byProduct} /> : by === 'total' ? null : points.length > 370 ? <p className="text-xs text-gray-500 mb-5">Too many days for a chart. Choose "Month wise" to see one.</p> : <TimeChart points={points} title={`${kind === 'expense' ? 'Expense' : `${sale ? 'Sale' : 'Purchase'} with GST`} by ${by}, ${when}`} />}
      <div className="overflow-x-auto"><table data-report-table className="w-full text-sm"><thead><tr className="text-xs text-gray-500 border-b border-gray-200">{seen.map(c => <th key={c[0]} className="py-2 px-2 font-semibold whitespace-nowrap" style={{ textAlign: c[2] }}>{c[0]}</th>)}</tr></thead>
        <tbody>{show.map(r => <tr key={r.key} className="border-b border-gray-100">{seen.map((c, i) => <td key={c[0]} className={'py-2 px-2 ' + (i === seen.length - 1 ? 'font-semibold text-gray-800' : 'text-gray-600') + (c[0] === 'Product' ? '' : ' whitespace-nowrap')} style={{ textAlign: c[2], fontVariantNumeric: 'tabular-nums' }}>{c[1](r)}</td>)}</tr>)}</tbody>
        <tfoot><tr className="font-bold text-gray-800">{seen.map((c, i) => <td key={c[0]} className="py-3 px-2 whitespace-nowrap" style={{ textAlign: c[2], fontVariantNumeric: 'tabular-nums' }}>{i === 0 ? 'Total' : { 'Before GST': fmtMoney(total.net), GST: fmtMoney(total.gst), Total: fmtMoney(total.total), Amount: fmtMoney(total.total), [count]: total.count }[c[0]] ?? ''}</td>)}</tr></tfoot></table></div>
      {show.length < table.length && <button onClick={() => setFull(true)} className="text-xs text-brand-500 font-medium mt-3">Show all {table.length} rows</button>}
      <p className="text-xs text-gray-500 mt-4">{sale ? 'Counts paid and unpaid invoices by invoice date. Cancelled invoices, PIs and quotations are not counted.' : `Uses the bill date, or the date of entry when there is no bill date. Rejected ${kind === 'purchase' ? 'bills' : 'expenses'} are not counted.`}{plain > 0 ? ` ${plain} ${plain === 1 ? 'bill has' : 'bills have'} only an amount without products, so the GST in ${plain === 1 ? 'it' : 'them'} is not known.` : ''}</p>
    </>}
  </section>;
}

// Demo only: about four months of made-up business, so that the reports have something to show.
function sampleReportData(products, invoices, entityItems, user) {
  let x = 7; const rnd = () => (x = (x * 16807) % 2147483647) / 2147483647, pick = a => a[Math.floor(rnd() * a.length)], int = (a, b) => a + Math.floor(rnd() * (b - a + 1)), day = 864e5, now = Date.now(), goods = products.filter(p => p.active !== false && Number(p.price) > 0), who = ['Sample Builders', 'Sample Traders', 'Sample Homes', 'Sample Interiors', 'Sample Constructions'];
  let no = Number(nextNumber('INV-', invoices).slice(4)), pno = nextItemNo(itemsOf(entityItems, 'purchases')), eno = nextItemNo(itemsOf(entityItems, 'expenses'));
  const line = (p, qty, rate) => ({ desc: p.name, productId: p.id, hsn: p.hsn || '', qty, unit: p.unit, rate, tax: Number(p.tax) }), some = n => goods.slice().sort(() => rnd() - 0.5).slice(0, n), out = { invoices: [], items: [] };
  if (!goods.length) return out;
  for (let d = 118; d >= 0; d--) {
    const at = now - d * day; if (rnd() < 0.45 || d === 0) { const c = pick(who); out.invoices.push({ id: genId(), number: `INV-${String(no++).padStart(3, '0')}`, leadId: '', customerName: c, customerCompany: c, gstType: 'intra', items: some(int(1, 3)).map(p => line(p, int(2, 40), Number(p.price))), status: d > 12 && rnd() < 0.8 ? 'paid' : 'unpaid', notes: '', dueDate: at + 30 * day, createdBy: user?.id || '', createdAt: at, updatedAt: at }); }
    const base = { gstType: 'intra', leadId: '', files: [], assignedTo: user?.id || '', createdAt: at, updatedAt: at, activities: [act('note', 'Sample record', 'Demo')] };
    if (rnd() < 0.2) out.items.push({ ...base, id: genId(), entityId: 'purchases', no: pno, title: `Sample bill ${pno++}`, stage: pick(['pur_ok', 'pur_paid']), items: some(int(1, 2)).map(p => line(p, int(10, 60), Math.round(Number(p.price) * 0.8))), custom: { f_purchases_0: pick(['Sample Supplier', 'Sample Paints', 'Sample Steels']), f_purchases_2: `SB-${200 + pno}`, f_purchases_3: isoDate(at) } });
    if (rnd() < 0.3) { const cat = pick(['Travel', 'Food', 'Electricity', 'Transport', 'Rent']); out.items.push({ ...base, id: genId(), entityId: 'expenses', no: eno++, title: `${cat} (sample)`, stage: pick(['exp_ok', 'exp_paid']), items: [], amount: cat === 'Rent' ? 15000 : int(3, 60) * 50, custom: { f_expenses_4: cat, f_expenses_6: isoDate(at) } }); }
  }
  return out;
}
