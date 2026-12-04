// Yerel geliştirme sunucusu: sahte Supabase (REST + Storage) ve sahte yapay zekâ ile çalışır.
// Kullanım: node test/dev-server.js  ->  http://localhost:5066
process.env.SUPABASE_URL = 'http://localhost:5066/sb';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'sb_secret_test';
process.env.APP_URL = 'http://localhost:5066';
process.env.ANTHROPIC_API_KEY = process.env.NO_AI ? '' : 'test-key';
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import { fileURLToPath } from 'node:url';
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const api = await import('../api/index.js');

export const db = { us_users: [], us_reports: [], us_files: [], us_links: [], us_invites: [], us_shares: [], us_firms: [{ id: 'f1', name: 'BEENGET CAR RENTAL', aliases: ['beenget', 'quick rent a car bodrum'], supplier: true }], us_audit: [] };
const STORE = new Map(); let seq = 0;
globalThis.__aiCalls = [];

function filt(rows, params) {
  for (const [k, raw] of params) {
    if (['select', 'order', 'limit'].includes(k)) continue;
    const [op, ...rest] = raw.split('.'); const v = rest.join('.');
    rows = rows.filter((r) => {
      const x = r[k];
      if (op === 'eq') return String(x) === v;
      if (op === 'ilike') { const re = new RegExp('^' + v.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*') + '$', 'i'); return re.test(String(x ?? '')); }
      if (op === 'is') return v === 'null' ? x == null : x != null;
      return true;
    });
  }
  return rows;
}
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, opt = {}) => {
  const u = new URL(String(url)); const method = opt.method || 'GET';
  const resp = (d, s = 200) => new Response(d === null ? null : JSON.stringify(d), { status: s });
  const mockOut = (text) => {
    if (text.includes('gösterge paneli')) return { km: 12000 + globalThis.__aiCalls.length * 100, fuel: 60 };
    if (text.includes('İki fotoğraf')) return { new: text.includes('"Sağ yan"') ? [{ part: 'sağ ön kapı', type: 'göçük', severity: 'orta', box: [0.3, 0.3, 0.2, 0.2], conf: 0.9 }] : [], comparable: true };
    if (text.includes('kare')) return { frames: [{ i: 0, view: 'on', net: true }, { i: 2, view: 'sol', net: true }, { i: 4, view: 'arka', net: true }, { i: 6, view: 'sag', net: true }] };
    return { vehicle: true, damages: text.includes('"Ön"') ? [{ part: 'ön tampon', type: 'çizik', severity: 'hafif', box: [0.2, 0.5, 0.2, 0.1], conf: 0.8 }] : [], quality: 'iyi' };
  };
  if (u.hostname === 'api.anthropic.com') {
    const b = JSON.parse(opt.body); const text = b.messages[0].content.find((c) => c.type === 'text').text;
    globalThis.__aiCalls.push({ provider: 'anthropic', model: b.model, text: text.slice(0, 60), images: b.messages[0].content.length - 1 });
    return new Response(JSON.stringify({ content: [{ type: 'text', text: '```json\n' + JSON.stringify(mockOut(text)) + '\n```' }] }), { status: 200 });
  }
  if (u.hostname === 'generativelanguage.googleapis.com') {
    if (opt.headers['x-goog-api-key'] !== process.env.GEMINI_API_KEY) return resp({ error: { message: 'bad key' } }, 400);
    const b = JSON.parse(opt.body); const parts = b.contents[0].parts; const text = parts.find((x) => x.text).text;
    globalThis.__aiCalls.push({ provider: 'gemini', model: decodeURIComponent(u.pathname.split('/models/')[1].split(':')[0]), text: text.slice(0, 60), images: parts.length - 1 });
    return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(mockOut(text)) }] } }] }), { status: 200 });
  }
  if (u.hostname === 'api.resend.com') return resp({ id: 'm1' });
  if (!u.pathname.startsWith('/sb/')) return realFetch(url, opt);
  const p = u.pathname.slice(3);
  if (p.startsWith('/storage/v1/object/sign/usta/')) { const key = decodeURIComponent(p.split('/sign/usta/')[1]); return STORE.has(key) ? resp({ signedURL: '/object/sign/usta/' + key + '?token=x' }) : resp({ error: 'nf' }, 404); }
  if (p === '/storage/v1/object/usta' && method === 'DELETE') { for (const k of JSON.parse(opt.body).prefixes) STORE.delete(k); return resp([]); }
  if (p.startsWith('/storage/v1/object/usta/')) {
    const key = decodeURIComponent(p.split('/object/usta/')[1]);
    if (method === 'POST') { if (STORE.has(key)) return resp({ error: 'Duplicate' }, 409); STORE.set(key, Buffer.from(opt.body)); return resp({}); }
    return STORE.has(key) ? new Response(STORE.get(key), { status: 200 }) : resp({}, 404);
  }
  const table = p.replace('/rest/v1/', ''); const t = db[table];
  if (!t) return resp({ message: 'no table ' + table }, 404);
  const params = [...u.searchParams]; const body = opt.body ? JSON.parse(opt.body) : null;
  if (method === 'GET') {
    let rows = filt(t, params).map((r) => ({ ...r }));
    const order = u.searchParams.get('order') || '';
    if (order.startsWith('at.desc')) rows.sort((a, b) => b.at - a.at);
    if (order.startsWith('created_at.desc')) rows.sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
    const lim = +u.searchParams.get('limit'); if (lim) rows = rows.slice(0, lim);
    return resp(rows);
  }
  if (method === 'POST') {
    const list = (Array.isArray(body) ? body : [body]).map((r) => ({ id: r.id || (table === 'us_files' ? 'x' + (++seq) : '00000000-0000-4000-8000-' + String(++seq).padStart(12, '0')), created_at: new Date().toISOString(), ...r }));
    for (const r of list) {
      if (table === 'us_users' && t.some((x) => x.email === r.email)) return resp({ message: 'duplicate key value', code: '23505' }, 409);
      if (table === 'us_users') { r.ai_count ??= 0; r.profile ??= null; }
    }
    t.push(...list); return resp(Array.isArray(body) ? list : list, 201);
  }
  if (method === 'PATCH') { const rows = filt(t, params); rows.forEach((r) => Object.assign(r, body)); return resp(rows.map((r) => ({ ...r }))); }
  if (method === 'DELETE') {
    const rows = filt(t, params); db[table] = t.filter((r) => !rows.includes(r));
    if (table === 'us_users') for (const tb of ['us_reports', 'us_files', 'us_links', 'us_shares']) db[tb] = db[tb].filter((r) => !rows.some((x) => x.id === r.user_id));
    return resp(null, 204);
  }
};

const TYPES = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html; charset=utf-8', '.jpg': 'image/jpeg', '.png': 'image/png', '.svg': 'image/svg+xml' };
export const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://localhost:5066');
  const toApi = async (p) => {
    const chunks = []; for await (const c of req) chunks.push(c);
    const body = Buffer.concat(chunks);
    const r = new Request('http://localhost:5066/api/index?__p=' + p + (u.search ? '&' + u.search.slice(1) : ''), { method: req.method, headers: req.headers, body: ['GET', 'HEAD'].includes(req.method) ? undefined : body });
    const out = await api[req.method](r);
    const h = {}; out.headers.forEach((v, k) => { h[k] = k === 'set-cookie' ? v.replace('; Secure', '') : v; });
    res.writeHead(out.status, h); res.end(Buffer.from(await out.arrayBuffer()));
  };
  if (u.pathname.startsWith('/api/')) return toApi(u.pathname.slice(5));
  if (u.pathname.startsWith('/_blob/')) return toApi('blob/' + u.pathname.slice(7));
  if (u.pathname.startsWith('/d/')) return toApi('d/' + u.pathname.slice(3));
  if (u.pathname.startsWith('/sb/storage/v1/object/sign/usta/')) {
    const b = STORE.get(decodeURIComponent(u.pathname.split('/sign/usta/')[1]));
    if (!b) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { 'content-type': b.subarray(0, 4).toString() === '%PDF' ? 'application/pdf' : 'image/jpeg' }); res.end(b); return;
  }
  let f = u.pathname === '/' ? '/index.html' : u.pathname;
  if (f.startsWith('/k/')) f = '/k.html';
  f = path.join(ROOT, 'public', f);
  if (!f.startsWith(path.join(ROOT, 'public')) || !fs.existsSync(f)) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'content-type': TYPES[path.extname(f)] || 'application/octet-stream' }); res.end(fs.readFileSync(f));
});
if (!process.env.NO_LISTEN) server.listen(5066, () => console.log('Usta yerel: http://localhost:5066'));
