import { Database, ImageMinus } from 'lucide-react';
import { useState } from 'react';
import { formatNumber } from '@mourden/shared';
import { confirmDialog, toast } from '../../components/feedback';
import { Button, Card, ErrorNote, Spinner, TextInput, cx } from '../../components/ui';
import { api, errorMessage } from '../../lib/api';
import { useApi } from './hooks';

interface StorageData {
  total: number;
  limitBytes: number;
  limitMb: number;
  parts: {
    selfie: { bytes: number; count: number };
    proof: { bytes: number; count: number };
    orders: { bytes: number; count: number };
    other: { bytes: number };
  };
  growth30d: number;
}

interface Retention {
  selfieMonths: number;
  proofMonths: number;
  lastRun?: string;
  lastRemoved?: { selfie: number; proof: number };
}
type Months = '0' | '1' | '3' | '6' | '12' | '24';
const MONTH_OPTIONS: { value: Months; label: string }[] = [
  { value: '1', label: '1 bln' },
  { value: '3', label: '3 bln' },
  { value: '6', label: '6 bln' },
  { value: '12', label: '1 thn' },
  { value: '0', label: 'Selamanya' },
];
const keepLabel = (m: number) => (m === 0 ? 'disimpan selamanya' : m === 12 ? 'disimpan 1 tahun' : m === 24 ? 'disimpan 2 tahun' : `disimpan ${m} bulan`);

const MB = 1024 * 1024;
const mb = (b: number) => {
  const v = b / MB;
  return `${v < 10 ? v.toLocaleString('id-ID', { maximumFractionDigits: 1 }) : formatNumber(Math.round(v))} MB`;
};

/** Pemakaian penyimpanan database (Neon): foto absen, foto bukti kasir, transaksi, dan perkiraan sampai batas paket. */
export function StorageCard() {
  const { data, error, reload } = useApi<StorageData>('/admin/storage');
  const retention = useApi<Retention>('/admin/photo-retention');
  const [editing, setEditing] = useState(false);
  const [limit, setLimit] = useState('');
  const [busy, setBusy] = useState(false);

  const saveLimit = async () => {
    setBusy(true);
    try {
      await api('/admin/storage/limit', { method: 'PUT', body: { mb: Math.round(Number(limit.replace(/\D/g, ''))) } });
      toast('Batas paket disimpan');
      setEditing(false);
      reload();
    } catch (e) {
      toast(errorMessage(e), 'error');
    } finally {
      setBusy(false);
    }
  };

  // Masa simpan diperpendek = foto lama langsung dihapus (catatannya tetap), jadi minta konfirmasi; diperpanjang tidak.
  const setRetention = async (kind: 'selfie' | 'proof', months: number) => {
    const cur = retention.data;
    if (!cur) return;
    const next = { selfieMonths: cur.selfieMonths, proofMonths: cur.proofMonths, [`${kind}Months`]: months };
    const before = kind === 'selfie' ? cur.selfieMonths : cur.proofMonths;
    const shorter = months !== 0 && (before === 0 || months < before);
    if (shorter) {
      const what = kind === 'selfie' ? 'Selfie absen' : 'Foto bukti tutup kasir';
      const ok = await confirmDialog({
        title: `Hapus ${what.toLowerCase()} yang lebih dari ${MONTH_OPTIONS.find((o) => o.value === String(months))?.label.replace('bln', 'bulan').replace('thn', 'tahun')}?`,
        message: `${what} yang lebih lama dari itu dihapus sekarang, lalu otomatis setiap hari. Catatannya tetap ada (${kind === 'selfie' ? 'jam absen, telat, hadir' : 'jenis bukti, petugas, waktu'}); hanya fotonya yang hilang dan tidak bisa dikembalikan.`,
        confirmLabel: 'Hapus foto lama',
        danger: true,
      });
      if (!ok) return;
    }
    setBusy(true);
    try {
      const r = await api<Retention & { removed: { selfie: number; proof: number } | null }>('/admin/photo-retention', { method: 'PUT', body: next });
      const n = r.removed ? r.removed.selfie + r.removed.proof : 0;
      toast(n ? `${formatNumber(n)} foto lama dihapus` : 'Masa simpan foto disimpan');
      retention.reload();
      reload();
    } catch (e) {
      toast(errorMessage(e), 'error');
    } finally {
      setBusy(false);
    }
  };

  const parts = data
    ? [
        { key: 'selfie', label: 'Foto absen (selfie)', color: 'var(--chart-1)', bytes: data.parts.selfie.bytes, count: `${formatNumber(data.parts.selfie.count)} foto` },
        { key: 'proof', label: 'Foto bukti tutup kasir', color: 'var(--chart-2)', bytes: data.parts.proof.bytes, count: `${formatNumber(data.parts.proof.count)} foto` },
        { key: 'orders', label: 'Transaksi & stok', color: 'var(--chart-3)', bytes: data.parts.orders.bytes, count: `${formatNumber(data.parts.orders.count)} transaksi` },
        { key: 'other', label: 'Lainnya (menu, jadwal, pengaturan, sistem)', color: 'var(--line-strong)', bytes: data.parts.other.bytes, count: '' },
      ]
    : [];
  const pct = data ? Math.min(100, (data.total / data.limitBytes) * 100) : 0;
  const months = data && data.growth30d > 0 ? Math.max(0, (data.limitBytes - data.total) / data.growth30d) : null;
  const warn = pct >= 70 || (months !== null && months < 3);

  return (
    <Card title="Penyimpanan database" icon={<Database className="size-4" />}>
      <ErrorNote>{error}</ErrorNote>
      {!data ? (
        !error && <Spinner />
      ) : (
        <div className="flex flex-col gap-4">
          <div>
            <p className="flex flex-wrap items-baseline gap-x-2">
              <span className="text-2xl font-extrabold tabular">{mb(data.total)}</span>
              <span className="text-sm text-fg-muted">
                dari {mb(data.limitBytes)} ({Math.round(pct)}%)
              </span>
            </p>
            <div className="mt-2 flex h-3 overflow-hidden rounded-full bg-surface-2" role="img" aria-label={`Terpakai ${Math.round(pct)} persen dari batas paket`}>
              {parts.map((p) => (
                <span key={p.key} className="h-full border-r-2 border-surface last:border-r-0" style={{ width: `${(p.bytes / data.limitBytes) * 100}%`, background: p.color }} />
              ))}
            </div>
          </div>

          <ul className="flex flex-col gap-2 text-sm">
            {parts.map((p) => (
              <li key={p.key} className="flex items-center gap-2.5">
                <span className="size-2.5 shrink-0 rounded-full" style={{ background: p.color }} />
                <span className="min-w-0 flex-1">
                  {p.label}
                  {p.count && <span className="text-fg-muted"> · {p.count}</span>}
                </span>
                <span className="font-semibold tabular">{mb(p.bytes)}</span>
              </li>
            ))}
          </ul>

          <p className={cx('rounded-2xl px-4 py-3 text-sm', warn ? 'border border-warning/40 bg-warning/10' : 'bg-surface-2')}>
            Bertambah sekitar <b>{mb(data.growth30d)}</b> dalam 30 hari terakhir.{' '}
            {months === null
              ? 'Belum ada pertumbuhan yang terukur.'
              : months >= 24
                ? <>Dengan laju ini, cukup untuk <b>lebih dari 2 tahun</b>.</>
                : <>Dengan laju ini, cukup sekitar <b>{formatNumber(Math.floor(months))} bulan</b> lagi.</>}
            {warn && ' Sudah saatnya menaikkan paket database atau membersihkan foto lama.'}
          </p>

          {retention.data && (
            <section className="flex flex-col gap-3 rounded-2xl border border-line p-4">
              <p className="flex items-center gap-2 font-semibold">
                <ImageMinus className="size-4 text-fg-muted" /> Hapus otomatis foto lama
              </p>
              {(
                [
                  ['selfie', 'Selfie absen', retention.data.selfieMonths],
                  ['proof', 'Foto bukti tutup kasir', retention.data.proofMonths],
                ] as const
              ).map(([kind, label, months]) => (
                <div key={kind} className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                  <span className="text-sm">
                    {label} <span className="text-fg-muted">· {keepLabel(months)}</span>
                  </span>
                  <div role="group" aria-label={`Masa simpan ${label.toLowerCase()}`} className="grid w-full shrink-0 grid-cols-[repeat(4,minmax(0,1fr))_auto] gap-1 rounded-2xl border border-line bg-surface-2 p-1 sm:w-[380px]">
                    {MONTH_OPTIONS.map((o) => (
                      <button
                        key={o.value}
                        aria-pressed={String(months) === o.value}
                        disabled={busy}
                        onClick={() => String(months) !== o.value && void setRetention(kind, Number(o.value))}
                        className={cx(
                          'press h-10 rounded-xl px-2 text-xs font-semibold whitespace-nowrap sm:px-3 sm:text-sm',
                          String(months) === o.value ? 'bg-surface text-fg shadow-card ring-1 ring-primary/40' : 'text-fg-muted hover:text-fg',
                        )}
                      >
                        {o.label}
                      </button>
                    ))}
                  </div>
                </div>
              ))}
              <p className="text-xs text-fg-muted">
                Catatan absensi dan tutup kasir tetap lengkap; hanya fotonya yang dibuang. Dibersihkan otomatis sekali sehari.
                {retention.data.lastRun &&
                  ` Terakhir ${new Date(retention.data.lastRun).toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' })}${
                    retention.data.lastRemoved && retention.data.lastRemoved.selfie + retention.data.lastRemoved.proof
                      ? `: ${formatNumber(retention.data.lastRemoved.selfie + retention.data.lastRemoved.proof)} foto dihapus.`
                      : ', tidak ada foto yang perlu dihapus.'
                  }`}
              </p>
            </section>
          )}

          <div className="flex flex-wrap items-center gap-2 text-xs text-fg-muted">
            {editing ? (
              <>
                <span>Batas paket (MB)</span>
                <TextInput aria-label="Batas paket dalam MB" inputMode="numeric" className="w-28!" value={limit} onChange={(e) => setLimit(e.target.value)} />
                <Button size="sm" loading={busy} onClick={() => void saveLimit()}>
                  Simpan
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setEditing(false)}>
                  Batal
                </Button>
              </>
            ) : (
              <>
                <span>
                  Batas paket {formatNumber(data.limitMb)} MB (bawaan: Neon gratis 0,5 GB). Angka ini perkiraan dari isi database; angka resmi ada di dashboard Neon.
                </span>
                <button
                  className="font-semibold text-primary"
                  onClick={() => {
                    setLimit(String(data.limitMb));
                    setEditing(true);
                  }}
                >
                  Ubah batas
                </button>
              </>
            )}
          </div>
        </div>
      )}
    </Card>
  );
}
