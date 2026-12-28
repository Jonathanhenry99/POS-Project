// Bahan baku, pergerakan stok (masuk/terbuang/koreksi), dan stock opname harian.
import { Router } from 'express';
import { z } from 'zod';
import { STATION_LABEL, baseEquivalents, businessDate, can, countFromBreakdown, opnameCheck, type BaseIngredient } from '@mourden/shared';
import { need } from '../auth';
import { audit, pool, tx, type Db } from '../db';
import { HttpError, badRequest, dateRangeQuery, forbidden, notFound, parse } from '../http';
import { stockChanged } from '../notify';
import { pushToOwnersLater } from '../push';
import { getIngredients, getSettings, getStockLevels, getTimezone, refreshBaseCosts, round3 } from '../repo';

export const inventoryRouter = Router();

const uuid = z.uuid();
const station = z.enum(['bar', 'kitchen', 'umum']);

/** Daftar bahan + stok. Owner melihat semua; barista/kitchen juga boleh (untuk mencatat barang masuk/terbuang). */
inventoryRouter.get('/ingredients', need('stock.record'), async (req, res) => {
  const q = parse(z.object({ station: station.optional(), all: z.enum(['1']).optional(), inactive: z.enum(['1']).optional() }), req.query);
  if (q.all) {
    if (!can(req.auth.user!.role, 'admin')) throw forbidden();
    res.json(await getIngredients(pool, true));
    return;
  }
  // Owner melihat bahan nonaktif juga (untuk diaktifkan lagi atau dihapus); barista hanya yang aktif.
  const levels = await getStockLevels(pool, { station: q.station, includeInactive: !!q.inactive && can(req.auth.user!.role, 'admin') });
  res.json(can(req.auth.user!.role, 'admin') ? levels : levels.map(hideSystemStock));
});

/**
 * Hitungan buta: angka stok sistem tidak dikirim ke barista/kitchen sama sekali
 * (bukan hanya disembunyikan di layar). Status aman/menipis/habis tetap dikirim untuk label.
 */
function hideSystemStock<T extends { stock: number; avgDailyUsage: number; daysLeft: number | null }>(level: T): T {
  return { ...level, stock: null, avgDailyUsage: null, daysLeft: null } as unknown as T;
}

// Kolom bahan tanpa nilai bawaan: dipakai apa adanya untuk ubah sebagian (PATCH), supaya kolom yang tidak dikirim
// tidak ikut tertimpa nilai bawaan (mis. mengubah "wajib opname" tidak boleh mengaktifkan bahan nonaktif).
const ingredientFields = {
  name: z.string().trim().min(1).max(80),
  unit: z.string().trim().min(1).max(12),
  station,
  minStock: z.number().min(0).max(1e9),
  tolerancePct: z.number().min(0).max(100).nullable(),
  packSize: z.number().min(0).max(1e6),
  containerWeight: z.number().min(0).max(1e6),
  costPerUnit: z.number().min(0).max(1e9),
  active: z.boolean(),
  /** Wajib dihitung saat stock opname (bawaan opsional). */
  opnameRequired: z.boolean(),
};
const ingredientBody = z.object({
  ...ingredientFields,
  tolerancePct: ingredientFields.tolerancePct.optional(),
  packSize: ingredientFields.packSize.default(0),
  containerWeight: ingredientFields.containerWeight.default(0),
  active: ingredientFields.active.default(true),
  opnameRequired: ingredientFields.opnameRequired.default(false),
  /** Stok awal saat bahan dibuat (dicatat sebagai koreksi). */
  initialStock: z.number().min(0).max(1e9).optional(),
});
const ingredientPatch = z.object(ingredientFields).partial();

inventoryRouter.post('/ingredients', need('admin'), async (req, res) => {
  const b = parse(ingredientBody, req.body);
  const id = await tx(async (c) => {
    const { rows } = await c.query(
      'insert into ingredients (name, unit, station, min_stock, cost_per_unit, active, tolerance_pct, pack_size, container_weight, opname_required) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) returning id',
      [b.name, b.unit, b.station, b.minStock, b.costPerUnit, b.active, b.tolerancePct ?? null, b.packSize, b.containerWeight, b.opnameRequired],
    );
    if (b.initialStock) {
      await c.query(
        "insert into stock_movements (ingredient_id, qty, type, unit_cost, note, user_id) values ($1, $2, 'adjust', $3, 'Stok awal', $4)",
        [rows[0].id, b.initialStock, b.costPerUnit, req.auth.user!.id],
      );
    }
    await audit(c, req.auth.user!.id, 'create', 'ingredient', rows[0].id, b);
    return rows[0].id as string;
  });
  await stockChanged({ silent: true });
  res.status(201).json({ id });
});

inventoryRouter.patch('/ingredients/:id', need('admin'), async (req, res) => {
  const b = parse(ingredientPatch, req.body);
  // Harga bahan racikan selalu dihitung dari bahan penyusunnya; tidak diisi manual.
  const { rows: kindRows } = await pool.query<{ kind: string }>('select kind from ingredients where id = $1 and deleted_at is null', [req.params.id]);
  if (kindRows[0]?.kind === 'base') delete b.costPerUnit;
  const cols: Record<string, string> = { name: 'name', unit: 'unit', station: 'station', minStock: 'min_stock', costPerUnit: 'cost_per_unit', active: 'active', tolerancePct: 'tolerance_pct', packSize: 'pack_size', containerWeight: 'container_weight', opnameRequired: 'opname_required' };
  const sets: string[] = [];
  const vals: unknown[] = [];
  for (const [k, col] of Object.entries(cols)) {
    const v = (b as Record<string, unknown>)[k];
    if (v === undefined) continue;
    vals.push(v);
    sets.push(`${col} = $${vals.length}`);
  }
  vals.push(req.params.id);
  const { rowCount } = await pool.query(`update ingredients set ${[...sets, 'updated_at = now()'].join(', ')} where id = $${vals.length} and deleted_at is null`, vals);
  if (!rowCount) throw notFound();
  if (b.costPerUnit !== undefined) await refreshBaseCosts(pool);
  await audit(pool, req.auth.user!.id, 'update', 'ingredient', String(req.params.id), b);
  await stockChanged({ silent: true });
  res.json({ ok: true });
});

// ---------- Bahan racikan (base) ----------

const baseBody = z.object({
  name: z.string().trim().min(1).max(80),
  unit: z.string().trim().min(1).max(12),
  station,
  /** Hasil satu batch dalam satuan base (mis. 1610 ml). */
  batchYield: z.number().positive().max(1e7),
  /** Berat jug/wadah kosong (gr): dipotong saat sisa base ditimbang bersama jug-nya waktu opname. */
  containerWeight: z.number().min(0).max(1e6).optional(),
  active: z.boolean().default(true),
  components: z
    .array(z.object({ ingredientId: uuid, qty: z.number().positive().max(1e7) }))
    .min(1, 'Isi minimal satu bahan penyusun')
    .max(30),
});

async function checkComponents(c: Db, components: { ingredientId: string }[], selfId?: string) {
  const ids = components.map((x) => x.ingredientId);
  if (new Set(ids).size !== ids.length) throw badRequest('Ada bahan penyusun yang dobel');
  if (selfId && ids.includes(selfId)) throw badRequest('Bahan racikan tidak bisa memakai dirinya sendiri');
  const { rows } = await c.query<{ id: string; name: string; kind: string }>('select id, name, kind from ingredients where id = any($1::uuid[]) and deleted_at is null', [ids]);
  if (rows.length !== ids.length) throw badRequest('Ada bahan penyusun yang tidak ditemukan');
  const nested = rows.find((r) => r.kind !== 'raw');
  if (nested) throw badRequest(`${nested.name} adalah bahan racikan; penyusun harus bahan mentah`);
}

async function getBases(db: Db): Promise<BaseIngredient[]> {
  const [bases, comps, used] = await Promise.all([
    getIngredients(db, true).then((all) => all.filter((i) => i.kind === 'base')),
    db.query<{ baseId: string; ingredientId: string; name: string; unit: string; qty: number; costPerUnit: number }>(
      `select bc.base_id as "baseId", bc.ingredient_id as "ingredientId", i.name, i.unit, bc.qty, i.cost_per_unit as "costPerUnit"
       from ingredient_components bc join ingredients i on i.id = bc.ingredient_id order by bc.qty desc`,
    ),
    db.query<{ ingredientId: string; name: string }>(
      `select distinct ri.ingredient_id as "ingredientId", p.name from recipe_items ri join products p on p.id = ri.product_id
       join ingredients i on i.id = ri.ingredient_id where i.kind = 'base' and p.deleted_at is null order by p.name`,
    ),
  ]);
  return bases.map((b) => {
    const components = comps.rows.filter((x) => x.baseId === b.id).map(({ baseId: _, ...x }) => ({ ...x, cost: x.qty * x.costPerUnit }));
    return {
      ...b,
      kind: 'base' as const,
      batchYield: b.batchYield ?? 0,
      batchCost: components.reduce((n, x) => n + x.cost, 0),
      components,
      usedIn: used.rows.filter((u) => u.ingredientId === b.id).map((u) => u.name),
    };
  });
}

inventoryRouter.get('/bases', need('admin'), async (_req, res) => {
  res.json(await getBases(pool));
});

/** Buat bahan racikan: nama, satuan, hasil per batch, dan bahan penyusun per batch. */
inventoryRouter.post('/bases', need('admin'), async (req, res) => {
  const b = parse(baseBody, req.body);
  const id = await tx(async (c) => {
    await checkComponents(c, b.components);
    const { rows } = await c.query<{ id: string }>(
      `insert into ingredients (name, unit, station, min_stock, cost_per_unit, active, kind, batch_yield, container_weight) values ($1,$2,$3,0,0,$4,'base',$5,$6) returning id`,
      [b.name, b.unit, b.station, b.active, b.batchYield, b.containerWeight ?? 0],
    );
    for (const x of b.components) await c.query('insert into ingredient_components (base_id, ingredient_id, qty) values ($1,$2,$3)', [rows[0].id, x.ingredientId, x.qty]);
    await refreshBaseCosts(c);
    await audit(c, req.auth.user!.id, 'create', 'base-ingredient', rows[0].id, b);
    return rows[0].id;
  });
  res.status(201).json({ id });
});

inventoryRouter.put('/bases/:id', need('admin'), async (req, res) => {
  const id = parse(uuid, req.params.id);
  const b = parse(baseBody, req.body);
  await tx(async (c) => {
    const { rowCount } = await c.query("select 1 from ingredients where id = $1 and kind = 'base' and deleted_at is null for update", [id]);
    if (!rowCount) throw notFound('Bahan racikan tidak ditemukan');
    await checkComponents(c, b.components, id);
    // Berat jug tidak dikirim (aplikasi versi lama): yang tersimpan dipertahankan.
    await c.query('update ingredients set name = $2, unit = $3, station = $4, active = $5, batch_yield = $6, container_weight = coalesce($7, container_weight), updated_at = now() where id = $1', [id, b.name, b.unit, b.station, b.active, b.batchYield, b.containerWeight ?? null]);
    await c.query('delete from ingredient_components where base_id = $1', [id]);
    for (const x of b.components) await c.query('insert into ingredient_components (base_id, ingredient_id, qty) values ($1,$2,$3)', [id, x.ingredientId, x.qty]);
    await refreshBaseCosts(c);
    await audit(c, req.auth.user!.id, 'update', 'base-ingredient', id, b);
  });
  res.json({ ok: true });
});

// ---------- Pergerakan stok manual ----------

const movementBody = z.object({
  id: uuid.optional(),
  ingredientId: uuid,
  type: z.enum(['purchase', 'waste', 'adjust']),
  /** Jumlah selalu positif; tanda +/- ditentukan oleh jenis (adjust boleh negatif). */
  qty: z.number().refine((n) => n !== 0, 'Jumlah tidak boleh 0'),
  /** Total harga beli (untuk barang masuk); dipakai memperbarui harga per satuan. */
  totalCost: z.number().min(0).optional(),
  note: z.string().max(200).default(''),
});

/** Menu yang resepnya masih memakai bahan ini (menu terhapus tidak dihitung), plus bahan racikan yang memakainya. */
async function recipesUsing(db: Db, ingredientId: string): Promise<string[]> {
  const { rows } = await db.query<{ name: string }>(
    `select name from (
       select distinct p.name from recipe_items ri join products p on p.id = ri.product_id
       where ri.ingredient_id = $1 and p.deleted_at is null
       union
       select distinct 'racikan ' || b.name from ingredient_components bc join ingredients b on b.id = bc.base_id
       where bc.ingredient_id = $1 and b.deleted_at is null
     ) x order by name`,
    [ingredientId],
  );
  return rows.map((r) => r.name);
}

inventoryRouter.get('/ingredients/:id/usage', need('admin'), async (req, res) => {
  const [recipes, level] = await Promise.all([recipesUsing(pool, String(req.params.id)), getStockLevels(pool, { ids: [String(req.params.id)], includeInactive: true })]);
  res.json({ recipes, stock: level[0]?.stock ?? 0 });
});

/**
 * Hapus bahan. Ditolak selama masih ada resep yang memakainya: kalau tidak, penjualan menu itu tetap memotong
 * stok bahan yang sudah tidak terlihat. Pergerakan stok dan opname lamanya tetap tersimpan.
 */
inventoryRouter.delete('/ingredients/:id', need('admin'), async (req, res) => {
  await tx(async (c) => {
    const { rows } = await c.query<{ name: string }>('select name from ingredients where id = $1 and deleted_at is null for update', [req.params.id]);
    if (!rows[0]) throw notFound();
    const recipes = await recipesUsing(c, String(req.params.id));
    if (recipes.length) throw badRequest(`Masih dipakai di resep ${recipes.length} menu: ${recipes.slice(0, 5).join(', ')}${recipes.length > 5 ? ', ...' : ''}. Keluarkan dari resep dulu.`);
    // Resep milik menu yang sudah dihapus tidak dipakai lagi; barisnya dibuang agar tidak menggantung.
    await c.query('delete from recipe_items where ingredient_id = $1', [req.params.id]);
    await c.query('update ingredients set deleted_at = now(), active = false, updated_at = now() where id = $1', [req.params.id]);
    await audit(c, req.auth.user!.id, 'delete', 'ingredient', String(req.params.id), { name: rows[0].name });
  });
  res.json({ ok: true });
});

inventoryRouter.post('/stock/movements', need('stock.record'), async (req, res) => {
  const b = parse(movementBody, req.body);
  const user = req.auth.user!;
  if (b.type === 'adjust' && !can(user.role, 'admin')) throw forbidden('Koreksi stok hanya untuk owner');
  if (b.type !== 'adjust' && b.qty < 0) throw badRequest('Jumlah harus positif');
  const qty = b.type === 'waste' ? -Math.abs(b.qty) : b.qty;

  const result = await tx(async (c) => {
    if (b.id) {
      const { rowCount } = await c.query('select 1 from stock_movements where id = $1', [b.id]);
      if (rowCount) return 'exists';
    }
    const { rows } = await c.query<{ cost_per_unit: number; kind: string }>('select cost_per_unit, kind from ingredients where id = $1 and deleted_at is null for update', [b.ingredientId]);
    if (!rows[0]) throw notFound('Bahan tidak ditemukan');
    if (rows[0].kind === 'base') throw badRequest('Bahan racikan tidak punya stok sendiri; catat bahan mentahnya');
    let unitCost = rows[0].cost_per_unit;
    if (b.type === 'purchase' && b.totalCost && b.qty > 0) {
      unitCost = b.totalCost / b.qty;
      await c.query('update ingredients set cost_per_unit = $1, updated_at = now() where id = $2', [unitCost, b.ingredientId]);
      // Harga bahan racikan yang memakai bahan ini ikut diperbarui.
      await refreshBaseCosts(c);
    }
    await c.query(
      `insert into stock_movements (id, ingredient_id, qty, type, unit_cost, note, user_id)
       values (coalesce($1, gen_random_uuid()), $2, $3, $4, $5, $6, $7)`,
      [b.id ?? null, b.ingredientId, qty, b.type, unitCost, b.note, user.id],
    );
    return 'created';
  });
  if (result === 'created') await stockChanged();
  res.status(result === 'created' ? 201 : 200).json({ ok: true, status: result });
});

/**
 * Owner menghapus catatan manual yang salah atau hasil uji (barang masuk, terbuang, koreksi). Pemakaian dari
 * penjualan dan hasil opname tidak bisa dihapus di sini: keduanya mengikuti transaksi/opname asalnya.
 */
inventoryRouter.delete('/stock/movements/:id', need('admin'), async (req, res) => {
  const { rows } = await pool.query<{ type: string; qty: number; name: string }>(
    `delete from stock_movements m using ingredients i
     where m.id = $1 and i.id = m.ingredient_id and m.type in ('purchase', 'waste', 'adjust') and m.ref_type is null
     returning m.type, m.qty, i.name`,
    [parse(uuid, req.params.id)],
  );
  if (!rows[0]) throw badRequest('Catatan ini tidak bisa dihapus (pemakaian penjualan atau hasil opname), atau sudah tidak ada');
  await audit(pool, req.auth.user!.id, 'delete', 'stock-movement', String(req.params.id), rows[0]);
  await stockChanged({ silent: true });
  res.json({ ok: true });
});

inventoryRouter.get('/stock/movements', need('admin'), async (req, res) => {
  const q = parse(dateRangeQuery.extend({ ingredientId: uuid.optional(), type: z.string().optional() }), req.query);
  const tz = await getTimezone(pool);
  const params: unknown[] = [q.from, q.to, tz];
  let where = '(m.created_at at time zone $3)::date between $1 and $2';
  if (q.ingredientId) {
    params.push(q.ingredientId);
    where += ` and m.ingredient_id = $${params.length}`;
  }
  if (q.type) {
    params.push(q.type);
    where += ` and m.type = $${params.length}`;
  }
  const { rows } = await pool.query(
    `select m.id, m.ingredient_id as "ingredientId", i.name as "ingredientName", i.unit, m.qty, m.type, m.unit_cost as "unitCost",
       m.ref_type as "refType", m.ref_id as "refId", m.note, u.name as "userName", m.created_at as "createdAt"
     from stock_movements m join ingredients i on i.id = m.ingredient_id left join users u on u.id = m.user_id
     where ${where} order by m.created_at desc limit 1000`,
    params,
  );
  res.json(rows);
});

// ---------- Stock opname ----------

interface OpnameBase {
  id: string;
  name: string;
  unit: string;
  batchYield: number;
  /** Berat jug kosong (gr). 0 = barista mengisi isi bersih (ml) langsung. */
  containerWeight: number;
  components: { ingredientId: string; name: string; unit: string; qty: number }[];
}

/**
 * Bahan racikan yang sisanya wajib diisi saat opname stasiun ini: base aktif di stasiun ini, atau yang bahan
 * penyusunnya ada di stasiun ini (isi bahan mentah di dalam base ikut terhitung di stasiun bahan itu).
 */
async function opnameBases(db: Db, st: string): Promise<OpnameBase[]> {
  const { rows } = await db.query<OpnameBase>(
    `select b.id, b.name, b.unit, b.batch_yield::float8 as "batchYield", coalesce(b.container_weight, 0)::float8 as "containerWeight",
       json_agg(json_build_object('ingredientId', i.id, 'name', i.name, 'unit', i.unit, 'qty', bc.qty::float8) order by bc.qty desc) as components
     from ingredients b
     join ingredient_components bc on bc.base_id = b.id
     join ingredients i on i.id = bc.ingredient_id
     where b.kind = 'base' and b.active and b.deleted_at is null and b.batch_yield > 0
     group by b.id
     having b.station = $1 or bool_or(i.station = $1)
     order by b.name`,
    [st],
  );
  return rows;
}

/** Lembar opname: daftar bahan per stasiun beserta stok menurut sistem, plus base yang sisanya wajib diisi. */
inventoryRouter.get('/opname/sheet', need('stock.opname'), async (req, res) => {
  const q = parse(z.object({ station }), req.query);
  const tz = await getTimezone(pool);
  const today = businessDate(new Date().toISOString(), tz);
  const isOwner = can(req.auth.user!.role, 'admin');
  const [levels, last, bases, pending] = await Promise.all([
    getStockLevels(pool, { station: q.station }),
    pool.query(
      `select id, user_name as "userName", created_at as "createdAt" from opnames
       where station = $1 and business_date = $2 order by created_at desc limit 1`,
      [q.station, today],
    ),
    opnameBases(pool, q.station),
    // Hitungan karyawan yang ditahan menunggu persetujuan owner (semua stasiun & tanggal), supaya owner langsung melihatnya.
    isOwner
      ? pool.query(
          `select o.id, o.station, o.user_name as "userName", o.created_at as "createdAt", count(*)::int as count
           from opnames o join opname_items oi on oi.opname_id = o.id
           where oi.state = 'pending' group by o.id order by o.created_at desc`,
        )
      : null,
  ]);
  res.json({ station: q.station, businessDate: today, items: isOwner ? levels : levels.map(hideSystemStock), bases, doneToday: last.rows[0] ?? null, pending: pending?.rows ?? [] });
});

const opnameBody = z.object({
  station,
  note: z.string().max(300).default(''),
  items: z
    .array(
      z.object({
        ingredientId: uuid,
        countedQty: z.number().min(0).max(1e9),
        /** Hitung dengan kemasan: server menghitung ulang jumlah bersih dari rincian ini. */
        breakdown: z.object({ sealed: z.number().min(0).max(1e6), gross: z.number().min(0).max(1e9), containers: z.number().int().min(0).max(1000) }).optional(),
      }),
    )
    .min(1)
    .max(500),
  /** Sisa bahan racikan (wajib untuk base di stasiun ini; 0 bila habis). */
  bases: z
    .array(
      z.object({
        baseId: uuid,
        countedQty: z.number().min(0).max(1e9),
        /** Ditimbang bersama jug: server memotong berat jug yang tersimpan. */
        breakdown: z.object({ gross: z.number().min(0).max(1e9), containers: z.number().int().min(0).max(100) }).optional(),
      }),
    )
    .max(50)
    .default([]),
});

/**
 * Pembanding tiap bahan saat opname disimpan: hitungan terakhir yang SUDAH jadi stok (bukan yang ditahan/ditolak),
 * dan pemakaian tercatat (penjualan + void) sejak itu sampai `at`.
 */
async function checkBasis(db: Db, ids: string[], at: string, excludeId: string) {
  const { rows } = await db.query<{ id: string; tolerancePct: number | null; firstCount: boolean; usageQty: number }>(
    `select i.id, i.tolerance_pct as "tolerancePct", prev.at is null as "firstCount", coalesce(u.qty, 0)::float8 as "usageQty"
     from ingredients i
     left join lateral (
       select o2.created_at as at from opname_items oi2 join opnames o2 on o2.id = oi2.opname_id
       where oi2.ingredient_id = i.id and oi2.state = 'applied' and o2.id <> $3 and o2.created_at < $2
       order by o2.created_at desc limit 1
     ) prev on true
     left join lateral (
       select -sum(m.qty) as qty from stock_movements m
       where m.ingredient_id = i.id and m.type in ('sale', 'void') and m.created_at > prev.at and m.created_at <= $2
     ) u on true
     where i.id = any($1::uuid[])`,
    [ids, at, excludeId],
  );
  return new Map(rows.map((r) => [r.id, r]));
}

/**
 * Simpan hasil hitung fisik. Selisih (hitung - sistem) dicatat sebagai pergerakan 'opname'
 * sehingga stok sistem kembali sama dengan stok fisik. Idempotent berdasarkan ID dari klien.
 * Hitungan karyawan yang janggal (kurang/lebih melewati batas wajar, atau belum ada pembanding) DITAHAN: stok belum
 * diubah sampai owner menyetujui, dan owner diberi notifikasi. Hitungan owner selalu langsung jadi stok.
 */
inventoryRouter.put('/opname/:id', need('stock.opname'), async (req, res) => {
  const id = parse(uuid, req.params.id);
  const b = parse(opnameBody, req.body);
  const user = req.auth.user!;
  const tz = await getTimezone(pool);
  const staff = !can(user.role, 'admin');
  const result = await tx(async (c) => {
    const { rows: created } = await c.query<{ created_at: string }>(
      `insert into opnames (id, station, business_date, user_id, user_name, note) values ($1,$2,$3,$4,$5,$6)
       on conflict (id) do nothing returning created_at`,
      [id, b.station, businessDate(new Date().toISOString(), tz), user.id, user.name, b.note],
    );
    if (!created[0]) return { status: 'exists' as const, held: [] };
    // Satu stasiun cukup sekali dihitung karyawan per hari. Tanpa ini, karyawan bisa melihat selisihnya lalu
    // "menghitung ulang" dengan angka yang dilebihkan sehingga kekurangan tadi tertutup. Hitung ulang hanya oleh owner.
    if (!can(user.role, 'admin')) {
      await c.query('select pg_advisory_xact_lock(hashtext($1))', [`opname:${b.station}`]);
      const { rows: prev } = await c.query<{ user_name: string }>(
        'select user_name from opnames where station = $1 and business_date = $2 and id <> $3 order by created_at desc limit 1',
        [b.station, businessDate(new Date().toISOString(), tz), id],
      );
      if (prev[0]) throw new HttpError(409, `Opname ${STATION_LABEL[b.station]} hari ini sudah dilakukan ${prev[0].user_name}. Bila ada yang salah hitung, minta owner menghitung ulang.`);
    }
    // Bahan wajib opname di stasiun ini harus ikut dihitung; yang opsional boleh dilewati.
    const { rows: required } = await c.query<{ id: string; name: string }>(
      `select id, name from ingredients where station = $1 and active and kind = 'raw' and opname_required order by name`,
      [b.station],
    );
    const sent = new Set(b.items.map((i) => i.ingredientId));
    const missing = required.filter((r) => !sent.has(r.id));
    if (missing.length) throw badRequest(`Bahan wajib belum dihitung: ${missing.map((m) => m.name).join(', ')}`);
    // Sisa base wajib diisi: tanpa itu, bahan mentah di dalam base terbaca sebagai "kurang" (atau "lebih" setelah
    // menu dibuat dari base yang sudah ada).
    const bases = await opnameBases(c, b.station);
    const sentBases = new Map(b.bases.map((x) => [x.baseId, x]));
    const missingBases = bases.filter((x) => !sentBases.has(x.id));
    if (missingBases.length)
      throw badRequest(`Sisa ${missingBases.map((x) => x.name).join(', ')} belum diisi (isi 0 bila habis). Bila kolomnya tidak terlihat, tutup lalu buka lagi aplikasinya.`);
    const leftovers = bases.map((base) => {
      const x = sentBases.get(base.id)!;
      if (!x.breakdown) return { base, qty: round3(x.countedQty), detail: null };
      const r = countFromBreakdown({ sealed: 0, ...x.breakdown }, { packSize: 0, containerWeight: base.containerWeight });
      if (r.error) throw badRequest(`Sisa ${base.name}: ${r.error}`);
      return { base, qty: r.qty, detail: { ...x.breakdown, containerWeight: base.containerWeight, tare: r.tare } };
    });
    const inBase = baseEquivalents(leftovers);
    for (const l of leftovers) {
      // Isi bahan mentah per bahan disimpan untuk jejak (sisa base ini setara berapa fresh milk, dst).
      const parts = Object.fromEntries(baseEquivalents([l]));
      await c.query('insert into opname_bases (opname_id, base_id, counted_qty, detail) values ($1,$2,$3,$4)', [id, l.base.id, l.qty, JSON.stringify({ ...l.detail, parts })]);
    }
    // Kunci baris bahan agar penjualan yang masuk bersamaan tidak membuat selisih ganda.
    const ids = b.items.map((i) => i.ingredientId);
    await c.query('select id from ingredients where id = any($1::uuid[]) order by id for update', [ids]);
    const levels = new Map((await getStockLevels(c, { ids })).map((l) => [l.id, l]));
    // Hitungan yang masih ditahan untuk bahan yang sama jadi terlewati: hitungan ini lebih baru.
    await c.query(
      "update opname_items set state = 'superseded', resolved_by_name = $3, resolved_at = now() where state = 'pending' and ingredient_id = any($1::uuid[]) and opname_id <> $2",
      [ids, id, user.name],
    );
    const basis = staff ? await checkBasis(c, ids, created[0].created_at, id) : null;
    const defaultTol = staff ? ((await getSettings(c)).stock?.tolerancePct ?? 3) : 3;
    const held: { name: string; unit: string; counted: number; system: number; diff: number }[] = [];
    for (const item of b.items) {
      const level = levels.get(item.ingredientId);
      if (!level) throw badRequest('Bahan tidak ditemukan atau tidak aktif');
      // Dengan rincian kemasan, jumlah bersih dihitung server dari isi/berat wadah yang tersimpan (bukan angka kiriman).
      let counted = item.countedQty;
      let detail: Record<string, number> | null = null;
      if (item.breakdown) {
        const cfg = { packSize: level.packSize ?? 0, containerWeight: level.containerWeight ?? 0 };
        const r = countFromBreakdown(item.breakdown, cfg);
        if (r.error) throw badRequest(`${level.name}: ${r.error}`);
        counted = r.qty;
        detail = { ...item.breakdown, ...cfg, sealedQty: r.sealedQty, openQty: r.openQty, tare: r.tare };
      }
      // Bahan mentah yang ada di dalam sisa base ikut terhitung sebagai stok bahan ini.
      const fromBase = inBase.get(item.ingredientId) ?? 0;
      if (fromBase > 0) {
        detail = { ...detail, physical: round3(counted), inBase: fromBase };
        counted = round3(counted + fromBase);
      }
      const diff = round3(counted - level.stock);
      // Karyawan: yang janggal ditahan untuk owner. Yang cocok/wajar langsung jadi stok.
      const base = basis?.get(item.ingredientId);
      const check = base ? opnameCheck({ diff, usageQty: base.usageQty, tolerancePct: base.tolerancePct ?? defaultTol, firstCount: base.firstCount }) : null;
      const hold = !!check && diff !== 0 && (check.status === 'hilang' || check.status === 'lebih' || check.status === 'patokan');
      await c.query(
        `insert into opname_items (opname_id, ingredient_id, system_qty, counted_qty, diff, unit_cost, detail, state) values ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [id, item.ingredientId, level.stock, counted, diff, level.costPerUnit, detail ? JSON.stringify(detail) : null, hold ? 'pending' : 'applied'],
      );
      if (hold) held.push({ name: level.name, unit: level.unit, counted, system: level.stock, diff });
      else if (diff !== 0) {
        await c.query(
          `insert into stock_movements (ingredient_id, qty, type, unit_cost, ref_type, ref_id, note, user_id)
           values ($1, $2, 'opname', $3, 'opname', $4, $5, $6)`,
          [item.ingredientId, diff, level.costPerUnit, id, b.note, user.id],
        );
      }
    }
    await audit(c, user.id, 'create', 'opname', id, { station: b.station, count: b.items.length, held: held.length, bases: leftovers.map((l) => ({ name: l.base.name, qty: l.qty })) });
    return { status: 'created' as const, held };
  });
  if (result.status === 'created') await stockChanged();
  if (result.held.length) await pushToOwnersLater(heldMessage(b.station, user.name, result.held));
  res.status(result.status === 'created' ? 201 : 200).json({ ok: true, status: result.status, ...(await opnameDetail(id)) });
});

const numId = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 1 });

/** Isi notifikasi ke HP owner untuk hitungan karyawan yang ditahan. */
function heldMessage(st: 'bar' | 'kitchen' | 'umum', by: string, held: { name: string; unit: string; counted: number; system: number; diff: number }[]) {
  const lines = held.slice(0, 3).map((h) => `${h.name} ${numId.format(h.counted)} ${h.unit} (sistem ${numId.format(h.system)})`);
  const more = held.length > 3 ? ` +${held.length - 3} lainnya` : '';
  return {
    title: `Opname ${STATION_LABEL[st]} perlu dicek`,
    body: `${by} menghitung ${lines.join(', ')}${more}. Stok belum diubah. Tap untuk setujui atau tolak.`,
    url: `/stok?station=${st}&cek=1`,
    tag: `opname-${st}`,
  };
}

/**
 * Detail satu opname beserta penilaiannya per bahan: selisih dibandingkan pemakaian tercatat (penjualan + komplimen)
 * sejak hitungan sebelumnya bahan itu, dengan toleransi yang sama seperti laporan selisih bahan.
 */
async function opnameDetail(id: string) {
  const { rows: head } = await pool.query(
    `select id, station, business_date as "businessDate", user_name as "userName", note, created_at as "createdAt" from opnames where id = $1`,
    [id],
  );
  if (!head[0]) throw notFound();
  const [{ rows }, settings, bases] = await Promise.all([
    pool.query<{ ingredientId: string; name: string; unit: string; systemQty: number; countedQty: number; diff: number; diffValue: number; detail: unknown; tolerancePct: number | null; usageQty: number; firstCount: boolean; costPerUnit: number; prevAt: string | null; prevBy: string | null; prevId: string | null }>(
      `select oi.ingredient_id as "ingredientId", i.name, i.unit, oi.system_qty as "systemQty", oi.counted_qty as "countedQty",
         oi.diff, (oi.diff * oi.unit_cost)::float8 as "diffValue", oi.detail, oi.unit_cost as "costPerUnit",
         i.tolerance_pct as "tolerancePct", prev.at is null as "firstCount", coalesce(u.qty, 0)::float8 as "usageQty",
         prev.at as "prevAt", prev.by as "prevBy", prev.id as "prevId", oi.state, oi.resolved_by_name as "resolvedBy", oi.resolved_at as "resolvedAt"
       from opname_items oi
       join opnames o on o.id = oi.opname_id
       join ingredients i on i.id = oi.ingredient_id
       left join lateral (
         select o2.id, o2.created_at as at, o2.user_name as by from opname_items oi2 join opnames o2 on o2.id = oi2.opname_id
         where oi2.ingredient_id = oi.ingredient_id and oi2.state = 'applied' and o2.created_at < o.created_at
         order by o2.created_at desc limit 1
       ) prev on true
       left join lateral (
         select -sum(m.qty) as qty from stock_movements m
         where m.ingredient_id = oi.ingredient_id and m.type in ('sale', 'void') and m.created_at > prev.at and m.created_at <= o.created_at
       ) u on true
       where oi.opname_id = $1 order by i.name`,
      [id],
    ),
    getSettings(pool),
    pool.query(
      `select ob.base_id as "baseId", i.name, i.unit, ob.counted_qty as "countedQty", ob.detail
       from opname_bases ob join ingredients i on i.id = ob.base_id where ob.opname_id = $1 order by i.name`,
      [id],
    ),
  ]);
  const defaultTol = settings.stock?.tolerancePct ?? 3;
  const items = rows.map(({ costPerUnit, ...r }) => {
    const tolerancePct = r.tolerancePct ?? defaultTol;
    const { status, allowedQty } = opnameCheck({ diff: r.diff, usageQty: r.usageQty, tolerancePct, firstCount: r.firstCount });
    // Rupiah bagian yang melewati batas wajar (hanya untuk bahan yang hilang).
    const excessValue = status === 'hilang' ? Math.round((-r.diff - allowedQty) * costPerUnit) : 0;
    return { ...r, tolerancePct, status, allowedQty, excessValue };
  });
  return { opname: head[0], items, bases: bases.rows };
}

/** Owner menyetujui (jadikan stok) atau menolak (stok tetap) hitungan karyawan yang ditahan. */
inventoryRouter.post('/opname/:id/resolve', need('admin'), async (req, res) => {
  const id = parse(uuid, req.params.id);
  const b = parse(z.object({ action: z.enum(['approve', 'reject']), ingredientIds: z.array(uuid).min(1).max(500).optional() }), req.body);
  const user = req.auth.user!;
  const count = await tx(async (c) => {
    const { rows: head } = await c.query<{ created_at: string; user_id: string | null; note: string }>('select created_at, user_id, note from opnames where id = $1 for update', [id]);
    if (!head[0]) throw notFound('Opname tidak ditemukan');
    const { rows: items } = await c.query<{ ingredientId: string; diff: number; unitCost: number }>(
      `select ingredient_id as "ingredientId", diff, unit_cost as "unitCost" from opname_items
       where opname_id = $1 and state = 'pending' and ($2::uuid[] is null or ingredient_id = any($2::uuid[])) for update`,
      [id, b.ingredientIds ?? null],
    );
    if (!items.length) throw badRequest('Tidak ada hitungan yang menunggu persetujuan (mungkin sudah disetujui, ditolak, atau bahannya sudah dihitung lagi)');
    if (b.action === 'approve') {
      // Selisih dicatat pada waktu hitungan itu, seolah langsung diterapkan saat itu. Penjualan sesudahnya tetap terpotong.
      for (const it of items.filter((x) => x.diff !== 0)) {
        await c.query(
          `insert into stock_movements (ingredient_id, qty, type, unit_cost, ref_type, ref_id, note, user_id, created_at)
           values ($1, $2, 'opname', $3, 'opname', $4, $5, $6, $7)`,
          [it.ingredientId, it.diff, it.unitCost, id, head[0].note, head[0].user_id, head[0].created_at],
        );
      }
    }
    await c.query('update opname_items set state = $3, resolved_by_name = $4, resolved_at = now() where opname_id = $1 and ingredient_id = any($2::uuid[])', [
      id,
      items.map((i) => i.ingredientId),
      b.action === 'approve' ? 'applied' : 'rejected',
      user.name,
    ]);
    await audit(c, user.id, b.action, 'opname', id, { count: items.length });
    return items.length;
  });
  if (b.action === 'approve') await stockChanged();
  res.json({ ok: true, count, ...(await opnameDetail(id)) });
});

inventoryRouter.get('/opname/:id', need('stock.opname'), async (req, res) => {
  res.json(await opnameDetail(parse(uuid, req.params.id)));
});

/**
 * Hapus/batalkan satu opname (mis. hasil uji, atau hitungan karyawan yang salah input). Bahan yang tidak dihitung lagi
 * sesudahnya kembali ke stok sebelum opname ini. Bahan yang SUDAH dihitung lagi sesudahnya tetap mengikuti hitungan
 * berikutnya itu: penyesuaian opname ini dilipat ke hitungan berikutnya (stok sistem & selisihnya dihitung ulang seolah
 * opname ini tidak pernah ada), sehingga hitungan berikutnya dibandingkan dengan hitungan sebelum opname ini.
 */
inventoryRouter.delete('/opname/:id', need('admin'), async (req, res) => {
  const id = parse(uuid, req.params.id);
  const user = req.auth.user!;
  const info = await tx(async (c) => {
    const { rows } = await c.query<{ station: string; business_date: string; user_name: string; created_at: string }>('select station, business_date, user_name, created_at from opnames where id = $1 for update', [id]);
    if (!rows[0]) throw notFound('Opname tidak ditemukan');
    // Hanya yang sudah jadi stok punya penyesuaian untuk dilipat; yang ditahan/ditolak/terlewati tidak.
    const { rows: items } = await c.query<{ ingredientId: string; diff: number }>("select ingredient_id as \"ingredientId\", diff from opname_items where opname_id = $1 and state = 'applied'", [id]);
    const folded: { ingredientId: string; into: string; diff: number }[] = [];
    for (const it of items) {
      if (!it.diff) continue;
      // Hitungan berikutnya untuk bahan ini (bila ada).
      const { rows: next } = await c.query<{ opnameId: string; unitCost: number; userId: string | null; note: string; state: string }>(
        `select oi.opname_id as "opnameId", oi.unit_cost as "unitCost", o.user_id as "userId", o.note, oi.state
         from opname_items oi join opnames o on o.id = oi.opname_id
         where oi.ingredient_id = $1 and o.created_at > $2 and o.id <> $3 and oi.state in ('applied', 'pending')
         order by o.created_at asc limit 1 for update of oi`,
        [it.ingredientId, rows[0].created_at, id],
      );
      if (!next[0]) continue;
      const n = next[0];
      await c.query('update opname_items set system_qty = system_qty - $3, diff = diff + $3 where opname_id = $1 and ingredient_id = $2', [n.opnameId, it.ingredientId, it.diff]);
      // Hitungan berikutnya yang masih ditahan belum punya pergerakan stok; selisihnya saja yang disesuaikan.
      if (n.state === 'pending') {
        folded.push({ ingredientId: it.ingredientId, into: n.opnameId, diff: it.diff });
        continue;
      }
      const { rowCount } = await c.query("update stock_movements set qty = qty + $3 where ref_type = 'opname' and ref_id = $1 and ingredient_id = $2", [n.opnameId, it.ingredientId, it.diff]);
      if (!rowCount) {
        await c.query(
          `insert into stock_movements (ingredient_id, qty, type, unit_cost, ref_type, ref_id, note, user_id, created_at)
           select $2, $3, 'opname', $4, 'opname', $1, $5, $6, created_at from opnames where id = $1`,
          [n.opnameId, it.ingredientId, it.diff, n.unitCost, n.note, n.userId],
        );
      }
      await c.query("delete from stock_movements where ref_type = 'opname' and ref_id = $1 and ingredient_id = $2 and qty = 0", [n.opnameId, it.ingredientId]);
      folded.push({ ingredientId: it.ingredientId, into: n.opnameId, diff: it.diff });
    }
    await c.query("delete from stock_movements where ref_type = 'opname' and ref_id = $1", [id]);
    await c.query('delete from opnames where id = $1', [id]);
    await audit(c, user.id, 'delete', 'opname', id, { ...rows[0], folded });
    return { ...rows[0], folded: folded.length };
  });
  await stockChanged({ silent: true });
  res.json({ ok: true, ...info });
});

inventoryRouter.get('/opname', need('admin'), async (req, res) => {
  const q = parse(dateRangeQuery, req.query);
  const { rows } = await pool.query(
    `select o.id, o.station, o.business_date as "businessDate", o.user_name as "userName", o.note, o.created_at as "createdAt",
       count(oi.*)::int as "itemCount",
       count(oi.*) filter (where oi.diff <> 0 and oi.state in ('applied', 'pending'))::int as "diffCount",
       count(oi.*) filter (where oi.state = 'pending')::int as "pendingCount",
       coalesce(sum(oi.diff * oi.unit_cost) filter (where oi.state in ('applied', 'pending')), 0)::float8 as "diffValue"
     from opnames o left join opname_items oi on oi.opname_id = o.id
     where o.business_date between $1 and $2
     group by o.id order by o.created_at desc`,
    [q.from, q.to],
  );
  res.json(rows);
});
