// Usta - yapay zekâ çağrıları (Google Gemini ücretsiz paket veya Anthropic Messages API, görüntü girdili)
// Komutlar yalnızca sunucuda tutulur; istemci serbest komut gönderemez.
import { cfg, HttpError, aiProvider } from './core.js';

export const PART_NAMES = ['ön tampon', 'kaput', 'ön cam', 'tavan', 'arka cam', 'bagaj kapağı', 'arka tampon',
  'sol ön çamurluk', 'sol ön kapı', 'sol arka kapı', 'sol arka çamurluk', 'sol ayna', 'sol ön jant', 'sol arka jant',
  'sağ ön çamurluk', 'sağ ön kapı', 'sağ arka kapı', 'sağ arka çamurluk', 'sağ ayna', 'sağ ön jant', 'sağ arka jant'];

const RULES = 'Kir, su lekesi, yansıma, gölge, çamur ve fabrika çizgilerini hasar sayma. Emin olmadığın şeyi yazma. '
  + `part alanına şu parça adlarından birini yaz: ${PART_NAMES.join(', ')}. `
  + 'Aracın sol ve sağı, sürücü koltuğundan öne bakınca olan yöndür. '
  + 'type: çizik, göçük, boya hasarı, çatlak, kırık, jant sürtmesi, eksik parça. severity: hafif, orta, ağır. '
  + 'box: [sol, üst, genişlik, yükseklik] görüntüye oranla 0-1 arası. conf: 0-1 arası güven.';

const clip = (s, n = 60) => String(s || '').replace(/[\r\n"`]/g, ' ').slice(0, n);

export function prompt(task, p = {}) {
  if (task === 'dash') return 'Bu bir araç gösterge paneli fotoğrafı. Kilometre sayacını ve yakıt seviyesini oku. Sadece JSON döndür: {"km": sayı veya null, "fuel": 0-100 arası yüzde veya null}';
  if (task === 'one') return `Sen deneyimli bir araç hasar eksperisin. Fotoğraf: aracın "${clip(p.angle)}" görünümü. Görünen dış hasarları bul. ${RULES} Sadece JSON döndür: {"vehicle":true veya false (fotoğrafta araç net görünüyor mu),"damages":[{"part":"","type":"","severity":"","box":[0,0,0,0],"conf":0.0}],"quality":"iyi|bulanık|uzak|karanlık"}`;
  if (task === 'pair') return `Sen deneyimli bir araç hasar eksperisin. İki fotoğraf aynı aracın "${clip(p.angle)}" görünümü. 1. fotoğraf: ${clip(p.outLabel || 'teslimde')} çekildi. 2. fotoğraf: ${clip(p.inLabel || 'iadede')} çekildi. Sadece 2. fotoğrafta olup 1. fotoğrafta OLMAYAN yeni hasarları listele; 1. fotoğrafta zaten görünen hasarı yazma. Açı farkı veya ışık farkını hasar sayma. ${RULES} box 2. fotoğrafa göre. Sadece JSON döndür: {"new":[{"part":"","type":"","severity":"","box":[0,0,0,0],"conf":0.0}],"comparable":true veya false}`;
  if (task === 'frames') return `Bu ${Number(p.n) || 8} kare, bir aracın etrafında yürünerek çekilmiş bir videodan sırayla alındı. Her kare için aracın hangi tarafını gösterdiğini yaz: on, arka, sol, sag veya diger. Sol ve sağ sürücü koltuğundan öne bakınca olan yöndür. Kare net mi? Sadece JSON döndür: {"frames":[{"i":0,"view":"on","net":true}]}`;
  throw new HttpError(400, 'Bilinmeyen analiz türü');
}

export function parseJson(text) {
  const t = String(text || '').replace(/```json|```/g, '');
  const m = t.match(/\{[\s\S]*\}/);
  if (!m) return {};
  try { return JSON.parse(m[0]); } catch { return {}; }
}

function mediaType(buf) {
  if (buf[0] === 0x89 && buf[1] === 0x50) return 'image/png';
  if (buf[0] === 0x52 && buf[1] === 0x49) return 'image/webp';
  return 'image/jpeg';
}

// images: Buffer[]
export async function runAi(task, images, p = {}) {
  const c = cfg();
  const provider = aiProvider(c);
  if (!provider) throw new HttpError(503, 'Yapay zekâ ayarı eksik: GEMINI_API_KEY veya ANTHROPIC_API_KEY', 'ai_off');
  if (!images.length) throw new HttpError(400, 'Fotoğraf yok');
  console.log(`[ai] ${task} başladı: ${provider}, ${images.length} foto, ${images.reduce((a, b) => a + b.length, 0)} bayt`);
  const text = provider === 'gemini' ? await callGemini(c, task, images, p) : await callAnthropic(c, task, images, p);
  return clean(task, parseJson(text));
}

// sağlayıcıya tek çağrı en çok 25 sn; toplam süre Vercel sınırının (60 sn) altında kalır
async function withRetry(doFetch, busy, label, ms = 22000) {
  const t0 = Date.now();
  let res;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      res = await doFetch(AbortSignal.timeout(ms));
    } catch (e) {
      console.error(`[ai] ${label} bağlantı hatası (${Date.now() - t0} ms):`, e.name, e.message);
      if (Date.now() - t0 > 15000) throw new HttpError(504, 'Yapay zekâ zamanında yanıt vermedi', 'ai_timeout');
      continue;
    }
    if (!busy.includes(res.status) && res.status < 500) break;
    console.error(`[ai] ${label} yoğun/hata ${res.status}:`, (await res.clone().text()).slice(0, 300));
    if (Date.now() - t0 > 15000) break;
    await new Promise((r) => setTimeout(r, 1200));
  }
  if (!res) throw new HttpError(504, 'Yapay zekâ zamanında yanıt vermedi', 'ai_timeout');
  if (busy.includes(res.status)) throw new HttpError(429, 'Yapay zekâ yoğun, biraz sonra dene', 'rate_limited');
  if (!res.ok) {
    console.error(`[ai] ${label} hata ${res.status}:`, (await res.text()).slice(0, 500));
    throw new HttpError(502, 'Yapay zekâ yanıt vermedi', 'ai_error');
  }
  console.log(`[ai] ${label} tamam ${Date.now() - t0} ms`);
  return res.json();
}

async function callAnthropic(c, task, images, p) {
  const content = [
    ...images.map((b) => ({ type: 'image', source: { type: 'base64', media_type: mediaType(b), data: b.toString('base64') } })),
    { type: 'text', text: prompt(task, p) },
  ];
  const model = task === 'pair' ? c.modelSmart : c.modelFast;
  const j = await withRetry((signal) => fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST', signal,
    headers: { 'x-api-key': c.anthropicKey, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
    body: JSON.stringify({ model, max_tokens: 1200, messages: [{ role: 'user', content }] }),
  }), [429, 529], 'anthropic ' + model);
  return (j.content || []).filter((x) => x.type === 'text').map((x) => x.text).join('\n');
}

async function callGemini(c, task, images, p) {
  const parts = [
    ...images.map((b) => ({ inline_data: { mime_type: mediaType(b), data: b.toString('base64') } })),
    { text: prompt(task, p) },
  ];
  // düşünme seviyesi düşük: yoksa model uzun düşünür ve Vercel süresi dolar
  const body = (thinking) => JSON.stringify({
    contents: [{ role: 'user', parts }],
    generationConfig: { temperature: 0.2, maxOutputTokens: 4096, responseMimeType: 'application/json', ...(thinking ? { thinkingConfig: { thinkingLevel: 'low' } } : {}) },
  });
  const call = (model, thinking) => withRetry((signal) => fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
    method: 'POST', signal,
    headers: { 'x-goog-api-key': c.geminiKey, 'content-type': 'application/json' },
    body: body(thinking),
  }), [429, 503], 'gemini ' + model);
  // ana model yanıt vermezse (yoğunluk, zaman aşımı) hafif modele geç
  const models = [...new Set([c.geminiModel, 'gemini-flash-lite-latest'])];
  let j; let lastErr;
  for (const model of models) {
    try { j = await call(model, true); break; } catch (e) {
      lastErr = e;
      if (e.code === 'ai_error') { try { j = await call(model, false); break; } catch (e2) { lastErr = e2; } }
    }
  }
  if (!j) throw lastErr;
  const cand = (j.candidates || [])[0];
  return ((cand && cand.content && cand.content.parts) || []).filter((x) => !x.thought).map((x) => x.text || '').join('\n');
}

// modelden geleni güvenli biçime getir
const TYPES = ['çizik', 'göçük', 'boya hasarı', 'çatlak', 'kırık', 'jant sürtmesi', 'eksik parça'];
const SEVS = ['hafif', 'orta', 'ağır'];
function dmg(x) {
  const box = Array.isArray(x?.box) ? x.box.slice(0, 4).map((n) => Math.max(0, Math.min(1, Number(n) || 0))) : null;
  const type = String(x?.type || '').toLocaleLowerCase('tr');
  const severity = String(x?.severity || '').toLocaleLowerCase('tr');
  return {
    part: clip(x?.part, 40), type: TYPES.includes(type) ? type : clip(type, 30) || 'hasar',
    severity: SEVS.includes(severity) ? severity : 'orta', box, conf: Math.max(0, Math.min(1, Number(x?.conf) || 0.7)),
  };
}
function clean(task, r) {
  if (task === 'dash') {
    const km = Number(r.km); const fuel = Number(r.fuel);
    return { km: Number.isFinite(km) && km >= 0 && km < 3e6 ? Math.round(km) : null, fuel: Number.isFinite(fuel) && fuel >= 0 && fuel <= 100 ? Math.round(fuel) : null };
  }
  if (task === 'one') return { vehicle: r.vehicle !== false, damages: (Array.isArray(r.damages) ? r.damages : []).slice(0, 20).map(dmg), quality: clip(r.quality, 20) || 'iyi' };
  if (task === 'pair') return { new: (Array.isArray(r.new) ? r.new : []).slice(0, 20).map(dmg), comparable: r.comparable !== false };
  if (task === 'frames') return { frames: (Array.isArray(r.frames) ? r.frames : []).slice(0, 12).map((f) => ({ i: Math.round(Number(f.i) || 0), view: clip(f.view, 10), net: !!f.net })) };
  return r;
}
