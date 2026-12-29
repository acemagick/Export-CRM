// Quotations, Proforma Invoices (PI) and Invoices.
// All three share one form, one list, one PDF and one set of calculations.

const GST_TYPES = { intra: 'Same state (CGST + SGST)', inter: 'Other state (IGST)', none: 'No GST' };
const blankItem = () => ({ desc: '', hsn: '', qty: 1, unit: 'Nos', rate: 0, tax: 18 });
const leadValue = lead => validItems(lead.items).length
  ? round2(validItems(lead.items).reduce((s, i) => s + itemAmount(i), 0))
  : (parseInt(String(lead.budget || '0').replace(/[^\d]/g, ''), 10) || 0);

// Highest used number + 1, so a deleted document never causes a repeated number.
function nextNumber(prefix, docs) {
  const max = docs.filter(d => !d.fromTally).reduce((m, d) => {
    const hit = String(d.number || '').match(/(\d+)$/);
    return hit ? Math.max(m, Number(hit[1])) : m;
  }, 0);
  return prefix + String(max + 1).padStart(3, '0');
}

const DOC_KINDS = {
  quotation: { view: 'quotations', one: 'Quotation', title: 'QUOTATION', prefix: 'Q-', first: 'draft', dateKey: 'validUntil', dateLabel: 'Valid until', tabs: ['all', 'draft', 'sent', 'accepted', 'rejected'] },
  proforma: { view: 'proformas', one: 'Proforma Invoice', title: 'PROFORMA INVOICE', prefix: 'PI-', first: 'draft', dateKey: 'validUntil', dateLabel: 'Valid until', tabs: ['all', 'draft', 'sent', 'accepted', 'invoiced', 'cancelled'] },
  invoice: { view: 'invoices', one: 'Invoice', title: 'TAX INVOICE', prefix: 'INV-', first: 'unpaid', dateKey: 'dueDate', dateLabel: 'Due date', tabs: ['all', 'unpaid', 'paid', 'cancelled'] }
};
const DOC_STATUS = {
  draft: 'bg-gray-100 text-gray-600', sent: 'bg-amber-100 text-amber-700', accepted: 'bg-green-100 text-green-700',
  rejected: 'bg-red-100 text-red-600', invoiced: 'bg-indigo-100 text-indigo-600', unpaid: 'bg-amber-100 text-amber-700',
  paid: 'bg-green-100 text-green-700', cancelled: 'bg-red-100 text-red-600'
};
const FIELD = 'w-full border border-gray-200 rounded-xl px-4 py-2.5 text-sm bg-white';
const CELL = 'w-full border border-gray-200 rounded-lg px-2 py-2 text-sm bg-white';
const isoDate = ts => { if (!ts) return ''; const d = new Date(ts); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
const fromIso = v => v ? new Date(v + 'T00:00:00').getTime() : null;

// People who are not Admin see a document only when it belongs to a lead they can
// see, or when they made it themselves.
function canSeeDoc(doc, leads, user, roles) {
  if (user?.role === 'Admin' || (doc.createdBy && doc.createdBy === user?.id)) return true;
  if (roles.find(r => r.id === user?.role_id)?.record_scope === 'all') return true;
  const lead = doc.leadId && leads.find(l => l.id === doc.leadId);
  return !!lead && canUserAccessLead(lead, user, roles, 'view');
}
const myLeads = (leads, user, roles) => leads.filter(l => canUserAccessLead(l, user, roles, 'view'));

// Shared actions: create a document, and turn one kind into another.
function useDocs() {
  const app = useApp();
  const { quotations, setQuotations, proformas, setProformas, invoices, setInvoices, setLeads, toast, currentUser } = app;
  const store = {
    quotation: [quotations, setQuotations], proforma: [proformas, setProformas], invoice: [invoices, setInvoices]
  };
  const logOnLead = (leadId, text) => {
    if (!leadId) return;
    setLeads(prev => prev.map(l => l.id === leadId ? { ...l, updatedAt: Date.now(), activities: [...(l.activities || []), { type: 'proposal', text, at: Date.now(), author: currentUser?.name || 'System' }] } : l));
  };
  const blank = kind => {
    const k = DOC_KINDS[kind];
    return {
      number: nextNumber(k.prefix, store[kind][0]), leadId: '', customerName: '', customerCompany: '', customerEmail: '', customerPhone: '',
      customerAddress: '', customerGstin: '', gstType: 'intra', items: [blankItem()], status: k.first, notes: '', [k.dateKey]: Date.now() + 864e5 * 30
    };
  };
  const create = (kind, doc) => {
    const saved = { ...doc, items: validItems(doc.items), id: genId(), createdBy: currentUser?.id || '', createdAt: Date.now(), updatedAt: Date.now() };
    store[kind][1](prev => [...prev, saved]);
    logOnLead(saved.leadId, `${DOC_KINDS[kind].one} ${saved.number} created (${fmtMoney(calcDoc(saved).total)})`);
    toast(`${DOC_KINDS[kind].one} ${saved.number} created`);
    return saved;
  };
  const update = (kind, id, patch) => store[kind][1](prev => prev.map(d => d.id === id ? { ...d, ...patch, updatedAt: Date.now() } : d));
  const customerFromLead = lead => ({
    leadId: lead.id, customerName: lead.name, customerCompany: lead.company || '', customerEmail: lead.email || '', customerPhone: lead.phone || '',
    customerAddress: lead.address || '', customerGstin: lead.gstin || '', gstType: lead.gstType || 'intra'
  });
  const fromLead = (kind, lead) => {
    const items = validItems(lead.items);
    if (!items.length) { toast('Add at least one product first', 'error'); return null; }
    return create(kind, { ...blank(kind), ...customerFromLead(lead), items: items.map(i => ({ ...i })) });
  };
  const convert = (fromKind, doc, toKind) => {
    if (toKind === 'invoice') {
      const live = invoices.find(i => i.status !== 'cancelled' && (i.sourceId === doc.id || i.quotationId === doc.id));
      if (live) { toast(`Invoice ${live.number} already exists for ${doc.number}`, 'error'); return null; }
    }
    const base = blank(toKind);
    const { id, number, status, createdAt, updatedAt, validUntil, dueDate, paidAt, sourceId, sourceNumber, ...copy } = doc;
    const made = create(toKind, { ...copy, items: doc.items.map(i => ({ ...i, tax: itemTax(i, doc) })), number: base.number, status: base.status, [DOC_KINDS[toKind].dateKey]: base[DOC_KINDS[toKind].dateKey], sourceId: id, sourceNumber: number });
    if (fromKind === 'proforma') update('proforma', id, { status: 'invoiced' });
    if (fromKind === 'quotation') update('quotation', id, { status: 'accepted' });
    return made;
  };
  const cancel = (kind, doc) => {
    update(kind, doc.id, { status: 'cancelled', cancelledAt: Date.now() });
    // A cancelled invoice frees its PI, so a corrected invoice can be made from it.
    if (kind === 'invoice' && doc.sourceId && proformas.some(p => p.id === doc.sourceId && p.status === 'invoiced')) update('proforma', doc.sourceId, { status: 'accepted' });
    logOnLead(doc.leadId, `${DOC_KINDS[kind].one} ${doc.number} cancelled`);
    toast(`${doc.number} cancelled`, 'info');
  };
  return { store, blank, create, update, fromLead, convert, cancel, customerFromLead };
}

function ItemRows({ items, onChange, gstType, buying, past }) {
  const set = (idx, key, val) => onChange(items.map((it, i) => i === idx ? { ...it, [key]: val } : it));
  const num = v => v === '' ? '' : Math.max(0, Number(v));
  const L = ({ children }) => <span className="text-[10px] text-gray-500 block mb-1">{children}</span>;
  return <div className="space-y-3">
    {items.map((item, idx) => <div key={idx} className="border border-gray-100 rounded-xl p-3 item-row">
      <div className="flex gap-2 items-end mb-2">
        <div className="flex-1">{L({ children: 'Product / description' })}<ProductPicker item={item} buying={buying} onPick={next => onChange(items.map((it, i) => i === idx ? (buying ? { ...next, rate: it.rate, extra: undefined } : next) : it))} onType={v => onChange(items.map((it, i) => i === idx ? { ...it, desc: v, productId: undefined, extra: undefined } : it))} /></div>
        <button onClick={() => onChange(items.filter((_, i) => i !== idx))} title="Remove item" aria-label="Remove item" className="w-9 h-9 text-gray-400 hover:text-red-500"><i className="fa-solid fa-trash-can text-xs"></i></button>
      </div>
      <div className="item-grid">
        <label>{L({ children: 'HSN/SAC' })}<input value={item.hsn || ''} onChange={e => set(idx, 'hsn', e.target.value)} className={CELL} /></label>
        <label>{L({ children: 'Qty' })}<input type="number" min="0" step="any" value={item.qty} onChange={e => set(idx, 'qty', num(e.target.value))} className={CELL} /></label>
        <label>{L({ children: 'Unit' })}<input value={item.unit || ''} onChange={e => set(idx, 'unit', e.target.value)} className={CELL} /></label>
        <label>{L({ children: 'Rate ₹' })}<input type="number" min="0" step="any" value={item.rate} onChange={e => set(idx, 'rate', num(e.target.value))} className={CELL} /></label>
        <label>{L({ children: 'GST %' })}<input type="number" min="0" step="any" disabled={gstType === 'none'} value={gstType === 'none' ? 0 : (item.tax ?? 18)} onChange={e => set(idx, 'tax', num(e.target.value))} className={CELL + ' disabled:opacity-50'} /></label>
        <label>{L({ children: 'Discount %' })}<input type="number" min="0" max="100" step="any" value={item.disc ?? ''} placeholder="0" onChange={e => set(idx, 'disc', e.target.value === '' ? '' : Math.min(100, Math.max(0, Number(e.target.value))))} className={CELL} /></label>
        <div className="text-right">{L({ children: 'Amount' })}<div className="py-2 text-sm font-semibold text-gray-800 whitespace-nowrap">{fmtMoney(itemAmount(item))}</div></div>
      </div>
      {(() => { const p = past && past(item); if (!p || Math.abs(p.rate - Number(item.rate || 0)) < 0.005) return null; return <div data-past className="text-xs text-gray-600 mt-2">Last time: <b>{fmtMoney(p.rate)}</b>{p.unit ? ' / ' + p.unit : ''}{p.number ? ` (${p.number})` : ''}{!buying && <button type="button" onClick={() => onChange(items.map((it, i) => i === idx ? { ...it, rate: p.rate, hsn: it.hsn || p.hsn, ...(it.productId ? {} : { unit: p.unit || it.unit, tax: p.tax ?? it.tax }) } : it))} className="text-brand-500 font-medium ml-2 py-1">Use this rate</button>}</div>; })()}
      <AddToProducts key={item.productId || 'new'} item={item} buying={buying} onLink={p => { const old = String(item.desc).trim(); onChange(items.map(it => (!it.productId && sameText(it.desc, old) ? { ...it, productId: p.id, desc: p.name, hsn: it.hsn || p.hsn || '' } : it))); }} />
      {item.extra?.length > 0 && <div className="text-[11px] text-gray-500 mt-2">Also printed: {item.extra.map(x => `${x.label}: ${x.text}`).join(', ')}</div>}
    </div>)}
    <button onClick={() => onChange([...items, blankItem()])} className="text-xs text-brand-500 font-medium py-1"><i className="fa-solid fa-plus mr-1"></i>Add product</button>
  </div>;
}

function Totals({ doc }) {
  const c = calcDoc(doc);
  return <div className="text-sm space-y-1 ml-auto max-w-xs w-full">
    {c.discount > 0 && <><div className="flex justify-between text-gray-600"><span>Before discount</span><span>{fmtMoney(c.full)}</span></div><div data-discount className="flex justify-between text-gray-600"><span>Discount</span><span>{fmtMoney(-c.discount)}</span></div></>}
    <div className="flex justify-between text-gray-600"><span>Subtotal</span><span>{fmtMoney(c.subtotal)}</span></div>
    {c.taxLines.map((t, i) => <div key={i} className="flex justify-between text-gray-600"><span>{t.label}</span><span>{fmtMoney(t.amount)}</span></div>)}
    {c.roundOff !== 0 && <div className="flex justify-between text-gray-600"><span>Round off</span><span>{fmtMoney(c.roundOff)}</span></div>}
    <div className="flex justify-between text-base font-bold text-gray-800 border-t border-gray-200 pt-2"><span>Total</span><span>{fmtMoney(c.total)}</span></div>
  </div>;
}

// Round off: none, up, down or nearest rupee. `bill` is the total printed on a purchase bill.
function RoundOff({ doc, onChange, bill }) {
  const [typed, setTyped] = useState(null); // what is being typed, such as "-" or "0."
  const plain = calcDoc({ ...doc, roundOff: 0, roundMode: '' }).total, now = calcDoc(doc), gap = round2(Number(bill || 0) - plain), mode = doc.roundMode || (now.roundOff ? 'own' : '');
  const B = (key, label, patch) => <button key={key} type="button" aria-pressed={mode === key} onClick={() => onChange(patch || { roundMode: key, roundOff: 0 })} className={'px-3 py-1.5 rounded-lg text-xs font-medium ' + (mode === key ? 'bg-brand-500 text-white' : 'bg-gray-100 text-gray-600')}>{label}</button>;
  return <div data-round className="flex flex-wrap items-center justify-end gap-2 mb-3"><span className="text-xs text-gray-600">Round off</span>{B('', 'None')}{B('up', 'Round up')}{B('down', 'Round down')}{B('near', 'Nearest ₹')}
    {gap !== 0 && Math.abs(gap) <= 1 && <button type="button" onClick={() => onChange({ roundMode: '', roundOff: gap })} className="px-3 py-1.5 rounded-lg text-xs font-medium border border-brand-200 text-brand-500">Match the bill ({fmtMoney(gap)})</button>}
    <input type="number" step="any" aria-label="Round off amount" title="Or type the round off, for example 0.40 or -0.40" value={typed ?? (now.roundOff || '')} placeholder="0.00" onClick={e => e.target.select()} onBlur={() => setTyped(null)} onChange={e => { setTyped(e.target.value); onChange({ roundMode: '', roundOff: e.target.value === '' ? 0 : Number(e.target.value) }); }} className="w-20 border border-gray-200 rounded-lg px-2 py-1.5 text-xs text-right" /></div>;
}

function DocForm({ kind, initial, onClose }) {
  const k = DOC_KINDS[kind];
  const { leads: allLeads, currentUser, roles, toast, companyProfile } = useApp();
  const leads = myLeads(allLeads, currentUser, roles);
  const { create, update, customerFromLead, store } = useDocs(), earlier = [...store.invoice[0], ...store.proforma[0], ...store.quotation[0]].filter(d => d.id !== initial.id);
  const [form, setForm] = useState(() => ({ gstType: 'intra', ...initial, items: initial.items.map(i => ({ ...i, tax: itemTax(i, initial) })) }));
  const set = (key, val) => setForm(prev => ({ ...prev, [key]: val }));
  const pickLead = id => {
    const lead = leads.find(l => l.id === id);
    if (!lead) return set('leadId', '');
    setForm(prev => ({ ...prev, ...customerFromLead(lead), items: validItems(prev.items).length ? prev.items : (validItems(lead.items).length ? lead.items.map(i => ({ ...i })) : prev.items) }));
  };
  const gstFor = () => { const a = String(companyProfile?.gstin || '').slice(0, 2), b = String(form.customerGstin || '').slice(0, 2); return /^\d\d$/.test(a) && /^\d\d$/.test(b) && a !== b ? 'inter' : 'intra'; };
  const voiceCustomer = said => {
    const key = s => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, ''), hits = leads.filter(l => key(l.name) === key(said) || (l.company && key(l.company) === key(said)));
    if (hits.length === 1) { pickLead(hits[0].id); return `Customer: ${hits[0].name}${hits[0].company ? ` (${hits[0].company})` : ''}, from your leads`; }
    const name = said.replace(/(^|\s)\p{L}/gu, c => c.toUpperCase()); setForm(prev => ({ ...prev, leadId: '', customerName: name })); return `Customer name: ${name}`;
  };
  const save = () => {
    if (!(form.customerName || '').trim()) return toast('Customer name is required', 'error');
    const items = validItems(form.items);
    if (!items.length) return toast('Add at least one product', 'error');
    if (items.some(i => !(Number(i.qty) > 0))) return toast('Quantity must be more than 0', 'error');
    if (form.id) { update(kind, form.id, { ...form, items }); toast(`${form.number} updated`); } else create(kind, form);
    onClose();
  };
  // A customer who had a document before: the empty fields are filled from it
  const known = name => { const c = !form.leadId && learnCustomer(earlier, name); if (!c) return; const fill = CUSTOMER_FIELDS.filter(k => c[k] && !String(form[k] || '').trim()); if (!fill.length) return; setForm(prev => ({ ...prev, ...Object.fromEntries(fill.map(k => [k, c[k]])), ...(fill.includes('customerGstin') && c.gstType ? { gstType: c.gstType } : {}) })); toast(`Customer details filled from ${c.from}`, 'info'); };
  const past = item => { const who = learnKey(form.customerName), co = learnKey(form.customerCompany); return who.length > 2 ? learnItem(earlier, item, d => learnKey(d.customerName) === who && (!co || !d.customerCompany || learnKey(d.customerCompany) === co)) : null; };
  const F = (label, key, wide) => <label className={'block ' + (wide ? 'md:col-span-2' : '')}><span className="text-xs font-medium text-gray-500 mb-1 block">{label}</span><input value={form[key] || ''} onChange={e => set(key, e.target.value)} className={FIELD} /></label>;
  return <div className="fade-in bg-white rounded-2xl p-6 border border-gray-100 shadow-sm max-w-4xl">
    <h3 className="text-lg font-bold text-gray-800 mb-5">{form.id ? 'Edit' : 'Create'} {k.one} <span className="text-brand-500">{form.number}</span></h3>
    <div className="grid grid-cols-2 gap-4 mb-6">
      <label className="block"><span className="text-xs font-medium text-gray-500 mb-1 block">Lead (fills customer and products)</span><select value={form.leadId || ''} onChange={e => pickLead(e.target.value)} className={FIELD}><option value="">-- Select --</option>{leads.map(l => <option key={l.id} value={l.id}>{l.name}{l.company ? ` (${l.company})` : ''}</option>)}</select></label>
      <label className="block"><span className="text-xs font-medium text-gray-500 mb-1 block">{k.dateLabel}</span><input type="date" value={isoDate(form[k.dateKey])} onChange={e => set(k.dateKey, fromIso(e.target.value))} className={FIELD} /></label>
      <label className="block"><span className="text-xs font-medium text-gray-500 mb-1 block">Customer name *</span><input value={form.customerName || ''} onChange={e => set('customerName', e.target.value)} onBlur={e => known(e.target.value)} list="known-customers" className={FIELD} /><datalist id="known-customers">{[...new Set(earlier.map(d => String(d.customerName || '').trim()).filter(Boolean))].slice(0, 300).map(n => <option key={n} value={n} />)}</datalist></label>{F('Company', 'customerCompany')}{F('Email', 'customerEmail')}{F('Phone', 'customerPhone')}{F('Billing address', 'customerAddress')}{F('Customer GSTIN', 'customerGstin')}
      <label className="block"><span className="text-xs font-medium text-gray-500 mb-1 block">GST type</span><select value={form.gstType} onChange={e => set('gstType', e.target.value)} className={FIELD}>{Object.entries(GST_TYPES).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
      {F('Notes (printed on PDF)', 'notes')}
    </div>
    <div className="text-xs font-semibold text-gray-600 mb-2">Products</div>
    <VoiceBar doc={form} onChange={p => setForm(prev => ({ ...prev, ...p }))} gstFor={gstFor} onSave={save} onCustomer={voiceCustomer} />
    <ItemRows items={form.items} gstType={form.gstType} past={past} onChange={items => set('items', items)} />
    <div className="my-5"><RoundOff doc={form} onChange={p => setForm(prev => ({ ...prev, ...p }))} /><Totals doc={form} /></div>
    <div className="flex gap-3"><button onClick={save} className="bg-brand-500 text-white px-6 py-2.5 rounded-xl text-sm font-medium hover:bg-brand-600">{form.id ? 'Save changes' : 'Create'}</button><button onClick={onClose} className="bg-gray-100 text-gray-600 px-6 py-2.5 rounded-xl text-sm font-medium">Close</button></div>
  </div>;
}

function DocsView({ kind }) {
  const k = DOC_KINDS[kind];
  const { setModalContent, toast, leads, currentUser, roles } = useApp();
  const { store, blank, update, convert, cancel } = useDocs();
  const [allDocs, setDocs] = store[kind];
  const docs = allDocs.filter(d => canSeeDoc(d, leads, currentUser, roles));
  const [form, setForm] = useState(null);
  const [tab, setTab] = useState('all');
  const [search, setSearch] = useState('');
  const [asking, setAsking] = useState(null);
  if (form) return <DocForm key={form.id || 'new'} kind={kind} initial={form} onClose={() => setForm(null)} />;
  const preview = (kd, doc) => doc && setModalContent(<DocPreview kind={kd} docId={doc.id} />);
  const status = (d, s) => { update(kind, d.id, { status: s, ...(s === 'paid' ? { paidAt: Date.now() } : {}) }); toast(`${d.number} marked ${s}`); };
  const q = search.trim().toLowerCase();
  const rows = docs.filter(d => (tab === 'all' || d.status === tab) && (!q || [d.number, d.customerName, d.customerCompany].some(x => String(x || '').toLowerCase().includes(q)))).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  const open = d => !['paid', 'cancelled', 'invoiced'].includes(d.status);
  const Btn = (label, icon, fn, color = 'text-gray-600') => <button key={label} onClick={fn} className={`px-2.5 py-1.5 rounded-lg border border-gray-200 text-xs font-medium whitespace-nowrap hover:bg-gray-50 ${color}`}><i className={`fa-solid ${icon} mr-1.5`}></i>{label}</button>;
  const remove = d => {
    if (asking !== d.id) { setAsking(d.id); return; }
    setAsking(null);
    if (kind === 'quotation') { setDocs(prev => prev.filter(x => x.id !== d.id)); toast(`${d.number} deleted`, 'info'); } else cancel(kind, d);
  };
  const actions = d => [
    Btn('View / PDF', 'fa-file-pdf', () => preview(kind, d), 'text-brand-500'),
    open(d) && Btn('Edit', 'fa-pen', () => setForm(d)),
    kind !== 'invoice' && d.status === 'draft' && Btn('Mark sent', 'fa-paper-plane', () => status(d, 'sent')),
    kind !== 'invoice' && ['draft', 'sent'].includes(d.status) && Btn('Mark accepted', 'fa-thumbs-up', () => status(d, 'accepted')),
    kind === 'quotation' && ['draft', 'sent'].includes(d.status) && Btn('Mark rejected', 'fa-thumbs-down', () => status(d, 'rejected')),
    kind === 'quotation' && d.status !== 'rejected' && Btn('Make PI', 'fa-file-signature', () => preview('proforma', convert(kind, d, 'proforma')), 'text-indigo-600'),
    kind !== 'invoice' && !['rejected', 'cancelled', 'invoiced'].includes(d.status) && Btn('Make invoice', 'fa-receipt', () => preview('invoice', convert(kind, d, 'invoice')), 'text-green-700'),
    kind === 'proforma' && open(d) && Btn(asking === 'paid' + d.id ? 'Click again: makes a paid invoice' : 'Mark paid', 'fa-circle-check', () => { if (asking !== 'paid' + d.id) return setAsking('paid' + d.id); setAsking(null); const inv = convert(kind, d, 'invoice'); if (inv) { update('invoice', inv.id, { status: 'paid', paidAt: Date.now() }); preview('invoice', inv); } }, 'text-green-700'),
    kind === 'invoice' && d.status === 'unpaid' && Btn('Mark paid', 'fa-circle-check', () => status(d, 'paid'), 'text-green-700'),
    (kind === 'quotation' || open(d)) && Btn(asking === d.id ? 'Click again to confirm' : (kind === 'quotation' ? 'Delete' : 'Cancel'), 'fa-ban', () => remove(d), 'text-red-600')
  ].filter(Boolean);
  return <div className="fade-in">
    <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
      <div className="flex flex-wrap gap-2">{k.tabs.map(s => <button key={s} onClick={() => setTab(s)} className={'px-3 py-1.5 rounded-lg text-xs font-medium capitalize ' + (tab === s ? 'bg-brand-500 text-white' : 'bg-gray-100 text-gray-600')}>{s} ({s === 'all' ? docs.length : docs.filter(d => d.status === s).length})</button>)}</div>
      <div className="flex gap-2"><input value={search} onChange={e => setSearch(e.target.value)} placeholder="Search number or customer" className="border border-gray-200 rounded-lg px-3 py-2 text-sm bg-white" /><button onClick={() => setForm(blank(kind))} className="bg-brand-500 hover:bg-brand-600 text-white px-4 py-2 rounded-lg text-sm font-medium whitespace-nowrap"><i className="fa-solid fa-plus mr-1.5"></i>Create</button></div>
    </div>
    <div className="bg-white rounded-2xl border border-gray-100 shadow-sm overflow-x-auto"><table className="w-full text-sm">
      <thead><tr className="bg-gray-50 text-left text-xs font-semibold text-gray-500">{['Number', 'Customer', 'Date', 'Total', 'Status', 'Actions'].map(h => <th key={h} className="px-4 py-3">{h}</th>)}</tr></thead>
      <tbody>
        {!rows.length && <tr><td colSpan={6} className="px-5 py-12 text-center text-sm text-gray-500">{docs.length ? 'Nothing matches this filter.' : `No ${k.one.toLowerCase()} yet. Click "Create", or make one from a lead.`}</td></tr>}
        {rows.map(d => <tr key={d.id} data-doc={d.number} className="border-t border-gray-100">
          <td className="px-4 py-3 font-medium text-gray-800 whitespace-nowrap">{d.number}{d.sourceNumber && <div className="text-[11px] text-gray-500 font-normal">from {d.sourceNumber}</div>}{d.fromTally && <div className="text-[11px] text-gray-500 font-normal">from Tally</div>}</td>
          <td className="px-4 py-3 text-gray-700">{d.customerName}{d.customerCompany && <div className="text-[11px] text-gray-500">{d.customerCompany}</div>}</td>
          <td className="px-4 py-3 text-gray-600 whitespace-nowrap">{fmtDate(d.createdAt)}</td>
          <td className="px-4 py-3 font-semibold text-gray-800 whitespace-nowrap">{fmtMoney(calcDoc(d).total)}</td>
          <td className="px-4 py-3"><span className={'px-2.5 py-1 rounded-full text-xs font-semibold capitalize ' + (DOC_STATUS[d.status] || DOC_STATUS.draft)}>{d.status}</span>{d.status === 'unpaid' && d.dueDate && isoDate(d.dueDate) < isoDate(Date.now()) && <div className="text-[11px] text-red-600 mt-1">Overdue</div>}</td>
          <td className="px-4 py-3"><div className="flex flex-wrap gap-1.5">{actions(d)}</div></td>
        </tr>)}
      </tbody></table></div>
  </div>;
}

function DocPreview({ kind, docId, leadId }) {
  const { setModalContent, toast, companyProfile: me } = useApp();
  const { store, convert } = useDocs();
  const pdfRef = useRef(null);
  const [busy, setBusy] = useState(false);
  const doc = store[kind][0].find(d => d.id === docId);
  if (!doc) return null;
  const k = DOC_KINDS[kind];
  const c = calcDoc(doc);
  const title = kind === 'invoice' && !c.taxLines.length ? 'INVOICE' : k.title;
  const download = async () => {
    setBusy(true);
    try {
      await html2pdf().set({ margin: 0, filename: `${doc.number}.pdf`, image: { type: 'jpeg', quality: 0.95 }, html2canvas: { scale: 2, useCORS: true }, jsPDF: { unit: 'mm', format: 'a4', orientation: 'portrait' }, pagebreak: { mode: ['css'], avoid: ['tr', '.keep'] } }).from(pdfRef.current).save();
      toast('PDF downloaded');
    } catch (e) { console.error(e); toast('PDF could not be made', 'error'); }
    setBusy(false);
  };
  const muted = { fontSize: '13px', color: '#475569', margin: '2px 0 0', whiteSpace: 'pre-line' };
  const th = a => ({ padding: '10px 8px', textAlign: a, color: '#fff', fontWeight: 600, fontSize: '12px' });
  const td = a => ({ padding: '11px 8px', textAlign: a, color: '#1e293b', verticalAlign: 'top' });
  return <div>
    <div className="flex flex-wrap items-center justify-between gap-2 p-5 border-b border-gray-100">
      <h2 className="text-lg font-bold text-gray-800">{k.one} {doc.number}</h2>
      <div className="flex flex-wrap items-center gap-2">
        {leadId && <button onClick={() => setModalContent(<LeadDetail leadId={leadId} />)} className="border border-gray-200 text-gray-600 px-4 py-2 rounded-lg text-sm font-medium hover:bg-gray-50">Back to lead</button>}
        {kind === 'proforma' && !['invoiced', 'cancelled'].includes(doc.status) && <button onClick={() => { const inv = convert('proforma', doc, 'invoice'); if (inv) setModalContent(<DocPreview kind="invoice" docId={inv.id} leadId={leadId} />); }} className="bg-green-600 hover:bg-green-700 text-white px-4 py-2 rounded-lg text-sm font-medium">Make invoice</button>}
        <button onClick={download} disabled={busy} className="bg-brand-500 hover:bg-brand-600 disabled:opacity-60 text-white px-4 py-2 rounded-lg text-sm font-medium"><i className={'fa-solid mr-2 ' + (busy ? 'fa-spinner fa-spin' : 'fa-download')}></i>{busy ? 'Making PDF...' : 'Download PDF'}</button>
        <button onClick={() => setModalContent(null)} aria-label="Close" className="text-gray-500 hover:text-gray-700 w-9 h-9"><i className="fa-solid fa-xmark text-lg"></i></button>
      </div>
    </div>
    <div className="p-4 bg-gray-100 overflow-auto max-h-[75vh]">
      <div ref={pdfRef} data-pdf style={{ width: '794px', minHeight: '1110px', margin: '0 auto', padding: '44px', background: '#fff', color: '#1e293b', fontFamily: "'DM Sans', sans-serif", boxSizing: 'border-box' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: '24px', marginBottom: '30px' }}>
          <div style={{ maxWidth: '390px' }}><div style={{ fontSize: '22px', fontWeight: 700, color: '#0B1120' }}>{me.name}</div><p style={muted}>{me.address}</p>{me.gstin && <p style={muted}>GSTIN: {me.gstin}</p>}<p style={muted}>{[me.phone, me.email].filter(Boolean).join('  |  ')}</p></div>
          <div style={{ textAlign: 'right' }}><div style={{ fontSize: '22px', fontWeight: 800, color: '#0B1120' }}>{title}</div><div style={{ fontSize: '15px', color: '#1a5fdb', fontWeight: 600 }}>{doc.number}</div><p style={muted}>Date: {fmtDate(doc.createdAt)}</p>{doc[k.dateKey] && <p style={muted}>{k.dateLabel}: {fmtDate(doc[k.dateKey])}</p>}{doc.sourceNumber && <p style={muted}>Ref: {doc.sourceNumber}</p>}{['paid', 'cancelled'].includes(doc.status) && <p style={{ fontSize: '15px', fontWeight: 800, marginTop: '6px', color: doc.status === 'paid' ? '#15803d' : '#b91c1c' }}>{doc.status.toUpperCase()}</p>}</div>
        </div>
        <div style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: '10px', padding: '16px', marginBottom: '26px' }}><div style={{ fontSize: '12px', fontWeight: 700, color: '#64748b' }}>Bill to</div><div style={{ fontSize: '16px', fontWeight: 600 }}>{doc.customerCompany || doc.customerName}</div>{doc.customerCompany && <p style={muted}>{doc.customerName}</p>}{doc.customerAddress && <p style={muted}>{doc.customerAddress}</p>}{doc.customerGstin && <p style={muted}>GSTIN: {doc.customerGstin}</p>}<p style={muted}>{[doc.customerPhone, doc.customerEmail].filter(Boolean).join('  |  ')}</p></div>
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '13px', marginBottom: '20px' }}>
          <thead><tr style={{ background: '#0B1120' }}><th style={th('left')}>#</th><th style={th('left')}>Product</th><th style={th('left')}>HSN/SAC</th><th style={th('right')}>Qty</th><th style={th('right')}>Rate</th>{c.discount > 0 && <th style={th('right')}>Disc.</th>}<th style={th('right')}>GST</th><th style={th('right')}>Amount</th></tr></thead>
          <tbody>{doc.items.map((it, i) => <tr key={i} style={{ borderBottom: '1px solid #e2e8f0' }}><td style={td('left')}>{i + 1}</td><td style={{ ...td('left'), fontWeight: 500 }}>{it.desc}{(it.extra || []).map((x, n) => <div key={n} style={{ fontSize: '11px', fontWeight: 400, color: '#475569' }}>{x.label}: {x.text}</div>)}</td><td style={td('left')}>{it.hsn || '-'}</td><td style={{ ...td('right'), whiteSpace: 'nowrap' }}>{it.qty} {it.unit || ''}</td><td style={td('right')}>{fmtMoney(it.rate)}</td>{c.discount > 0 && <td style={td('right')}>{itemDisc(it) ? itemDisc(it) + '%' : '-'}</td>}<td style={td('right')}>{doc.gstType === 'none' ? '-' : itemTax(it, doc) + '%'}</td><td style={{ ...td('right'), fontWeight: 600 }}>{fmtMoney(itemAmount(it))}</td></tr>)}</tbody>
        </table>
        <div className="keep" style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: '26px' }}><table style={{ fontSize: '13px', borderCollapse: 'collapse', minWidth: '280px' }}><tbody>
          {[...(c.discount > 0 ? [['Before discount', c.full], ['Discount', -c.discount]] : []), ['Subtotal', c.subtotal], ...c.taxLines.map(t => [t.label, t.amount])].concat(c.roundOff ? [['Round off', c.roundOff]] : []).map(([l, a], i) => <tr key={i}><td style={{ padding: '6px 0', color: '#475569' }}>{l}</td><td style={{ padding: '6px 0', textAlign: 'right' }}>{fmtMoney(a)}</td></tr>)}
          <tr style={{ borderTop: '2px solid #0B1120' }}><td style={{ padding: '10px 0', fontWeight: 700, fontSize: '15px' }}>Grand total</td><td data-grand style={{ padding: '10px 0', textAlign: 'right', fontWeight: 800, fontSize: '17px' }}>{fmtMoney(c.total)}</td></tr>
        </tbody></table></div>
        <div className="keep">{doc.notes && <><b style={{ fontSize: '13px' }}>Notes</b><p style={{ ...muted, marginBottom: '14px' }}>{doc.notes}</p></>}{me.bank && <><b style={{ fontSize: '13px' }}>Bank details</b><p style={{ ...muted, marginBottom: '14px' }}>{me.bank}</p></>}{kind === 'proforma' && <p style={muted}>This is a proforma invoice, not a tax invoice.</p>}</div>
      </div>
    </div>
  </div>;
}

// Products on a lead: adds up the lead value and makes a PI or invoice in one click.
function LeadProducts({ leadId, canEdit }) {
  const app = useApp();
  const { leads, setLeads, setModalContent, entityItems, currentUser, roles } = app;
  const { fromLead } = useDocs();
  const [tab, setTab] = useState('products');
  const lead = leads.find(l => l.id === leadId);
  if (!lead) return null;
  const items = lead.items || [];
  const patch = p => setLeads(prev => prev.map(l => l.id === leadId ? { ...l, ...p, updatedAt: Date.now() } : l));
  const make = kind => { const d = fromLead(kind, lead); if (d) setModalContent(<DocPreview kind={kind} docId={d.id} leadId={leadId} />); };
  const tabs = [['products', 'Products', validItems(items).length], ['docs', 'Documents', leadDocs(app, leadId).length], ['records', 'Purchases and expenses', entityItems.filter(r => r.leadId === leadId && canUserAccessLead(r, currentUser, roles, 'view')).length], ['files', 'Files', (lead.files || []).length]];
  return <div id="lead-products" className="px-6 py-4 border-b border-gray-100 overflow-y-auto shrink-0" style={{ maxHeight: '48vh' }}>
    <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
      <div><div className="text-xs text-gray-500">Lead value before GST: <b id="lead-value" className="text-gray-800">{fmtMoney(leadValue(lead))}</b></div></div>
      {canEdit && <div className="flex flex-wrap gap-2"><button onClick={() => make('quotation')} className="bg-brand-500 hover:bg-brand-600 text-white px-3 py-2 rounded-lg text-xs font-medium">Create quotation</button><button onClick={() => make('proforma')} className="bg-indigo-600 hover:bg-indigo-700 text-white px-3 py-2 rounded-lg text-xs font-medium">Create PI</button><button onClick={() => make('invoice')} className="bg-green-600 hover:bg-green-700 text-white px-3 py-2 rounded-lg text-xs font-medium">Create invoice</button></div>}
    </div>
    <div className="flex flex-wrap gap-1.5 mb-3">{tabs.map(([v, l, n]) => <button key={v} data-lead-tab={v} onClick={() => setTab(v)} className={PILL(tab === v)}>{l}{n > 0 ? ` (${n})` : ''}</button>)}</div>
    {tab === 'docs' ? <LeadDocuments lead={lead} /> : tab === 'records' ? <LeadRecords lead={lead} canEdit={canEdit} /> : tab === 'files' ? <LeadFiles lead={lead} canEdit={canEdit} /> : canEdit ? <>
      <label className="flex items-center gap-2 text-xs text-gray-500 mb-3">GST type<select value={lead.gstType || 'intra'} onChange={e => patch({ gstType: e.target.value })} className="border border-gray-200 rounded-lg px-2 py-1.5 text-xs bg-white">{Object.entries(GST_TYPES).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
      <VoiceBar doc={lead} onChange={patch} />
      <ItemRows items={items} gstType={lead.gstType || 'intra'} onChange={next => patch({ items: next })} />
      {items.length > 0 && <Totals doc={lead} />}
    </> : items.map((i, n) => <div key={n} className="flex justify-between text-sm text-gray-700 py-1"><span>{i.desc} x {i.qty}</span><span>{fmtMoney(itemAmount(i))}</span></div>)}
  </div>;
}

function CompanyDetailsView() {
  const { companyProfile, setCompanyProfile, currentUser, toast } = useApp();
  const [form, setForm] = useState(companyProfile);
  useEffect(() => { setForm(companyProfile); }, [companyProfile]);
  const admin = currentUser?.role === 'Admin';
  const save = () => { if (!form.name.trim()) return toast('Company name is required', 'error'); setCompanyProfile(form); toast('Company details saved'); };
  const F = (label, key, area) => <label className="block"><span className="text-xs font-medium text-gray-500 mb-1 block">{label}</span>{area ? <textarea rows={3} disabled={!admin} value={form[key] || ''} onChange={e => setForm({ ...form, [key]: e.target.value })} className={FIELD} /> : <input disabled={!admin} value={form[key] || ''} onChange={e => setForm({ ...form, [key]: e.target.value })} className={FIELD} />}</label>;
  return <div className="fade-in bg-white rounded-2xl p-6 border border-gray-100 shadow-sm max-w-2xl space-y-4">
    <p className="text-sm text-gray-600">These details are printed on every quotation, PI and invoice.</p>
    {F('Company name *', 'name')}{F('Address', 'address', true)}{F('GSTIN', 'gstin')}{F('Phone', 'phone')}{F('Email', 'email')}{F('Bank details', 'bank', true)}
    {admin && <button onClick={save} className="bg-brand-500 text-white px-6 py-2.5 rounded-xl text-sm font-medium hover:bg-brand-600">Save</button>}
  </div>;
}
