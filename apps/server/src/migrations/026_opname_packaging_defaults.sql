-- Permintaan owner (28 Des 2026): isi kemasan dan berat wadah kosong untuk opname, memakai perkiraan umum dulu
-- supaya barista bisa langsung menghitung segel + menimbang yang terbuka. Angka pastinya bisa diubah owner kapan saja
-- di Admin -> Inventori. Hanya mengisi yang masih kosong: pengaturan yang sudah diisi owner tidak ditimpa.

-- Fresh milk karton ~1 liter: isi bersih 946 ml, karton kosong 25-35 gr -> 30.
update ingredients set pack_size = 946, container_weight = 30, updated_at = now()
where deleted_at is null and kind = 'raw' and lower(unit) = 'ml'
  and (name ilike '%fresh%milk%' or name ilike '%freshmilk%')
  and coalesce(pack_size, 0) = 0 and coalesce(container_weight, 0) = 0;

-- Evaporasi Tetra Pak 500 ml: karton kosong 18-22 gr -> 20.
update ingredients set pack_size = 500, container_weight = 20, updated_at = now()
where deleted_at is null and kind = 'raw' and lower(unit) = 'ml'
  and name ilike '%evapor%'
  and coalesce(pack_size, 0) = 0 and coalesce(container_weight, 0) = 0;

-- Biji kopi bungkus 1 kg (pouch foil zipper + valve): bungkus kosong 30-40 gr -> 35.
update ingredients set pack_size = 1000, container_weight = 35, updated_at = now()
where deleted_at is null and kind = 'raw' and lower(unit) in ('gr', 'g', 'gram')
  and (name ilike '%bean%' or name ilike '%biji kopi%')
  and coalesce(pack_size, 0) = 0 and coalesce(container_weight, 0) = 0;

-- Jug base kopi susu 2 liter: 120-180 gr -> 155.
update ingredients set container_weight = 155, updated_at = now()
where deleted_at is null and kind = 'base' and name ilike '%kopi susu%'
  and coalesce(container_weight, 0) = 0;
