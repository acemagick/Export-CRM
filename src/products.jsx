// Products: the price list used in leads, quotations, PIs and invoices.

const PRODUCT_COLUMNS = [
  // key, heading, other headings accepted when importing
  ['name', 'Product name', ['name', 'product', 'item', 'item name']],
  ['code', 'Product code', ['code', 'sku', 'item code']],
  ['hsn', 'HSN/SAC', ['hsn', 'sac', 'hsn code', 'hsn/sac code']],
  ['unit', 'Unit', ['uom', 'units']],
  ['price', 'Selling price', ['price', 'rate', 'selling rate', 'unit price']],
  ['tax', 'GST %', ['gst', 'tax', 'tax %', 'gst rate', 'gst%']],
  ['description', 'Description', ['details']]
];
const PRODUCT_RESERVED = [...PRODUCT_COLUMNS.flatMap(([, h, other]) => [h, ...other]), 'Status'];
const blankProduct = () => ({ name: '', code: '', hsn: '', unit: 'Nos', price: '', tax: 18, description: '', active: true, custom: {} });
const byName = (a, b) => String(a.name).localeCompare(String(b.name), 'en', { sensitivity: 'base', numeric: true });

function checkProduct(p, all, fields) {
  if (!String(p.name || '').trim()) return 'Product name is required';
  if (!String(p.unit || '').trim()) return 'Unit is required';
  if (p.price === '' || !Number.isFinite(Number(p.price)) || Number(p.price) < 0) return 'Selling price must be 0 or more';
  if (p.tax === '' || !Number.isFinite(Number(p.tax)) || Number(p.tax) < 0 || Number(p.tax) > 100) return 'GST % must be between 0 and 100';
  if (all.some(x => x.id !== p.id && sameText(x.name, p.name))) return `A product called "${p.name.trim()}" already exists`;
  if (String(p.code || '').trim() && all.some(x => x.id !== p.id && sameText(x.code, p.code))) return `Product code "${p.code}" is already used`;
  return checkCustom(fields, p.custom || {});
}

// The document keeps its own copy, so later price changes do not touch old invoices.
function itemFromProduct(product, customFields, old) {
  const extra = fieldsOf(customFields, 'product').filter(f => f.onPdf && !isBlank((product.custom || {})[f.id])).map(f => ({ label: f.name, text: fieldText(f, product.custom[f.id]) }));
  return { ...old, productId: product.id, desc: product.name, hsn: product.hsn || '', unit: product.unit || 'Nos', rate: Number(product.price), tax: Number(product.tax), extra };
}

// Product box used in every document: type to search, or type a name that is not in the list.
// `buying` hides our selling price, because a purchase has the supplier's price.
function ProductPicker({ item, onType, onPick, buying }) {
  const { products, customFields } = useApp();
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState(0);
  const q = String(item.desc || '').trim().toLowerCase();
  const hits = useMemo(() => {
    if (!open) return [];
    const words = item.productId ? [] : q.split(/\s+/).filter(Boolean);
    return products.filter(p => p.active !== false && words.every(w => `${p.name} ${p.code || ''}`.toLowerCase().includes(w))).sort(byName).slice(0, 25);
  }, [open, q, products, item.productId]);
  const pick = p => { onPick(itemFromProduct(p, customFields, item)); setOpen(false); };
  const keys = e => {
    if (!open || !hits.length) return;
    if (e.key === 'ArrowDown') { e.preventDefault(); setAt(Math.min(at + 1, hits.length - 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setAt(Math.max(at - 1, 0)); }
    else if (e.key === 'Enter') { e.preventDefault(); pick(hits[Math.min(at, hits.length - 1)]); }
    else if (e.key === 'Escape') { e.stopPropagation(); setOpen(false); }
  };
  return <div className="relative">
    <input value={item.desc} role="combobox" aria-expanded={open} aria-label="Product" placeholder="Search products or type a name" autoComplete="off" className={CELL}
      onFocus={() => { setAt(0); setOpen(true); }} onBlur={() => setOpen(false)} onKeyDown={keys} onChange={e => { setAt(0); setOpen(true); onType(e.target.value); }} />
    {open && hits.length > 0 && <div data-product-list role="listbox" className="absolute left-0 right-0 z-30 mt-1 bg-white border border-gray-200 rounded-xl shadow-lg overflow-y-auto" style={{ maxHeight: '210px' }}>
      {hits.map((p, i) => <div key={p.id} role="option" aria-selected={i === at} onMouseDown={e => { e.preventDefault(); pick(p); }} onMouseEnter={() => setAt(i)} className={'flex justify-between gap-3 px-3 py-2.5 text-sm cursor-pointer ' + (i === at ? 'bg-gray-100' : '')}>
        <span className="text-gray-800">{p.name}{p.code && <span className="text-gray-500 text-xs ml-2">{p.code}</span>}</span><span className="text-gray-600 whitespace-nowrap">{buying ? p.unit : `${fmtMoney(p.price)} / ${p.unit}`}</span></div>)}
    </div>}
  </div>;
}

function ProductForm({ initial, onClose }) {
  const { products, setProducts, customFields, currentUser, toast } = useApp();
  const fields = fieldsOf(customFields, 'product');
  const [form, setForm] = useState(() => ({ ...blankProduct(), ...initial, custom: { ...(initial.custom || {}) } }));
  const [addField, setAddField] = useState(false);
  const set = (k, v) => setForm(prev => ({ ...prev, [k]: v }));
  const save = () => {
    const wrong = checkProduct(form, products, fields);
    if (wrong) return toast(wrong, 'error');
    const custom = { ...form.custom };
    fields.forEach(f => { if (f.type === 'url' && !isBlank(custom[f.id])) custom[f.id] = safeUrl(custom[f.id]); });
    const row = { ...form, name: form.name.trim(), code: String(form.code || '').trim(), unit: form.unit.trim(), price: Number(form.price), tax: Number(form.tax), custom, updatedAt: Date.now() };
    if (!row.id) { row.id = genId(); row.createdAt = Date.now(); }
    const next = [...products.filter(p => p.id !== row.id), row];
    if (!demoHasRoom(next)) return toast('The demo storage in this browser is full. Remove some files first.', 'error');
    setProducts(next);
    toast(form.id ? `${row.name} updated` : `${row.name} added`);
    onClose();
  };
  const F = (label, key, type = 'text') => <label className="block"><span className="text-xs font-medium text-gray-500 mb-1 block">{label}</span><input type={type} min={type === 'number' ? 0 : undefined} step="any" value={form[key] ?? ''} onChange={e => set(key, type === 'number' && e.target.value !== '' ? Number(e.target.value) : e.target.value)} className={FIELD} /></label>;
  return <div className="fade-in bg-white rounded-2xl p-6 border border-gray-100 shadow-sm max-w-4xl">
    <h3 className="text-lg font-bold text-gray-800 mb-5">{form.id ? 'Edit product' : 'Add product'}</h3>
    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
      {F('Product name *', 'name')}{F('Product code', 'code')}{F('HSN/SAC', 'hsn')}{F('Unit * (Nos, Kg, Bag...)', 'unit')}{F('Selling price ₹ * (before GST)', 'price', 'number')}{F('GST % *', 'tax', 'number')}
      <label className="block md:col-span-2"><span className="text-xs font-medium text-gray-500 mb-1 block">Other names people say, for the mic (use commas, for example: reti, river sand)</span><input value={form.spoken || ''} onChange={e => set('spoken', e.target.value)} className={FIELD} /></label>
      <label className="block md:col-span-2"><span className="text-xs font-medium text-gray-500 mb-1 block">Description (for your team, not printed)</span><textarea rows={2} value={form.description || ''} onChange={e => set('description', e.target.value)} className={FIELD} /></label>
      {fields.map(f => <FieldInput key={f.id} field={f} value={form.custom[f.id]} onChange={v => setForm(prev => ({ ...prev, custom: { ...prev.custom, [f.id]: v } }))} />)}
    </div>
    {currentUser?.role === 'Admin' && <div className="mt-4">{addField ? <FieldEditor entity="product" rows={products} printable reserved={PRODUCT_RESERVED} onClose={() => setAddField(false)} /> : <button onClick={() => setAddField(true)} className="text-xs text-brand-500 font-medium py-2"><i className="fa-solid fa-plus mr-1"></i>Add your own field</button>}</div>}
    <div className="flex gap-3 mt-5"><button onClick={save} className="bg-brand-500 text-white px-6 py-2.5 rounded-xl text-sm font-medium hover:bg-brand-600">{form.id ? 'Save changes' : 'Save product'}</button><button onClick={onClose} className="bg-gray-100 text-gray-600 px-6 py-2.5 rounded-xl text-sm font-medium">Cancel</button></div>
  </div>;
}

// Under a typed or scanned item that is not in Products yet: a short form that adds it, without leaving the document.
// Only an Admin may change the price list. The selling price is never guessed from a purchase.
function AddToProducts({ item, buying, onLink }) {
  const { products, setProducts, customFields, currentUser, toast } = useApp(), [form, setForm] = useState(null); const name = String(item.desc || '').trim();
  if (item.productId || name.length < 2) return null;
  const same = products.find(p => sameText(p.name, name)), link = 'text-xs text-brand-500 font-medium mt-2 py-1';
  if (same) return <button data-link-product onClick={() => onLink(same)} className={link}><i className="fa-solid fa-link mr-1"></i>Already in Products. Link it</button>;
  if (currentUser?.role !== 'Admin' || (buying && isCharge(item))) return null;
  if (!form) return <button data-add-product onClick={() => setForm({ ...blankProduct(), name, hsn: item.hsn || '', unit: item.unit || 'Nos', tax: item.tax ?? 18, price: buying ? '' : item.rate || '' })} className={link}><i className="fa-solid fa-plus mr-1"></i>Add to Products</button>;
  const must = fieldsOf(customFields, 'product').filter(f => f.required), set = (k, v) => setForm(prev => ({ ...prev, [k]: v }));
  const save = () => {
    const wrong = checkProduct(form, products, fieldsOf(customFields, 'product')); if (wrong) return toast(wrong, 'error');
    const row = { ...form, id: genId(), name: form.name.trim(), unit: form.unit.trim(), price: Number(form.price), tax: Number(form.tax), createdAt: Date.now(), updatedAt: Date.now() }, next = [...products, row];
    if (!demoHasRoom(next)) return toast('The demo storage in this browser is full. Remove some files first.', 'error');
    setProducts(next); onLink(row); setForm(null); toast(`${row.name} added to Products`);
  };
  const F = (label, key, num) => <label className="block"><span className="text-[10px] text-gray-500 block mb-1">{label}</span><input type={num ? 'number' : 'text'} min={num ? 0 : undefined} step="any" value={form[key] ?? ''} onChange={e => set(key, e.target.value)} className={CELL} /></label>;
  return <div data-new-product className="mt-3 border border-blue-200 rounded-xl p-3"><p className="text-xs font-semibold text-gray-800 mb-2">New product</p>
    {F('Product name *', 'name')}<div className="grid grid-cols-2 md:grid-cols-4 gap-2 mt-2">{F('HSN/SAC', 'hsn')}{F('Unit *', 'unit')}{F('Selling price ₹ *', 'price', true)}{F('GST % *', 'tax', true)}</div>
    {buying && Number(item.rate) > 0 && <p className="text-[11px] text-gray-600 mt-2">Buying price on this bill: {fmtMoney(item.rate)} / {item.unit || 'Nos'}, before GST</p>}
    {must.length > 0 && <div className="grid grid-cols-1 md:grid-cols-2 gap-3 mt-3">{must.map(f => <FieldInput key={f.id} field={f} value={form.custom[f.id]} onChange={v => setForm(prev => ({ ...prev, custom: { ...prev.custom, [f.id]: v } }))} />)}</div>}
    <div className="flex gap-2 mt-3"><button onClick={save} className="bg-brand-500 hover:bg-brand-600 text-white px-4 py-2 rounded-lg text-xs font-medium">Save product</button><button onClick={() => setForm(null)} className="bg-gray-100 text-gray-600 px-4 py-2 rounded-lg text-xs font-medium">Cancel</button></div></div>;
}

// ---- Excel ----
function productsToSheet(products, fields) {
  const cols = fields.filter(f => f.type !== 'file');
  const rows = products.map(p => [...PRODUCT_COLUMNS.map(([k]) => p[k] ?? ''), ...cols.map(f => { const v = (p.custom || {})[f.id]; return isBlank(v) ? '' : ['number', 'money'].includes(f.type) ? Number(v) : f.type === 'date' ? v : fieldText(f, v); })]);
  return XLSX.utils.aoa_to_sheet([[...PRODUCT_COLUMNS.map(c => c[1]), ...cols.map(f => f.name)], ...rows]);
}

const plainNumber = v => typeof v === 'number' ? v : Number(String(v).replace(/[₹,%\s]|rs\.?|inr/gi, '') || NaN);
function sheetDate(v) {
  const iso = (y, m, d) => { const t = new Date(y, m - 1, d); return t.getFullYear() === y && t.getMonth() === m - 1 && t.getDate() === d ? `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}` : null; };
  if (typeof v === 'number') { const c = XLSX.SSF.parse_date_code(v); return c ? iso(c.y, c.m, c.d) : null; }
  let m = String(v).trim().match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/); if (m) return iso(+m[1], +m[2], +m[3]);
  m = String(v).trim().match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/); return m ? iso(+m[3], +m[2], +m[1]) : null; // day first, as used in India
}

// Reads one Excel cell for a custom field: { value } or { error }.
function readFieldCell(f, t, v) {
  if (['number', 'money'].includes(f.type)) return { value: plainNumber(v) };
  if (f.type === 'date') { const d = sheetDate(v); return d ? { value: d } : { error: `${f.name}: "${t}" is not a date` }; }
  if (f.type === 'bool') return /^(yes|y|true|1)$/i.test(t) ? { value: true } : /^(no|n|false|0)$/i.test(t) ? { value: false } : { error: `${f.name}: use Yes or No` };
  if (['select', 'multi'].includes(f.type)) {
    const parts = f.type === 'multi' ? t.split(',').map(s => s.trim()).filter(Boolean) : [t];
    const found = parts.map(x => f.options.find(o => sameText(o, x))); const miss = parts[found.indexOf(undefined)];
    return miss !== undefined ? { error: `${f.name}: "${miss}" is not one of the choices` } : { value: f.type === 'multi' ? found : found[0] };
  }
  return { value: f.type === 'url' ? safeUrl(t) || t : t };
}

// Reads a sheet and works out what would change. Nothing is saved here.
function readProductSheet(ws, products, fields) {
  const raw = XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: '', blankrows: true });
  const shown = XLSX.utils.sheet_to_json(ws, { header: 1, raw: false, defval: '', blankrows: true });
  const heads = (shown[0] || []).map(h => String(h).trim());
  const cols = {}; const ignored = [];
  heads.forEach((h, i) => {
    if (!h) return;
    const fixed = PRODUCT_COLUMNS.find(([, label, other]) => [label, ...other].some(x => sameText(x, h)));
    const own = !fixed && fields.find(f => f.type !== 'file' && sameText(f.name, h));
    if (fixed && !(fixed[0] in cols)) cols[fixed[0]] = i; else if (own) cols['f:' + own.id] = i; else ignored.push(h);
  });
  if (!('name' in cols)) return { error: 'The first row must have a "Product name" column.' };
  const next = products.slice(); const problems = []; let added = 0, updated = 0; const seen = new Set();
  for (let r = 1; r < shown.length; r++) {
    const text = k => k in cols ? String(shown[r][cols[k]] ?? '').trim() : '';
    if (!shown[r].some(c => String(c).trim())) continue;
    const name = text('name');
    const bad = why => problems.push(`Row ${r + 1}${name ? ` (${name})` : ''}: ${why}`);
    if (!name) { bad('no product name'); continue; }
    const code = text('code');
    const byCode = code ? next.findIndex(p => sameText(p.code, code)) : -1;
    const pos = byCode >= 0 ? byCode : next.findIndex(p => sameText(p.name, name));
    const old = pos >= 0 ? next[pos] : null;
    if (old && seen.has(old.id)) { bad('this product is in the file more than once'); continue; }
    const p = { ...(old || { ...blankProduct(), id: genId(), createdAt: Date.now() }), custom: { ...(old?.custom || {}) }, name, updatedAt: Date.now() };
    // An empty cell keeps the old value.
    for (const k of ['code', 'hsn', 'unit', 'description']) if (text(k)) p[k] = text(k);
    if (text('price')) p.price = plainNumber(raw[r][cols.price]);
    if (text('tax')) p.tax = plainNumber(text('tax')); // shown text, so an Excel "18%" cell is read as 18
    let wrong = '';
    for (const f of fields) {
      const key = 'f:' + f.id; if (!text(key)) continue;
      const got = readFieldCell(f, text(key), raw[r][cols[key]]); if (got.error) wrong = got.error; else p.custom[f.id] = got.value;
    }
    wrong = wrong || checkProduct(p, next, fields);
    if (wrong) { bad(wrong); continue; }
    seen.add(p.id);
    if (old) { next[pos] = p; updated++; } else { next.push(p); added++; }
  }
  return { next, added, updated, problems, ignored };
}

function ProductImport({ onClose }) {
  const { products, setProducts, customFields, toast } = useApp();
  const fields = fieldsOf(customFields, 'product');
  const [plan, setPlan] = useState(null);
  const read = async e => {
    const file = e.target.files[0]; e.target.value = '';
    if (!file) return;
    try { const wb = XLSX.read(new Uint8Array(await file.arrayBuffer()), { type: 'array' }); setPlan(readProductSheet(wb.Sheets[wb.SheetNames[0]], products, fields)); }
    catch (err) { console.warn(err); setPlan({ error: 'This file could not be read. Use an .xlsx, .xls or .csv file.' }); }
  };
  const apply = () => {
    if (!demoHasRoom(plan.next)) return toast('Too many products for the demo storage in this browser', 'error');
    setProducts(plan.next); toast(`${plan.added} added, ${plan.updated} updated`); onClose();
  };
  return <div data-import className="bg-white rounded-2xl border border-gray-100 shadow-sm p-5 mb-5 max-w-3xl">
    <div className="text-sm font-semibold text-gray-800 mb-1">Import from Excel</div>
    <p className="text-xs text-gray-600 mb-4">Click "Download Excel" to get a file with the right columns, including your own fields. A product with the same code or name is updated. Empty cells do not erase old values.</p>
    <div className="flex flex-wrap gap-2"><label className="cursor-pointer bg-brand-500 hover:bg-brand-600 text-white px-4 py-2 rounded-lg text-sm font-medium">Choose file<input type="file" accept=".xlsx,.xls,.csv" onChange={read} className="hidden" /></label><button onClick={onClose} className="bg-gray-100 text-gray-600 px-4 py-2 rounded-lg text-sm font-medium">Close</button></div>
    {plan?.error && <p className="text-sm text-red-600 mt-4">{plan.error}</p>}
    {plan && !plan.error && <div className="mt-4 text-sm text-gray-700 space-y-2">
      <p><b>{plan.added}</b> new, <b>{plan.updated}</b> to update, <b>{plan.problems.length}</b> with problems.</p>
      {plan.ignored.length > 0 && <p className="text-xs text-gray-600">Columns not used: {plan.ignored.join(', ')}</p>}
      {plan.problems.length > 0 && <div className="text-xs text-red-600 max-h-40 overflow-y-auto">{plan.problems.slice(0, 100).map((x, i) => <div key={i}>{x}</div>)}{plan.problems.length > 100 && <div>and {plan.problems.length - 100} more</div>}</div>}
      {plan.added + plan.updated > 0 && <button onClick={apply} className="bg-green-600 hover:bg-green-700 text-white px-4 py-2 rounded-lg text-sm font-medium">{plan.problems.length ? 'Import the correct rows' : 'Import'}</button>}
    </div>}
  </div>;
}

function ProductsView() {
  const { products, setProducts, customFields, currentUser, toast, leads, quotations, proformas, invoices } = useApp();
  const admin = currentUser?.role === 'Admin';
  const [page, setPage] = useState('list');
  const [form, setForm] = useState(null);
  const [importing, setImporting] = useState(false);
  const [tab, setTab] = useState('active');
  const [search, setSearch] = useState('');
  const [show, setShow] = useState(100);
  const [asking, setAsking] = useState(null);
  const fields = fieldsOf(customFields, 'product');
  const listFields = fields.filter(f => f.inList);
  if (form) return <ProductForm key={form.id || 'new'} initial={form} onClose={() => setForm(null)} />;
  const isOn = p => p.active !== false;
  const q = search.trim().toLowerCase();
  const rows = products.filter(p => (tab === 'all' || isOn(p) === (tab === 'active')) && (!q || [p.name, p.code, p.hsn, ...fields.map(f => fieldText(f, (p.custom || {})[f.id]))].some(x => String(x || '').toLowerCase().includes(q)))).sort(byName);
  const used = id => [leads, quotations, proformas, invoices].some(list => list.some(d => (d.items || []).some(i => i.productId === id)));
  const toggle = p => { setProducts(prev => prev.map(x => x.id === p.id ? { ...x, active: !isOn(p), updatedAt: Date.now() } : x)); toast(isOn(p) ? `${p.name} is off. It will not show when making invoices.` : `${p.name} is on again`, 'info'); };
  const remove = p => { if (asking !== p.id) return setAsking(p.id); setAsking(null); setProducts(prev => prev.filter(x => x.id !== p.id)); toast(`${p.name} deleted`, 'info'); };
  const download = () => { const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, productsToSheet(products.slice().sort(byName), fields), 'Products'); XLSX.writeFile(wb, 'Products.xlsx'); };
  const Pill = (id, label, on, fn) => <button key={id} onClick={fn} className={'px-3 py-1.5 rounded-lg text-xs font-medium ' + (on ? 'bg-brand-500 text-white' : 'bg-gray-100 text-gray-600')}>{label}</button>;
  const Btn = (label, fn, color = 'text-gray-600') => <button onClick={fn} className={'px-2.5 py-1.5 rounded-lg border border-gray-200 text-xs font-medium whitespace-nowrap hover:bg-gray-50 ' + color}>{label}</button>;
  return <div className="fade-in">
    {admin && <div className="flex gap-2 mb-5">{Pill('list', 'Product list', page === 'list', () => setPage('list'))}{Pill('fields', 'Fields', page === 'fields', () => setPage('fields'))}</div>}
    {page === 'fields' ? <FieldsManager entity="product" printable note="Invoices and Tally need these, so they are always there." rows={products} fixed={PRODUCT_COLUMNS.map(c => c[1])} reserved={PRODUCT_RESERVED} /> : <>
      {importing && <ProductImport onClose={() => setImporting(false)} />}
      <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
        <div className="flex flex-wrap gap-2">{[['active', 'Active', products.filter(isOn).length], ['off', 'Off', products.filter(p => !isOn(p)).length], ['all', 'All', products.length]].map(([v, l, n]) => Pill(v, `${l} (${n})`, tab === v, () => setTab(v)))}</div>
        <div className="flex flex-wrap gap-2"><input value={search} onChange={e => { setSearch(e.target.value); setShow(100); }} placeholder="Search products" className="border border-gray-200 rounded-lg px-3 py-2 text-sm bg-white" />
          <button onClick={download} className="border border-gray-200 bg-white text-gray-600 px-3 py-2 rounded-lg text-sm font-medium">Download Excel</button>
          {admin && <><button onClick={() => setImporting(true)} className="border border-gray-200 bg-white text-gray-600 px-3 py-2 rounded-lg text-sm font-medium">Import</button><button onClick={() => setForm(blankProduct())} className="bg-brand-500 hover:bg-brand-600 text-white px-4 py-2 rounded-lg text-sm font-medium whitespace-nowrap"><i className="fa-solid fa-plus mr-1.5"></i>Add product</button></>}</div>
      </div>
      <div className="bg-white rounded-2xl border border-gray-100 shadow-sm overflow-x-auto"><table className="w-full text-sm">
        <thead><tr className="bg-gray-50 text-left text-xs font-semibold text-gray-500">{['Product', 'HSN/SAC', 'Price', 'GST', ...listFields.map(f => f.name), ...(admin ? ['Actions'] : [])].map((h, i) => <th key={i} className="px-4 py-3 whitespace-nowrap">{h}</th>)}</tr></thead>
        <tbody>
          {!rows.length && <tr><td colSpan={5 + listFields.length} className="px-5 py-12 text-center text-sm text-gray-500">{products.length ? 'No product matches.' : 'No products yet. Click "Add product" or "Import".'}</td></tr>}
          {rows.slice(0, show).map(p => <tr key={p.id} data-product={p.name} className="border-t border-gray-100">
            <td className="px-4 py-3 font-medium text-gray-800">{p.name}{!isOn(p) && <span className="ml-2 text-[11px] text-gray-500 font-normal">(off)</span>}{p.code && <div className="text-[11px] text-gray-500 font-normal">{p.code}</div>}</td>
            <td className="px-4 py-3 text-gray-600">{p.hsn || '-'}</td>
            <td className="px-4 py-3 font-semibold text-gray-800 whitespace-nowrap">{fmtMoney(p.price)}<span className="text-gray-500 font-normal"> / {p.unit}</span></td>
            <td className="px-4 py-3 text-gray-600">{p.tax}%</td>
            {listFields.map(f => <td key={f.id} className="px-4 py-3 text-gray-700"><FieldValue field={f} value={(p.custom || {})[f.id]} /></td>)}
            {admin && <td className="px-4 py-3"><div className="flex flex-wrap gap-1.5">{Btn('Edit', () => setForm(p), 'text-brand-500')}{Btn(isOn(p) ? 'Turn off' : 'Turn on', () => toggle(p))}{!used(p.id) && Btn(asking === p.id ? 'Click again to delete' : 'Delete', () => remove(p), 'text-red-600')}</div></td>}
          </tr>)}
        </tbody></table></div>
      {rows.length > show && <button onClick={() => setShow(show + 100)} className="mt-3 text-sm text-brand-500 font-medium py-2">Show more ({rows.length - show} left)</button>}
    </>}
  </div>;
}
