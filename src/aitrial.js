// TEMPORARY: tries the AI on made-up sample bills on the live server. Needs a private key; only its hash is here. Remove after the trial.
async function aiTrial(req, env) {
  const u = new URL(req.url), k = u.searchParams.get('key') || '', h = [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(k)))].map(b => b.toString(16).padStart(2, '0')).join(''); if (h !== 'e54d8767263a6f6b184c4980a4dca7130e0c05f3be56104ded37d89974aa7f71') return reply(404, { error: 'Not found' });
  const n = Number(u.searchParams.get('n')), m = AI_MODELS[Number(u.searchParams.get('m') || 0)]; if (!(n >= 1 && n <= 12) || !m) return reply(400, { error: 'n, m' });
  const f = await env.ASSETS.fetch(new Request(new URL('/trial/' + n + '.jpg', u))), b = new Uint8Array(await f.arrayBuffer()); let s = ''; for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192));
  const t = Date.now(); try { const r = await aiRead(env, 'data:image/jpeg;base64,' + btoa(s), [m]); return reply(200, { n, m, ms: Date.now() - t, usage: r.usage, bill: r.bill }); } catch (e) { return reply(500, { n, m, ms: Date.now() - t, error: String(e.message).slice(0, 400) }); }
}
