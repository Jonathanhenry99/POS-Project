// Ringkasan tutup toko ke HP owner: penjualan, kas sesuai/tidak, dan kondisi SO, dalam satu notifikasi per hari.
import { STATION_LABEL, formatRupiah, type BusinessDay, type BusinessDaySummary, type ShiftSettlement, type Station } from '@mourden/shared';
import { pool } from './db';
import { background } from './notify';
import { pushToOwners, type PushMessage } from './push';
import { getStockLevels } from './repo';
import { opnameDetail } from './routes/inventory';

export interface StationClosing {
  station: Station;
  /** Sudah ada SO untuk stasiun ini di hari toko itu. */
  done: boolean;
  /** Bahan yang kurang melewati batas wajar (sudah jadi stok) dan nilainya. */
  kurang: number;
  kurangValue: number;
  lebih: number;
  /** Hitungan karyawan yang masih menunggu persetujuan owner. */
  held: number;
}

export interface ClosingInput {
  businessDate: string;
  netSales: number;
  orderCount: number;
  voidCount: number;
  /** counted = uang tunai dihitung saat tutup kasir; diff = dihitung - seharusnya (minus = kurang). */
  cash: { counted: boolean; diff: number };
  /** Selisih settlement EDC yang diketik saat tutup kasir (hanya yang tidak nol). */
  edc: { method: 'qris' | 'card'; diff: number }[];
  stations: StationClosing[];
}

const EDC_LABEL = { qris: 'QRIS', card: 'EDC kartu' } as const;
const STATIONS: Station[] = ['bar', 'kitchen', 'umum'];

function dateLabel(date: string) {
  return new Intl.DateTimeFormat('id-ID', { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short' }).format(new Date(`${date}T00:00:00Z`));
}

/** Settlement EDC lebih kecil dari catatan POS = kurang. */
const edcText = (e: ClosingInput['edc'][number]) => `${EDC_LABEL[e.method]} ${e.diff < 0 ? 'kurang' : 'lebih'} ${formatRupiah(Math.abs(e.diff))}`;

function stationText(s: StationClosing) {
  const parts: string[] = [];
  if (!s.done) parts.push('belum');
  if (s.held) parts.push(`${s.held} ditahan`);
  if (s.kurang) parts.push(`${s.kurang} kurang`);
  if (s.lebih) parts.push(`${s.lebih} lebih`);
  return `${STATION_LABEL[s.station]} ${parts.length ? parts.join(', ') : 'aman'}`;
}

/**
 * Isi notifikasi tutup toko. Judul langsung berisi kesimpulan: masalah terpenting di depan (kas, lalu SO), atau
 * "semua aman". Ditekan: ke persetujuan bila ada hitungan ditahan, ke rekap tutup kasir bila kas bermasalah,
 * ke riwayat opname bila SO bermasalah.
 */
export function closingMessage(x: ClosingInput): PushMessage {
  const issues: { text: string; url: string }[] = [];
  if (x.cash.counted && x.cash.diff !== 0) issues.push({ text: `Kas ${x.cash.diff < 0 ? 'kurang' : 'lebih'} ${formatRupiah(Math.abs(x.cash.diff))}`, url: '/admin/shift' });
  for (const e of x.edc) issues.push({ text: edcText(e), url: '/admin/shift' });
  for (const s of x.stations) if (s.held) issues.push({ text: `SO ${STATION_LABEL[s.station]} ditahan`, url: `/stok?station=${s.station}&cek=1` });
  for (const s of x.stations) if (s.kurang) issues.push({ text: `SO ${STATION_LABEL[s.station]} kurang`, url: '/admin/stok?tab=opname' });
  for (const s of x.stations) if (!s.done) issues.push({ text: `SO ${STATION_LABEL[s.station]} belum`, url: '/admin/stok?tab=opname' });
  for (const s of x.stations) if (s.lebih) issues.push({ text: `SO ${STATION_LABEL[s.station]} lebih`, url: '/admin/stok?tab=opname' });
  // Hitungan yang ditahan perlu tindakan, jadi tujuan tap-nya didahulukan walau judulnya menyebut kas.
  const target = issues.find((i) => i.url.startsWith('/stok')) ?? issues[0];

  const day = dateLabel(x.businessDate);
  const cash = !x.cash.counted ? 'Kas tidak dihitung.' : x.cash.diff === 0 ? 'Kas sesuai.' : `Kas ${x.cash.diff < 0 ? 'kurang' : 'lebih'} ${formatRupiah(Math.abs(x.cash.diff))}.`;
  const edc = x.edc.map((e) => ` ${edcText(e)}.`).join('');
  const so = x.stations.length ? ` SO: ${x.stations.map(stationText).join(', ')}.` : '';
  return {
    title: issues.length ? `${issues[0].text} · Tutup toko ${day}` : `Tutup toko ${day} · semua aman`,
    body: `${formatRupiah(x.netSales)} · ${x.orderCount} transaksi${x.voidCount ? ` (${x.voidCount} void)` : ''}. ${cash}${edc}${so}`,
    url: target?.url ?? '/admin/shift',
    tag: `close-${x.businessDate}`,
  };
}

/** Kondisi SO per stasiun untuk satu hari toko: stasiun yang punya bahan wajib, atau yang di-SO hari itu. */
export async function stationClosing(businessDate: string): Promise<StationClosing[]> {
  const [levels, latest, held] = await Promise.all([
    getStockLevels(pool),
    pool.query<{ id: string; station: Station }>('select distinct on (station) id, station from opnames where business_date = $1 order by station, created_at desc', [businessDate]),
    // Yang ditahan dihitung tanpa melihat tanggal: masih perlu tindakan owner.
    pool.query<{ station: Station; n: number }>("select o.station, count(*)::int as n from opname_items oi join opnames o on o.id = oi.opname_id where oi.state = 'pending' group by o.station"),
  ]);
  const wajib = new Set(levels.filter((l) => l.opnameRequired).map((l) => l.station));
  const out: StationClosing[] = [];
  for (const station of STATIONS) {
    const op = latest.rows.find((r) => r.station === station);
    const heldN = held.rows.find((r) => r.station === station)?.n ?? 0;
    if (!op && !heldN && !wajib.has(station)) continue;
    const s: StationClosing = { station, done: !!op, kurang: 0, kurangValue: 0, lebih: 0, held: heldN };
    if (op) {
      const applied = (await opnameDetail(op.id)).items.filter((i) => i.state === 'applied');
      const kurang = applied.filter((i) => i.status === 'hilang');
      s.kurang = kurang.length;
      s.kurangValue = kurang.reduce((n, i) => n + i.excessValue, 0);
      s.lebih = applied.filter((i) => i.status === 'lebih').length;
    }
    out.push(s);
  }
  return out;
}

/** Selisih settlement EDC (QRIS/kartu) dari shift-shift hari itu; yang tidak diisi tidak dihitung. */
async function edcDiffs(dayId: string): Promise<ClosingInput['edc']> {
  const { rows } = await pool.query<{ summary: { byMethod: Record<'qris' | 'card', number> } | null; settlement: ShiftSettlement | null }>(
    'select summary, settlement from shifts where business_day_id = $1',
    [dayId],
  );
  return (['qris', 'card'] as const)
    .map((method) => ({
      method,
      diff: rows.reduce((n, r) => (r.summary && r.settlement?.[method] != null ? n + r.settlement[method]! - r.summary.byMethod[method] : n), 0),
    }))
    .filter((e) => e.diff !== 0);
}

export async function closingInput(day: Pick<BusinessDay, 'id' | 'businessDate'> & { summary: BusinessDaySummary }): Promise<ClosingInput> {
  const [stations, edc] = await Promise.all([stationClosing(day.businessDate), edcDiffs(day.id)]);
  return {
    businessDate: day.businessDate,
    netSales: day.summary.netSales,
    orderCount: day.summary.orderCount,
    voidCount: day.summary.voidCount,
    cash: { counted: day.summary.lastCountedCash !== null || day.summary.cashDifference !== 0, diff: day.summary.cashDifference },
    edc,
    stations,
  };
}

/** Dipanggil sekali saat Tutup hari tersimpan; dikirim di latar supaya tablet tidak menunggu. */
export async function closingPushLater(day: BusinessDay) {
  if (!day.summary) return;
  const summary = day.summary;
  await background((async () => pushToOwners(closingMessage(await closingInput({ ...day, summary }))))());
}
