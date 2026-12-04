# Usta · Araç Hasar Kontrol

Aracı teslim alırken ve iade ederken fotoğrafla; yapay zekâ hasarları işaretlesin, yönetmeliğe uygun teslim/iade belgesi hazırlansın.
Vercel + Supabase üzerinde çalışır, hiçbir npm paketi gerektirmez.

## Yapı
- `public/` – arayüz: `index.html` (uygulama), `k.html` (kiracı linki, TR/EN/DE/RU), `gizlilik.html` (KVKK taslağı), `usta-client.js`, simgeler
- `api/index.js` – tüm API uç noktaları (`/api/*`)
- `lib/core.js` – Supabase, oturum, şifre, depolama · `lib/ai.js` – yapay zekâ komutları (yalnızca sunucuda)
- `supabase/schema.sql` – veritabanı ve depolama
- `test/` – sahte Supabase + sahte yapay zekâ ile yerel sunucu ve testler

## Kurulum (yaklaşık 20 dakika)
1. **Supabase:** yeni proje aç (ya da mevcut beenget projesini kullan; tablolar `us_` önekli, çakışmaz). SQL Editor'de `supabase/schema.sql` dosyasını çalıştır.
2. **Anthropic:** console.anthropic.com'dan API anahtarı al, ödeme yöntemi ekle.
3. **GitHub:** bu klasörü yeni bir depo olarak yükle (ör. `usta`).
4. **Vercel:** depoyu içe aktar (Framework: Other, build komutu yok). Ortam değişkenleri:

| Değişken | Zorunlu | Açıklama |
|---|---|---|
| `SUPABASE_URL` | evet | Supabase › Settings › API › Project URL |
| `SUPABASE_SERVICE_ROLE_KEY` | evet | Supabase › Settings › API › service_role / secret (Secret olarak) |
| `SESSION_SECRET` | evet | 32+ karakter rastgele metin |
| `GEMINI_API_KEY` | biri yeter | ücretsiz yapay zekâ (Google AI Studio, aistudio.google.com/apikey). Varsa öncelikli kullanılır |
| `GEMINI_MODEL` | hayır | varsayılan `gemini-flash-latest` |
| `ANTHROPIC_API_KEY` | biri yeter | ücretli Claude analizi (console.anthropic.com) |
| `USTA_AI_PROVIDER` | hayır | `gemini` veya `anthropic`; iki anahtar da varsa hangisinin kullanılacağı |
| `APP_URL` | evet | ör. `https://usta.beengetbookings.com` (kiracı linkleri bununla üretilir) |
| `RESEND_API_KEY`, `MAIL_FROM` | hayır | şifre yenileme e-postası |
| `USTA_AI_DAILY_LIMIT` | hayır | kullanıcı başına günlük analiz sınırı (varsayılan 200) |
| `USTA_MODEL_FAST`, `USTA_MODEL_SMART` | hayır | varsayılan `claude-haiku-5-5`, `claude-sonnet-5-5` |

5. **Alan adı:** Vercel › Domains › `usta.beengetbookings.com`; GoDaddy'de CNAME → `cname.vercel-dns.com`.
6. **Yayından önce:** `public/gizlilik.html` içindeki köşeli parantezleri doldur ve metni avukata okut.

## Özellikler
- Hesap (e-posta + şifre), rol seçimi (kiralayan, kiralama firması, galerici, filo), profil
- Rehberli çekim, bulanık/karanlık fotoğraf reddi, video ile tarama, konum damgası
- Yapay zekâ hasar tespiti ve teslim/iade karşılaştırması, sonucu Doğru/Yanlış onaylama, şemadan hasar ekleme
- Hasar yakın çekimleri (rapor ve PDF), firma fiyat listesine göre tahmini tutar
- İmzasız, yönetmeliğe uygun teslim/iade PDF'i; kiracıya e-posta veya WhatsApp ile 90 gün geçerli belge linki
- Kiracıya üyeliksiz çekim linki (TR/EN/DE/RU), firma logosu ve rengiyle
- Ekip: firma sahibi personel davet eder; ortak geçmiş, silme/API/fiyat yalnızca sahipte
- Telefona uygulama gibi kurulur (PWA), uygulama çevrimdışı açılır; kiracı sayfası internet yokken fotoğrafları sıraya alır
- API + webhook (Benny.Assistant bağlantısı hazır)

## Entegrasyon (Benny.Assistant ve diğer yazılımlar)
Profil › Entegrasyon'dan API anahtarı al.
```
POST /api/v1/inspections
Authorization: Bearer usta_...
{"phase":"out","plate":"48 ABC 01","car":"Renault Clio","ref":"BNG-01080","photos":{"front":"<base64>","left":"<base64>","rear":"<base64>","right":"<base64>","dash":"<base64>"}}
→ {"report_id":"…","existing":[{part,type,severity,box,conf,a}],"km":[12000,null],"fuel":[60,null],"status":{…}}

İade: {"phase":"in","compare_to":"<teslim report_id>","photos":{…}} → {"new":[…]}
GET /api/v1/inspections/<report_id>
```
Webhook: Profil › Entegrasyon'a https adresi yazılırsa, kiracı linkinden veya API'den rapor gelince `inspection.out` / `inspection.in` olayı POST edilir (`x-usta-signature` başlığıyla).

## Yerel deneme ve test
```
node test/dev-server.js      # http://localhost:5066 (sahte veritabanı ve yapay zekâ)
node test/run-tests.js       # API testleri
python3 test/e2e.py          # tarayıcı testi (Playwright; dev-server açıkken)
```

## Güvenlik
- Şifreler scrypt ile saklanır; oturum imzalı, HttpOnly çerez. Giriş ve kayıt denemeleri sınırlı.
- Tüm tablolarda RLS açık; veritabanına yalnızca sunucu erişir. Fotoğraflar özel depoda, kısa süreli imzalı bağlantıyla açılır.
- Yapay zekâ komutları sunucuda; istemci serbest komut gönderemez. Kullanıcı başına günlük kota var.
- Kiracı linki tahmin edilemez, süreli ve tek kullanımlık.
- Hesap silme tüm kayıt ve fotoğrafları kalıcı siler (KVKK).
