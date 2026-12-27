-- Sisa bahan racikan (base) saat stock opname, mis. Base Kopi Susu yang masih ada di jug kulkas. Stok bahan mentah
-- baru terpotong saat menu terjual (bukan saat base dibuat), jadi bahan mentah di dalam sisa base masih terhitung
-- stoknya. Sisa base diubah menjadi bahan mentah penyusunnya lalu ditambahkan ke hitungan fisik bahan itu.
create table if not exists opname_bases (
  opname_id uuid not null references opnames(id) on delete cascade,
  base_id uuid not null references ingredients(id),
  -- Isi bersih base (satuan base, mis. ml), setelah berat jug dipotong.
  counted_qty numeric(14, 3) not null check (counted_qty >= 0),
  -- Rincian timbangan (berat bersama jug, jumlah jug, berat jug) dan isi bahan mentah per bahan.
  detail jsonb,
  primary key (opname_id, base_id)
);
-- Berat jug/wadah base kosong memakai kolom ingredients.container_weight yang sudah ada.
