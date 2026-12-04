// Usta - ortak sunucu yardımcıları (bağımlılıksız)
import crypto from 'node:crypto';

export const BUCKET = 'usta';

export function cfg() {
  const url = (process.env.SUPABASE_URL || '').replace(/\/$/, '');
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY || '';
  return {
    url, key,
    anthropicKey: process.env.ANTHROPIC_API_KEY || '',
    geminiKey: process.env.GEMINI_API_KEY || '',
    geminiModel: process.env.GEMINI_MODEL || 'gemini-flash-latest',
    aiProvider: (process.env.USTA_AI_PROVIDER || '').toLowerCase(), // 'gemini' | 'anthropic' | '' (otomatik)
    modelFast: process.env.USTA_MODEL_FAST || 'claude-haiku-5-5',
    modelSmart: process.env.USTA_MODEL_SMART || 'claude-sonnet-5-5',
    resendKey: process.env.RESEND_API_KEY || '',
    mailFrom: process.env.MAIL_FROM || 'Usta <usta@beengetbookings.com>',
    appUrl: (process.env.APP_URL || 'https://usta.beengetbookings.com').replace(/\/$/, ''),
    sessionSecret: process.env.SESSION_SECRET || '',
    aiDailyLimit: Number(process.env.USTA_AI_DAILY_LIMIT || 200),
  };
}

// hangi yapay zekâ kullanılacak: Gemini anahtarı varsa ücretsiz Gemini öncelikli
export function aiProvider(c = cfg()) {
  if (c.aiProvider === 'anthropic' && c.anthropicKey) return 'anthropic';
  if (c.aiProvider === 'gemini' && c.geminiKey) return 'gemini';
  if (c.geminiKey) return 'gemini';
  if (c.anthropicKey) return 'anthropic';
  return '';
}

export class HttpError extends Error {
  constructor(status, message, code) { super(message); this.status = status; this.code = code; }
}

// ---------- Supabase REST ----------
function headers(c, extra = {}) {
  const h = { apikey: c.key, 'Content-Type': 'application/json', ...extra };
  if (String(c.key).startsWith('eyJ')) h.Authorization = `Bearer ${c.key}`;
  return h;
}

export async function sb(path, { method = 'GET', body, prefer } = {}) {
  const c = cfg();
  if (!c.url || !c.key) throw new HttpError(500, 'Sunucu ayarı eksik: SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY');
  const res = await fetch(`${c.url}/rest/v1/${path}`, {
    method,
    headers: headers(c, prefer ? { Prefer: prefer } : {}),
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  if (!res.ok) {
    let msg = text;
    try { const j = JSON.parse(text); msg = j.message || j.hint || text; } catch {}
    if (res.status === 409 || /duplicate key/.test(msg)) throw new HttpError(409, 'Bu kayıt zaten var.');
    throw new HttpError(res.status >= 500 ? 502 : 400, 'Veritabanı hatası: ' + String(msg).slice(0, 300));
  }
  return text ? JSON.parse(text) : null;
}

export const q = encodeURIComponent;
export async function insert(table, row) {
  const rows = await sb(table, { method: 'POST', body: row, prefer: 'return=representation' });
  return Array.isArray(row) ? rows : rows[0];
}
export async function patch(table, filter, body) {
  return sb(`${table}?${filter}`, { method: 'PATCH', body, prefer: 'return=representation' });
}

// ---------- Storage ----------
export async function storageUpload(path, bytes, contentType) {
  const c = cfg();
  const res = await fetch(`${c.url}/storage/v1/object/${BUCKET}/${path}`, {
    method: 'POST',
    headers: { ...headers(c), 'Content-Type': contentType || 'application/octet-stream', 'x-upsert': 'false' },
    body: bytes,
  });
  if (!res.ok) throw new HttpError(502, 'Dosya yüklenemedi');
}
export async function storageSign(path, expiresIn = 600) {
  const c = cfg();
  const res = await fetch(`${c.url}/storage/v1/object/sign/${BUCKET}/${path}`, {
    method: 'POST', headers: headers(c), body: JSON.stringify({ expiresIn }),
  });
  if (!res.ok) throw new HttpError(404, 'Dosya bulunamadı');
  const j = await res.json();
  return `${c.url}/storage/v1${j.signedURL}`;
}
export async function storageDownload(path) {
  const c = cfg();
  const res = await fetch(`${c.url}/storage/v1/object/${BUCKET}/${path}`, { headers: headers(c) });
  if (!res.ok) throw new HttpError(404, 'Dosya okunamadı');
  return Buffer.from(await res.arrayBuffer());
}
export async function storageDelete(paths) {
  if (!paths.length) return;
  const c = cfg();
  await fetch(`${c.url}/storage/v1/object/${BUCKET}`, { method: 'DELETE', headers: headers(c), body: JSON.stringify({ prefixes: paths }) });
}

// ---------- Oturum ve şifre ----------
const b64u = (buf) => Buffer.from(buf).toString('base64url');
function secret() {
  const c = cfg();
  return crypto.createHmac('sha256', c.sessionSecret || c.key || 'missing').update('usta-session-v1').digest();
}
export function signSession(uid) {
  const p = b64u(JSON.stringify({ uid, exp: Date.now() + 1000 * 60 * 60 * 24 * 30 }));
  return `${p}.${b64u(crypto.createHmac('sha256', secret()).update(p).digest())}`;
}
export function verifySession(token) {
  if (!token || !token.includes('.')) return null;
  const [p, sig] = token.split('.');
  const expect = b64u(crypto.createHmac('sha256', secret()).update(p).digest());
  const a = Buffer.from(sig), b = Buffer.from(expect);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try { const v = JSON.parse(Buffer.from(p, 'base64url').toString()); return v.exp > Date.now() ? v : null; } catch { return null; }
}
export function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  return `scrypt$${b64u(salt)}$${b64u(crypto.scryptSync(pw, salt, 64, { N: 16384, r: 8, p: 1 }))}`;
}
export function checkPassword(pw, stored) {
  if (!stored || !stored.startsWith('scrypt$')) return false;
  const [, s, h] = stored.split('$');
  const hash = crypto.scryptSync(pw, Buffer.from(s, 'base64url'), 64, { N: 16384, r: 8, p: 1 });
  const expect = Buffer.from(h, 'base64url');
  return hash.length === expect.length && crypto.timingSafeEqual(hash, expect);
}
export const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');
export const randomToken = (n = 24) => crypto.randomBytes(n).toString('base64url');
export const newId = () => crypto.randomUUID();

export function getCookie(request, name) {
  for (const part of (request.headers.get('cookie') || '').split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return decodeURIComponent(v.join('='));
  }
  return null;
}
export function sessionCookie(token, maxAge = 60 * 60 * 24 * 30) {
  return `us_s=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;
}

export function json(data, status = 200, extra = {}) {
  return new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...extra } });
}

export async function audit(userId, action, detail) {
  try { await sb('us_audit', { method: 'POST', body: { user_id: userId || null, action, detail: detail || null } }); } catch { /* en iyi çaba */ }
}

export async function sendEmail({ to, subject, html }) {
  const c = cfg();
  if (!c.resendKey || !to) return false;
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${c.resendKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: c.mailFrom, to: [to], subject, html }),
  });
  return res.ok;
}
