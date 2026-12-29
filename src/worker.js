// The server part of the Tally link. The link program beside Tally calls these two addresses:
//   POST /tally/next   ->  the next XML request for Tally (or "wait")
//   POST /tally/done   <-  Tally's answer, exactly as Tally gave it
// The secret key of the link is checked by the database functions. No other secret is needed here.
// Everything else on this site is a normal file.
const DB = { url: SUPABASE_URL, key: SUPABASE_KEY };
async function db(env, fn, body) {
  const url = (env.SUPABASE_URL || DB.url) + '/rest/v1/rpc/' + fn, key = env.SUPABASE_KEY || DB.key;
  const r = await fetch(url, { method: 'POST', headers: { apikey: key, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  if (r.ok) return r.status === 204 ? null : r.json();
  const e = await r.json().catch(() => ({})); throw Object.assign(new Error(e.message || 'Database error ' + r.status), { wrongKey: /TALLY_KEY/.test(e.message || ''), missing: e.code === 'PGRST202' });
}
const save = (env, key, was, out) => db(env, 'tally_save', { p_key: key, p_was: was || '', p_conn: out.conn || {}, p_names: out.names || {}, p_add: out.addNames || [], p_links: out.links || [], p_docs: out.docs || [] });
const say = (status, text, headers = {}) => new Response(text, { status, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store', ...headers } });
const later = secs => say(200, '', { 'x-crm-wait': String(secs) });

async function next(env, key) {
  for (let turn = 0, names = false; turn < 4; turn++) {
    const s = await db(env, 'tally_load', { p_key: key, p_names: names }), was = s.conn.job?.id, r = tallyNext(s);
    if (r.needNames) { names = true; continue; }
    if (!r.conn && !r.links?.length && !r.xml) { if (Date.now() - (s.conn.seenAt || 0) > 30000) await save(env, key, was, { conn: { seenAt: Date.now() } }); return later(r.wait); }
    if (!(await save(env, key, was, r))) return later(3); // another copy of the link was faster
    if (r.xml) return new Response(r.xml, { headers: { 'content-type': 'text/xml; charset=utf-8', 'cache-control': 'no-store', 'x-crm-job': r.conn.job.id } });
    if (r.wait > 1) return later(r.wait);
  }
  return later(1);
}
async function done(env, key, req) {
  const id = req.headers.get('x-crm-job') || '', s = await db(env, 'tally_load', { p_key: key, p_names: true });
  if (!s.conn.job || s.conn.job.id !== id) return say(200, 'old');
  if (req.headers.get('x-tally') === 'offline') { await save(env, key, id, tallyOffline()); return say(200, 'ok'); }
  const raw = new Uint8Array(await req.arrayBuffer()); if (raw.length > 30e6) return say(413, 'Too large');
  const text = new TextDecoder(raw[0] === 0xff && raw[1] === 0xfe || raw[1] === 0 ? 'utf-16le' : 'utf-8').decode(raw), need = tallyNeeds(s.conn.job, text, s.names);
  const f = await db(env, 'tally_find', { p_key: key, p_ids: need.ids, p_guids: need.guids, p_bills: need.bills, p_products: s.conn.job.kind === 'pull' });
  await save(env, key, id, tallyDone(s, text, f)); return say(200, 'ok');
}
export default {
  async fetch(req, env) {
    const path = new URL(req.url).pathname; if (path === '/ai/bill') return aiBill(req, env); if (path === '/ai/trial') return aiTrial(req, env); if (!path.startsWith('/tally/')) return env.ASSETS.fetch(req);
    if (path === '/tally/hello') return say(200, 'CRM is ready');
    const key = req.headers.get('x-crm-key') || ''; if (req.method !== 'POST') return say(405, 'POST only'); if (key.length < 32) return say(401, 'No key');
    try { if (path === '/tally/next' && new URL(req.url).searchParams.has('check')) { await db(env, 'tally_load', { p_key: key, p_names: false }); return later(1); } // only a test, takes no work
      if (path === '/tally/next') return await next(env, key); if (path === '/tally/done') return await done(env, key, req); return say(404, 'Unknown address'); }
    catch (e) { console.error(e.message); return e.wrongKey ? say(401, 'This key is no longer valid') : say(503, e.missing ? 'The CRM database needs the Tally update' : 'Try again', { 'x-crm-wait': '30' }); }
  }
};
