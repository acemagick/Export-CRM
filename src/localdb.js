// Demo-mode database. It answers the same calls the app makes to Supabase, but
// keeps everything in this browser, so the screens do not change when going live.
const DEMO_DB_KEY = 'xcrmdb_v1';
const DEMO_SESSION_KEY = 'xcrmdb_session';
const DEMO_SINGLETONS = ['email_config', 'whatsapp_config', 'company_profile'];

function demoSeed() {
  const day = 864e5, now = Date.now();
  const wrap = rows => rows.map(r => ({ id: r.id, data: r }));
  const lead = (id, name, company, phone, email, interest, stage, age, items) => ({
    id, name, company, phone, email, interest, stage, budget: '', timeline: '', source: 'Website',
    assignedTo: 'u1', notes: '', address: '', gstin: '', gstType: 'intra', items,
    createdAt: now - age * day, updatedAt: now - day,
    closedAt: stage === 'won' ? now : undefined,
    activities: [{ type: 'note', text: 'Lead created', at: now - age * day, author: 'Demo Admin' }]
  });
  const it = (desc, hsn, qty, unit, rate, tax) => ({ desc, hsn, qty, unit, rate, tax });
  return {
    users: [
      { id: 'u1', name: 'Demo Admin', email: 'admin@demo.example', phone: '', role: 'Admin', role_id: null, status: 'active', memberships: [{ deptId: 'org_root', role: 'head', isPrimary: true }] },
      { id: 'u2', name: 'Demo Sales Agent', email: 'agent@demo.example', phone: '', role: 'Agent', role_id: 'r1', status: 'active', memberships: [{ deptId: 'org_sales', role: 'employee', isPrimary: true }] }
    ],
    roles: [{ id: 'r1', name: 'Sales Agent', description: 'Sees own leads', record_scope: 'own', is_system: false, permissions: { leads: { view: true, create: true, edit: true, delete: false, import: false, export: false }, whatsapp: { view: true, send: true }, company_structure: { view: true }, roles_permissions: { view: false } } }],
    invitations: [],
    org_departments: wrap([
      { id: 'org_root', name: 'Demo Company', parentId: null, headUserId: 'u1', deputyUserId: null },
      { id: 'org_sales', name: 'Sales', parentId: 'org_root', headUserId: null, deputyUserId: null }
    ]),
    pipelines: wrap(INITIAL_PIPELINES),
    tunnels: [],
    leads: wrap([
      lead('l1', 'Sample Customer A', 'Sample Builders', '+91 90000 00001', 'a@demo.example', 'Cement', 'new', 2, [it('Cement 50kg bag', '', 100, 'Bag', 380, 18), it('Steel rod 12mm', '', 50, 'Pcs', 640, 18)]),
      lead('l2', 'Sample Customer B', 'Sample Traders', '+91 90000 00002', 'b@demo.example', 'Tiles', 'contacted', 5, []),
      lead('l3', 'Sample Customer C', 'Sample Homes', '+91 90000 00003', 'c@demo.example', 'Paint', 'won', 9, [it('Wall paint 20L', '', 10, 'Tin', 3200, 18)])
    ]),
    products: wrap([
      { id: 'p1', name: 'Cement 50kg bag', code: 'CEM-50', unit: 'Bag', price: 380, tax: 18 },
      { id: 'p2', name: 'Steel rod 12mm', code: 'STL-12', unit: 'Pcs', price: 640, tax: 18 },
      { id: 'p3', name: 'Wall paint 20L', code: 'PNT-20', unit: 'Tin', price: 3200, tax: 18 },
      { id: 'p4', name: 'Cement loose', code: '', unit: 'Kg', price: 8, tax: 18 }
    ].map(p => ({ hsn: '', description: '', active: true, custom: {}, createdAt: now, ...p }))),
    custom_fields: wrap(defaultEntities().fields),
    entities: wrap(defaultEntities().entities),
    menu_orders: [],
    entity_items: wrap([
      { id: 'e1', entityId: 'purchases', no: 1, title: 'Cement bill', stage: 'pur_new', items: [it('Cement 50kg bag', '', 50, 'Bag', 340, 18), it('Loading charge', '', 1, 'Nos', 500, 18)], custom: { f_purchases_0: 'Sample Supplier', f_purchases_2: 'SB-101' } },
      { id: 'e2', entityId: 'purchases', no: 2, title: 'Paint bill', stage: 'pur_ok', amount: 24000, custom: { f_purchases_0: 'Sample Paints', f_purchases_2: 'SP-77' } },
      { id: 'e3', entityId: 'expenses', no: 1, title: 'Taxi to customer', stage: 'exp_new', amount: 850, custom: { f_expenses_4: 'Travel' } }
    ].map(r => ({ items: [], gstType: 'intra', leadId: '', files: [], assignedTo: 'u1', createdAt: now - day, updatedAt: now - day, activities: [{ type: 'note', text: 'Sample record', at: now - day, author: 'Demo Admin' }], ...r }))),
    quotations: [], proformas: [], invoices: [], calls: [], email_messages: [],
    email_config: [], whatsapp_config: [], company_profile: []
  };
}

// Checks that a change fits in the browser before it is accepted,
// so the demo never says "saved" when the browser is out of space.
function demoHasRoom(rows, cache = 'products') {
  if (!DEMO_MODE) return true;
  const test = 'xcrmdb_test';
  try {
    const old = (localStorage.getItem('exportcrm_' + cache) || '').length;
    // Rows are kept twice: in the demo database and in the screen cache.
    const extra = Math.max(0, JSON.stringify(rows).length - old) * 2 + 50000;
    localStorage.setItem(test, 'x'.repeat(extra)); localStorage.removeItem(test); return true;
  } catch (e) { try { localStorage.removeItem(test); } catch (e2) {} return false; }
}

// Adds what newer versions need to demo data saved earlier, without losing entries.
function demoUpgrade(db) {
  const fresh = demoSeed();
  if (!db.products) db.products = fresh.products;
  else if (!db.seedKg) { if (!db.products.some(r => r.id === 'p4')) db.products.push(fresh.products.find(r => r.id === 'p4')); }
  db.seedKg = true;
  if (!db.entities) { db.entities = fresh.entities; db.entity_items = fresh.entity_items; db.menu_orders = []; db.custom_fields = [...(db.custom_fields || []), ...fresh.custom_fields]; }
  return db;
}

function createDemoDb() {
  const read = () => {
    try { const raw = localStorage.getItem(DEMO_DB_KEY); if (raw) { const db = JSON.parse(raw); return demoUpgrade(db); } } catch (e) { if (createDemoDb.mem) return createDemoDb.mem; }
    const fresh = demoSeed(); write(fresh); return fresh;
  };
  const write = db => {
    createDemoDb.mem = db;
    try { localStorage.setItem(DEMO_DB_KEY, JSON.stringify(db)); return null; }
    catch (e) { return { message: 'Browser storage is full or blocked: data not saved.' }; }
  };
  const copy = x => JSON.parse(JSON.stringify(x));

  class Query {
    constructor(table) { this.table = table; this.op = 'select'; this.filters = []; this.one = null; }
    select() { return this; }
    insert(rows) { this.op = 'insert'; this.rows = [].concat(rows); return this; }
    upsert(rows) { this.op = 'upsert'; this.rows = [].concat(rows); return this; }
    update(patch) { this.op = 'update'; this.patch = patch; return this; }
    delete() { this.op = 'delete'; return this; }
    eq(k, v) { this.filters.push(r => r[k] === v); return this; }
    in(k, vs) { this.filters.push(r => vs.includes(r[k])); return this; }
    order(k) { this.sort = k; return this; }
    single() { this.one = 'single'; return this; }
    maybeSingle() { this.one = 'maybe'; return this; }
    run() {
      const db = read();
      let rows = db[this.table] || [];
      const hit = r => this.filters.every(f => f(r));
      let out, error = null;
      if (this.op === 'select') {
        out = rows.filter(hit);
        if (this.sort) out = out.slice().sort((a, b) => String(a[this.sort]).localeCompare(String(b[this.sort])));
      } else {
        if (this.op === 'insert' || this.op === 'upsert') {
          out = this.rows.map(r => ({ ...r, id: DEMO_SINGLETONS.includes(this.table) ? 'one' : (r.id || genId()) }));
          const ids = new Set(out.map(r => r.id));
          rows = [...rows.filter(r => !ids.has(r.id)), ...out];
        } else if (this.op === 'update') {
          rows = rows.map(r => hit(r) ? { ...r, ...this.patch } : r); out = rows.filter(hit);
        } else { out = rows.filter(hit); rows = rows.filter(r => !hit(r)); }
        error = write({ ...db, [this.table]: rows });
      }
      if (this.one) {
        if (!out.length) return { data: null, error: this.one === 'single' ? { message: 'Not found' } : error };
        return { data: copy(out[0]), error };
      }
      return { data: copy(out), error };
    }
    then(ok, bad) { return Promise.resolve().then(() => this.run()).then(ok, bad); }
  }

  // Tells this tab about changes made in another tab, as the online database would.
  const newChannel = () => {
    const calls = [];
    const listen = e => {
      if (e.key !== DEMO_DB_KEY || !e.newValue) return;
      let before = {}, after = {};
      try { before = JSON.parse(e.oldValue || '{}'); after = JSON.parse(e.newValue); } catch (err) { return; }
      calls.forEach(({ table, cb }) => {
        const old = new Map((before[table] || []).map(r => [r.id, r])), now = new Map((after[table] || []).map(r => [r.id, r]));
        now.forEach((r, id) => { if (JSON.stringify(old.get(id)) !== JSON.stringify(r)) cb({ eventType: old.has(id) ? 'UPDATE' : 'INSERT', new: r, old: old.get(id) || {} }); });
        old.forEach((r, id) => { if (!now.has(id)) cb({ eventType: 'DELETE', new: {}, old: r }); });
      });
    };
    const ch = { on(type, filter, cb) { calls.push({ table: filter.table, cb }); return ch; }, subscribe() { window.addEventListener('storage', listen); return ch; }, stop() { window.removeEventListener('storage', listen); } };
    return ch;
  };
  const session = () => { try { const id = localStorage.getItem(DEMO_SESSION_KEY); return id ? { user: { id } } : null; } catch (e) { return null; } };
  const no = { data: {}, error: { message: 'This is not available in demo mode.' } };
  return {
    from: t => new Query(t),
    channel: newChannel,
    removeChannel: ch => ch?.stop?.(),
    rpc: async () => ({ data: null, error: no.error }),
    auth: {
      getSession: async () => ({ data: { session: session() } }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
      signInWithPassword: async () => no, signUp: async () => no, verifyOtp: async () => no, resend: async () => no,
      signOut: async () => { try { localStorage.removeItem(DEMO_SESSION_KEY); } catch (e) {} return { error: null }; }
    }
  };
}

function DemoLogin() {
  const { setCurrentUser, setLoggedIn } = useApp();
  const enter = async () => {
    try { localStorage.setItem(DEMO_SESSION_KEY, 'u1'); } catch (e) {}
    await loadProfileIntoSession('u1', setCurrentUser, setLoggedIn);
  };
  const reset = () => {
    try { localStorage.removeItem(DEMO_DB_KEY); } catch (e) {}
    createDemoDb.mem = null; clearLocalCache(); window.location.reload();
  };
  const [ask, setAsk] = useState(false);
  return <div className="login-bg fixed inset-0 z-[200] flex items-center justify-center"><div className="w-full max-w-sm p-8">
    <div className="flex items-center gap-3 mb-8"><img src={LOGO_DATA_URI} alt="Acemagick" style={{ height: '34px', width: 'auto' }} /><span className="text-white text-2xl font-bold">Export CRM</span></div>
    <h2 className="text-2xl font-bold text-white mb-2">Demo mode</h2>
    <p className="text-gray-300 text-sm mb-6">Sample data only, saved in this browser. It is not connected to the live Acemagick CRM.</p>
    <button id="demo-enter" onClick={enter} className="w-full bg-brand-500 hover:bg-brand-600 text-white font-semibold py-3 rounded-xl text-sm">Open demo</button>
    <button onClick={() => ask ? reset() : setAsk(true)} className="w-full mt-3 text-gray-300 hover:text-white py-2 text-xs">{ask ? 'Click again to erase demo data and start fresh' : 'Reset demo data'}</button>
  </div></div>;
}
