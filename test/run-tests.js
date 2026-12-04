// Uçtan uca API testleri (sahte Supabase + sahte yapay zekâ). Kullanım: npm test
process.env.NO_LISTEN = '1';
import fs from 'node:fs'; import path from 'node:path'; import { fileURLToPath } from 'node:url';
const { server, db } = await import('./dev-server.js');
await new Promise((r) => server.listen(5067, r));
const B = 'http://localhost:5067';
const JPG = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixture.jpg'));
let pass = 0, fail = 0;
const ok = (c, m) => { if (c) pass++; else { fail++; console.log('  ✗', m); } };
function client() {
  let cookie = '';
  return async (p, { method = 'GET', body, raw, headers = {} } = {}) => {
    const h = { ...headers }; if (cookie) h.cookie = cookie;
    if (body !== undefined && !raw) h['content-type'] = 'application/json';
    const r = await fetch(B + p, { method, headers: h, body: raw ? body : body === undefined ? undefined : JSON.stringify(body), redirect: 'manual' });
    const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
    const t = r.status === 302 ? '' : await r.text(); let j = null; try { j = JSON.parse(t); } catch {}
    return { s: r.status, j, h: r.headers };
  };
}
const A = client(), Bc = client(), anon = client();

console.log('Oturum');
ok((await anon('/api/me')).j.user === null, 'girişsiz me null');
ok((await A('/api/auth/signup', { method: 'POST', body: { email: 'kaan@x.com', password: 'kisa' } })).s === 400, 'kısa şifre reddedilir');
ok((await A('/api/auth/signup', { method: 'POST', body: { email: 'kaan@x.com', password: 'gizli12345' } })).s === 200, 'kayıt');
ok((await anon('/api/auth/signup', { method: 'POST', body: { email: 'kaan@x.com', password: 'gizli12345' } })).s === 409, 'aynı e-posta reddedilir');
ok((await Bc('/api/auth/signup', { method: 'POST', body: { email: 'ali@x.com', password: 'gizli12345' } })).s === 200, 'ikinci kullanıcı');
ok((await anon('/api/auth/login', { method: 'POST', body: { email: 'kaan@x.com', password: 'yanlis123' } })).s === 401, 'yanlış şifre');
let r = await A('/api/me/profile', { method: 'PUT', body: { profile: { name: 'Kaan Çetin', role: 'renter', company: 'Gizli Firma', tel: '0555' } } });
ok(r.s === 200 && r.j.user.profile.role === 'renter' && r.j.user.profile.company === '', 'kiracıda firma adı tutulmaz');
r = await A('/api/me/profile', { method: 'PATCH', body: { profile: { role: 'rental', company: 'BEENGET', prices: { 'Çizik': 2000, 'Göçük': -5 } } } });
ok(r.j.user.profile.role === 'rental' && r.j.user.profile.company === 'BEENGET' && r.j.user.profile.name === 'Kaan Çetin', 'rol sonradan değişir, ad korunur');
ok(r.j.user.profile.prices['Çizik'] === 2000 && !('Göçük' in r.j.user.profile.prices), 'fiyat listesi temizlenir');

console.log('Raporlar ve dosyalar');
ok((await anon('/api/reports')).s === 401, 'girişsiz rapor yok');
const f = await A('/api/files', { method: 'POST', body: JPG, raw: true, headers: { 'content-type': 'image/jpeg' } });
ok(f.s === 200 && f.j.id && f.j.hash.length === 64, 'fotoğraf yüklenir, parmak izi döner');
ok((await A('/api/files', { method: 'POST', body: Buffer.from('merhaba'), raw: true })).s === 415, 'fotoğraf olmayan dosya reddedilir');
ok((await A('/_blob/' + f.j.id)).s === 302, 'sahibi dosyayı açar');
ok((await Bc('/_blob/' + f.j.id)).s === 404, 'başkası dosyayı açamaz');
r = await A('/api/reports', { method: 'POST', body: { data: { at: Date.now(), plate: '48 BGT 048', car: 'Fiat Egea', old: [], nw: [], photos: { out_front: { id: f.j.id, hash: f.j.hash, at: Date.now() } } } } });
const rid = r.j.id; ok(r.s === 200 && rid, 'rapor kaydedilir');
ok((await A('/api/reports')).j.reports.length === 1, 'rapor listesi');
ok((await A('/api/reports?q=bgt')).j.reports.length === 1, 'plakayla arama');
ok((await Bc('/api/reports')).j.reports.length === 0, 'başkasının raporu görünmez');
ok((await Bc('/api/reports/' + rid)).s === 404, 'başkasının raporu açılamaz');
ok((await A('/api/reports/' + rid, { method: 'PUT', body: { data: { at: Date.now(), plate: '48 BGT 048', nw: [{ part: 'kaput' }] } } })).s === 200, 'rapor güncellenir');
ok((await A('/api/reports/' + rid)).j.report.nw.length === 1, 'güncelleme okunur');

console.log('Yapay zekâ');
const b64 = JPG.toString('base64');
r = await A('/api/ai/one', { method: 'POST', body: { images: [b64], params: { angle: 'Ön' } } });
ok(r.s === 200 && r.j.damages[0].part === 'ön tampon' && r.j.damages[0].type === 'çizik', 'tek açı analizi');
r = await A('/api/ai/pair', { method: 'POST', body: { images: [b64, b64], params: { angle: 'Sağ yan' } } });
ok(r.s === 200 && r.j.new.length === 1 && r.j.comparable, 'karşılaştırma');
ok(globalThis.__aiCalls.at(-1).model.includes('sonnet'), 'karşılaştırmada güçlü model');
r = await A('/api/ai/dash', { method: 'POST', body: { images: [b64] } }); ok(r.j.km > 0 && r.j.fuel === 60, 'gösterge okunur');
process.env.GEMINI_API_KEY = 'g-test';
r = await A('/api/ai/pair', { method: 'POST', body: { images: [b64, b64], params: { angle: 'Sağ yan' } } });
ok(r.s === 200 && r.j.new.length === 1 && globalThis.__aiCalls.at(-1).provider === 'gemini' && globalThis.__aiCalls.at(-1).images === 2, 'ücretsiz Gemini ile karşılaştırma');
r = await A('/api/ai/one', { method: 'POST', body: { images: [b64], params: { angle: 'Ön' } } });
ok(r.j.damages[0].part === 'ön tampon' && globalThis.__aiCalls.at(-1).model === 'gemini-flash-latest', 'Gemini tek açı analizi');
process.env.USTA_AI_PROVIDER = 'anthropic';
await A('/api/ai/dash', { method: 'POST', body: { images: [b64] } }); ok(globalThis.__aiCalls.at(-1).provider === 'anthropic', 'sağlayıcı ayardan seçilir');
delete process.env.USTA_AI_PROVIDER; delete process.env.GEMINI_API_KEY;
ok((await A('/api/ai/serbest', { method: 'POST', body: { images: [b64] } })).s === 400, 'serbest komut yok');
ok((await anon('/api/ai/one', { method: 'POST', body: { images: [b64] } })).s === 401, 'girişsiz analiz yok');
db.us_users.find((u) => u.email === 'ali@x.com').ai_count = 9999; db.us_users.find((u) => u.email === 'ali@x.com').ai_day = new Date().toISOString().slice(0, 10);
ok((await Bc('/api/ai/one', { method: 'POST', body: { images: [b64] } })).s === 429, 'günlük kota');

console.log('Kiracı linki');
r = await A('/api/links', { method: 'POST', body: { phase: 'out', plate: '07 ABC 123', car: 'Renault Clio', days: 2 } });
ok(r.s === 200 && r.j.url.includes('/k/'), 'teslim linki oluşur');
const tok = r.j.url.split('/k/')[1];
r = await anon('/api/link/' + tok); ok(r.j.state === 'open' && r.j.firm === 'BEENGET' && r.j.plate === '07 ABC 123', 'kiracı linki açar (üyeliksiz)');
ok((await anon('/api/link/yanlis')).s === 404, 'yanlış link');
ok((await anon('/api/link/' + tok + '/finish', { method: 'POST', body: {} })).s === 400, 'fotoğrafsız bitirilemez');
for (const a of ['front', 'rear', 'left', 'right']) ok((await anon(`/api/link/${tok}/photo?angle=${a}`, { method: 'POST', body: JPG, raw: true })).s === 200, 'kiracı fotoğrafı ' + a);
ok((await anon(`/api/link/${tok}/photo?angle=tavan`, { method: 'POST', body: JPG, raw: true })).s === 400, 'geçersiz açı');
r = await anon(`/api/link/${tok}/finish`, { method: 'POST', body: { name: 'Mark Evans', geo: { lat: 36.7, lon: 28.79, acc: 12 } } });
ok(r.s === 200 && r.j.found.length === 1 && r.j.found[0].part === 'ön tampon', 'link sonunda analiz yapılır');
ok((await anon(`/api/link/${tok}/photo?angle=front`, { method: 'POST', body: JPG, raw: true })).s === 410, 'kullanılmış link kapanır');
let reps = (await A('/api/reports')).j.reports; const lrep = reps.find((x) => x.via === 'link');
ok(lrep && lrep.plate === '07 ABC 123' && lrep.old.length === 1 && lrep.party.name === 'Mark Evans' && lrep.geo.lat === 36.7, 'firma raporu geçmişinde görür');
ok(Object.keys(lrep.photos).length === 4 && lrep.photos.out_front.hash.length === 64, 'kiracı fotoğrafları rapora bağlı');
r = await A('/api/links', { method: 'POST', body: { phase: 'in' } }); ok(r.s === 400, 'iade linki teslim raporu ister');
r = await A('/api/links', { method: 'POST', body: { phase: 'in', reportId: lrep.id, plate: '07 ABC 123' } }); const tok2 = r.j.url.split('/k/')[1];
for (const a of ['front', 'right']) await anon(`/api/link/${tok2}/photo?angle=${a}`, { method: 'POST', body: JPG, raw: true });
r = await anon(`/api/link/${tok2}/finish`, { method: 'POST', body: {} });
ok(r.s === 200 && r.j.found.length === 1 && r.j.found[0].part === 'sağ ön kapı', 'iade linki yeni hasarı bulur');
const lrep2 = (await A('/api/reports/' + lrep.id)).j.report;
ok(lrep2.nw.length === 1 && lrep2.photos.in_right && lrep2.photos.out_front, 'iade aynı rapora eklenir');
ok((await A('/api/links')).j.links.every((l) => l.state === 'used'), 'link durumları');
ok((await Bc('/api/links', { method: 'POST', body: { phase: 'in', reportId: lrep.id } })).s === 404, 'başkasının raporuna link yok');

console.log('Entegrasyon API (Benny vb.)');
r = await A('/api/me/api-key', { method: 'POST' }); const key = r.j.key; ok(key && key.startsWith('usta_'), 'API anahtarı');
const K = { authorization: 'Bearer ' + key };
ok((await anon('/api/v1/inspections', { method: 'POST', body: {}, headers: { authorization: 'Bearer usta_yanlis' } })).s === 401, 'yanlış anahtar');
r = await anon('/api/v1/inspections', { method: 'POST', headers: K, body: { phase: 'out', plate: '48 ABC 01', car: 'Renault Clio', ref: 'BNG-01080', photos: { front: b64, right: b64, dash: b64 } } });
ok(r.s === 200 && r.j.existing.length === 1 && r.j.km[0] > 0, 'API teslim analizi');
const apiRep = r.j.report_id;
r = await anon('/api/v1/inspections', { method: 'POST', headers: K, body: { phase: 'in', compare_to: apiRep, photos: { right: b64 } } });
ok(r.s === 200 && r.j.new.length === 1, 'API iade karşılaştırması');
ok((await anon('/api/v1/inspections/' + apiRep, { headers: K })).j.ref === 'BNG-01080', 'API rapor okuma');
ok((await anon('/api/me/api-key', { method: 'POST', headers: K })).s === 403, 'anahtarla yeni anahtar üretilemez');

console.log('Webhook');
globalThis.__hooks = [];
{ const F = globalThis.fetch; globalThis.fetch = async (u, o) => { if (String(u).startsWith('https://hook.test/')) { globalThis.__hooks.push(JSON.parse(o.body)); return new Response('ok'); } return F(u, o); }; }
ok((await A('/api/me/profile', { method: 'PATCH', body: { profile: { webhook: 'http://guvensiz.test' } } })).j.user.profile.webhook === '', 'https olmayan webhook reddedilir');
await A('/api/me/profile', { method: 'PATCH', body: { profile: { webhook: 'https://hook.test/usta' } } });
r = await anon('/api/v1/inspections', { method: 'POST', headers: K, body: { phase: 'in', compare_to: apiRep, photos: { right: b64 } } });
ok(globalThis.__hooks.length === 1 && globalThis.__hooks[0].event === 'inspection.in' && globalThis.__hooks[0].new.length === 1, 'yeni hasarda webhook gider');

console.log('Ekip');
const S1 = client();
ok((await S1('/api/auth/signup', { method: 'POST', body: { email: 'personel@x.com', password: 'gizli12345' } })).s === 200, 'personel hesabı');
r = await A('/api/team/invite', { method: 'POST', body: { email: 'personel@x.com' } });
ok(r.s === 200 && r.j.url.includes('davet='), 'davet linki');
const dv = r.j.url.split('davet=')[1];
ok((await Bc('/api/team/accept', { method: 'POST', body: { token: dv } })).s === 403, 'davet başka e-postaya geçmez');
ok((await S1('/api/team/accept', { method: 'POST', body: { token: dv } })).s === 200, 'davet kabul edilir');
r = await S1('/api/me'); ok(r.j.user.team.role === 'staff' && r.j.user.profile.company === 'BEENGET' && r.j.user.email === 'personel@x.com', 'personel firmanın profilini görür');
ok((await S1('/api/reports')).j.reports.length === (await A('/api/reports')).j.reports.length, 'personel ortak geçmişi görür');
r = await S1('/api/reports', { method: 'POST', body: { data: { at: Date.now(), plate: '09 PER 01', old: [], nw: [] } } });
const pr = (await A('/api/reports/' + r.j.id)).j.report; ok(pr && pr.by === 'personel@x.com', 'personelin raporu firmaya düşer, kimin açtığı yazılır');
ok((await S1('/api/reports/' + r.j.id, { method: 'DELETE' })).s === 403, 'personel rapor silemez');
ok((await S1('/api/me/api-key', { method: 'POST' })).s === 403, 'personel API anahtarı üretemez');
r = await S1('/api/me/profile', { method: 'PATCH', body: { profile: { name: 'Ali Personel', company: 'Başka' } } });
ok(r.j.user.profile.name === 'Ali Personel' && r.j.user.profile.company === 'BEENGET', 'personel sadece kendi adını değiştirir');
r = await A('/api/team'); ok(r.j.members.length === 1 && r.j.members[0].name === 'Ali Personel', 'ekip listesi');
ok((await A('/api/team/members/' + r.j.members[0].id, { method: 'DELETE' })).s === 200, 'personel çıkarılır');
ok((await S1('/api/reports')).j.reports.length === 0, 'çıkarılan personel firmanın verisini göremez');

console.log('Belge paylaşımı ve logo');
const pdf = Buffer.from('%PDF-1.4\n%test\n');
const pf = await A('/api/files', { method: 'POST', body: pdf, raw: true });
r = await A('/api/files/' + pf.j.id + '/share', { method: 'POST', body: { email: 'kiraci@x.com', title: 'teslim' } });
ok(r.s === 200 && r.j.url.includes('/d/'), 'belge paylaşım linki');
ok((await anon('/d/' + r.j.url.split('/d/')[1])).s === 302, 'kiracı belgeyi üyeliksiz açar');
ok((await anon('/d/yanlis')).s === 404, 'yanlış belge linki');
ok((await Bc('/api/files/' + pf.j.id + '/share', { method: 'POST', body: {} })).s === 404, 'başkasının belgesi paylaşılamaz');
const lg = await A('/api/files', { method: 'POST', body: JPG, raw: true });
r = await A('/api/me/profile', { method: 'PATCH', body: { profile: { logo: lg.j.id, brand: '#ff6600' } } });
ok(r.j.user.profile.logo === lg.j.id && r.j.user.profile.brand === '#ff6600', 'firma logosu ve rengi');
r = await A('/api/links', { method: 'POST', body: { phase: 'out', plate: '07 LOG 01' } }); const tl = r.j.url.split('/k/')[1];
r = await anon('/api/link/' + tl); ok(r.j.logo && r.j.brand === '#ff6600', 'kiracı sayfası firma logosunu alır');
ok((await anon(r.j.logo)).s === 302, 'logo açılır');

console.log('Firma listesi, silme');
r = await anon('/api/firms'); ok(r.j.firms[0].supplier === true, 'tedarikçi listesi');
ok((await A('/api/reports/' + rid, { method: 'DELETE' })).s === 200, 'rapor silinir');
ok((await A('/api/me', { method: 'DELETE', body: { password: 'yanlis' } })).s === 401, 'hesap silme şifre ister');
ok((await A('/api/me', { method: 'DELETE', body: { password: 'gizli12345' } })).s === 200, 'hesap ve veriler silinir (KVKK)');
ok(!db.us_reports.some((x) => x.plate === '07 ABC 123') && !db.us_files.some((x) => x.user_id === lrep.user_id), 'veriler gerçekten silindi');

console.log(`\n${pass} geçti, ${fail} kaldı`);
server.close(); process.exit(fail ? 1 : 0);
