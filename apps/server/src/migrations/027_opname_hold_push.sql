-- Hitungan karyawan yang janggal (kurang/lebih melewati batas wajar) ditahan dulu: stok belum diubah sampai owner
-- menyetujui. applied = sudah jadi stok; pending = ditahan menunggu owner; rejected = ditolak owner (stok tetap);
-- superseded = terlewati karena bahan itu sudah dihitung lagi sesudahnya.
alter table opname_items add column if not exists state text not null default 'applied';
alter table opname_items drop constraint if exists opname_items_state_check;
alter table opname_items add constraint opname_items_state_check check (state in ('applied', 'pending', 'rejected', 'superseded'));
alter table opname_items add column if not exists resolved_by_name text not null default '';
alter table opname_items add column if not exists resolved_at timestamptz;
create index if not exists opname_items_pending_idx on opname_items(ingredient_id) where state = 'pending';

-- Notifikasi aplikasi (Web Push) ke HP owner. Satu baris per perangkat/browser yang menyalakan notifikasi.
create table if not exists push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete cascade,
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  user_agent text not null default '',
  last_error text not null default '',
  created_at timestamptz not null default now()
);

-- Kunci VAPID server (dibuat otomatis sekali). Kunci privat tidak pernah dikirim ke aplikasi.
create table if not exists push_keys (
  id int primary key default 1 check (id = 1),
  public_key text not null,
  private_key text not null,
  -- Alamat aplikasi (https://...) sebagai identitas pengirim; diambil dari permintaan pertama yang menyalakan notifikasi.
  subject text not null default '',
  created_at timestamptz not null default now()
);
