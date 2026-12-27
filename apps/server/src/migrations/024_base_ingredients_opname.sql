-- Bahan racikan (base), mis. "Base Kopi Susu": dibuat per batch dari bahan mentah. Harga per satuannya dihitung dari
-- bahan penyusun / hasil per batch. Saat menu terjual, yang terpotong stoknya adalah bahan mentah penyusunnya
-- (proporsional), jadi base sendiri tidak punya stok dan tidak di-opname.
alter table ingredients add column if not exists kind text not null default 'raw';
alter table ingredients drop constraint if exists ingredients_kind_check;
alter table ingredients add constraint ingredients_kind_check check (kind in ('raw', 'base'));
-- Hasil satu batch dalam satuan base (mis. 1610 ml).
alter table ingredients add column if not exists batch_yield numeric(14, 3);

create table if not exists ingredient_components (
  base_id uuid not null references ingredients(id) on delete cascade,
  ingredient_id uuid not null references ingredients(id),
  -- Jumlah bahan mentah per batch, dalam satuan bahan mentah itu.
  qty numeric(14, 3) not null check (qty > 0),
  primary key (base_id, ingredient_id)
);
create index if not exists ingredient_components_ingredient_idx on ingredient_components(ingredient_id);

-- Wajib dihitung saat stock opname (yang lain opsional, boleh dilewati).
alter table ingredients add column if not exists opname_required boolean not null default false;

-- Permintaan owner: fresh milk, evaporasi, dan beans wajib di-opname; owner bisa mengubahnya di Stok Bahan.
update ingredients set opname_required = true
where deleted_at is null and kind = 'raw'
  and (name ilike '%fresh milk%' or name ilike '%evapor%' or name ilike '%bean%' or name ilike '%biji kopi%');
