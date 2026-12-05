import { Database } from 'lucide-react';
import { useState } from 'react';
import { formatNumber } from '@mourden/shared';
import { toast } from '../../components/feedback';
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

const MB = 1024 * 1024;
const mb = (b: number) => {
  const v = b / MB;
  return `${v < 10 ? v.toLocaleString('id-ID', { maximumFractionDigits: 1 }) : formatNumber(Math.round(v))} MB`;
};

/** Pemakaian penyimpanan database (Neon): foto absen, foto bukti kasir, transaksi, dan perkiraan sampai batas paket. */
export function StorageCard() {
  const { data, error, reload } = useApi<StorageData>('/admin/storage');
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
