// Custom Entities: works like Smart Processes (SPA) in Bitrix24.
// An entity = its own fields, pipelines, stages, automations, views and menu item.
// Definitions are in `entities`, the records of all entities are in `entityItems`.

const ENTITY_ICONS = ['fa-cart-shopping', 'fa-wallet', 'fa-box', 'fa-truck', 'fa-warehouse', 'fa-file-contract', 'fa-handshake', 'fa-screwdriver-wrench', 'fa-headset', 'fa-calendar-check', 'fa-ship', 'fa-globe', 'fa-user-tie', 'fa-money-bill', 'fa-clipboard-list', 'fa-star'];
const STAGE_COLORS = ['#818CF8', '#38BDF8', '#FBBF24', '#FB923C', '#10B981', '#A78BFA'];
const RULE_TYPES = { assign: 'Change responsible person', field: 'Fill a field', comment: 'Add a comment', create: 'Create a record in another entity', move: 'Move to another stage', copy: 'Copy to another stage' };
const ITEM_FIXED = ['Title', 'Amount', 'Stage', 'Responsible person', 'Files', 'Lead'];
const ITEM_RESERVED = [...ITEM_FIXED, 'Name', 'Responsible', 'Number', 'Pipeline', 'Created'];
const FILES_FIELD = { id: 'files', name: 'Files', type: 'file', max: 5 };

const newPipeline = (name, stages) => ({ id: genId(), name, stages: (stages || [['New', '#818CF8'], ['In progress', '#38BDF8'], ['Done', '#059669', 'success'], ['Cancelled', '#F87171', 'failed']]).map(([label, color, type]) => ({ id: genId(), label, color, type: type || '' })) });

// Purchases and Expenses come ready-made because Tally needs them later.
function defaultEntities() {
  const stage = (id, label, color, type = '') => ({ id, label, color, type });
  return {
    entities: [
      { id: 'purchases', name: 'Purchases', single: 'Purchase', icon: 'fa-cart-shopping', system: true, active: true, order: 1, hasStages: true, hasItems: true, rules: [],
        pipelines: [{ id: 'pur_main', name: 'Purchases', stages: [stage('pur_new', 'New bill', '#818CF8'), stage('pur_check', 'Checking', '#38BDF8'), stage('pur_ok', 'Approved', '#FBBF24'), stage('pur_paid', 'Paid', '#059669', 'success'), stage('pur_no', 'Rejected', '#F87171', 'failed')] }] },
      { id: 'expenses', name: 'Expenses', single: 'Expense', icon: 'fa-wallet', system: true, active: true, order: 2, hasStages: true, hasItems: false, rules: [],
        pipelines: [{ id: 'exp_main', name: 'Expenses', stages: [stage('exp_new', 'New', '#818CF8'), stage('exp_ok', 'Approved', '#FBBF24'), stage('exp_paid', 'Paid', '#059669', 'success'), stage('exp_no', 'Rejected', '#F87171', 'failed')] }] }
    ],
    fields: [
      ['purchases', 'Supplier', 'text', true], ['purchases', 'Supplier GSTIN', 'text'], ['purchases', 'Bill number', 'text', true], ['purchases', 'Bill date', 'date', true],
      ['expenses', 'Category', 'select', true, ['Travel', 'Food', 'Rent', 'Salary', 'Electricity', 'Transport', 'Other']], ['expenses', 'Paid to', 'text', true], ['expenses', 'Bill date', 'date', true]
    ].map(([entity, name, type, inList, options], i) => ({ id: `f_${entity}_${i}`, entity, name, type, options: options || [], required: false, inList: !!inList, onPdf: false, hidden: false, order: i + 1 }))
  };
}

const activeEntities = entities => entities.filter(e => e.active !== false).sort((a, b) => (a.order || 0) - (b.order || 0));
const stagesOf = entity => entity.pipelines.flatMap(p => p.stages.map(s => ({ ...s, pipelineId: p.id, pipelineName: p.name })));
const itemValue = row => validItems(row.items).length ? calcDoc({ ...row, items: validItems(row.items) }).total : round2(Number(row.amount) || 0);
const itemsOf = (rows, entityId) => rows.filter(r => r.entityId === entityId);
const nextItemNo = rows => rows.reduce((m, r) => Math.max(m, Number(r.no) || 0), 0) + 1;
const act = (type, text, author) => ({ type, text, at: Date.now(), author });

// Runs the automations of the stage a record has just entered. It never starts a
// second round from its own result, so two automations cannot loop for ever.
function runRules(item, entity, ctx) {
  const extra = []; const done = [];
  let row = { ...item, custom: { ...(item.custom || {}) }, activities: [...(item.activities || [])] };
  const note = text => row.activities.push(act('stage', text, 'Automation'));
  const all = stagesOf(entity);
  const rules = (entity.rules || []).filter(r => r.stageId === row.stage);
  const order = { move: 2, copy: 1 }; // moving goes last, after the other actions of this stage
  rules.slice().sort((a, b) => (order[a.type] || 0) - (order[b.type] || 0)).forEach(r => {
    if (r.type === 'assign') { const u = ctx.users.find(x => x.id === r.userId && x.status !== 'removed'); if (u) { row.assignedTo = u.id; note(`Responsible person changed to ${u.name}`); done.push(`given to ${u.name}`); } }
    if (r.type === 'comment' && r.text) { row.activities.push(act('note', r.text, 'Automation')); done.push('comment added'); }
    if (r.type === 'field') { const f = ctx.customFields.find(x => x.id === r.fieldId && x.entity === entity.id); if (f) { row.custom[f.id] = r.value; note(`${f.name} set to ${fieldText(f, r.value)}`); done.push(`${f.name} filled`); } }
    if (r.type === 'create') {
      const to = ctx.entities.find(e => e.id === r.entityId && e.active !== false);
      if (to) {
        const no = nextItemNo([...itemsOf(ctx.items, to.id), ...itemsOf(extra, to.id)]);
        extra.push({ id: genId(), entityId: to.id, no, title: row.title, amount: itemValue(row), items: [], gstType: 'intra', stage: to.pipelines[0].stages[0].id, assignedTo: row.assignedTo, leadId: row.leadId || '', files: [], custom: {}, sourceId: row.id, createdAt: Date.now(), updatedAt: Date.now(), activities: [act('stage', `Created automatically from ${entity.single} #${row.no}`, 'Automation')] });
        note(`${to.single} #${no} created`); done.push(`${to.single} #${no} created`);
      }
    }
    if (r.type === 'move' || r.type === 'copy') {
      const to = all.find(s => s.id === r.toStageId); if (!to) return;
      const closed = to.type ? Date.now() : undefined;
      if (r.type === 'move') { row.stage = to.id; row.closedAt = closed; note(`Moved to ${to.pipelineName} > ${to.label}`); done.push(`moved to ${to.label}`); }
      else {
        const no = nextItemNo([...itemsOf(ctx.items, entity.id), ...itemsOf(extra, entity.id)]);
        extra.push({ ...row, custom: { ...row.custom }, id: genId(), no, stage: to.id, closedAt: closed, sourceId: row.id, createdAt: Date.now(), updatedAt: Date.now(), activities: [act('stage', `Copied from #${row.no}`, 'Automation')] });
        note(`Copied to ${to.pipelineName} > ${to.label}`); done.push(`copied to ${to.label}`);
      }
    }
  });
  return { row, extra, done };
}

function useEntityItems() {
  const { entities, entityItems, setEntityItems, customFields, users, currentUser, toast } = useApp();
  const ctx = { entities, items: entityItems, customFields, users };
  const author = currentUser?.name || 'System';
  const finish = (row, entity) => entity.hasStages ? runRules(row, entity, ctx) : { row, extra: [], done: [] };
  const tell = done => done.length && toast('Automation: ' + done.join(', '), 'info');
  const move = (id, stageId) => {
    const old = entityItems.find(r => r.id === id); const entity = old && entities.find(e => e.id === old.entityId);
    const to = entity && stagesOf(entity).find(s => s.id === stageId);
    if (!to || old.stage === stageId) return;
    const { row, extra, done } = finish({ ...old, stage: stageId, updatedAt: Date.now(), closedAt: to.type ? Date.now() : undefined, activities: [...(old.activities || []), act('stage', `Moved to ${to.label}`, author)] }, entity);
    setEntityItems(prev => [...prev.map(r => r.id === id ? row : r), ...extra]);
    tell(done);
  };
  // Returns the saved record, or null when it does not fit in the demo storage.
  const save = form => {
    const entity = entities.find(e => e.id === form.entityId);
    const no = form.no || nextItemNo(itemsOf(entityItems, entity.id));
    const clean = { ...form, no, title: (form.title || '').trim() || `${entity.single} #${no}`, items: validItems(form.items), updatedAt: Date.now() };
    clean.amount = itemValue(clean);
    let result;
    if (form.id) {
      const old = entityItems.find(r => r.id === form.id);
      result = { row: { ...clean, activities: [...(old?.activities || []), act('note', 'Details updated', author)] }, extra: [], done: [] };
    } else result = finish({ ...clean, id: genId(), createdAt: Date.now(), activities: [act('note', `${entity.single} created`, author)] }, entity);
    const next = [...entityItems.filter(r => r.id !== result.row.id), result.row, ...result.extra];
    if (!demoHasRoom(next, 'entityItems')) { toast('The demo storage in this browser is full. Remove some files first.', 'error'); return null; }
    setEntityItems(prev => [...prev.filter(r => r.id !== result.row.id), result.row, ...result.extra]);
    toast(`${entity.single} #${no} ${form.id ? 'updated' : 'created'}`); tell(result.done);
    return result.row;
  };
  const comment = (id, text) => setEntityItems(prev => prev.map(r => r.id === id ? { ...r, updatedAt: Date.now(), activities: [...(r.activities || []), act('note', text, author)] } : r));
  const remove = row => { setEntityItems(prev => prev.filter(r => r.id !== row.id)); toast(`#${row.no} deleted`, 'info'); };
  return { move, save, comment, remove };
}

const PILL = on => 'px-3 py-1.5 rounded-lg text-xs font-medium ' + (on ? 'bg-brand-500 text-white' : 'bg-gray-100 text-gray-600');
const StageTag = ({ stage }) => stage ? <span className="px-2.5 py-1 rounded-full text-xs font-semibold whitespace-nowrap" style={{ background: stage.color + '26', color: 'inherit', border: `1px solid ${stage.color}` }}>{stage.label}</span> : <span className="text-gray-400">-</span>;

// ---- One record: form ----
// The bill photo inside the form, so that a handwritten bill can be typed without switching windows.
function BillPhoto({ files, onHide }) {
  const pics = (files || []).filter(f => f.image && f.data), [at, setAt] = useState(0), [zoom, setZoom] = useState(1); const pic = pics[Math.min(at, pics.length - 1)]; if (!pic) return null;
  const B = (label, icon, run) => <button type="button" aria-label={label} title={label} onClick={run} className="w-9 h-9 rounded-lg bg-gray-100 text-gray-700 text-xs"><i className={'fa-solid ' + icon}></i></button>;
  return <div data-bill-photo className="sticky top-0 z-10 bg-white border border-gray-200 rounded-xl p-2 mb-5 shadow-md"><div className="flex items-center gap-2 mb-2"><span className="text-xs font-semibold text-gray-700 flex-1">Bill photo. Scroll inside it to see the rest.</span>{pics.length > 1 && B('Next photo', 'fa-chevron-right', () => setAt((at + 1) % pics.length))}{B('Smaller', 'fa-magnifying-glass-minus', () => setZoom(Math.max(0.5, zoom - 0.25)))}{B('Bigger', 'fa-magnifying-glass-plus', () => setZoom(Math.min(3, zoom + 0.25)))}{B('Hide the bill photo', 'fa-xmark', onHide)}</div>
    <div className="overflow-auto rounded-lg bg-gray-50" style={{ height: '32vh' }}><img src={pic.data} alt="Bill" style={{ width: zoom * 100 + '%', maxWidth: 'none', display: 'block' }} /></div></div>;
}

function ItemForm({ entity, initial, keepOpen }) {
  const { customFields, users, leads, roles, currentUser, setModalContent, toast, products, companyProfile, entityItems } = useApp();
  const { save } = useEntityItems();
  const fields = fieldsOf(customFields, entity.id), spends = entity.id === 'expenses', closed = entity.pipelines.flatMap(p => p.stages).filter(s => s.type === 'failed').map(s => s.id);
  const FIELD_NAMES = ['Supplier', 'Supplier GSTIN', 'Bill number', 'Bill date', 'Category', 'Paid to', 'Bill date'], ownField = n => fields.find(f => f.id === `f_${entity.id}_${n}`) || fields.find(f => sameText(f.name, FIELD_NAMES[n])), get = (row, n) => { const f = ownField(n); return f ? (row.custom || {})[f.id] : ''; };
  const others = itemsOf(entityItems, entity.id).filter(r => r.id !== initial?.id && !closed.includes(r.stage));
  const [form, setForm] = useState(() => ({ entityId: entity.id, title: '', amount: '', items: [], gstType: 'intra', stage: entity.pipelines[0].stages[0].id, assignedTo: currentUser?.id || '', leadId: '', files: [], custom: {}, ...initial }));
  const set = (k, v) => setForm(prev => ({ ...prev, [k]: v }));
  const lines = entity.hasItems && validItems(form.items).length > 0;
  const scans = entity.id === 'purchases', reads = scans || spends;
  const [scan, setScan] = useState(null); // { busy } while reading, then { bill, kept } or { error }
  const [photo, setPhoto] = useState(false);
  const ourGstin = String(companyProfile?.gstin || '').toUpperCase().trim();
  // Fills what is still empty. With `all`, also replaces what is already filled.
  const useExpense = raw => {
    const bill = raw.seen && !raw.total ? { ...raw, total: raw.seen, hand: false } : raw;
    const payee = learnPayee(others, get, bill.supplier), cat = learnCategory(others, get, payee, ownField(4)?.options || [], bill.text || bill.items.map(i => i.desc).join(' ')), learnt = [...(payee !== bill.supplier ? ['name'] : []), ...(cat.learnt ? ['category'] : [])];
    const problems = bill.problems.filter(p => /not very clear|Only the first|Bill date|Almost no text/.test(p)); if (!bill.supplier) problems.push('The name of the shop or person was not found.'); if (!cat.category) problems.push('Choose the category.'); if (!bill.total) problems.push('The amount was not found.');
    setForm(prev => { const custom = { ...prev.custom }, put = (n, v) => { const f = ownField(n); if (f && v && (bill.ai || isBlank(custom[f.id]))) custom[f.id] = v; }; put(5, payee); put(4, cat.category); put(6, bill.date); return { ...prev, custom, readSupplier: bill.supplier, title: prev.title.trim() ? prev.title : payee.slice(0, 80), amount: bill.total && (bill.ai || isBlank(prev.amount)) ? bill.total : prev.amount }; });
    setScan({ bill: { ...bill, problems, learnt } }); if (bill.hand || bill.ai) setPhoto(true);
  };
  const useBill = (raw, all) => {
    if (spends) return useExpense(raw); const bill = raw.learnt ? raw : learnPurchase(raw, others, get);
    const own = (name, i) => fields.find(f => f.id === 'f_purchases_' + i) || fields.find(f => sameText(f.name, name));
    const kept = [];
    setForm(prev => {
      const custom = { ...prev.custom }, next = { ...prev, custom, readSupplier: bill.readSupplier };
      [['Supplier', 0, bill.supplier], ['Supplier GSTIN', 1, bill.gstin], ['Bill number', 2, bill.billNo], ['Bill date', 3, bill.date]].forEach(([name, i, v]) => { const f = own(name, i); if (f && v && (all || isBlank(custom[f.id]))) custom[f.id] = v; });
      if (!prev.title.trim() && bill.supplier) next.title = `${bill.supplier}${bill.billNo ? ' ' + bill.billNo : ''}`.slice(0, 80);
      if (bill.items.length && (all || !validItems(prev.items).length)) {
        const key = s => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
        next.items = bill.items.map(i => { const p = products.find(x => key(x.name) === key(i.desc)); return { ...i, ...(p ? { productId: p.id, desc: p.name, hsn: i.hsn || p.hsn } : {}) }; });
        next.gstType = bill.gstType; next.roundOff = 0; next.roundMode = '';
        const gap = round2(bill.total - calcDoc(next).total); if (bill.total && Math.abs(gap) <= 1) next.roundOff = gap;
      }
      if (bill.hand && !validItems(prev.items).length) { next.items = [{ ...blankItem(), ...(bill.noGst ? { tax: 0 } : {}) }]; if (bill.noGst) next.gstType = 'none'; }
      if (bill.total && (all || isBlank(prev.billTotal))) next.billTotal = bill.total;
      return next;
    });
    if (validItems(form.items).length || fields.some(f => !isBlank(form.custom[f.id]))) kept.push(1);
    setScan({ bill, kept: !all && kept.length > 0 }); if (bill.hand) setPhoto(true);
  };
  const readBill = async files => {
    const good = files.filter(canScan); if (!reads || !files.length) return;
    if (!good.length) return setScan({ error: 'This kind of file is saved but cannot be read. To fill the values, upload the bill as a PDF or a photo.' });
    setScan({ busy: 'Opening the bill...' });
    try { useBill(await scanBill(good, ourGstin, busy => setScan({ busy }))); }
    catch (e) { console.warn(e); setScan({ error: /password|could not be opened/i.test(e.message || '') ? e.message : 'The bill could not be read. Check your internet and try again, or type the values.' }); }
  };
  const pic = (form.files || []).find(f => f.image && f.data), canAsk = reads && pic && !scan?.busy && !scan?.bill?.ai && (scan?.bill ? scan.bill.hand || (spends ? !scan.bill.total : !scan.bill.fits) : !scan && !lines && (scans || isBlank(form.amount))); // printed bills that add up never need it
  const readHand = async () => {
    if (DEMO_MODE && !window.__handTest) return toast('In the demo this is switched off. Sign in to the real CRM to read handwriting.', 'error');
    setPhoto(true); setScan({ busy: 'Reading the handwriting. This can take up to a minute...' });
    try { useBill(handBill(await (window.__handTest || askHandwriting)(pic.data), ourGstin), true); } catch (e) { console.warn(e); setScan({ error: e.message, again: true }); }
  };
  const close = () => setModalContent(form.id ? <ItemDetail id={form.id} /> : null);
  const sumNow = lines ? itemValue(form) : 0, mismatch = lines && Number(form.billTotal) > 0 && Math.abs(sumNow - Number(form.billTotal)) > 0.01;
  // The same bill twice is a common mistake
  const billNo = learnKey(get(form, 2)), twin = scans ? billNo && learnKey(get(form, 0)).length > 2 && others.find(r => learnKey(get(r, 2)) === billNo && learnKey(get(r, 0)) === learnKey(get(form, 0))) : spends && learnKey(get(form, 5)).length > 2 && get(form, 6) && Number(form.amount) > 0 && others.find(r => learnKey(get(r, 5)) === learnKey(get(form, 5)) && get(r, 6) === get(form, 6) && Math.abs(itemValue(r) - Number(form.amount)) < 0.01);
  const typed = n => v => { // supplier or payee typed by hand
    if (n === 0) { const k = learnSupplier(others, get, v), g = ownField(1); if (k?.gstin && g && isBlank(form.custom[g.id])) { setForm(prev => ({ ...prev, custom: { ...prev.custom, [g.id]: k.gstin } })); toast('Supplier GSTIN filled from an earlier bill', 'info'); } }
    if (n === 5) { const c = ownField(4), k = learnCategory(others, get, v, c?.options || []); if (c && k.learnt && isBlank(form.custom[c.id])) { setForm(prev => ({ ...prev, custom: { ...prev.custom, [c.id]: k.category } })); toast(`Category filled as last time: ${k.category}`, 'info'); } } };
  const names = n => [...new Set(others.map(r => String(get(r, n) || '').trim()).filter(Boolean))].slice(0, 300), past = item => { const who = learnKey(get(form, 0)); return scans && who.length > 2 ? learnItem(others, item, r => learnKey(get(r, 0)) === who) : null; };
  const doubt = twin ? `${entity.single} #${twin.no} already has this ${scans ? 'bill number' : 'amount and date'} for ${get(form, scans ? 0 : 5)}` : scans && lines ? (mismatch ? `The products add up to ${fmtMoney(sumNow)}, but the bill says ${fmtMoney(form.billTotal)}` : scan?.bill && !form.billTotal ? 'The bill total is empty, so nothing could be checked' : '') : '', [sureOf, setSureOf] = useState(''); // a wrong bill is not saved by one quick click
  const submit = () => {
    if (scan?.busy) return toast('Please wait, the bill is still being read', 'error');
    if (!lines && form.amount !== '' && !(Number(form.amount) >= 0)) return toast('Amount must be 0 or more', 'error');
    if (validItems(form.items).some(i => !(Number(i.qty) > 0))) return toast('Quantity must be more than 0', 'error');
    const wrong = checkCustom(fields, form.custom); if (wrong) return toast(wrong, 'error');
    if (doubt && sureOf !== doubt) { setSureOf(doubt); return toast(`Not saved. ${doubt}. Correct it, or click "Save anyway".`, 'error'); }
    const custom = { ...form.custom }; fields.forEach(f => { if (f.type === 'url' && !isBlank(custom[f.id])) custom[f.id] = safeUrl(custom[f.id]); });
    const row = save({ ...form, custom }); if (row) setModalContent(<ItemDetail id={row.id} />);
  };
  const Box = (label, el) => <label className="block"><span className="text-xs font-medium text-gray-500 mb-1 block">{label}</span>{el}</label>;
  return <div className="p-6" data-item-form>
    <div className="flex items-center justify-between mb-5"><h2 className="text-lg font-bold text-gray-800">{form.id ? `Edit ${entity.single} #${form.no}` : `New ${entity.single}`}</h2><button onClick={close} aria-label="Close" className="w-9 h-9 text-gray-500 hover:text-gray-700"><i className="fa-solid fa-xmark text-lg"></i></button></div>
    {reads && <div data-scan className="border border-brand-200 bg-gray-50 rounded-xl p-4 mb-5">
      <div className="flex flex-wrap items-center gap-3"><div className="flex-1 min-w-[200px]"><div className="text-sm font-semibold text-gray-800">Fill from the bill</div><div className="text-xs text-gray-600">Choose a PDF or a clear photo. The values are filled in below for you to check.</div></div>
        {!scan?.busy && (form.files || []).some(canScan) && <button type="button" onClick={() => readBill(form.files)} className="border border-gray-200 bg-white text-gray-700 px-3 py-2 rounded-lg text-xs font-medium">Read saved bill</button>}
        {!photo && (form.files || []).some(f => f.image) && <button type="button" onClick={() => setPhoto(true)} className="border border-gray-200 bg-white text-gray-700 px-3 py-2 rounded-lg text-xs font-medium">Show bill photo</button>}</div>
      {scan?.busy && <p role="status" className="text-sm text-brand-600 mt-3"><i className="fa-solid fa-spinner fa-spin mr-2"></i>{scan.busy}</p>}
      {scan?.error && <p role="alert" className="text-sm text-red-600 mt-3">{scan.error}</p>}
      {(canAsk || (scan?.again && pic)) && <div data-ask-hand className="mt-3 flex flex-wrap items-center gap-3"><button type="button" onClick={readHand} className="bg-brand-500 text-white px-4 py-2 rounded-lg text-xs font-medium"><i className="fa-solid fa-pen-nib mr-2"></i>Read handwriting with AI</button><span className="text-xs text-gray-600 flex-1 min-w-[200px]">For handwritten bills. This sends the photo to Cloudflare AI. It is free up to a daily limit.</span></div>}
      {scan?.bill && <div data-scan-result className="mt-3 text-sm space-y-1">
        {spends && <p className={form.amount ? 'text-green-700 font-medium' : 'text-red-600 font-medium'}>{scan.bill.hand && !form.amount ? 'This bill looks handwritten. Look at the photo and type the values, or use AI.' : form.amount ? 'The values were filled in. Compare the amount with the bill before saving.' : 'Some values were read. Please complete the rest.'}</p>}
        {scan.bill.learnt?.length > 0 && <p data-learnt className="text-gray-700"><i className="fa-solid fa-check text-green-700 mr-1"></i>Filled from your earlier records: {scan.bill.learnt.join(', ')}.</p>}
        {!spends && <p className={mismatch || !lines || !form.billTotal ? 'text-red-600 font-medium' : 'text-green-700 font-medium'}>{scan.bill.hand && !lines ? 'This bill looks handwritten. The reader knows printed letters only, not handwriting.' : !lines ? 'Some values were read. Please complete the rest.' : !form.billTotal ? 'The bill total was not found, so the values could not be checked. Compare them with the bill.' : mismatch ? `Products, charges and GST add up to ${fmtMoney(sumNow)}, but the bill total is ${fmtMoney(form.billTotal)}. Please correct it.` : scan.bill.ai ? `The values add up to the bill total of ${fmtMoney(form.billTotal)}. Now compare them with the photo.` : `The values add up to the bill total of ${fmtMoney(form.billTotal)}. Please still check them before saving.`}</p>}
        {scan.bill.hand && !lines && scans && <p data-hand className="text-gray-700">{[...fields.filter(f => ['f_purchases_0', 'f_purchases_1', 'f_purchases_2', 'f_purchases_3'].includes(f.id) && !isBlank(form.custom[f.id])).map(f => f.name)].length ? 'The printed part was filled in. ' : ''}Look at the photo, check what is filled in, and type the rest: bill number, date, products and total. If the rate is for 100 kg, divide it by 100: 7500 becomes 75 per kg. The CRM then checks your total.</p>}
        {scan.bill.ai && <p data-ai-note className="text-gray-700 font-medium">• This was read from handwriting by AI, which can make mistakes. Compare every value with the photo.</p>}
        {scan.bill.photo && !spends && !scan.bill.hand && !scan.bill.ai && <p className="text-gray-700">• This was read from a photo. Compare the names, bill number and GSTIN with the bill.</p>}
        {scan.bill.problems.map((x, i) => <p key={i} className="text-gray-700">• {x}</p>)}
        {scan.kept && <button type="button" onClick={() => useBill(scan.bill, true)} className="border border-gray-200 bg-white text-gray-700 px-3 py-2 rounded-lg text-xs font-medium mt-1">Replace my values with the bill's values</button>}
      </div>}
    </div>}
    {reads && photo && <BillPhoto files={form.files} onHide={() => setPhoto(false)} />}
    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
      {reads && <FieldInput field={{ ...FILES_FIELD, name: 'Bill (PDF or photo)' }} value={form.files} onChange={v => set('files', v)} onPicked={readBill} />}
      {Box('Title', <input value={form.title} onChange={e => set('title', e.target.value)} placeholder={`Leave empty for "${entity.single} #..."`} className={FIELD} />)}
      {Box(lines ? 'Amount ₹ (added up from the products)' : 'Amount ₹', <input type="number" min="0" step="any" disabled={lines} value={lines ? itemValue(form) : form.amount} onChange={e => set('amount', e.target.value === '' ? '' : Number(e.target.value))} className={FIELD + ' disabled:opacity-60'} />)}
      {entity.hasStages && !form.id && Box('Stage', <select value={form.stage} onChange={e => set('stage', e.target.value)} className={FIELD}>{entity.pipelines.map(p => <optgroup key={p.id} label={p.name}>{p.stages.map(s => <option key={s.id} value={s.id}>{s.label}</option>)}</optgroup>)}</select>)}
      {Box('Responsible person', <select value={form.assignedTo || ''} onChange={e => set('assignedTo', e.target.value)} className={FIELD}><option value="">-- Select --</option>{users.filter(u => u.status !== 'removed').map(u => <option key={u.id} value={u.id}>{u.name}</option>)}</select>)}
      {Box('Lead (optional)', <select value={form.leadId || ''} onChange={e => set('leadId', e.target.value)} className={FIELD}><option value="">-- None --</option>{leads.filter(l => l.id === form.leadId || canUserAccessLead(l, currentUser, roles, 'view')).map(l => <option key={l.id} value={l.id}>{l.name}{l.company ? ` (${l.company})` : ''}</option>)}</select>)}
      {fields.map(f => { const n = reads && f.type === 'text' ? (scans ? [0] : [5]).find(x => ownField(x)?.id === f.id) : undefined; return <FieldInput key={f.id} field={f} value={form.custom[f.id]} onDone={n === undefined ? undefined : typed(n)} suggest={n === undefined ? undefined : names(n)} onChange={v => setForm(prev => ({ ...prev, custom: { ...prev.custom, [f.id]: v } }))} />; })}
      {scans && Box('Total printed on the bill ₹', <input type="number" min="0" step="any" value={form.billTotal ?? ''} onChange={e => set('billTotal', e.target.value === '' ? '' : Number(e.target.value))} className={FIELD} />)}
      {!reads && <FieldInput field={FILES_FIELD} value={form.files} onChange={v => set('files', v)} />}
    </div>
    {entity.hasItems && <div className="mt-5"><div className="flex flex-wrap items-center justify-between gap-2 mb-2"><span className="text-xs font-semibold text-gray-600">Products and charges</span><label className="flex items-center gap-2 text-xs text-gray-500">GST type<select value={form.gstType} onChange={e => set('gstType', e.target.value)} className="border border-gray-200 rounded-lg px-2 py-1.5 text-xs bg-white">{Object.entries(GST_TYPES).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label></div>
      {!reads && <VoiceBar doc={form} buying onChange={p => setForm(prev => ({ ...prev, ...p }))} />}
      <ItemRows items={form.items} gstType={form.gstType} buying past={past} onChange={v => set('items', v)} />{lines && <div className="mt-3"><RoundOff doc={{ ...form, items: validItems(form.items) }} bill={scans ? form.billTotal : 0} onChange={p => setForm(prev => ({ ...prev, ...p }))} /><Totals doc={{ ...form, items: validItems(form.items) }} />{mismatch && <p data-mismatch className="text-sm text-red-600 text-right mt-2">This does not match the bill total of {fmtMoney(form.billTotal)}.</p>}</div>}</div>}
    {twin && <p role="alert" data-twin className="text-sm text-red-600 mt-5">{doubt}. Is it the same bill?</p>}
    <div className="flex gap-3 mt-6"><button onClick={submit} className="bg-brand-500 text-white px-6 py-2.5 rounded-xl text-sm font-medium hover:bg-brand-600">{doubt && sureOf === doubt ? 'Save anyway' : 'Save'}</button><button onClick={close} className="bg-gray-100 text-gray-600 px-6 py-2.5 rounded-xl text-sm font-medium">Cancel</button></div>
  </div>;
}

// ---- One record: card with stage buttons and history ----
function ItemDetail({ id }) {
  const { entities, entityItems, customFields, users, leads, roles, currentUser, setModalContent } = useApp();
  const { move, comment, remove } = useEntityItems();
  const [text, setText] = useState('');
  const [asking, setAsking] = useState(false);
  const row = entityItems.find(r => r.id === id); const entity = row && entities.find(e => e.id === row.entityId);
  if (!row || !entity) return null;
  const canEdit = canUserAccessLead(row, currentUser, roles, 'edit');
  const fields = fieldsOf(customFields, entity.id); const lead = leads.find(l => l.id === row.leadId && canUserAccessLead(l, currentUser, roles, 'view'));
  const source = entityItems.find(r => r.id === row.sourceId); const sourceEntity = source && entities.find(e => e.id === source.entityId);
  const lines = validItems(row.items);
  const send = () => { if (text.trim()) { comment(id, text.trim()); setText(''); } };
  const when = ts => fmtDate(ts) + ', ' + new Date(ts).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });
  const Info = (label, val) => <div key={label}><div className="text-[11px] text-gray-500">{label}</div><div className="text-sm text-gray-800 break-words">{val}</div></div>;
  return <div data-item-detail>
    <div className="flex flex-wrap items-start justify-between gap-3 p-5 border-b border-gray-100">
      <div className="flex items-center gap-3 min-w-0"><div className="w-11 h-11 rounded-xl bg-brand-50 text-brand-600 flex items-center justify-center shrink-0"><i className={'fa-solid ' + entity.icon}></i></div><div className="min-w-0"><div className="text-xs text-gray-500">{entity.single} #{row.no}</div><h2 className="text-lg font-bold text-gray-800 break-words">{row.title}</h2></div></div>
      <div className="flex items-center gap-2">
        {canEdit && <button onClick={() => setModalContent(<ItemForm entity={entity} initial={row} keepOpen />)} className="border border-gray-200 text-gray-600 px-3 py-2 rounded-lg text-xs font-medium hover:bg-gray-50">Edit</button>}
        {currentUser?.role === 'Admin' && <button onClick={() => { if (!asking) return setAsking(true); setModalContent(null); remove(row); }} className="border border-gray-200 text-red-600 px-3 py-2 rounded-lg text-xs font-medium hover:bg-gray-50">{asking ? 'Click again to delete' : 'Delete'}</button>}
        <button onClick={() => setModalContent(null)} aria-label="Close" className="w-9 h-9 text-gray-500 hover:text-gray-700"><i className="fa-solid fa-xmark text-lg"></i></button>
      </div>
    </div>
    {entity.hasStages && <div className="px-5 py-4 border-b border-gray-100 space-y-2">{entity.pipelines.map(p => <div key={p.id}>{entity.pipelines.length > 1 && <div className="text-[11px] text-gray-500 mb-1">{p.name}</div>}<div className="flex flex-wrap gap-1.5">{p.stages.map(s => <button key={s.id} disabled={!canEdit} aria-pressed={row.stage === s.id} onClick={() => move(id, s.id)} className="px-3 py-1.5 rounded-lg text-xs font-medium border border-gray-200 text-gray-600" style={row.stage === s.id ? { background: s.color, borderColor: s.color, color: '#0B1120' } : {}}>{s.label}</button>)}</div></div>)}</div>}
    <div className="grid grid-cols-1 md:grid-cols-2">
      <div className="p-5 space-y-3 md:border-r border-gray-100">
        <div><div className="text-[11px] text-gray-500">Amount</div><div data-amount className="text-2xl font-bold text-gray-800">{fmtMoney(itemValue(row))}</div></div>
        {Info('Responsible person', users.find(u => u.id === row.assignedTo)?.name || '-')}
        {lead && Info('Lead', <button onClick={() => setModalContent(<LeadDetail leadId={lead.id} />)} className="text-brand-500 underline">{lead.name}</button>)}
        {source && sourceEntity && Info('Made from', <button onClick={() => setModalContent(<ItemDetail key={source.id} id={source.id} />)} className="text-brand-500 underline">{sourceEntity.single} #{source.no}</button>)}
        {fields.map(f => Info(f.name, <FieldValue field={f} value={(row.custom || {})[f.id]} />))}
        {Info('Files', <FieldValue field={FILES_FIELD} value={row.files} />)}
        {Info('Created', when(row.createdAt))}
      </div>
      <div className="p-5">
        {lines.length > 0 && <div className="mb-5"><div className="text-sm font-semibold text-gray-800 mb-2">Products and charges</div>{lines.map((i, n) => <div key={n} className="flex justify-between gap-3 text-sm text-gray-700 py-1"><span>{i.desc} <span className="text-gray-500">x {i.qty} {i.unit}</span></span><span className="whitespace-nowrap">{fmtMoney(itemAmount(i))}</span></div>)}<div className="mt-2"><Totals doc={{ ...row, items: lines }} /></div></div>}
        <div className="text-sm font-semibold text-gray-800 mb-2">Comments and history</div>
        {canEdit && <div className="flex gap-2 mb-4"><input value={text} onChange={e => setText(e.target.value)} onKeyDown={e => e.key === 'Enter' && send()} placeholder="Add a comment" className={FIELD} /><button onClick={send} className="bg-brand-500 text-white px-4 rounded-xl text-sm font-medium">Send</button></div>}
        <div className="space-y-3">{(row.activities || []).slice().reverse().map((a, i) => <div key={i} className="text-sm"><span className="font-medium text-gray-800">{a.author}</span> <span className="text-[11px] text-gray-500">{when(a.at)}</span><div className="text-gray-700 break-words">{a.text}</div></div>)}</div>
      </div>
    </div>
  </div>;
}

// ---- Kanban ----
function EntityKanban({ entity, pipeline, rows, fields }) {
  const { setModalContent, users } = useApp();
  const { move } = useEntityItems();
  const [drag, setDrag] = useState(null); const [over, setOver] = useState(null);
  return <div className="flex gap-4 overflow-x-auto pb-4">{pipeline.stages.map(s => {
    const list = rows.filter(r => r.stage === s.id); const rules = (entity.rules || []).filter(r => r.stageId === s.id).length;
    return <div key={s.id} data-stage={s.label} className={'kanban-col min-w-[260px] w-[260px] flex-shrink-0 rounded-xl p-2 ' + (over === s.id ? 'drag-over' : '')} onDragOver={e => { if (drag) { e.preventDefault(); setOver(s.id); } }} onDragLeave={() => setOver(null)} onDrop={e => { e.preventDefault(); if (drag) move(drag, s.id); setDrag(null); setOver(null); }}>
      <div className="px-1 mb-3"><div className="flex items-center gap-2"><span className="w-2.5 h-2.5 rounded-full" style={{ background: s.color }}></span><span className="text-sm font-semibold text-gray-700">{s.label}</span>{rules > 0 && <i className="fa-solid fa-bolt text-[11px] text-gray-500" title={`${rules} automation${rules > 1 ? 's' : ''}`}></i>}<span className="ml-auto text-xs text-gray-600 bg-gray-100 px-2 py-0.5 rounded-full">{list.length}</span></div><div className="text-xs text-gray-600 mt-1">{fmtMoney(list.reduce((t, r) => t + itemValue(r), 0))}</div></div>
      <div className="space-y-2">{list.map(r => <div key={r.id} data-card={r.title} draggable onDragStart={e => { e.dataTransfer.setData('text/plain', r.id); setDrag(r.id); }} onDragEnd={() => { setDrag(null); setOver(null); }} onClick={() => setModalContent(<ItemDetail id={r.id} />)} className="lead-card bg-white rounded-xl p-4 border border-gray-100 shadow-sm hover:shadow-md cursor-pointer">
        <div className="text-sm font-semibold text-gray-800 break-words">{r.title}</div><div className="text-base font-bold text-gray-800 mt-1">{fmtMoney(itemValue(r))}</div>
        {fields.filter(f => f.inList && f.type !== 'file' && !isBlank((r.custom || {})[f.id])).map(f => <div key={f.id} className="text-xs text-gray-600 mt-1 truncate">{f.name}: {fieldText(f, r.custom[f.id])}</div>)}
        <div className="flex items-center justify-between text-[11px] text-gray-500 mt-2"><span>{users.find(u => u.id === r.assignedTo)?.name || 'Nobody'}</span><span>{r.files?.length > 0 && <><i className="fa-solid fa-paperclip mr-1"></i>{r.files.length} </>}#{r.no}</span></div>
      </div>)}</div>
    </div>;
  })}</div>;
}

function inDates(ts, filter, from, to) {
  const n = new Date(), day = (y, m, d) => new Date(y, m, d).getTime(), y = n.getFullYear(), m = n.getMonth(), d = n.getDate();
  const range = { today: [day(y, m, d)], yesterday: [day(y, m, d - 1), day(y, m, d)], '7days': [day(y, m, d - 7)], '30days': [day(y, m, d - 30)], month: [day(y, m, 1)], last_month: [day(y, m - 1, 1), day(y, m, 1)], custom: [from ? fromIso(from) : 0, to ? fromIso(to) + 864e5 : Infinity] }[filter];
  return !range || (ts >= range[0] && ts < (range[1] || Infinity));
}

// ---- Excel for records ----
function readItemSheet(ws, entity, fields, startNo, user) {
  const raw = XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: '', blankrows: true }), shown = XLSX.utils.sheet_to_json(ws, { header: 1, raw: false, defval: '', blankrows: true });
  const cols = {}, ignored = [], rows = [], problems = [];
  (shown[0] || []).forEach((h, i) => { h = String(h).trim(); if (!h) return; const own = fields.find(f => f.type !== 'file' && sameText(f.name, h)); const key = own ? 'f:' + own.id : { title: 'title', name: 'title', amount: 'amount', stage: 'stage' }[h.toLowerCase()]; if (key && !(key in cols)) cols[key] = i; else ignored.push(h); });
  if (!('title' in cols) && !('amount' in cols)) return { error: 'The first row must have a "Title" or an "Amount" column.' };
  for (let r = 1; r < shown.length; r++) {
    if (!shown[r].some(c => String(c).trim())) continue;
    const text = k => k in cols ? String(shown[r][cols[k]] ?? '').trim() : ''; let wrong = '';
    const no = startNo + rows.length; const custom = {};
    const amount = text('amount') ? plainNumber(raw[r][cols.amount]) : 0; if (!(amount >= 0)) wrong = 'Amount must be 0 or more';
    const stage = text('stage') ? stagesOf(entity).find(s => sameText(s.label, text('stage'))) : stagesOf(entity)[0]; if (!stage) wrong = `Stage "${text('stage')}" does not exist`;
    for (const f of fields) { if (!text('f:' + f.id)) continue; const got = readFieldCell(f, text('f:' + f.id), raw[r][cols['f:' + f.id]]); if (got.error) wrong = got.error; else custom[f.id] = got.value; }
    wrong = wrong || checkCustom(fields, custom);
    if (wrong) { problems.push(`Row ${r + 1}: ${wrong}`); continue; }
    rows.push({ id: genId(), entityId: entity.id, no, title: text('title') || `${entity.single} #${no}`, amount: round2(amount), items: [], gstType: 'intra', stage: stage.id, closedAt: stage.type ? Date.now() : undefined, assignedTo: user?.id || '', leadId: '', files: [], custom, createdAt: Date.now(), updatedAt: Date.now(), activities: [act('note', 'Imported from Excel', user?.name || 'System')] });
  }
  return { rows, problems, ignored };
}

function ItemImport({ entity, fields, onClose }) {
  const { entityItems, setEntityItems, currentUser, toast } = useApp();
  const [plan, setPlan] = useState(null);
  const read = async e => {
    const file = e.target.files[0]; e.target.value = ''; if (!file) return;
    try { const wb = XLSX.read(new Uint8Array(await file.arrayBuffer()), { type: 'array' }); setPlan(readItemSheet(wb.Sheets[wb.SheetNames[0]], entity, fields, nextItemNo(itemsOf(entityItems, entity.id)), currentUser)); }
    catch (err) { console.warn(err); setPlan({ error: 'This file could not be read. Use an .xlsx, .xls or .csv file.' }); }
  };
  const apply = () => { if (!demoHasRoom([...entityItems, ...plan.rows], 'entityItems')) return toast('Too many records for the demo storage in this browser', 'error'); setEntityItems(prev => [...prev, ...plan.rows]); toast(`${plan.rows.length} imported`); onClose(); };
  return <div data-import className="bg-white rounded-2xl border border-gray-100 shadow-sm p-5 max-w-3xl">
    <div className="text-sm font-semibold text-gray-800 mb-1">Import {entity.name} from Excel</div><p className="text-xs text-gray-600 mb-4">Use "Export" to get the right columns. Every row becomes a new record. Automations do not run for imported rows.</p>
    <div className="flex gap-2"><label className="cursor-pointer bg-brand-500 text-white px-4 py-2 rounded-lg text-sm font-medium">Choose file<input type="file" accept=".xlsx,.xls,.csv" onChange={read} className="hidden" /></label><button onClick={onClose} className="bg-gray-100 text-gray-600 px-4 py-2 rounded-lg text-sm font-medium">Close</button></div>
    {plan?.error && <p className="text-sm text-red-600 mt-4">{plan.error}</p>}
    {plan?.rows && <div className="mt-4 text-sm text-gray-700 space-y-2"><p><b>{plan.rows.length}</b> new, <b>{plan.problems.length}</b> with problems.</p>{plan.ignored.length > 0 && <p className="text-xs text-gray-600">Columns not used: {plan.ignored.join(', ')}</p>}{plan.problems.length > 0 && <div className="text-xs text-red-600 max-h-40 overflow-y-auto">{plan.problems.slice(0, 100).map((x, i) => <div key={i}>{x}</div>)}</div>}{plan.rows.length > 0 && <button onClick={apply} className="bg-green-600 text-white px-4 py-2 rounded-lg text-sm font-medium">{plan.problems.length ? 'Import the correct rows' : 'Import'}</button>}</div>}
  </div>;
}

// ---- Page of one entity ----
function EntityView({ entityId }) {
  const { entities, entityItems, customFields, users, roles, currentUser, setModalContent, navigate } = useApp();
  const entity = entities.find(e => e.id === entityId);
  const admin = currentUser?.role === 'Admin';
  const [mode, setMode] = useState('kanban'); const [pipeId, setPipeId] = useState(''); const [search, setSearch] = useState('');
  const [date, setDate] = useState('all'); const [from, setFrom] = useState(''); const [to, setTo] = useState('');
  const [importing, setImporting] = useState(false); const [settings, setSettings] = useState(false); const [show, setShow] = useState(100);
  if (!entity || entity.active === false) return <p className="text-sm text-gray-600">This entity is turned off.</p>;
  if (settings) return <EntitySettings entity={entity} onClose={() => setSettings(false)} />;
  const fields = fieldsOf(customFields, entity.id), stages = stagesOf(entity), view = entity.hasStages ? mode : 'all';
  const pipeline = entity.pipelines.find(p => p.id === pipeId) || entity.pipelines[0];
  const q = search.trim().toLowerCase();
  const rows = itemsOf(entityItems, entity.id).filter(r => canUserAccessLead(r, currentUser, roles, 'view') && inDates(r.createdAt, date, from, to) && (view === 'all' || pipeline.stages.some(s => s.id === r.stage)) && (!q || [r.title, '#' + r.no, ...fields.map(f => fieldText(f, (r.custom || {})[f.id]))].some(x => String(x || '').toLowerCase().includes(q)))).sort((a, b) => b.createdAt - a.createdAt || b.no - a.no);
  const listFields = fields.filter(f => f.inList);
  const canCreate = admin || !!roles.find(r => r.id === currentUser?.role_id)?.permissions?.leads?.create;
  const exportRows = () => {
    const cols = fields.filter(f => f.type !== 'file');
    const ws = XLSX.utils.aoa_to_sheet([['Number', 'Title', 'Amount', ...(entity.hasStages ? ['Stage'] : []), 'Responsible person', 'Created', ...cols.map(f => f.name)], ...rows.map(r => [r.no, r.title, itemValue(r), ...(entity.hasStages ? [stages.find(s => s.id === r.stage)?.label || ''] : []), users.find(u => u.id === r.assignedTo)?.name || '', isoDate(r.createdAt), ...cols.map(f => { const v = (r.custom || {})[f.id]; return isBlank(v) ? '' : ['number', 'money'].includes(f.type) ? Number(v) : f.type === 'date' ? v : fieldText(f, v); })])]);
    const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, 'Records'); XLSX.writeFile(wb, entity.name.replace(/[^\w -]/g, '') + '.xlsx');
  };
  const Grey = (label, fn) => <button onClick={fn} className="border border-gray-200 bg-white text-gray-600 px-3 py-2 rounded-lg text-sm font-medium hover:bg-gray-50">{label}</button>;
  return <div className="fade-in flex flex-col gap-4">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="flex flex-wrap items-center gap-2">{entity.hasStages && <>{[['kanban', 'Kanban'], ['list', 'List'], ['all', 'All']].map(([v, l]) => <button key={v} onClick={() => setMode(v)} className={PILL(mode === v)}>{l}</button>)}{view !== 'all' && entity.pipelines.length > 1 && <select aria-label="Pipeline" value={pipeline.id} onChange={e => setPipeId(e.target.value)} className="border border-gray-200 rounded-lg px-3 py-1.5 text-sm bg-white">{entity.pipelines.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select>}</>}</div>
      <div className="flex flex-wrap gap-2">{admin && Grey('Settings', () => setSettings(true))}{admin && Grey('Import', () => setImporting(true))}{Grey('Export', exportRows)}{canCreate && <button onClick={() => setModalContent(<ItemForm entity={entity} initial={view !== 'all' ? { stage: pipeline.stages[0].id } : {}} keepOpen />)} className="bg-brand-500 hover:bg-brand-600 text-white px-4 py-2 rounded-lg text-sm font-medium">Add {entity.single}</button>}</div>
    </div>
    {importing && <ItemImport entity={entity} fields={fields} onClose={() => setImporting(false)} />}
    <div className="bg-white p-3 rounded-xl border border-gray-100 shadow-sm flex flex-wrap items-center gap-3">
      <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Search title, number or fields" className="flex-1 min-w-[200px] border border-gray-200 rounded-lg px-3 py-1.5 text-sm bg-white" />
      <select aria-label="Date" value={date} onChange={e => setDate(e.target.value)} className="border border-gray-200 rounded-lg px-3 py-1.5 text-sm bg-white">{[['all', 'Any date'], ['today', 'Today'], ['yesterday', 'Yesterday'], ['7days', 'Last 7 days'], ['30days', 'Last 30 days'], ['month', 'This month'], ['last_month', 'Last month'], ['custom', 'Choose dates']].map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
      {date === 'custom' && <><input type="date" aria-label="From" value={from} onChange={e => setFrom(e.target.value)} className="border border-gray-200 rounded-lg px-2 py-1.5 text-sm bg-white" /><input type="date" aria-label="To" value={to} onChange={e => setTo(e.target.value)} className="border border-gray-200 rounded-lg px-2 py-1.5 text-sm bg-white" /></>}
      <span data-total className="text-sm text-gray-700">{rows.length} records, <b>{fmtMoney(rows.reduce((t, r) => t + itemValue(r), 0))}</b></span>
    </div>
    {view === 'kanban' ? <EntityKanban entity={entity} pipeline={pipeline} rows={rows} fields={fields} /> : <div className="bg-white rounded-2xl border border-gray-100 shadow-sm overflow-x-auto"><table className="w-full text-sm">
      <thead><tr className="bg-gray-50 text-left text-xs font-semibold text-gray-500">{['No.', 'Title', 'Amount', ...(entity.hasStages ? ['Stage'] : []), ...listFields.map(f => f.name), 'Responsible', 'Created'].map((h, i) => <th key={i} className="px-4 py-3 whitespace-nowrap">{h}</th>)}</tr></thead>
      <tbody>{!rows.length && <tr><td colSpan={6 + listFields.length} className="px-5 py-12 text-center text-sm text-gray-500">No records found.</td></tr>}{rows.slice(0, show).map(r => <tr key={r.id} data-row={r.title} onClick={() => setModalContent(<ItemDetail id={r.id} />)} className="border-t border-gray-100 hover:bg-gray-50 cursor-pointer"><td className="px-4 py-3 text-gray-500">#{r.no}</td><td className="px-4 py-3 font-medium text-gray-800">{r.title}</td><td className="px-4 py-3 font-semibold text-gray-800 whitespace-nowrap">{fmtMoney(itemValue(r))}</td>{entity.hasStages && <td className="px-4 py-3 text-gray-800"><StageTag stage={stages.find(s => s.id === r.stage)} /></td>}{listFields.map(f => <td key={f.id} className="px-4 py-3 text-gray-700" onClick={e => ['url', 'file'].includes(f.type) && e.stopPropagation()}><FieldValue field={f} value={(r.custom || {})[f.id]} /></td>)}<td className="px-4 py-3 text-gray-600">{users.find(u => u.id === r.assignedTo)?.name || '-'}</td><td className="px-4 py-3 text-gray-600 whitespace-nowrap">{fmtDate(r.createdAt)}</td></tr>)}</tbody></table></div>}
    {view !== 'kanban' && rows.length > show && <button onClick={() => setShow(show + 100)} className="text-sm text-brand-500 font-medium py-2 self-start">Show more ({rows.length - show} left)</button>}
  </div>;
}

// ---- Settings of one entity ----
function StagesEditor({ entity, patch }) {
  const { entityItems, toast } = useApp();
  const [drag, setDrag] = useState(null);
  const count = ids => itemsOf(entityItems, entity.id).filter(r => ids.includes(r.stage)).length;
  const setPipes = (pipelines, gone = []) => patch({ pipelines, rules: (entity.rules || []).filter(r => !gone.includes(r.stageId) && !gone.includes(r.toStageId)) });
  const edit = (pid, fn) => setPipes(entity.pipelines.map(p => p.id === pid ? fn(p) : p));
  const swap = (p, from, to) => { if (to < 0 || to >= p.stages.length || from === to) return; edit(p.id, x => { const s = x.stages.slice(); s.splice(to, 0, s.splice(from, 1)[0]); return { ...x, stages: s }; }); };
  const dropStage = (p, s) => {
    const n = count([s.id]); if (n) return toast(`${n} record${n > 1 ? 's are' : ' is'} in "${s.label}". Move first, then delete.`, 'error');
    if (p.stages.length < 2) return toast('A pipeline needs at least one stage', 'error');
    setPipes(entity.pipelines.map(x => x.id === p.id ? { ...x, stages: x.stages.filter(y => y.id !== s.id) } : x), [s.id]);
  };
  const dropPipe = p => {
    const ids = p.stages.map(s => s.id), n = count(ids); if (n) return toast(`${n} record${n > 1 ? 's are' : ' is'} in "${p.name}". Move first, then delete.`, 'error');
    if (entity.pipelines.length < 2) return toast('An entity needs at least one pipeline', 'error');
    setPipes(entity.pipelines.filter(x => x.id !== p.id), ids);
  };
  const Icon = (label, icon, fn, off) => <button title={label} aria-label={label} disabled={off} onClick={fn} className="w-8 h-9 text-gray-500 hover:text-gray-800 disabled:opacity-30"><i className={'fa-solid text-xs ' + icon}></i></button>;
  return <div><div className="grid grid-cols-1 lg:grid-cols-2 gap-5">{entity.pipelines.map(p => <div key={p.id} data-pipeline={p.name} className="bg-white rounded-2xl border border-gray-100 shadow-sm p-5">
    <div className="flex gap-2 mb-4"><input aria-label="Pipeline name" value={p.name} onChange={e => edit(p.id, x => ({ ...x, name: e.target.value }))} className={FIELD + ' font-semibold'} />{Icon('Delete pipeline', 'fa-trash-can', () => dropPipe(p))}</div>
    <div className="space-y-2">{p.stages.map((s, i) => <div key={s.id} draggable onDragStart={e => { if (/INPUT|SELECT/.test(document.activeElement?.tagName)) document.activeElement.blur(); e.dataTransfer.setData('text/plain', s.id); setDrag([p.id, i]); }} onDragEnd={() => setDrag(null)} onDragOver={e => { if (drag?.[0] === p.id) e.preventDefault(); }} onDrop={e => { e.preventDefault(); if (drag?.[0] === p.id) swap(p, drag[1], i); setDrag(null); }} className="flex items-center gap-1.5">
      <i className="fa-solid fa-grip-vertical text-gray-300 cursor-grab"></i><input type="color" aria-label="Stage colour" value={s.color} onChange={e => edit(p.id, x => ({ ...x, stages: x.stages.map(y => y.id === s.id ? { ...y, color: e.target.value } : y) }))} className="w-8 h-8 shrink-0 bg-transparent" />
      <input aria-label="Stage name" value={s.label} onChange={e => edit(p.id, x => ({ ...x, stages: x.stages.map(y => y.id === s.id ? { ...y, label: e.target.value } : y) }))} className={CELL} />
      <select aria-label="Stage type" value={s.type || ''} onChange={e => edit(p.id, x => ({ ...x, stages: x.stages.map(y => y.id === s.id ? { ...y, type: e.target.value } : y) }))} className={CELL} style={{ maxWidth: '110px' }}><option value="">Normal</option><option value="success">Success</option><option value="failed">Failed</option></select>
      {Icon('Move up', 'fa-arrow-up', () => swap(p, i, i - 1), i === 0)}{Icon('Move down', 'fa-arrow-down', () => swap(p, i, i + 1), i === p.stages.length - 1)}{Icon('Delete stage', 'fa-xmark', () => dropStage(p, s))}
    </div>)}</div>
    <button onClick={() => edit(p.id, x => ({ ...x, stages: [...x.stages, { id: genId(), label: 'New stage', color: STAGE_COLORS[x.stages.length % STAGE_COLORS.length], type: '' }] }))} className="text-xs text-brand-500 font-medium py-3"><i className="fa-solid fa-plus mr-1"></i>Add stage</button>
  </div>)}</div><button onClick={() => setPipes([...entity.pipelines, newPipeline('New pipeline')])} className="mt-4 bg-brand-500 text-white px-4 py-2 rounded-lg text-sm font-medium">Add pipeline</button></div>;
}

function RulesEditor({ entity, patch }) {
  const { entities, users, customFields, toast } = useApp();
  const stages = stagesOf(entity), fields = fieldsOf(customFields, entity.id).filter(f => f.type !== 'file'), others = activeEntities(entities).filter(e => e.id !== entity.id);
  const [form, setForm] = useState(null);
  const set = p => setForm(prev => ({ ...prev, ...p }));
  const name = id => { const s = stages.find(x => x.id === id); return s ? (entity.pipelines.length > 1 ? s.pipelineName + ' > ' : '') + s.label : '(deleted)'; };
  const people = users.filter(u => u.status !== 'removed'); const field = form && fields.find(f => f.id === form.fieldId);
  const save = () => {
    const f = form; if (!f.stageId) return toast('Choose a stage', 'error');
    if (f.type === 'assign' && !f.userId) return toast('Choose a person', 'error');
    if (f.type === 'comment' && !(f.text || '').trim()) return toast('Write the comment', 'error');
    if (f.type === 'field') { if (!field) return toast('Choose a field', 'error'); if (isBlank(f.value)) return toast('Choose the value', 'error'); const wrong = checkCustom([field], { [field.id]: f.value }); if (wrong) return toast(wrong, 'error'); }
    if (f.type === 'create' && !f.entityId) return toast('Choose an entity', 'error');
    if (['move', 'copy'].includes(f.type) && (!f.toStageId || f.toStageId === f.stageId)) return toast('Choose a different stage', 'error');
    if (f.type === 'move' && (entity.rules || []).some(r => r.type === 'move' && r.stageId === f.stageId)) return toast('This stage already has a "move" automation', 'error');
    patch({ rules: [...(entity.rules || []), { ...f, id: genId() }] }); setForm(null); toast('Automation added');
  };
  const say = r => ({ assign: () => `Responsible person becomes ${users.find(u => u.id === r.userId)?.name || '(removed)'}`, comment: () => `Add comment: "${r.text}"`, field: () => { const f = fields.find(x => x.id === r.fieldId); return f ? `Set ${f.name} to ${fieldText(f, r.value)}` : 'Fill a field (deleted)'; }, create: () => `Create a record in ${entities.find(e => e.id === r.entityId)?.name || '(deleted)'}`, move: () => `Move to ${name(r.toStageId)}`, copy: () => `Copy to ${name(r.toStageId)}` })[r.type]();
  const Pick = (label, key, opts) => <label className="block"><span className="text-xs font-medium text-gray-500 mb-1 block">{label}</span><select value={form[key] || ''} onChange={e => set({ [key]: e.target.value, ...(key === 'fieldId' ? { value: '' } : {}) })} className={FIELD}><option value="">-- Select --</option>{opts.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>;
  const stageOpts = stages.map(s => [s.id, name(s.id)]);
  return <div className="bg-white rounded-2xl border border-gray-100 shadow-sm p-5 max-w-4xl">
    <div className="flex items-center justify-between gap-3 mb-4"><p className="text-sm text-gray-600">These run by themselves when a record enters a stage.</p>{!form && <button onClick={() => setForm({ type: 'assign', stageId: stages[0].id })} className="bg-brand-500 text-white px-4 py-2 rounded-lg text-sm font-medium whitespace-nowrap">Add automation</button>}</div>
    {form && <div data-rule-form className="border border-brand-200 bg-gray-50 rounded-xl p-4 mb-4"><div className="grid grid-cols-1 md:grid-cols-2 gap-4">{Pick('When a record enters', 'stageId', stageOpts)}<label className="block"><span className="text-xs font-medium text-gray-500 mb-1 block">Do this</span><select value={form.type} onChange={e => setForm({ type: e.target.value, stageId: form.stageId })} className={FIELD}>{Object.entries(RULE_TYPES).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
      {form.type === 'assign' && Pick('Person', 'userId', people.map(u => [u.id, u.name]))}{form.type === 'create' && Pick('Entity', 'entityId', others.map(e => [e.id, e.name]))}{['move', 'copy'].includes(form.type) && Pick('To stage', 'toStageId', stageOpts)}{form.type === 'field' && Pick('Field', 'fieldId', fields.map(f => [f.id, f.name]))}
      {form.type === 'field' && field && <FieldInput key={field.id} field={{ ...field, name: 'Value', required: false }} value={form.value} onChange={value => set({ value })} />}
      {form.type === 'comment' && <label className="block"><span className="text-xs font-medium text-gray-500 mb-1 block">Comment</span><input value={form.text || ''} onChange={e => set({ text: e.target.value })} className={FIELD} /></label>}</div>
      <div className="flex gap-3 mt-4"><button onClick={save} className="bg-brand-500 text-white px-5 py-2.5 rounded-xl text-sm font-medium">Save automation</button><button onClick={() => setForm(null)} className="bg-gray-100 text-gray-600 px-5 py-2.5 rounded-xl text-sm font-medium">Close</button></div></div>}
    {!(entity.rules || []).length && !form && <p className="text-sm text-gray-500 py-6 text-center">No automations yet.</p>}
    <div className="divide-y divide-gray-100">{stages.flatMap(s => (entity.rules || []).filter(r => r.stageId === s.id)).map(r => <div key={r.id} className="flex items-center gap-3 py-3 text-sm"><StageTag stage={stages.find(s => s.id === r.stageId)} /><i className="fa-solid fa-arrow-right text-gray-400 text-xs"></i><span className="flex-1 text-gray-800">{say(r)}</span><button onClick={() => patch({ rules: entity.rules.filter(x => x.id !== r.id) })} className="text-red-600 text-xs font-medium px-2 py-2">Delete</button></div>)}</div>
  </div>;
}

function EntityGeneral({ entity, onSave, onClose }) {
  const { entities, toast } = useApp();
  const [form, setForm] = useState({ name: '', single: '', icon: ENTITY_ICONS[0], hasStages: true, hasItems: false, ...entity });
  const set = (k, v) => setForm(prev => ({ ...prev, [k]: v }));
  const save = () => {
    const name = form.name.trim(), single = form.single.trim() || form.name.trim();
    if (!name) return toast('Name is required', 'error');
    if (sameText(name, 'Products') || entities.some(e => e.id !== entity?.id && sameText(e.name, name))) return toast(`"${name}" already exists`, 'error');
    onSave({ name, single, icon: form.icon, hasStages: form.hasStages, hasItems: form.hasItems });
  };
  const Check = (k, title, sub) => <label className="flex items-start gap-3"><input type="checkbox" checked={form[k]} onChange={e => set(k, e.target.checked)} className="w-4 h-4 mt-1" /><span><span className="text-sm text-gray-800 block">{title}</span><span className="text-xs text-gray-500">{sub}</span></span></label>;
  return <div data-entity-form className="bg-white rounded-2xl border border-gray-100 shadow-sm p-5 max-w-3xl space-y-4">
    <div className="grid grid-cols-1 md:grid-cols-2 gap-4"><label className="block"><span className="text-xs font-medium text-gray-500 mb-1 block">Name in the menu *</span><input value={form.name} onChange={e => set('name', e.target.value)} placeholder="Shipments" className={FIELD} /></label><label className="block"><span className="text-xs font-medium text-gray-500 mb-1 block">Name of one record</span><input value={form.single} onChange={e => set('single', e.target.value)} placeholder="Shipment" className={FIELD} /></label></div>
    <div><span className="text-xs font-medium text-gray-500 mb-1 block">Icon</span><div className="flex flex-wrap gap-2">{ENTITY_ICONS.map(i => <button key={i} aria-label={i.slice(3)} aria-pressed={form.icon === i} onClick={() => set('icon', i)} className={'w-10 h-10 rounded-lg border ' + (form.icon === i ? 'bg-brand-500 border-brand-500 text-white' : 'bg-white border-gray-200 text-gray-600')}><i className={'fa-solid ' + i}></i></button>)}</div></div>
    {Check('hasStages', 'Pipelines and stages', 'Gives Kanban and automations. Without it, there is only a list.')}{Check('hasItems', 'Product rows', 'Records can hold products with quantity, rate and GST. The amount adds up by itself.')}
    <div className="flex gap-3"><button onClick={save} className="bg-brand-500 text-white px-5 py-2.5 rounded-xl text-sm font-medium">{entity ? 'Save' : 'Create'}</button>{onClose && <button onClick={onClose} className="bg-gray-100 text-gray-600 px-5 py-2.5 rounded-xl text-sm font-medium">Close</button>}</div>
  </div>;
}

function EntitySettings({ entity, onClose }) {
  const { setEntities, entityItems, toast } = useApp();
  const [tab, setTab] = useState('general');
  const patch = p => setEntities(prev => prev.map(e => e.id === entity.id ? { ...e, ...p } : e));
  const tabs = [['general', 'General'], ['fields', 'Fields'], ...(entity.hasStages ? [['stages', 'Pipelines and stages'], ['rules', 'Automations']] : [])];
  return <div className="fade-in"><div className="flex flex-wrap items-center gap-2 mb-5"><button onClick={onClose} className="text-sm text-brand-500 font-medium pr-2 py-1"><i className="fa-solid fa-arrow-left mr-1.5"></i>Back</button><span className="text-base font-bold text-gray-800 mr-2">{entity.name} settings</span>{tabs.map(([v, l]) => <button key={v} onClick={() => setTab(v)} className={PILL(tab === v)}>{l}</button>)}</div>
    {tab === 'fields' ? <FieldsManager entity={entity.id} rows={itemsOf(entityItems, entity.id)} fixed={ITEM_FIXED} reserved={ITEM_RESERVED} /> : tab === 'stages' && entity.hasStages ? <StagesEditor entity={entity} patch={patch} /> : tab === 'rules' && entity.hasStages ? <RulesEditor entity={entity} patch={patch} /> : <EntityGeneral entity={entity} onSave={p => { patch(p); toast('Saved'); }} />}
  </div>;
}

function EntitiesView() {
  const { entities, setEntities, entityItems, setCustomFields, products, currentUser, navigate, toast } = useApp();
  const [creating, setCreating] = useState(false); const [openId, setOpenId] = useState(null); const [asking, setAsking] = useState(null);
  if (currentUser?.role !== 'Admin') return <p className="text-sm text-gray-600">Only an Admin can manage entities.</p>;
  const open = entities.find(e => e.id === openId);
  if (open) return <EntitySettings entity={open} onClose={() => setOpenId(null)} />;
  const create = p => { const e = { ...p, id: genId(), active: true, system: false, rules: [], pipelines: [newPipeline(p.name)], order: Math.max(0, ...entities.map(x => x.order || 0)) + 1 }; setEntities(prev => [...prev, e]); setCreating(false); setOpenId(e.id); toast(`${e.name} created. It is now in the menu.`); };
  const remove = e => { if (asking !== e.id) return setAsking(e.id); setAsking(null); setEntities(prev => prev.filter(x => x.id !== e.id).map(x => ({ ...x, rules: (x.rules || []).filter(r => r.entityId !== e.id) }))); setCustomFields(prev => prev.filter(f => f.entity !== e.id)); toast(`${e.name} deleted`, 'info'); };
  const Card = (key, icon, name, sub, buttons, off) => <div key={key} data-entity={name} className={'bg-white rounded-2xl border border-gray-100 shadow-sm p-5 ' + (off ? 'opacity-60' : '')}><div className="flex items-center gap-3 mb-4"><div className="w-10 h-10 rounded-xl bg-brand-50 text-brand-600 flex items-center justify-center"><i className={'fa-solid ' + icon}></i></div><div><div className="font-semibold text-gray-800">{name}{off && ' (off)'}</div><div className="text-xs text-gray-500">{sub}</div></div></div><div className="flex flex-wrap gap-1.5">{buttons}</div></div>;
  const B = (label, fn, color = 'text-gray-600') => <button key={label} onClick={fn} className={'px-2.5 py-1.5 rounded-lg border border-gray-200 text-xs font-medium hover:bg-gray-50 ' + color}>{label}</button>;
  return <div className="fade-in">
    <div className="flex flex-wrap items-center justify-between gap-3 mb-5"><p className="text-sm text-gray-600">Create your own sections, each with its own fields, stages and automations.</p>{!creating && <button onClick={() => setCreating(true)} className="bg-brand-500 hover:bg-brand-600 text-white px-4 py-2 rounded-lg text-sm font-medium">Create entity</button>}</div>
    {creating && <div className="mb-5"><EntityGeneral onSave={create} onClose={() => setCreating(false)} /></div>}
    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
      {Card('products', 'fa-box', 'Products', `${products.length} products, no stages`, [B('Open', () => navigate('products'), 'text-brand-500')])}
      {entities.slice().sort((a, b) => (a.order || 0) - (b.order || 0)).map(e => { const n = itemsOf(entityItems, e.id).length, on = e.active !== false; return Card(e.id, e.icon, e.name, `${n} record${n === 1 ? '' : 's'}`, [on && B('Open', () => navigate('entity:' + e.id), 'text-brand-500'), B('Settings', () => setOpenId(e.id)), B(on ? 'Turn off' : 'Turn on', () => { setEntities(prev => prev.map(x => x.id === e.id ? { ...x, active: !on } : x)); toast(on ? `${e.name} is off. Its records are kept.` : `${e.name} is on again`, 'info'); }), !e.system && !n && B(asking === e.id ? 'Click again to delete' : 'Delete', () => remove(e), 'text-red-600')], !on); })}
    </div>
  </div>;
}

// ---- Tabs on a lead: documents, purchases and expenses, files ----
const leadDocs = (app, leadId) => ['quotation', 'proforma', 'invoice'].flatMap(kind => ({ quotation: app.quotations, proforma: app.proformas, invoice: app.invoices })[kind].filter(d => d.leadId === leadId).map(doc => ({ kind, doc }))).sort((a, b) => (b.doc.createdAt || 0) - (a.doc.createdAt || 0));

function LeadDocuments({ lead }) {
  const app = useApp();
  const docs = leadDocs(app, lead.id);
  if (!docs.length) return <p className="text-sm text-gray-500 py-3">No documents yet. Add products, then use the buttons above.</p>;
  return <div className="divide-y divide-gray-100">{docs.map(({ kind, doc }) => <button key={doc.id} data-lead-doc={doc.number} onClick={() => app.setModalContent(<DocPreview kind={kind} docId={doc.id} leadId={lead.id} />)} className="w-full flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5 text-left text-sm hover:bg-gray-50">
    <span className="font-medium text-brand-500">{doc.number}</span><span className="text-gray-600">{DOC_KINDS[kind].one}</span><span className="text-xs text-gray-500">{fmtDate(doc.createdAt)}</span><span className={'ml-auto px-2 py-0.5 rounded-full text-[11px] font-semibold capitalize ' + (DOC_STATUS[doc.status] || DOC_STATUS.draft)}>{doc.status}</span><span className="font-semibold text-gray-800">{fmtMoney(calcDoc(doc).total)}</span></button>)}</div>;
}

function LeadRecords({ lead, canEdit }) {
  const { entities, entityItems, setEntityItems, setLeads, roles, currentUser, setModalContent, toast } = useApp();
  const [pickFor, setPickFor] = useState(null); const [search, setSearch] = useState('');
  const author = currentUser?.name || 'System', active = activeEntities(entities);
  const linked = entityItems.filter(r => r.leadId === lead.id && canUserAccessLead(r, currentUser, roles, 'view'));
  const link = (row, on) => {
    const e = entities.find(x => x.id === row.entityId), label = `${e.single} #${row.no} (${row.title})`;
    setEntityItems(prev => prev.map(r => r.id === row.id ? { ...r, leadId: on ? lead.id : '', updatedAt: Date.now(), activities: [...(r.activities || []), act('note', `${on ? 'Attached to' : 'Removed from'} lead ${lead.name}`, author)] } : r));
    setLeads(prev => prev.map(l => l.id === lead.id ? { ...l, updatedAt: Date.now(), activities: [...(l.activities || []), act('note', `${label} ${on ? 'attached' : 'removed'}`, author)] } : l));
    toast(`${label} ${on ? 'attached' : 'removed from this lead'}`, on ? 'success' : 'info');
  };
  const entity = active.find(e => e.id === pickFor), q = search.trim().toLowerCase();
  const free = entity ? itemsOf(entityItems, entity.id).filter(r => !r.leadId && canUserAccessLead(r, currentUser, roles, 'edit') && (!q || `${r.title} #${r.no} ${Object.values(r.custom || {}).filter(v => typeof v === 'string').join(' ')}`.toLowerCase().includes(q))).sort((a, b) => b.createdAt - a.createdAt) : [];
  return <div className="space-y-4">
    {active.map(e => { const rows = linked.filter(r => r.entityId === e.id); return <div key={e.id} data-lead-entity={e.name}>
      <div className="flex flex-wrap items-center gap-2 mb-1"><span className="text-sm font-semibold text-gray-800"><i className={'fa-solid mr-2 text-gray-500 ' + e.icon}></i>{e.name}</span>{rows.length > 0 && <span className="text-xs text-gray-600">{fmtMoney(rows.reduce((t, r) => t + itemValue(r), 0))}</span>}
        {canEdit && <span className="ml-auto flex gap-1.5"><button onClick={() => setModalContent(<ItemForm entity={e} initial={{ leadId: lead.id }} keepOpen />)} className="border border-gray-200 rounded-lg px-2.5 py-1.5 text-xs font-medium text-brand-500 hover:bg-gray-50">Add new</button><button onClick={() => { setPickFor(pickFor === e.id ? null : e.id); setSearch(''); }} className="border border-gray-200 rounded-lg px-2.5 py-1.5 text-xs font-medium text-gray-600 hover:bg-gray-50">Attach existing</button></span>}</div>
      {rows.map(r => <div key={r.id} className="flex items-center gap-2 py-1.5 text-sm"><button onClick={() => setModalContent(<ItemDetail id={r.id} />)} className="text-brand-500 text-left">{r.title}</button><span className="text-xs text-gray-500">{e.hasStages ? stagesOf(e).find(s => s.id === r.stage)?.label : ''}</span><span className="ml-auto font-semibold text-gray-800">{fmtMoney(itemValue(r))}</span>{canUserAccessLead(r, currentUser, roles, 'edit') && canEdit && <button onClick={() => link(r, false)} title="Remove from this lead" aria-label={`Remove ${r.title} from this lead`} className="w-8 h-8 text-gray-400 hover:text-red-500"><i className="fa-solid fa-link-slash text-xs"></i></button>}</div>)}
      {!rows.length && pickFor !== e.id && <p className="text-xs text-gray-500">None attached.</p>}
      {pickFor === e.id && <div data-attach className="border border-brand-200 bg-gray-50 rounded-xl p-3 mt-2"><input autoFocus value={search} onChange={x => setSearch(x.target.value)} placeholder={`Search ${e.name.toLowerCase()} not attached to any lead`} className={CELL} />
        <div className="max-h-44 overflow-y-auto mt-2">{free.slice(0, 50).map(r => <button key={r.id} data-attach-row={r.title} onClick={() => link(r, true)} className="w-full flex justify-between gap-3 px-2 py-2 text-sm text-left text-gray-800 rounded-lg hover:bg-gray-100"><span>#{r.no} {r.title}</span><span className="font-semibold">{fmtMoney(itemValue(r))}</span></button>)}{!free.length && <p className="text-xs text-gray-500 px-2 py-2">Nothing found. Records attached to another lead are not shown.</p>}</div></div>}
    </div>; })}
  </div>;
}

function LeadFiles({ lead, canEdit }) {
  const { leads, setLeads, toast } = useApp();
  const setFiles = files => { const next = leads.map(l => l.id === lead.id ? { ...l, files, updatedAt: Date.now() } : l); if (!demoHasRoom(next, 'leads')) return toast('The demo storage in this browser is full. Remove some files first.', 'error'); setLeads(next); };
  return canEdit ? <FieldInput field={FILES_FIELD} value={lead.files} onChange={setFiles} /> : <FieldValue field={FILES_FIELD} value={lead.files} />;
}

// ---- Side menu with drag and drop. Each user has their own order. ----
function MenuList({ items, view, navigate, unread }) {
  const { menuOrders, setMenuOrders, currentUser } = useApp();
  const [drag, setDrag] = useState(null); const [over, setOver] = useState(null);
  const saved = menuOrders.find(m => m.id === currentUser?.id)?.groups || [];
  const defaults = []; items.forEach(n => { let g = defaults.find(x => x.g === n.g); if (!g) defaults.push(g = { g: n.g, ids: [] }); g.ids.push(n.id); });
  const placed = new Set(saved.flatMap(g => g.ids));
  // Start from the saved order; new menu items join the end of their own group.
  const groups = saved.map(g => ({ g: g.g, ids: g.ids.filter(id => items.some(n => n.id === id)) }));
  defaults.forEach(d => { const fresh = d.ids.filter(id => !placed.has(id)); const g = groups.find(x => x.g === d.g); if (g) g.ids.push(...fresh); else groups.push({ g: d.g, ids: fresh }); });
  const store = next => setMenuOrders(prev => [...prev.filter(m => m.id !== currentUser.id), { id: currentUser.id, groups: next }]);
  const drop = (group, beforeId) => {
    if (!drag) return;
    if (drag.group) { if (drag.group !== group) { const next = groups.filter(g => g.g !== drag.group); next.splice(next.findIndex(g => g.g === group), 0, groups.find(g => g.g === drag.group)); store(next); } }
    else if (drag.id !== beforeId) { const next = groups.map(g => ({ g: g.g, ids: g.ids.filter(id => id !== drag.id) })); const to = next.find(g => g.g === group); const at = beforeId ? to.ids.indexOf(beforeId) : 0; to.ids.splice(at < 0 ? to.ids.length : at, 0, drag.id); store(next); }
    setDrag(null); setOver(null);
  };
  const zone = (key, group, beforeId) => ({ onDragOver: e => { if (drag) { e.preventDefault(); setOver(key); } }, onDragLeave: () => setOver(null), onDrop: e => { e.preventDefault(); drop(group, beforeId); }, onDragEnd: () => { setDrag(null); setOver(null); } });
  const line = key => over === key ? { boxShadow: 'inset 0 2px 0 #38BDF8' } : {};
  return <nav className="flex-1 py-4 px-3 space-y-1 overflow-y-auto">
    {groups.map(({ g, ids }) => <React.Fragment key={g}>
      <div data-group={g} draggable title="Drag to move this group" onDragStart={e => { e.dataTransfer.setData('text/plain', g); setDrag({ group: g }); }} {...zone('g:' + g, g)} style={line('g:' + g)} className="text-[10px] font-semibold text-gray-500 uppercase tracking-wider px-3 mb-2 mt-4 cursor-grab">{g}</div>
      {ids.map(id => { const n = items.find(x => x.id === id); return <a key={id} data-menu={id} draggable onDragStart={e => { e.dataTransfer.setData('text/plain', id); setDrag({ id }); }} {...zone(id, g, id)} style={line(id)} onClick={() => navigate(id)} className={'nav-item ' + (view === id ? 'active' : '') + ' flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm text-gray-300 cursor-pointer'}><i className={n.icon + ' w-5 text-center ' + (n.ic || '')}></i>{n.label}{id === 'email' && unread > 0 && <span className="ml-auto bg-red-500 text-white text-[9px] px-1.5 py-0.5 rounded-full">{unread}</span>}</a>; })}
    </React.Fragment>)}
    {saved.length > 0 && <button onClick={() => setMenuOrders(prev => prev.filter(m => m.id !== currentUser.id))} className="text-xs text-gray-400 hover:text-white px-3 py-3">Reset menu order</button>}
  </nav>;
}
