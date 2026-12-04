// Usta istemci köprüsü: uygulamanın kullandığı veritabanı, dosya, kullanıcı, indirme ve yapay zekâ
// arayüzlerini Usta sunucusuna (/api) bağlar.
(() => {
  const api = async (path, { method = 'GET', body, raw, headers = {} } = {}) => {
    const opt = { method, headers: { ...headers }, credentials: 'same-origin' };
    if (body !== undefined) { if (raw) opt.body = body; else { opt.body = JSON.stringify(body); opt.headers['content-type'] = 'application/json'; } }
    const r = await fetch('/api/' + path, opt);
    let j = null; try { j = await r.json(); } catch {}
    if (!r.ok) { const e = new Error(j?.error || 'İstek başarısız'); e.status = r.status; e.code = j?.code || (r.status === 429 ? 'rate_limited' : r.status === 413 ? 'quota_exceeded' : null); throw e; }
    return j;
  };
  const b64 = (blob) => new Promise((res, rej) => { const fr = new FileReader(); fr.onload = () => res(String(fr.result).split(',')[1]); fr.onerror = rej; fr.readAsDataURL(blob); });
  const U = window.usta = { api, me: null, ai: false, ready: null };
  U.aiRun = async (task, params, blobs) => api('ai/' + task, { method: 'POST', body: { params: params || {}, images: await Promise.all(blobs.map(b64)) } });

  // ---- profil ve raporlar (anlık dinleyicilerle) ----
  const profL = [], repL = []; let reports = [];
  const snapProf = () => ({ exists: !!U.me?.profile, data: () => U.me?.profile, metadata: { fromCache: false } });
  const emitProf = () => profL.forEach((f) => { try { f(snapProf()); } catch (e) { console.error(e); } });
  const loadReps = async () => { try { reports = (await api('reports')).reports; } catch { reports = []; } repL.forEach((f) => { try { f({ docs: reports.map((r) => ({ id: r.id, data: () => { const { id, ...x } = r; return x; } })) }); } catch (e) { console.error(e); } }); };
  U.reloadReports = loadReps;
  const col = {
    orderBy() { return col; }, limit() { return col; },
    onSnapshot(cb) { repL.push(cb); loadReps(); return () => {}; },
    async add(data) { const r = await api('reports', { method: 'POST', body: { data } }); loadReps(); return { id: r.id }; },
    doc(id) { return { async set(data) { await api('reports/' + encodeURIComponent(id), { method: 'PUT', body: { data } }); loadReps(); }, async delete() { await api('reports/' + encodeURIComponent(id), { method: 'DELETE' }); loadReps(); } }; },
  };
  const profRef = {
    async set(p) { U.me = (await api('me/profile', { method: 'PUT', body: { profile: p } })).user; emitProf(); },
    async update(p) { U.me = (await api('me/profile', { method: 'PATCH', body: { profile: p } })).user; emitProf(); },
    onSnapshot(cb) { profL.push(cb); U.ready.then(() => cb(snapProf())); return () => {}; },
    collection() { return col; },
  };
  const services = {
    db: { doc: () => profRef },
    user: { id: async () => U.me?.id },
    assets: { upload: async (blob) => api('files', { method: 'POST', body: blob, raw: true, headers: { 'content-type': blob.type || 'application/octet-stream' } }) },
    downloads: { save: async ({ filename, data }) => { const a = document.createElement('a'); a.href = URL.createObjectURL(data); a.download = filename; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); } },
    sample: { limits: async () => ({ images: U.ai }), json: async () => { throw Object.assign(new Error('Doğrudan komut desteklenmez'), { code: 'not_granted' }); } },
  };
  U.ready = api('me').then((r) => { U.me = r.user; U.ai = !!r.ai; }).catch(() => { U.me = null; });
  window.claude = { use: async (k) => { await U.ready; if (!U.me && k !== 'downloads') return null; return services[k] || null; } };
})();
