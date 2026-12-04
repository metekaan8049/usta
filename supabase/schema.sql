-- Usta - veritabanı şeması (Supabase / Postgres)
-- Tüm tablolar us_ önekli. Veritabanına yalnızca sunucu (service role) erişir: RLS açık, herkese açık politika yok.

create extension if not exists pgcrypto;

create table if not exists us_users (
  id uuid primary key default gen_random_uuid(),
  email text not null unique,
  password_hash text not null,
  profile jsonb,                         -- {name, role, company, tel, city, prices, createdAt}; ilk girişte doldurulur
  api_key_hash text unique,              -- entegrasyon anahtarı (Benny, kiralama yazılımları)
  api_key_prefix text,
  reset_hash text, reset_expires timestamptz,
  ai_day date, ai_count int not null default 0,
  last_login_at timestamptz,
  created_at timestamptz not null default now()
);

-- ekip: personel, firma sahibinin hesabına bağlanır
alter table us_users add column if not exists team_owner uuid references us_users(id) on delete set null;
create index if not exists us_users_team on us_users(team_owner);

create table if not exists us_invites (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references us_users(id) on delete cascade,
  email text not null,
  token_hash text not null unique,
  expires_at timestamptz not null,
  accepted_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists us_reports (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references us_users(id) on delete cascade,
  at bigint not null,                    -- ms zaman damgası (sıralama)
  plate text,
  source text not null default 'app' check (source in ('app','link','api')),
  data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists us_reports_user_at on us_reports(user_id, at desc);

create table if not exists us_files (
  id text primary key,                   -- tahmin edilemez kimlik
  user_id uuid not null references us_users(id) on delete cascade,
  path text not null,
  content_type text,
  size int,
  sha256 text,
  created_at timestamptz not null default now()
);
create index if not exists us_files_user on us_files(user_id);

create table if not exists us_links (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references us_users(id) on delete cascade,
  token_hash text not null unique,
  phase text not null check (phase in ('out','in')),
  plate text, car text, note text,
  report_id uuid references us_reports(id) on delete set null,
  data jsonb not null default '{}'::jsonb, -- kiracının yüklediği fotoğraflar {angle: fileId}
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);

-- kiracıya gönderilen belge bağlantıları (90 gün)
create table if not exists us_shares (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references us_users(id) on delete cascade,
  file_id text not null references us_files(id) on delete cascade,
  token_hash text not null unique,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);

create table if not exists us_firms (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  aliases text[] not null default '{}',
  supplier boolean not null default false, -- BeenGet Bookings tedarikçisi mi
  updated_at timestamptz not null default now()
);
insert into us_firms (name, aliases, supplier)
values ('BEENGET CAR RENTAL', array['beenget','beenget car rental','beenget bookings','quick rent a car bodrum','quick rental bodrum'], true)
on conflict (name) do nothing;

create table if not exists us_audit (
  id bigserial primary key,
  user_id uuid,
  action text not null,
  detail jsonb,
  created_at timestamptz not null default now()
);

alter table us_users enable row level security;
alter table us_reports enable row level security;
alter table us_files enable row level security;
alter table us_links enable row level security;
alter table us_firms enable row level security;
alter table us_audit enable row level security;
alter table us_invites enable row level security;
alter table us_shares enable row level security;

-- Fotoğraf ve belge deposu (özel)
insert into storage.buckets (id, name, public) values ('usta', 'usta', false) on conflict (id) do nothing;

-- 5 yıl saklama: yönetmelik teslim/iade kayıtlarının 5 yıl saklanmasını istiyor.
-- Silme yalnızca kullanıcı isteğiyle yapılır; otomatik silme yoktur.
