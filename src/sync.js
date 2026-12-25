// Keeps the lists on screen and the database the same.
// Live mode: reads with the user's rights, writes only through save_rows / delete_rows.
// Demo mode: the same steps, against the browser storage.

const say = (msg, type) => window.dispatchEvent(new CustomEvent('crm-say', { detail: { msg, type } }));
const noInternet = e => !e.code && /fetch|network|load failed|timeout/i.test(e.message || '');
const syncWaiting = new Set(); // tables with changes that are not saved yet
const syncLoading = new Set(); // tables that have not loaded yet
const syncChanged = () => window.dispatchEvent(new Event('crm-sync'));
window.addEventListener('beforeunload', e => { if (!DEMO_MODE && syncWaiting.size) { e.preventDefault(); e.returnValue = ''; } });

async function loadRows(table) {
  if (DEMO_MODE) { const { data, error } = await supabase.from(table).select('*'); return { rows: (data || []).map(r => ({ ...r.data, id: r.id })), error }; }
  const rows = [];
  for (let at = 0; ; at += 1000) { // the server sends at most 1,000 rows at a time
    const { data, error } = await supabase.from(table).select('id,data').order('id').range(at, at + 999);
    if (error) return { rows, error };
    rows.push(...data.map(r => ({ ...r.data, id: r.id })));
    if (data.length < 1000) return { rows };
  }
}

// Sends only what changed. Returns what the server now has, also when it stops half way.
async function pushRows(table, base, next) {
  const had = new Map(base.map(r => [r.id, r])), now = new Map(next.map(r => [r.id, r])), fixed = [];
  const save = next.filter(r => !had.has(r.id) || (had.get(r.id) !== r && JSON.stringify(had.get(r.id)) !== JSON.stringify(r)));
  const gone = base.filter(r => !now.has(r.id)).map(r => r.id);
  for (let i = 0; i < save.length; i += 200) {
    const part = save.slice(i, i + 200), rows = part.map(r => ({ id: r.id, data: r }));
    const { data, error } = DEMO_MODE ? await supabase.from(table).upsert(rows) : await supabase.rpc('save_rows', { p_table: table, p_rows: rows });
    if (error) return { base: [...had.values()], fixed, error };
    part.forEach((r, n) => {
      const saved = DEMO_MODE ? r : { ...data[n].data, id: data[n].id };
      had.set(r.id, saved);
      if (saved.number !== r.number || saved.createdBy !== r.createdBy) fixed.push({ id: r.id, number: saved.number, createdBy: saved.createdBy });
    });
  }
  if (gone.length) {
    const { error } = DEMO_MODE ? await supabase.from(table).delete().in('id', gone) : await supabase.rpc('delete_rows', { p_table: table, p_ids: gone });
    if (error) return { base: [...had.values()], fixed, error };
    gone.forEach(id => had.delete(id));
  }
  return { base: [...had.values()], fixed };
}

function useSynced(table, first, { load, push, onEvent }) {
  const [state, setRaw] = useState(first);
  const s = useRef(null);
  if (!s.current) { s.current = { now: state, base: null, timer: null, busy: false, missed: false, told: false, dead: false }; syncLoading.add(table); }
  const put = useCallback(v => { s.current.now = v; setRaw(v); }, []);
  const mark = useCallback(() => { const q = s.current; if (q.timer || q.busy) syncWaiting.add(table); else syncWaiting.delete(table); syncChanged(); }, [table]);

  const refresh = useCallback(async () => {
    const q = s.current; q.missed = false;
    const { value, error } = await load();
    if (q.dead) return false;
    if (error) return error;
    if (q.timer || q.busy) { q.missed = true; return false; }
    q.base = value; put(value); return false;
  }, [load, put]);

  const flush = useCallback(async () => {
    const q = s.current;
    if (q.timer) { clearTimeout(q.timer); q.timer = null; }
    if (q.busy) { q.timer = setTimeout(flush, 200); return; }
    q.busy = true; mark();
    let res;
    try { res = await push(q.base, q.now); } catch (e) { res = { base: q.base, error: e }; }
    q.busy = false; q.base = res.base;
    if (res.fixed?.length) put(q.now.map(r => { const f = res.fixed.find(x => x.id === r.id); return f ? { ...r, ...(f.number !== undefined ? { number: f.number } : {}), createdBy: f.createdBy } : r; }));
    if (res.error && noInternet(res.error)) {
      if (!q.told) say('No internet. Your changes are kept and will be saved when it is back. Do not close this page.', 'error');
      q.told = true; if (!q.timer) q.timer = setTimeout(flush, 5000);
    } else if (res.error) {
      say('Not saved: ' + (res.error.message || 'unknown error'), 'error');
      if (q.timer) { clearTimeout(q.timer); q.timer = null; }
      await refresh(); // show what is really stored
    } else {
      if (q.told) { q.told = false; say('Internet is back. Everything is saved.'); }
      if (q.missed && !q.timer) await refresh();
    }
    mark();
  }, [push, put, mark, refresh]);

  useEffect(() => {
    const q = s.current; q.dead = false; let channel, again;
    const start = async () => {
      if (!DEMO_MODE) { const { data } = await supabase.auth.getSession(); if (!data?.session) return; }
      const error = await refresh();
      if (q.dead) return;
      if (error) { say('Could not load data. Trying again...', 'error'); again = setTimeout(start, 5000); return; }
      syncLoading.delete(table); syncChanged();
      channel = supabase.channel(table + '_sync').on('postgres_changes', { event: '*', schema: 'public', table }, payload => {
        if (q.timer || q.busy) { q.missed = true; return; } // read again after our own change is saved
        const v = onEvent(q.now, payload); q.base = onEvent(q.base, payload); put(v);
      }).subscribe();
    };
    start();
    const leave = () => { if (q.timer) flush(); };
    window.addEventListener('pagehide', leave);
    return () => { q.dead = true; clearTimeout(again); window.removeEventListener('pagehide', leave); if (channel) supabase.removeChannel(channel); };
  }, [table]);

  const set = useCallback(change => {
    const q = s.current; const next = typeof change === 'function' ? change(q.now) : change;
    if (next === q.now) return;
    put(next);
    if (q.base === null) return;
    if (q.timer) clearTimeout(q.timer);
    q.timer = setTimeout(flush, 600); mark();
  }, [put, flush, mark]);
  return [state, set];
}

function useSyncedTable(table, storageKey, seed) {
  const load = useCallback(async () => { const { rows, error } = await loadRows(table); return { value: rows, error }; }, [table]);
  const push = useCallback((base, next) => pushRows(table, base, next), [table]);
  const onEvent = useCallback((rows, p) => {
    if (p.eventType === 'DELETE') return rows.filter(r => r.id !== p.old?.id);
    const row = { ...p.new.data, id: p.new.id }; const at = rows.findIndex(r => r.id === row.id);
    return at < 0 ? [...rows, row] : rows.map((r, i) => i === at ? row : r);
  }, []);
  const [state, set] = useSynced(table, () => DEMO_MODE ? getStore(storageKey, seed) : [], { load, push, onEvent });
  useEffect(() => { if (DEMO_MODE) setStore(storageKey, state); }, [state, storageKey]);
  return [state, set];
}

function useSyncedSingleton(table, storageKey, seed) {
  const load = useCallback(async () => { const { data, error } = await supabase.from(table).select('*').maybeSingle(); return { value: { ...seed, ...(data?.data || {}) }, error }; }, [table]);
  const push = useCallback(async (base, next) => {
    const { error } = DEMO_MODE ? await supabase.from(table).upsert([{ data: next }]) : await supabase.rpc('save_rows', { p_table: table, p_rows: [{ id: 'one', data: next }] });
    return { base: error ? base : next, error };
  }, [table]);
  const onEvent = useCallback((v, p) => p.new?.data ? { ...seed, ...p.new.data } : v, []);
  const [state, set] = useSynced(table, () => DEMO_MODE ? getStore(storageKey, seed) : seed, { load, push, onEvent });
  useEffect(() => { if (DEMO_MODE) setStore(storageKey, state); }, [state, storageKey]);
  return [state, set];
}

// Small line at the bottom while something is still being saved.
function SyncStatus() {
  const [, redraw] = useState(0);
  useEffect(() => { const f = () => redraw(n => n + 1); window.addEventListener('crm-sync', f); return () => window.removeEventListener('crm-sync', f); }, []);
  return !DEMO_MODE && syncWaiting.size ? <div data-saving className="fixed bottom-3 right-4 z-[250] bg-gray-800 text-white text-xs px-3 py-2 rounded-lg">Saving...</div> : null;
}
function useAllLoaded() {
  const [ready, setReady] = useState(DEMO_MODE);
  useEffect(() => { const f = () => { if (!syncLoading.size) setReady(true); }; f(); window.addEventListener('crm-sync', f); return () => window.removeEventListener('crm-sync', f); }, []);
  return ready;
}
