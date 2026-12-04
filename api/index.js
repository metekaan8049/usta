// Usta - tüm API uç noktaları (/api/* buraya yönlenir)
import {
  cfg, sb, q, insert, patch, HttpError, json, getCookie, sessionCookie, signSession, verifySession,
  hashPassword, checkPassword, sha256, randomToken, newId, storageUpload, storageSign, storageDownload,
  storageDelete, audit, sendEmail, aiProvider,
} from '../lib/core.js';
import { runAi } from '../lib/ai.js';

const MAX_FILE = 8 * 1024 * 1024;
const ROLES = ['renter', 'rental', 'dealer', 'fleet'];
const ANGLES = ['front', 'rear', 'left', 'right', 'dash', 'extra'];
const ANGLE_TR = { front: 'Ön', rear: 'Arka', left: 'Sol yan', right: 'Sağ yan', dash: 'Gösterge (km, yakıt)', extra: 'Ek: jant, cam, iç' };
const ROLE_LBL = {
  renter: ['aracı teslim alırken', 'aracı iade ederken'], rental: ['araç kiracıya verilirken', 'araç kiracıdan geri alınırken'],
  dealer: ['araç teslim alınırken', 'araç teslim edilirken'], fleet: ['araç personele verilirken', 'araç personelden geri alınırken'],
};
const emailOk = (e) => /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/.test(e);
const str = (v, n = 200) => String(v ?? '').trim().slice(0, n);

async function body(request) {
  try { return await request.json(); } catch { return {}; }
}
async function bytes(request) {
  const len = Number(request.headers.get('content-length') || 0);
  if (len > MAX_FILE) throw new HttpError(413, 'Dosya çok büyük (en fazla 8 MB)');
  const buf = Buffer.from(await request.arrayBuffer());
  if (!buf.length) throw new HttpError(400, 'Boş dosya');
  if (buf.length > MAX_FILE) throw new HttpError(413, 'Dosya çok büyük (en fazla 8 MB)');
  return buf;
}
function kindOf(buf) {
  if (buf[0] === 0xff && buf[1] === 0xd8) return 'image/jpeg';
  if (buf[0] === 0x89 && buf[1] === 0x50) return 'image/png';
  if (buf.subarray(0, 4).toString() === '%PDF') return 'application/pdf';
  if (buf.subarray(0, 4).toString() === 'RIFF') return 'image/webp';
  return null;
}

// ---------------- kullanıcı ----------------
async function currentUser(request) {
  const auth = request.headers.get('authorization') || '';
  if (auth.startsWith('Bearer usta_')) {
    const rows = await sb(`us_users?api_key_hash=eq.${sha256(auth.slice(7))}&select=*`);
    if (!rows.length) throw new HttpError(401, 'Geçersiz API anahtarı');
    return { ...rows[0], viaKey: true };
  }
  const s = verifySession(getCookie(request, 'us_s'));
  if (!s) return null;
  const rows = await sb(`us_users?id=eq.${q(s.uid)}&select=*`);
  const me = rows[0];
  if (!me) return null;
  if (me.team_owner) { // ekip üyesi: veriler firma sahibinin hesabında tutulur
    const own = (await sb(`us_users?id=eq.${q(me.team_owner)}&select=*`))[0];
    if (own) return { ...own, me, isStaff: true };
  }
  return { ...me, me };
}
const need = (u) => { if (!u) throw new HttpError(401, 'Giriş yapmalısın'); return u; };
const pub = (u) => {
  const me = u.me || u;
  const profile = u.isStaff ? (u.profile ? { ...u.profile, name: me.profile?.name || me.email, tel: me.profile?.tel || '', webhook: undefined } : null) : (u.profile || null);
  return { id: me.id, email: me.email, profile, apiKeyPrefix: u.isStaff ? null : (u.api_key_prefix || null), team: u.isStaff ? { role: 'staff', owner: u.profile?.company || u.profile?.name || u.email } : { role: 'owner' } };
};
const notStaff = (u) => { if (u.isStaff) throw new HttpError(403, 'Bu işlemi yalnızca firma sahibi yapabilir'); };

function cleanProfile(p, prev = {}) {
  const role = ROLES.includes(p.role) ? p.role : (prev.role || 'renter');
  const prices = {};
  if (p.prices && typeof p.prices === 'object') for (const [k, v] of Object.entries(p.prices).slice(0, 20)) { const n = Number(v); if (n > 0 && n < 1e7) prices[str(k, 30)] = Math.round(n); }
  return {
    ...prev,
    name: str(p.name ?? prev.name, 80), role, company: role === 'renter' ? '' : str(p.company ?? prev.company, 120),
    tel: str(p.tel ?? prev.tel, 30), city: str(p.city ?? prev.city, 60),
    prices: p.prices !== undefined ? prices : (prev.prices || {}), createdAt: prev.createdAt || Date.now(),
    webhook: p.webhook !== undefined ? (/^https:\/\/[^\s]{4,300}$/.test(String(p.webhook).trim()) ? String(p.webhook).trim() : '') : (prev.webhook || ''),
  };
}

const attempts = new Map(); // kaba kuvvete karşı (sunucu örneği başına)
function throttle(key, max = 8, windowMs = 15 * 60 * 1000) {
  const now = Date.now(); const a = (attempts.get(key) || []).filter((t) => now - t < windowMs);
  if (a.length >= max) throw new HttpError(429, 'Çok fazla deneme. 15 dakika sonra tekrar dene.');
  a.push(now); attempts.set(key, a);
}
const ip = (r) => (r.headers.get('x-forwarded-for') || '').split(',')[0].trim() || 'yerel';

async function signup(request) {
  const b = await body(request); throttle('su:' + ip(request), 10);
  const email = str(b.email, 200).toLowerCase(); const pw = String(b.password || '');
  if (!emailOk(email)) throw new HttpError(400, 'Geçerli bir e-posta yaz');
  if (pw.length < 8) throw new HttpError(400, 'Şifre en az 8 karakter olmalı');
  const ex = await sb(`us_users?email=eq.${q(email)}&select=id`);
  if (ex.length) throw new HttpError(409, 'Bu e-posta ile hesap var. Giriş yap.');
  const u = await insert('us_users', { email, password_hash: hashPassword(pw), last_login_at: new Date().toISOString() });
  await audit(u.id, 'signup');
  return json({ ok: true, user: pub(u) }, 200, { 'Set-Cookie': sessionCookie(signSession(u.id)) });
}
async function login(request) {
  const b = await body(request); const email = str(b.email, 200).toLowerCase();
  throttle('li:' + ip(request) + ':' + email);
  const rows = await sb(`us_users?email=eq.${q(email)}&select=*`);
  if (!rows.length || !checkPassword(String(b.password || ''), rows[0].password_hash)) throw new HttpError(401, 'E-posta veya şifre hatalı');
  await patch('us_users', `id=eq.${q(rows[0].id)}`, { last_login_at: new Date().toISOString() });
  return json({ ok: true, user: pub(rows[0]) }, 200, { 'Set-Cookie': sessionCookie(signSession(rows[0].id)) });
}
async function forgot(request) {
  const b = await body(request); const email = str(b.email, 200).toLowerCase(); throttle('fg:' + ip(request), 5);
  const rows = await sb(`us_users?email=eq.${q(email)}&select=id`);
  if (rows.length) {
    const t = randomToken();
    await patch('us_users', `id=eq.${q(rows[0].id)}`, { reset_hash: sha256(t), reset_expires: new Date(Date.now() + 3600e3).toISOString() });
    await sendEmail({ to: email, subject: 'Usta şifre yenileme', html: `<p>Şifreni yenilemek için bağlantıya tıkla (1 saat geçerli):</p><p><a href="${cfg().appUrl}/?reset=${t}">${cfg().appUrl}/?reset=…</a></p>` });
  }
  return json({ ok: true }); // hesabın var olup olmadığını söylemez
}
async function reset(request) {
  const b = await body(request); const pw = String(b.password || '');
  if (pw.length < 8) throw new HttpError(400, 'Şifre en az 8 karakter olmalı');
  const rows = await sb(`us_users?reset_hash=eq.${sha256(String(b.token || ''))}&select=id,reset_expires`);
  if (!rows.length || new Date(rows[0].reset_expires) < new Date()) throw new HttpError(400, 'Bağlantının süresi dolmuş');
  await patch('us_users', `id=eq.${q(rows[0].id)}`, { password_hash: hashPassword(pw), reset_hash: null, reset_expires: null });
  return json({ ok: true }, 200, { 'Set-Cookie': sessionCookie(signSession(rows[0].id)) });
}

// ---------------- raporlar ----------------
const repOut = (r) => ({ id: r.id, ...(r.data || {}), at: Number(r.at) });
function cleanData(d) {
  if (!d || typeof d !== 'object' || Array.isArray(d)) throw new HttpError(400, 'Geçersiz rapor');
  const s = JSON.stringify(d);
  if (s.length > 400_000) throw new HttpError(413, 'Rapor çok büyük');
  const { id: _i, ...rest } = d;
  return rest;
}
async function ownReport(u, id) {
  const rows = await sb(`us_reports?id=eq.${q(id)}&user_id=eq.${q(u.id)}&select=*`);
  if (!rows.length) throw new HttpError(404, 'Rapor bulunamadı');
  return rows[0];
}

// ---------------- dosyalar ----------------
async function saveFile(userId, buf, ctHint) {
  const ct = kindOf(buf);
  if (!ct) throw new HttpError(415, 'Yalnızca JPEG, PNG, WEBP veya PDF yüklenebilir');
  const id = randomToken(18); const hash = sha256(buf);
  const path = `${userId}/${new Date().toISOString().slice(0, 7)}/${id}${ct === 'application/pdf' ? '.pdf' : '.jpg'}`;
  await storageUpload(path, buf, ct || ctHint);
  await insert('us_files', { id, user_id: userId, path, content_type: ct, size: buf.length, sha256: hash });
  return { id, hash, size: buf.length, type: ct };
}
async function fileBuf(userId, id) {
  const rows = await sb(`us_files?id=eq.${q(id)}&user_id=eq.${q(userId)}&select=path`);
  if (!rows.length) throw new HttpError(404, 'Dosya bulunamadı');
  return storageDownload(rows[0].path);
}

// ---------------- yapay zekâ (kota ile) ----------------
async function quota(u, n = 1) {
  const today = new Date().toISOString().slice(0, 10);
  const who = u.me || u;
  const used = who.ai_day === today ? (who.ai_count || 0) : 0;
  if (used + n > cfg().aiDailyLimit) throw new HttpError(429, 'Bugünkü analiz hakkın doldu. Yarın tekrar dene.', 'quota');
  await patch('us_users', `id=eq.${q(who.id)}`, { ai_day: today, ai_count: used + n });
  who.ai_day = today; who.ai_count = used + n;
}
function decodeImages(list) {
  if (!Array.isArray(list) || !list.length || list.length > 10) throw new HttpError(400, 'Fotoğraf sayısı geçersiz');
  return list.map((s) => {
    const b = Buffer.from(String(s).replace(/^data:[^,]+,/, ''), 'base64');
    if (!kindOf(b) || kindOf(b) === 'application/pdf') throw new HttpError(415, 'Geçersiz fotoğraf');
    if (b.length > MAX_FILE) throw new HttpError(413, 'Fotoğraf çok büyük');
    return b;
  });
}

// sunucu tarafı tam analiz (kiracı linki ve API için)
async function analyzeServer(u, photos, phase, outPhotos, role) {
  const lbl = ROLE_LBL[role] || ROLE_LBL.rental;
  const old = [], nw = [], km = [null, null], fuel = [null, null], status = {};
  const jobs = Object.entries(photos).filter(([a]) => ANGLES.includes(a)).map(async ([a, fid]) => {
    try {
      const img = await fileBuf(u.id, fid);
      if (a === 'dash') { const r = await runAi('dash', [img]); km[phase === 'out' ? 0 : 1] = r.km; fuel[phase === 'out' ? 0 : 1] = r.fuel; status[a] = r.km != null ? 'ok' : 'okunamadı'; return; }
      if (a === 'extra') return;
      if (phase === 'in' && outPhotos?.[a]) {
        const r = await runAi('pair', [await fileBuf(u.id, outPhotos[a]), img], { angle: ANGLE_TR[a], outLabel: lbl[0], inLabel: lbl[1] });
        nw.push(...r.new.map((x) => ({ ...x, a }))); status[a] = r.comparable ? 'ok' : 'açılar uyuşmuyor';
      } else {
        const r = await runAi('one', [img], { angle: ANGLE_TR[a] });
        if (!r.vehicle) { status[a] = 'araç görünmüyor'; return; }
        (phase === 'out' ? old : nw).push(...r.damages.map((x) => ({ ...x, a }))); status[a] = 'ok';
      }
    } catch (e) { status[a] = e.code === 'rate_limited' ? 'yoğunluk' : 'hata'; }
  });
  await quota(u, jobs.length);
  await Promise.all(jobs);
  return { old, nw, km, fuel, status };
}

// ---------------- webhook (yeni rapor / yeni hasar bildirimi) ----------------
async function fireWebhook(owner, event, payload) {
  const url = owner?.profile?.webhook;
  if (!url || !/^https:\/\//.test(url)) return;
  try {
    const body = JSON.stringify({ event, at: new Date().toISOString(), ...payload });
    const sig = sha256((owner.api_key_hash || owner.id) + '|' + body);
    const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 5000);
    await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', 'x-usta-signature': sig }, body, signal: ctl.signal });
    clearTimeout(t);
  } catch { /* bildirim en iyi çaba */ }
}

// ---------------- kiracı linki ----------------
async function linkByToken(t) {
  const rows = await sb(`us_links?token_hash=eq.${sha256(String(t || ''))}&select=*`);
  if (!rows.length) throw new HttpError(404, 'Bağlantı geçersiz');
  return rows[0];
}
function linkState(l) {
  if (l.used_at) return 'used';
  if (new Date(l.expires_at) < new Date()) return 'expired';
  return 'open';
}

// ---------------- yönlendirici ----------------
async function route(request) {
  const url = new URL(request.url);
  const p = (url.searchParams.get('__p') || '').replace(/^\/+|\/+$/g, '');
  const parts = p.split('/'); const m = request.method;
  const u = await currentUser(request).catch((e) => { if (e.status === 401) throw e; return null; });

  // --- oturum
  if (p === 'auth/signup' && m === 'POST') return signup(request);
  if (p === 'auth/login' && m === 'POST') return login(request);
  if (p === 'auth/logout' && m === 'POST') return json({ ok: true }, 200, { 'Set-Cookie': sessionCookie('', 0) });
  if (p === 'auth/forgot' && m === 'POST') return forgot(request);
  if (p === 'auth/reset' && m === 'POST') return reset(request);
  if (p === 'me' && m === 'GET') { if (!u) return json({ user: null }); return json({ user: pub(u), ai: !!aiProvider() }); }
  if (p === 'me/profile' && (m === 'PUT' || m === 'PATCH')) {
    need(u); const b = await body(request);
    if (u.isStaff) { // personel yalnızca kendi adını ve telefonunu değiştirir
      const p = b.profile || {}; const own = { ...(u.me.profile || {}), name: str(p.name ?? u.me.profile?.name, 80), tel: str(p.tel ?? u.me.profile?.tel, 30) };
      await patch('us_users', `id=eq.${q(u.me.id)}`, { profile: own }); u.me.profile = own;
      return json({ user: pub(u) });
    }
    const prof = cleanProfile(b.profile || {}, m === 'PATCH' ? (u.profile || {}) : {});
    if (b.profile && 'logo' in b.profile) prof.logo = /^[\w-]{10,40}$/.test(String(b.profile.logo || '')) ? String(b.profile.logo) : '';
    if (b.profile && 'brand' in b.profile) prof.brand = /^#[0-9a-fA-F]{6}$/.test(String(b.profile.brand || '')) ? String(b.profile.brand) : '';
    if (!prof.name) throw new HttpError(400, 'Ad soyad gerekli');
    const [row] = await patch('us_users', `id=eq.${q(u.id)}`, { profile: prof });
    return json({ user: pub({ ...row, me: row }) });
  }
  if (p === 'me/api-key' && m === 'POST') {
    need(u); notStaff(u); if (u.viaKey) throw new HttpError(403, 'Bu işlem için uygulamadan giriş yap');
    const key = 'usta_' + randomToken(24);
    await patch('us_users', `id=eq.${q(u.id)}`, { api_key_hash: sha256(key), api_key_prefix: key.slice(0, 10) });
    await audit(u.id, 'api_key');
    return json({ key, prefix: key.slice(0, 10) });
  }
  if (p === 'me' && m === 'DELETE') { // KVKK: hesabı ve tüm verileri sil
    need(u); if (u.viaKey) throw new HttpError(403, 'Bu işlem için uygulamadan giriş yap');
    const b = await body(request);
    if (!checkPassword(String(b.password || ''), u.me.password_hash)) throw new HttpError(401, 'Şifre hatalı');
    if (u.isStaff) { await sb(`us_users?id=eq.${q(u.me.id)}`, { method: 'DELETE' }); return json({ ok: true }, 200, { 'Set-Cookie': sessionCookie('', 0) }); }
    const staff = await sb(`us_users?team_owner=eq.${q(u.id)}&select=id`);
    if (staff.length) await patch('us_users', `team_owner=eq.${q(u.id)}`, { team_owner: null });
    const files = await sb(`us_files?user_id=eq.${q(u.id)}&select=path`);
    await storageDelete(files.map((f) => f.path));
    await sb(`us_users?id=eq.${q(u.id)}`, { method: 'DELETE' });
    return json({ ok: true }, 200, { 'Set-Cookie': sessionCookie('', 0) });
  }


  // --- ekip (firma sahibi personel davet eder)
  if (p === 'team' && m === 'GET') {
    need(u);
    if (u.isStaff) return json({ role: 'staff', owner: u.profile?.company || u.profile?.name || u.email, members: [], invites: [] });
    const members = await sb(`us_users?team_owner=eq.${q(u.id)}&select=id,email,profile,last_login_at`);
    const invites = await sb(`us_invites?owner_id=eq.${q(u.id)}&accepted_at=is.null&select=id,email,expires_at,created_at`);
    return json({ role: 'owner', members: members.map((x) => ({ id: x.id, email: x.email, name: x.profile?.name || '', last: x.last_login_at })), invites: invites.filter((i) => new Date(i.expires_at) > new Date()) });
  }
  if (p === 'team/invite' && m === 'POST') {
    need(u); notStaff(u); if (u.viaKey) throw new HttpError(403, 'Uygulamadan giriş yap');
    if (!u.profile || u.profile.role === 'renter') throw new HttpError(400, 'Ekip yalnızca firma hesaplarında açılır');
    const email = str((await body(request)).email, 200).toLowerCase();
    if (!emailOk(email)) throw new HttpError(400, 'Geçerli bir e-posta yaz');
    if (email === u.email) throw new HttpError(400, 'Kendini davet edemezsin');
    const n = await sb(`us_users?team_owner=eq.${q(u.id)}&select=id`); if (n.length >= 50) throw new HttpError(400, 'En fazla 50 personel');
    const t = randomToken(18);
    await insert('us_invites', { owner_id: u.id, email, token_hash: sha256(t), expires_at: new Date(Date.now() + 7 * 864e5).toISOString() });
    const url = `${cfg().appUrl}/?davet=${t}`;
    const firm = u.profile.company || u.profile.name;
    const mailed = await sendEmail({ to: email, subject: `${firm} seni Usta'ya davet etti`, html: `<p>${firm} seni Usta ekibine davet etti. Katılmak için bağlantıyı aç (7 gün geçerli):</p><p><a href="${url}">${url}</a></p>` });
    await audit(u.id, 'team_invite', { email });
    return json({ url, mailed });
  }
  if (p === 'team/accept' && m === 'POST') {
    need(u); const t = str((await body(request)).token, 100);
    const inv = (await sb(`us_invites?token_hash=eq.${sha256(t)}&select=*`))[0];
    if (!inv || inv.accepted_at || new Date(inv.expires_at) < new Date()) throw new HttpError(400, 'Davet geçersiz ya da süresi dolmuş');
    if (inv.email !== u.me.email) throw new HttpError(403, `Bu davet ${inv.email} için. O e-postayla giriş yap.`);
    if (inv.owner_id === u.me.id) throw new HttpError(400, 'Kendi davetini kabul edemezsin');
    const mine = await sb(`us_reports?user_id=eq.${q(u.me.id)}&select=id&limit=1`);
    if (mine.length) throw new HttpError(409, 'Hesabında kendi raporların var. Ekibe katılmak için yeni bir e-postayla hesap aç.');
    await patch('us_users', `id=eq.${q(u.me.id)}`, { team_owner: inv.owner_id });
    await patch('us_invites', `id=eq.${q(inv.id)}`, { accepted_at: new Date().toISOString() });
    await audit(inv.owner_id, 'team_join', { user: u.me.id });
    return json({ ok: true });
  }
  if (parts[0] === 'team' && parts[1] === 'members' && parts[2] && m === 'DELETE') {
    need(u); notStaff(u);
    await patch('us_users', `id=eq.${q(parts[2])}&team_owner=eq.${q(u.id)}`, { team_owner: null });
    return json({ ok: true });
  }
  if (parts[0] === 'team' && parts[1] === 'invites' && parts[2] && m === 'DELETE') {
    need(u); notStaff(u);
    await sb(`us_invites?id=eq.${q(parts[2])}&owner_id=eq.${q(u.id)}`, { method: 'DELETE' });
    return json({ ok: true });
  }
  if (p === 'team/leave' && m === 'POST') {
    need(u); if (!u.isStaff) throw new HttpError(400, 'Bir ekipte değilsin');
    await patch('us_users', `id=eq.${q(u.me.id)}`, { team_owner: null });
    return json({ ok: true });
  }

  // --- belge paylaşımı (kiracıya link, e-posta, WhatsApp)
  if (parts[0] === 'files' && parts[1] && parts[2] === 'share' && m === 'POST') {
    need(u); const b = await body(request);
    const f = (await sb(`us_files?id=eq.${q(parts[1])}&user_id=eq.${q(u.id)}&select=id,content_type`))[0];
    if (!f) throw new HttpError(404, 'Dosya bulunamadı');
    const t = randomToken(18);
    await insert('us_shares', { user_id: u.id, file_id: f.id, token_hash: sha256(t), expires_at: new Date(Date.now() + 90 * 864e5).toISOString() });
    const url = `${cfg().appUrl}/d/${t}`;
    let mailed = false; const email = str(b.email, 200).toLowerCase();
    if (email) {
      if (!emailOk(email)) throw new HttpError(400, 'Kiracının e-postası geçersiz');
      throttle('sh:' + u.id, 60, 3600e3);
      const firm = u.profile?.company || u.profile?.name || 'Usta';
      const en = b.lang === 'en';
      mailed = await sendEmail({ to: email, subject: en ? `Vehicle ${str(b.title, 60) || 'handover'} document · ${firm}` : `Araç ${str(b.title, 60) || 'teslim'} belgesi · ${firm}`,
        html: en ? `<p>Hello,</p><p>Your vehicle condition document from ${firm} is ready (valid for 90 days):</p><p><a href="${url}">${url}</a></p><p>Usta · neutral vehicle condition record</p>`
          : `<p>Merhaba,</p><p>${firm} tarafından hazırlanan araç durum belgen hazır (90 gün geçerli):</p><p><a href="${url}">${url}</a></p><p>Usta · tarafsız araç durum kaydı</p>` });
    }
    return json({ url, mailed });
  }
  if (parts[0] === 'd' && parts[1] && m === 'GET') { // herkese açık belge bağlantısı
    const sh = (await sb(`us_shares?token_hash=eq.${sha256(parts[1])}&select=*`))[0];
    if (!sh || new Date(sh.expires_at) < new Date()) throw new HttpError(404, 'Belge bulunamadı ya da süresi doldu');
    const f = (await sb(`us_files?id=eq.${q(sh.file_id)}&select=path`))[0];
    if (!f) throw new HttpError(404, 'Belge bulunamadı');
    return new Response(null, { status: 302, headers: { Location: await storageSign(f.path, 600), 'Cache-Control': 'no-store' } });
  }

  // --- firmalar (BeenGet Bookings tedarikçi listesi)
  if (p === 'diag/ai' && m === 'GET') {
    if (!u) throw new HttpError(401, 'Giriş gerekli');
    const c = cfg(); const out = { provider: aiProvider(c), model: c.geminiModel };
    const probe = async (name, url, opt = {}) => {
      const t0 = Date.now();
      try { const r = await fetch(url, { ...opt, signal: AbortSignal.timeout(8000) }); out[name] = { status: r.status, ms: Date.now() - t0, body: (await r.text()).slice(0, 200) }; }
      catch (e) { out[name] = { error: e.name + ': ' + e.message + (e.cause ? ' / ' + (e.cause.code || e.cause.message) : ''), ms: Date.now() - t0 }; }
    };
    await probe('google', 'https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(c.geminiModel), { headers: { 'x-goog-api-key': c.geminiKey } });
    const gen = (model, gc) => probe('gen_' + model + (gc.thinkingConfig ? '_low' : ''), `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: 'POST', headers: { 'x-goog-api-key': c.geminiKey, 'content-type': 'application/json' },
      body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: 'Sadece {"ok":true} yaz.' }] }], generationConfig: { maxOutputTokens: 200, responseMimeType: 'application/json', ...gc } }),
    });
    const q = url.searchParams;
    if (q.get('gen')) {
      for (const mdl of q.get('gen').split(',')) { await gen(mdl, {}); await gen(mdl, { thinkingConfig: { thinkingLevel: 'low' } }); }
    }
    if (q.get('list')) {
      const r = await fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=200', { headers: { 'x-goog-api-key': c.geminiKey }, signal: AbortSignal.timeout(8000) });
      out.list = ((await r.json()).models || []).filter((x) => (x.supportedGenerationMethods || []).includes('generateContent')).map((x) => x.name.replace('models/', ''));
    }
    
    return json(out);
  }
  if (p === 'firms' && m === 'GET') return json({ firms: await sb('us_firms?select=name,aliases,supplier&order=name.asc&limit=1000') });

  // --- raporlar
  if (p === 'reports' && m === 'GET') {
    need(u); const qs = str(url.searchParams.get('q'), 40);
    const rows = await sb(`us_reports?user_id=eq.${q(u.id)}${qs ? `&plate=ilike.*${q(qs.replace(/[*,()]/g, ''))}*` : ''}&select=id,at,data&order=at.desc&limit=500`);
    return json({ reports: rows.map(repOut) });
  }
  if (p === 'reports' && m === 'POST') {
    need(u); const d = cleanData((await body(request)).data);
    d.by = d.by || (u.me?.profile?.name || u.me?.email || '');
    const row = await insert('us_reports', { user_id: u.id, at: Number(d.at) || Date.now(), plate: str(d.plate, 20), data: d, source: u.viaKey ? 'api' : 'app' });
    return json({ id: row.id });
  }
  if (parts[0] === 'reports' && parts[1] && !parts[2]) {
    need(u); const r = await ownReport(u, parts[1]);
    if (m === 'GET') return json({ report: repOut(r) });
    if (m === 'PUT') {
      const d = cleanData((await body(request)).data);
      await patch('us_reports', `id=eq.${q(r.id)}`, { data: d, plate: str(d.plate, 20), at: Number(d.at) || r.at, updated_at: new Date().toISOString() });
      return json({ ok: true });
    }
    if (m === 'DELETE') {
      notStaff(u);
      await sb(`us_reports?id=eq.${q(r.id)}`, { method: 'DELETE' });
      await audit(u.id, 'report_delete', { id: r.id, plate: r.plate });
      return json({ ok: true });
    }
  }

  // --- dosyalar
  if (p === 'files' && m === 'POST') { need(u); return json(await saveFile(u.id, await bytes(request), request.headers.get('content-type'))); }
  if (parts[0] === 'blob' && parts[1] && m === 'GET') {
    need(u);
    const rows = await sb(`us_files?id=eq.${q(parts[1])}&user_id=eq.${q(u.id)}&select=path`);
    if (!rows.length) throw new HttpError(404, 'Dosya bulunamadı');
    return new Response(null, { status: 302, headers: { Location: await storageSign(rows[0].path, 600), 'Cache-Control': 'private, max-age=300' } });
  }

  // --- yapay zekâ
  if (parts[0] === 'ai' && parts[1] && m === 'POST') {
    need(u); const task = parts[1];
    if (!['one', 'pair', 'dash', 'frames'].includes(task)) throw new HttpError(400, 'Bilinmeyen analiz');
    const b = await body(request); const imgs = decodeImages(b.images);
    if (task === 'pair' && imgs.length !== 2) throw new HttpError(400, 'Karşılaştırma için iki fotoğraf gerekli');
    if (task !== 'pair' && task !== 'frames' && imgs.length !== 1) throw new HttpError(400, 'Tek fotoğraf gönder');
    await quota(u);
    return json(await runAi(task, imgs, b.params || {}));
  }

  // --- kiracı linki (firma tarafı)
  if (p === 'links' && m === 'POST') {
    need(u); const b = await body(request);
    const phase = b.phase === 'in' ? 'in' : 'out';
    let reportId = null;
    if (b.reportId) reportId = (await ownReport(u, b.reportId)).id;
    if (phase === 'in' && !reportId) throw new HttpError(400, 'İade linki için teslim raporunu seç');
    const days = Math.max(1, Math.min(14, Number(b.days) || 3));
    const t = randomToken(18);
    const l = await insert('us_links', { user_id: u.id, token_hash: sha256(t), phase, plate: str(b.plate, 20), car: str(b.car, 80), note: str(b.note, 200), report_id: reportId, expires_at: new Date(Date.now() + days * 864e5).toISOString() });
    await audit(u.id, 'link_create', { id: l.id, phase });
    return json({ id: l.id, url: `${cfg().appUrl}/k/${t}`, expires_at: l.expires_at });
  }
  if (p === 'links' && m === 'GET') {
    need(u);
    const rows = await sb(`us_links?user_id=eq.${q(u.id)}&select=id,phase,plate,car,note,report_id,expires_at,used_at,created_at&order=created_at.desc&limit=100`);
    return json({ links: rows.map((l) => ({ ...l, state: linkState(l) })) });
  }

  // --- kiracı linki (herkese açık, üyeliksiz)
  if (parts[0] === 'link' && parts[1]) {
    const l = await linkByToken(parts[1]); const st = linkState(l);
    const owner = (await sb(`us_users?id=eq.${q(l.user_id)}&select=*`))[0];
    if (!parts[2] && m === 'GET') {
      const prof = owner?.profile || {};
      return json({ phase: l.phase, plate: l.plate, car: l.car, note: l.note, state: st, firm: prof.company || prof.name || 'Usta kullanıcısı', role: prof.role || 'rental', have: Object.keys(l.data?.photos || {}), logo: prof.logo ? `/api/link/${parts[1]}/logo` : null, brand: prof.brand || null });
    }
    if (parts[2] === 'logo' && m === 'GET') {
      const id = owner?.profile?.logo; if (!id) throw new HttpError(404, 'Logo yok');
      const f = (await sb(`us_files?id=eq.${q(id)}&user_id=eq.${q(l.user_id)}&select=path`))[0]; if (!f) throw new HttpError(404, 'Logo yok');
      return new Response(null, { status: 302, headers: { Location: await storageSign(f.path, 3600), 'Cache-Control': 'private, max-age=600' } });
    }
    if (st !== 'open') throw new HttpError(410, st === 'used' ? 'Bu bağlantı kullanıldı' : 'Bu bağlantının süresi doldu');
    if (parts[2] === 'photo' && m === 'POST') {
      throttle('lk:' + l.id, 40, 60 * 60 * 1000);
      const angle = url.searchParams.get('angle');
      if (!ANGLES.includes(angle)) throw new HttpError(400, 'Açı geçersiz');
      const f = await saveFile(l.user_id, await bytes(request));
      if (f.type === 'application/pdf') throw new HttpError(415, 'Fotoğraf yükle');
      const data = { ...(l.data || {}), photos: { ...(l.data?.photos || {}), [angle]: { id: f.id, hash: f.hash, at: Date.now() } } };
      await patch('us_links', `id=eq.${q(l.id)}`, { data });
      return json({ ok: true, hash: f.hash });
    }
    if (parts[2] === 'finish' && m === 'POST') {
      const b = await body(request);
      const ph = l.data?.photos || {};
      if (!['front', 'rear', 'left', 'right'].some((a) => ph[a])) throw new HttpError(400, 'En az bir dış açı fotoğrafı gerekli');
      await patch('us_links', `id=eq.${q(l.id)}`, { used_at: new Date().toISOString() });
      const geo = b.geo && Number.isFinite(+b.geo.lat) ? { lat: +(+b.geo.lat).toFixed(5), lon: +(+b.geo.lon).toFixed(5), acc: Math.round(+b.geo.acc || 0), at: Date.now() } : null;
      const role = owner?.profile?.role || 'rental';
      let base = null;
      if (l.phase === 'in' && l.report_id) base = (await sb(`us_reports?id=eq.${q(l.report_id)}&user_id=eq.${q(l.user_id)}&select=*`))[0] || null;
      const outPhotos = {}; if (base) for (const [k, v] of Object.entries(base.data?.photos || {})) if (k.startsWith('out_')) outPhotos[k.slice(4)] = v.id;
      const photoIds = Object.fromEntries(Object.entries(ph).map(([a, v]) => [a, v.id]));
      let res = { old: [], nw: [], km: [null, null], fuel: [null, null], status: {} }; let aiNote = '';
      if (aiProvider()) { try { res = await analyzeServer(owner, photoIds, l.phase, outPhotos, role); } catch (e) { aiNote = e.message; } } else aiNote = 'Yapay zekâ kapalı';
      const photos = Object.fromEntries(Object.entries(ph).map(([a, v]) => [`${l.phase}_${a}`, v]));
      const party = { name: str(b.name, 80), tel: str(b.tel, 30), contract: '', place: '' };
      let reportId;
      if (base) {
        const d = { ...base.data, nw: res.nw, km: [base.data?.km?.[0] ?? null, res.km[1]], fuel: [base.data?.fuel?.[0] ?? null, res.fuel[1]], photos: { ...(base.data?.photos || {}), ...photos }, inGeo: geo, inVia: 'link', at: Date.now() };
        await patch('us_reports', `id=eq.${q(base.id)}`, { data: d, at: d.at, updated_at: new Date().toISOString() });
        reportId = base.id;
      } else {
        const d = { at: Date.now(), role, plate: l.plate, car: l.car, old: res.old, nw: [], km: res.km, fuel: res.fuel, photos, docs: {}, party, geo, via: 'link', note: l.note };
        reportId = (await insert('us_reports', { user_id: l.user_id, at: d.at, plate: l.plate, data: d, source: 'link' })).id;
      }
      await patch('us_links', `id=eq.${q(l.id)}`, { report_id: reportId });
      await audit(l.user_id, 'link_finish', { link: l.id, report: reportId });
      await fireWebhook(owner, l.phase === 'out' ? 'inspection.out' : 'inspection.in', { report_id: reportId, via: 'link', plate: l.plate, existing: l.phase === 'out' ? res.old : [], new: l.phase === 'in' ? res.nw : [] });
      const found = l.phase === 'out' ? res.old : res.nw;
      return json({ ok: true, found: found.map((x) => ({ part: x.part, type: x.type, severity: x.severity })), aiNote, hashes: Object.fromEntries(Object.entries(ph).map(([a, v]) => [a, v.hash])) });
    }
  }

  // --- entegrasyon API'si (Benny ve kiralama yazılımları): Authorization: Bearer usta_...
  if (p === 'v1/inspections' && m === 'POST') {
    need(u); if (!u.viaKey) throw new HttpError(401, 'API anahtarı gerekli');
    const b = await body(request);
    const phase = b.phase === 'in' ? 'in' : 'out';
    const imgs = b.photos && typeof b.photos === 'object' ? Object.entries(b.photos).filter(([a]) => ANGLES.includes(a)) : [];
    if (!imgs.length) throw new HttpError(400, 'photos alanı boş (front, rear, left, right, dash, extra)');
    let base = null;
    if (phase === 'in') { if (!b.compare_to) throw new HttpError(400, 'İade için compare_to (teslim rapor id) gerekli'); base = await ownReport(u, b.compare_to); }
    const ids = {}; const photos = {};
    for (const [a, s] of imgs) { const [buf] = decodeImages([s]); const f = await saveFile(u.id, buf); ids[a] = f.id; photos[`${phase}_${a}`] = { id: f.id, hash: f.hash, at: Date.now() }; }
    const outPhotos = {}; if (base) for (const [k, v] of Object.entries(base.data?.photos || {})) if (k.startsWith('out_')) outPhotos[k.slice(4)] = v.id;
    const role = u.profile?.role || 'rental';
    const res = await analyzeServer(u, ids, phase, outPhotos, role);
    let id;
    if (base) {
      const d = { ...base.data, nw: res.nw, km: [base.data?.km?.[0] ?? null, res.km[1]], fuel: [base.data?.fuel?.[0] ?? null, res.fuel[1]], photos: { ...(base.data?.photos || {}), ...photos }, at: Date.now() };
      await patch('us_reports', `id=eq.${q(base.id)}`, { data: d, at: d.at, updated_at: new Date().toISOString() }); id = base.id;
    } else {
      const d = { at: Date.now(), role, plate: str(b.plate, 20), car: str(b.car, 80), old: res.old, nw: [], km: res.km, fuel: res.fuel, photos, docs: {}, party: { name: str(b.party, 80), contract: str(b.ref, 60) }, via: 'api', ref: str(b.ref, 60) };
      id = (await insert('us_reports', { user_id: u.id, at: d.at, plate: d.plate, data: d, source: 'api' })).id;
    }
    await fireWebhook(u, phase === 'out' ? 'inspection.out' : 'inspection.in', { report_id: id, via: 'api', plate: str(b.plate, 20), ref: str(b.ref, 60), existing: phase === 'out' ? res.old : [], new: phase === 'in' ? res.nw : [] });
    return json({ report_id: id, phase, existing: phase === 'out' ? res.old : [], new: phase === 'in' ? res.nw : [], km: res.km, fuel: res.fuel, status: res.status, report_url: `${cfg().appUrl}/#gecmis` });
  }
  if (parts[0] === 'v1' && parts[1] === 'inspections' && parts[2] && m === 'GET') { need(u); return json(repOut(await ownReport(u, parts[2]))); }

  throw new HttpError(404, 'Bulunamadı');
}

async function handle(request) {
  try { return await route(request); } catch (e) {
    if (e instanceof HttpError) return json({ error: e.message, code: e.code || null }, e.status);
    console.error(e);
    return json({ error: 'Sunucu hatası' }, 500);
  }
}
export const GET = handle, POST = handle, PUT = handle, PATCH = handle, DELETE = handle;
export { newId };
