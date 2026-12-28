// Integrations page. Tally: connect (makes the zip), choose the ledgers, and see what was sent.
// Live mode: the status comes from the database, the work is done by the server and the link beside Tally.
// Demo mode: the same sync rules run in the browser against a pretend Tally.

const TALLY_LEDGERS = [['sales', 'Sales ledger', /sales accounts/i, /^sales?\b|gst sales/i], ['purchase', 'Purchase ledger', /purchase accounts/i, /^purchases?\b/i], ['bank', 'Money received and paid in', /cash|bank/i, /./], ['cgst', 'CGST ledger', /duties/i, /cgst|central tax/i], ['sgst', 'SGST ledger', /duties/i, /sgst|state tax/i], ['igst', 'IGST ledger', /duties/i, /igst|integrated/i], ['round', 'Round off ledger', /./, /round/i], ['charges', 'Loading and freight ledger', /expense/i, /freight|loading|transport|cartage/i]];
const guessLedger = (key, list) => { const [, , parent, name] = TALLY_LEDGERS.find(l => l[0] === key); return (list.find(l => parent.test(l[1]) && name.test(l[0])) || (['sales', 'purchase'].includes(key) && list.find(l => parent.test(l[1]))) || (['cgst', 'sgst', 'igst', 'round'].includes(key) && list.find(l => name.test(l[0]))) || [''])[0]; };
const agoText = ts => { const s = Math.max(0, Math.round((Date.now() - ts) / 1000)); return s < 60 ? 'just now' : s < 3600 ? `${Math.round(s / 60)} min ago` : s < 86400 ? `${Math.round(s / 3600)} h ago` : fmtDate(ts); };

// Records that should go to Tally but are not there yet (the server uses the same rule)
function tallyWork({ conn, links, invoices, entityItems, entity, expense }) {
  const set = conn?.settings || {}, from = Number(set.fromTs) || conn?.createdAt || 0, paid = new Set(purchaseStages({ entity }).filter(s => s.type === 'success').map(s => s.id)), spent = new Set(set.exp === false ? [] : expenseStages({ expense }).filter(s => s.type === 'success').map(s => s.id)), open = (key, d, at) => { const l = links[key]; return l ? l.docAt !== d.updatedAt : at >= from; };
  if (!set.ready) return [];
  return [...invoices.filter(d => (d.status === 'paid' || (d.status === 'unpaid' && set.saleWhen === 'made')) && open('invoice:' + d.id, d, Math.max(d.createdAt || 0, d.paidAt || 0))).map(doc => ({ kind: 'invoice', doc })), ...itemsOf(entityItems, 'purchases').filter(r => paid.has(r.stage) && open('purchase:' + r.id, r, r.closedAt || r.updatedAt || 0)).map(doc => ({ kind: 'purchase', doc })), ...itemsOf(entityItems, 'expenses').filter(r => spent.has(r.stage) && open('expense:' + r.id, r, r.closedAt || r.updatedAt || 0)).map(doc => ({ kind: 'expense', doc }))].map(w => ({ ...w, link: links[tallyKey(w.kind, w.doc.id)] })).sort((a, b) => (a.doc.createdAt || 0) - (b.doc.createdAt || 0));
}

function useTallyLive() {
  const [data, setData] = useState(null), [fail, setFail] = useState('');
  const load = useCallback(async () => {
    const a = await supabase.from('tally_state').select('id,data'); if (a.error) { setFail(/tally_state|PGRST205|42P01/.test(`${a.error.code} ${a.error.message}`) ? 'update' : 'net'); return; }
    const links = {}; for (let at = 0; ; at += 1000) { const b = await supabase.from('tally_links').select('id,data').order('id').range(at, at + 999); if (b.error) { setFail('net'); return; } b.data.forEach(r => { links[r.id] = r.data; }); if (b.data.length < 1000) break; }
    const row = id => a.data.find(r => r.id === id)?.data; setFail(''); setData({ conn: row('conn'), names: row('names'), links, old: !(row('version')?.v >= 2) });
  }, []);
  useEffect(() => { load(); const t = setInterval(() => { if (!document.hidden) load(); }, 5000); return () => clearInterval(t); }, []);
  const call = async (fn, args) => { const { error } = await supabase.rpc(fn, args); if (error) { say(error.message, 'error'); return false; } await load(); return true; };
  return { ...data, loading: !data && !fail, fail, connect: key => call('tally_connect', { p_key: key }), disconnect: () => call('tally_disconnect', {}), settings: (s, again) => call('tally_settings', { p_settings: s, p_again: !!again }), retry: id => call('tally_retry', { p_id: id }) };
}

function useTallyDemo() {
  const { invoices, setInvoices, entityItems, setEntityItems, entities, customFields, products, currentUser } = useApp(), KEY = CACHE_PREFIX + 'tally';
  const [d, setD] = useState(() => { try { return JSON.parse(localStorage.getItem(KEY)) || { links: {} }; } catch (e) { return { links: {} }; } }), box = useRef(null); const now = { invoices, entityItems, entities, customFields, products }; box.current = { ...(box.current || {}), ...now, d: box.current?.d || d };
  const tally = useRef(null); if (!tally.current) tally.current = makePretendTally(d.tally);
  const keep = next => { box.current.d = next; setD(next); try { localStorage.setItem(KEY, JSON.stringify({ ...next, tally: tally.current })); } catch (e) { /* storage is full */ } };
  const step = () => {
    const b = box.current, x = b.d; if (!x.conn?.on || !x.running) return; const entity = b.entities.find(e => e.id === 'purchases'), expense = b.entities.find(e => e.id === 'expenses'), s = { conn: x.conn, names: { ledgers: [], items: [], units: [], vtypes: [], groups: [], ...(x.names || {}) }, entity, expense, fields: b.customFields, work: tallyWork({ conn: x.conn, links: x.links, invoices: b.invoices, entityItems: b.entityItems, entity, expense }) };
    const r = tallyNext(s); let next = { ...x, conn: { ...x.conn, ...(r.conn || {}) }, links: { ...x.links, ...Object.fromEntries((r.links || []).map(l => [l.id, l.data])) } };
    if (r.xml) {
      const docs = {}; b.invoices.forEach(i => { docs['invoice:' + i.id] = i; }); itemsOf(b.entityItems, 'purchases').forEach(i => { docs['purchase:' + i.id] = i; }); itemsOf(b.entityItems, 'expenses').forEach(i => { docs['expense:' + i.id] = i; });
      const o = tallyDone({ ...s, conn: next.conn }, tally.current.ask(r.xml), { links: Object.entries(next.links).map(([id, data]) => ({ id, data })), docs, products: b.products });
      const names = { ...s.names, ...(o.names || {}) }; (o.addNames || []).forEach(([k, row]) => { names[k] = [...names[k], row]; });
      next = { ...next, conn: { ...next.conn, ...o.conn }, names, links: { ...next.links, ...Object.fromEntries(o.links.map(l => [l.id, l.data])) } };
      const put = (kind, set) => { const list = o.docs.filter(z => z.kind === kind); if (list.length) set(prev => { let rows = prev; list.forEach(z => { if (rows.some(p => p.id === z.id)) rows = rows.map(p => (p.id === z.id ? { ...p, ...z.data } : p)); else if (z.isNew) { const no = z.data.number, taken = kind === 'invoice' && rows.some(p => p.number === no); rows = [...rows, { ...z.data, ...(kind === 'invoice' ? { number: taken ? 'T-' + no : no } : { no: nextItemNo(itemsOf(rows, kind === 'expense' ? 'expenses' : 'purchases')) }) }]; } }); return rows; }); };
      put('invoice', setInvoices); put('purchase', setEntityItems); put('expense', setEntityItems);
    } else if (!r.conn && !r.links?.length) return;
    keep(next);
  };
  useEffect(() => { const t = setInterval(step, 120); return () => clearInterval(t); }, []);
  const conn = p => ({ ...box.current.d, conn: { ...box.current.d.conn, ...p } });
  return { ...d, pretend: tally.current, running: d.running,
    connect: async () => { keep({ ...box.current.d, conn: { id: 'demo', owner: currentUser?.id, createdAt: Date.now(), startedOn: tallyDay(Date.now()), settings: {}, ...(box.current.d.conn || {}), on: true, job: null } }); return true; },
    disconnect: async () => { keep({ ...conn({ on: false }), running: false }); return true; }, start: () => keep({ ...box.current.d, running: true }),
    settings: async (s, again) => { const x = conn({ settings: s, checkAt: 0 }); if (again) x.conn.namesOf = null; keep(x); return true; },
    retry: async id => { const l = box.current.d.links[id]; keep({ ...conn({ checkAt: 0 }), links: { ...box.current.d.links, [id]: { ...l, docAt: '', status: 'sending', error: '', ...(l.main && l.origin !== 'tally' ? { main: { ...l.main, hash: '' } } : {}) } } }); return true; },
    look: () => keep(conn({ checkAt: 0 })) };
}

function IntegrationsView() {
  const [open, setOpen] = useState(false); const { currentUser } = useApp();
  if (currentUser?.role !== 'Admin') return <p className="text-sm text-gray-600">Only an Admin can open this page.</p>;
  if (open) return DEMO_MODE ? <TallyDemo onBack={() => setOpen(false)} /> : <TallyLive onBack={() => setOpen(false)} />;
  return <div className="fade-in grid grid-cols-1 md:grid-cols-3 gap-4"><div data-integration="tally" className="bg-white rounded-2xl border border-gray-100 shadow-sm p-5 flex flex-col gap-3">
    <div className="flex items-center gap-3"><div className="w-11 h-11 rounded-xl bg-gray-100 flex items-center justify-center text-brand-600"><i className="fa-solid fa-book"></i></div><h3 className="text-base font-bold text-gray-800">Tally</h3></div>
    <p className="text-sm text-gray-600 flex-1">Two-way sync with TallyPrime: invoices, purchases and expenses.</p>
    <button onClick={() => setOpen(true)} className="bg-brand-500 hover:bg-brand-600 text-white px-4 py-2.5 rounded-xl text-sm font-medium">Open</button></div></div>;
}
const TallyLive = p => <TallyPanel {...p} t={useTallyLive()} />;
const TallyDemo = p => <TallyPanel {...p} t={useTallyDemo()} />;

function TallyPanel({ t, onBack }) {
  const { invoices, entityItems, entities, customFields, toast } = useApp(), [busy, setBusy] = useState(false), [ask, setAsk] = useState(''), [tab, setTab] = useState('all'), [edit, setEdit] = useState(false);
  const c = t.conn, on = !!c?.on, set = c?.settings || {}, seen = on && c.seenAt && Date.now() - c.seenAt < 100000, entity = entities.find(e => e.id === 'purchases'), expense = t.old ? null : entities.find(e => e.id === 'expenses'), ready = on && set.ready;
  const card = 'bg-white rounded-2xl border border-gray-100 shadow-sm p-5 md:p-6 mb-5', Main = 'bg-brand-500 hover:bg-brand-600 disabled:opacity-60 text-white px-5 py-2.5 rounded-xl text-sm font-medium', Grey = 'border border-gray-200 bg-white text-gray-700 px-4 py-2.5 rounded-xl text-sm font-medium';
  const connect = async () => {
    setBusy(true); setAsk(''); const key = Array.from(crypto.getRandomValues(new Uint8Array(24)), x => x.toString(16).padStart(2, '0')).join('');
    if (await t.connect(key)) { const url = URL.createObjectURL(makeZip(tallyFiles(window.location.origin === 'null' ? 'https://your-crm.example' : window.location.origin, DEMO_MODE ? 'demo-file-without-a-real-key-000000000000000000' : key, DEMO_MODE))), a = document.createElement('a'); a.href = url; a.download = 'CRM-Tally-Link.zip'; a.click(); setTimeout(() => URL.revokeObjectURL(url), 5000); toast('The zip file is ready'); }
    setBusy(false);
  };
  const back = <button onClick={onBack} className="text-sm text-brand-500 font-medium mb-4"><i className="fa-solid fa-arrow-left mr-2"></i>Integrations</button>;
  if (t.loading) return <div>{back}<p className="text-sm text-gray-500">Loading...</p></div>;
  if (t.fail) return <div className="fade-in max-w-2xl">{back}<div className={card}><h3 className="text-lg font-bold text-gray-800 mb-2">{t.fail === 'update' ? 'The database needs one update first' : 'Could not load'}</h3>{t.fail === 'update' ? <ol className="text-sm text-gray-700 space-y-1 list-decimal pl-5"><li>Open your Export CRM project in Supabase.</li><li>Go to SQL Editor, then New query.</li><li>Paste the whole file "Export-CRM-Tally-Update.sql" and press Run.</li><li>It must say "Tally update is ready". Then come back here.</li></ol> : <p className="text-sm text-gray-600">Check your internet. It is tried again by itself.</p>}</div></div>;

  const waiting = ready ? tallyWork({ conn: c, links: t.links, invoices, entityItems, entity, expense }) : [];
  const rows = [...waiting.map(w => { const o = tallyDoc(w.kind, w.doc, { entity, expense, fields: customFields }); return { id: tallyKey(w.kind, w.doc.id), kind: w.kind, number: o.number, party: o.party, total: o.total, state: 'waiting', at: w.doc.updatedAt || 0 }; }), ...Object.entries(t.links || {}).filter(([id]) => !waiting.some(w => tallyKey(w.kind, w.doc.id) === id)).map(([id, l]) => ({ id, ...l, state: l.status === 'error' ? 'error' : l.status === 'ok' ? 'ok' : 'waiting' }))].sort((a, b) => (b.at || 0) - (a.at || 0));
  const count = s => rows.filter(r => r.state === s).length, list = rows.filter(r => tab === 'all' || r.state === tab), Badge = { ok: ['In Tally', 'bg-green-100 text-green-700', 'fa-check'], waiting: ['Waiting', 'bg-amber-100 text-amber-700', 'fa-clock'], error: ['Needs attention', 'bg-red-100 text-red-600', 'fa-circle-exclamation'] };
  const line = !on ? ['Not connected', 'bg-gray-300'] : !c.seenAt ? ['Waiting for the link to start on the Tally computer', 'bg-amber-400'] : !seen && !DEMO_MODE ? [`The Tally computer was last seen ${agoText(c.seenAt)}. Entries wait and are sent when it is back.`, 'bg-amber-400'] : c.problem ? [c.problem, 'bg-red-500'] : !set.ready ? ['Connected. Choose the settings below.', 'bg-amber-400'] : ['Connected and syncing', 'bg-green-500'];
  return <div className="fade-in max-w-5xl">{back}
    <div className={card}><div className="flex flex-wrap items-start justify-between gap-4"><div><h3 className="text-lg font-bold text-gray-800">Tally</h3><p data-tally-state role="status" className="text-sm text-gray-600 mt-1 flex items-center gap-2"><span className={'w-2.5 h-2.5 rounded-full shrink-0 ' + line[1]}></span>{line[0]}</p></div>
      <div className="flex flex-wrap gap-2">{!on ? <button onClick={connect} disabled={busy} className={Main}><i className="fa-solid fa-plug mr-2"></i>Connect and download zip</button> : <>{ready && <button onClick={() => setEdit(!edit)} className={Grey}>Settings</button>}<button onClick={() => (ask === 'key' ? connect() : setAsk('key'))} disabled={busy} className={Grey}>{ask === 'key' ? 'Yes, make a new key' : 'New key and zip'}</button><button onClick={async () => { if (ask !== 'off') return setAsk('off'); setAsk(''); await t.disconnect(); }} className={Grey + ' text-red-600'}>{ask === 'off' ? 'Click again to disconnect' : 'Disconnect'}</button></>}</div></div>
      {ask === 'key' && <p className="text-xs text-gray-600 mt-3">The old zip stops working. The person who looks after Tally must open the new one.</p>}
      {!on || !c.seenAt ? <ol className="mt-5 space-y-2 text-sm text-gray-700 list-decimal pl-5"><li>Click "Connect and download zip". You get <b>CRM-Tally-Link.zip</b>.</li><li>Give it to the person who looks after Tally. It contains the connection file (XML), a small link program and the steps.</li><li>They turn on Tally's XML connection and open "1-Start-Tally-Link" on the Tally computer. Nothing is installed.</li><li>This page shows "Connected". Then choose the company and ledgers here.</li></ol> : null}
      {on && !c.seenAt && <p className="text-xs text-gray-600 mt-4">The zip holds a secret key, so send it privately. Test first on a copy of the company.</p>}
      {DEMO_MODE && on && !t.running && <div className="mt-4 border border-dashed border-gray-300 rounded-xl p-4"><p className="text-sm text-gray-700 mb-3"><b>Demo only:</b> there is no real Tally here. Use a pretend Tally to see how it works.</p><button onClick={t.start} className={Main}>Start the pretend Tally</button></div>}
    </div>
    {on && t.old && <div data-tally-old className={card + ' border-amber-300'}><p className="text-sm text-gray-700"><b>Expenses are not syncing yet.</b> In Supabase, open SQL Editor and run the new "Export-CRM-Tally-Update.sql" once. Invoices and purchases keep working.</p></div>}
    {on && c.companies && (!set.ready || edit) && <TallySettings key={(set.company || '') + (c.namesOf || '')} t={t} card={card} Main={Main} Grey={Grey} onDone={() => setEdit(false)} />}
    {ready && <div className={card}>
      <div className="flex flex-wrap gap-2 mb-4">{[['all', 'All', rows.length], ['ok', 'In Tally', count('ok')], ['waiting', 'Waiting', count('waiting')], ['error', 'Needs attention', count('error')]].map(([v, l, n]) => <button key={v} data-tally-tab={v} onClick={() => setTab(v)} className={'px-3 py-1.5 rounded-lg text-xs font-medium ' + (tab === v ? 'bg-brand-500 text-white' : 'bg-gray-100 text-gray-600')}>{l} ({n})</button>)}</div>
      <div className="overflow-x-auto"><table className="w-full text-sm"><thead><tr className="text-left text-xs text-gray-500 border-b border-gray-200">{['Type', 'Number', 'Name', 'Total', 'Status', ''].map(h => <th key={h} className="py-2 px-2 font-semibold">{h}</th>)}</tr></thead>
        <tbody>{!list.length && <tr><td colSpan={6} className="py-10 text-center text-gray-500">{rows.length ? 'Nothing here.' : 'Nothing to sync yet. Mark an invoice as paid, or move a purchase or expense to Paid.'}</td></tr>}
          {list.slice(0, 200).map(r => <tr key={r.id} data-tally-row={r.id} className="border-b border-gray-100 align-top"><td className="py-2.5 px-2 text-gray-600 whitespace-nowrap">{{ purchase: 'Purchase', expense: 'Expense' }[r.kind] || 'Invoice'}{r.origin === 'tally' && <div className="text-[11px] text-gray-500">came from Tally</div>}</td><td className="py-2.5 px-2 font-medium text-gray-800">{r.number}{r.tallyNumber && r.tallyNumber !== r.number && r.kind === 'invoice' && <div className="text-[11px] text-red-600">Tally number: {r.tallyNumber}</div>}</td><td className="py-2.5 px-2 text-gray-700">{r.party}</td><td className="py-2.5 px-2 text-gray-800 whitespace-nowrap">{fmtMoney(r.total)}</td>
            <td className="py-2.5 px-2"><span className={'px-2 py-1 rounded-full text-xs font-semibold whitespace-nowrap ' + Badge[r.state][1]}><i className={`fa-solid ${Badge[r.state][2]} mr-1.5`}></i>{Badge[r.state][0]}</span>{r.state === 'error' && <div className="text-xs text-red-600 mt-1.5 max-w-xs">{r.error}</div>}{r.state === 'ok' && r.at && <div className="text-[11px] text-gray-500 mt-1">{agoText(r.at)}</div>}</td><td className="py-2.5 px-2 text-right">{r.state === 'error' && <button onClick={() => t.retry(r.id)} className="border border-gray-200 rounded-lg px-2.5 py-1.5 text-xs font-medium text-gray-700 whitespace-nowrap">Try again</button>}</td></tr>)}</tbody></table></div>
      <p className="text-xs text-gray-500 mt-4">Deleting or cancelling something in the CRM does not remove it from Tally. PIs are not sent.</p></div>}
    {DEMO_MODE && ready && <PretendTally t={t} card={card} Grey={Grey} />}
  </div>;
}

function TallySettings({ t, card, Main, Grey, onDone }) {
  const { customFields } = useApp(), cats = expenseField({ fields: customFields }, 4, 'Category').options || [], names = { ledgers: t.names?.ledgers || [], groups: t.names?.groups || [] };
  const c = t.conn, old = c.settings || {}, got = c.namesOf && c.namesOf === old.company, ledgers = (t.names?.ledgers || []), { toast } = useApp(), [sure, setSure] = useState(false);
  const [f, setF] = useState(() => ({ items: true, make: true, two: true, exp: true, cats: {}, saleWhen: 'paid', from: c.startedOn, ...old, ...Object.fromEntries(TALLY_LEDGERS.map(([k]) => [k, old[k] || (got ? guessLedger(k, ledgers) : '')])) })), set = (k, v) => setF(p => ({ ...p, [k]: v })), sel = 'w-full border border-gray-200 rounded-xl px-3 py-2.5 text-sm bg-white', L = ({ text, children }) => <label className="block"><span className="text-xs font-medium text-gray-500 mb-1 block">{text}</span>{children}</label>;
  const company = async name => { if (old.company && old.ready && name !== old.company && !sure) { setSure(name); return; } setSure(false); await t.settings({ ...f, company: name, ready: false }); };
  const save = async () => { const miss = TALLY_LEDGERS.filter(([k]) => ['sales', 'purchase', 'bank'].includes(k) && !f[k]).map(l => l[1]); if (miss.length) return toast('Choose: ' + miss.join(', '), 'error'); const day = fromIso(f.from); if (await t.settings({ ...f, company: old.company, ready: true, fromTs: day || c.createdAt })) { toast('Saved. Syncing has started'); onDone(); } };
  return <div data-tally-settings className={card}><h4 className="text-base font-bold text-gray-800 mb-1">Settings</h4><p className="text-sm text-gray-600 mb-4">Nothing is written to Tally until you press "Start syncing". Choose a <b>copy</b> of the company for the first test.</p>
    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
      {L({ text: 'Company open in Tally', children: <select aria-label="Company" value={old.company || ''} onChange={e => company(e.target.value)} className={sel}><option value="">Choose the company</option>{[...new Set([...(c.companies || []).map(x => x.name), ...(old.company ? [old.company] : [])])].map(n => <option key={n}>{n}</option>)}</select> })}
      {got && L({ text: 'Send what was paid or made from this date', children: <input type="date" value={f.from || ''} onChange={e => set('from', e.target.value)} className={sel} /> })}
      {sure && <p role="alert" className="md:col-span-2 text-sm text-red-600">Changing the company starts again: paid invoices and purchases from the date you choose are sent to "{sure}". <button onClick={() => company(sure)} className="underline font-medium">Yes, change it</button></p>}
      {old.company && !got && <p className="md:col-span-2 text-sm text-gray-600"><i className="fa-solid fa-spinner fa-spin mr-2"></i>Reading the ledgers of "{old.company}" from Tally...</p>}
      {got && TALLY_LEDGERS.map(([k, text]) => <React.Fragment key={k}>{L({ text: text + (['sales', 'purchase', 'bank'].includes(k) ? ' *' : ''), children: <select aria-label={text} value={f[k] || ''} onChange={e => set(k, e.target.value)} className={sel}><option value="">Not chosen</option>{ledgers.slice().sort((a, b) => a[0].localeCompare(b[0])).map(l => <option key={l[0]} value={l[0]}>{l[0]}{l[1] ? ` (${l[1]})` : ''}</option>)}</select> })}</React.Fragment>)}
      {got && L({ text: 'When does an invoice go to Tally?', children: <select value={f.saleWhen} onChange={e => set('saleWhen', e.target.value)} className={sel}><option value="paid">When it is paid</option><option value="made">As soon as it is made</option></select> })}
      {got && <div className="md:col-span-2 space-y-2 text-sm text-gray-700">{[['items', 'Send the products with quantity and rate (stock items). Switch off if the company keeps only accounts.'], ['make', 'Create stock items and expense ledgers that are missing in Tally'], ['two', 'Two-way: bring new and changed sales, purchases, expenses and payments from Tally to the CRM'], ['exp', 'Sync expenses']].map(([k, text]) => <label key={k} className="flex items-start gap-2"><input type="checkbox" checked={!!f[k]} onChange={e => set(k, e.target.checked)} className="mt-1" />{text}</label>)}</div>}
    </div>
    {got && f.exp !== false && cats.length > 0 && <div data-tally-cats className="mt-5"><p className="text-sm font-medium text-gray-800">Expense categories</p><p className="text-xs text-gray-600 mb-3">Choose the Tally ledger for each category. If you leave it, a ledger with the same name is used{f.make === false ? '.' : ', or made under Indirect Expenses.'}</p><div className="grid grid-cols-1 md:grid-cols-3 gap-4">{cats.map(k => <React.Fragment key={k}>{L({ text: k, children: <select aria-label={'Ledger for ' + k} value={(f.cats || {})[k] || ''} onChange={e => { const cats2 = { ...(f.cats || {}) }; if (e.target.value) cats2[k] = e.target.value; else delete cats2[k]; set('cats', cats2); }} className={sel}><option value="">Same name: {k}</option>{ledgers.filter(l => isExpenseLedger(l[0], names, f)).map(l => <option key={l[0]}>{l[0]}</option>)}</select> })}</React.Fragment>)}</div></div>}
    {got && <div className="flex flex-wrap gap-2 mt-5"><button onClick={save} className={Main}>{old.ready ? 'Save' : 'Start syncing'}</button><button onClick={() => t.settings({ ...old }, true)} className={Grey}>Read the ledgers again</button>{old.ready && <button onClick={async () => { await t.settings({ ...old, ready: false }); toast('Syncing is paused', 'info'); }} className={Grey}>Pause syncing</button>}</div>}
  </div>;
}

function PretendTally({ t, card, Grey }) {
  const T = t.pretend, { products } = useApp(), p = products.find(x => x.active !== false && Number(x.price) > 0), day = tallyDate(tallyDay(Date.now())), last = T.vouchers.filter(v => v.type === 'Sales' && !v.narration && !T.vouchers.some(r => r.type === 'Receipt' && r.lines[0].bill === v.number)).slice(-1)[0];
  const sale = () => { const qty = 5, net = round2(qty * p.price), half = round2(net * p.tax / 200), no = `T${T.vch}`; T.type({ type: 'Sales', date: day, number: no, party: 'Walk-in Traders', lines: [{ name: 'Walk-in Traders', amount: -round2(net + 2 * half), bill: no, billType: 'New Ref' }, { name: 'CGST', amount: half }, { name: 'SGST', amount: half }], stock: [{ name: p.name, qty, unit: T.items.find(i => i[0] === p.name)?.[1] || p.unit, rate: Number(p.price), disc: 0, amount: net, via: 'Sales' }] }); t.look(); };
  const receipt = () => { const a = -last.lines[0].amount; T.type({ type: 'Receipt', date: day, party: last.party, lines: [{ name: last.party, amount: a, bill: last.number, billType: 'Agst Ref' }, { name: 'Cash', amount: -a }] }); t.look(); };
  const spend = () => { if (!T.ledgers.some(l => l[0] === 'Travel')) T.ledgers.push(['Travel', 'Indirect Expenses']); T.type({ type: 'Payment', date: day, party: 'Travel', lines: [{ name: 'Travel', amount: -650 }, { name: 'Cash', amount: 650 }] }); t.look(); };
  return <div data-pretend className={card + ' border-dashed'}><div className="flex flex-wrap items-center justify-between gap-3 mb-3"><h4 className="text-base font-bold text-gray-800">Pretend Tally <span className="text-sm font-normal text-gray-500">(demo only)</span></h4><div className="flex flex-wrap gap-2">{p && <button onClick={sale} className={Grey}>Make a sale in Tally</button>}<button onClick={spend} className={Grey}>Pay an expense in Tally</button>{last && <button onClick={receipt} className={Grey}>Receive its payment in Tally</button>}</div></div>
    <div className="overflow-x-auto"><table className="w-full text-sm"><thead><tr className="text-left text-xs text-gray-500 border-b border-gray-200">{['Voucher', 'Number', 'Party', 'Amount', 'Made in'].map(h => <th key={h} className="py-2 px-2 font-semibold">{h}</th>)}</tr></thead><tbody>{!T.vouchers.length && <tr><td colSpan={5} className="py-6 text-center text-gray-500">No entries yet</td></tr>}{T.vouchers.slice().reverse().map(v => <tr key={v.masterId} className="border-b border-gray-100 text-gray-700"><td className="py-2 px-2">{v.type}</td><td className="py-2 px-2">{v.type === 'Purchase' ? v.ref : v.number}</td><td className="py-2 px-2">{v.party}</td><td className="py-2 px-2 whitespace-nowrap">{fmtMoney(Math.abs(v.lines[0].amount))}</td><td className="py-2 px-2">{v.narration ? 'CRM' : 'Tally'}</td></tr>)}</tbody></table></div></div>;
}
