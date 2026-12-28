import { ArrowUpRight, Circle, ClipboardCheck, FlaskConical, PackageMinus, PackagePlus, Pencil, Plus, SlidersHorizontal, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { formatDateTime, formatNumber, formatRupiah, OPNAME_CHECK_LABEL, STATION_LABEL, type OpnameCheckStatus, type StockLevel, type Station } from '@mourden/shared';
import { confirmDialog, toast } from '../../components/feedback';
import { SearchSelect } from '../../components/SearchSelect';
import { Badge, Button, DeleteButton, Empty, ErrorNote, Field, Modal, MoneyInput, Segmented, Spinner, TextInput, Toggle, cx, inputClass } from '../../components/ui';
import { api, errorMessage } from '../../lib/api';
import { uuid } from '../../lib/id';
import { refreshBootstrap } from '../../lib/sync';
import { PageHeader } from './AdminRoutes';
import { addDays, formatDateLabel, storeTimezone, today, useApi } from './hooks';
import { BasesTab } from './BasesTab';
import { PillNav, SearchBox, matches } from './PillNav';
import { DateRangeBar } from './ReportsPage';

const TYPE_LABEL: Record<string, string> = {
  sale: 'Terjual',
  void: 'Void',
  purchase: 'Masuk',
  waste: 'Terbuang',
  opname: 'Opname',
  adjust: 'Koreksi',
};

export function InventoryPage() {
  // ?tab=opname dari tombol "Riwayat" di halaman Stok langsung membuka riwayat opname.
  const [params] = useSearchParams();
  const initial = params.get('tab');
  const [tab, setTab] = useState<'stok' | 'racikan' | 'riwayat' | 'opname'>(initial === 'opname' || initial === 'racikan' || initial === 'riwayat' ? initial : 'stok');
  return (
    <div className="p-4">
      <PageHeader title="Stok bahan" subtitle="Stok berkurang otomatis dari penjualan sesuai resep" />
      <div className="mb-4 max-w-xl">
        <Segmented
          value={tab}
          onChange={setTab}
          options={[
            { value: 'stok', label: 'Stok' },
            { value: 'racikan', label: 'Racikan' },
            { value: 'riwayat', label: 'Pergerakan' },
            { value: 'opname', label: 'Opname' },
          ]}
        />
      </div>
      {tab === 'stok' && <StockLevels />}
      {tab === 'racikan' && <BasesTab />}
      {tab === 'riwayat' && <Movements />}
      {tab === 'opname' && <OpnameHistory />}
    </div>
  );
}

type MoveType = 'purchase' | 'waste' | 'adjust';

function StockLevels() {
  const { data, error, loading, reload } = useApi<StockLevel[]>('/ingredients?inactive=1');
  const [station, setStation] = useState<'all' | Station>('all');
  const [editing, setEditing] = useState<StockLevel | 'new' | null>(null);
  const [moving, setMoving] = useState<{ item: StockLevel; type: MoveType } | null>(null);
  // ?edit=<id> (mis. dari pengingat di halaman opname) langsung membuka form bahan itu.
  const [params, setParams] = useSearchParams();
  const editId = params.get('edit');
  useEffect(() => {
    const target = editId && data?.find((i) => i.id === editId);
    if (!target) return;
    setEditing(target);
    setParams((p) => {
      p.delete('edit');
      return p;
    }, { replace: true });
  }, [editId, data, setParams]);
  const [search, setSearch] = useState('');
  const [lowOnly, setLowOnly] = useState(false);
  // Bahan nonaktif ikut tampil (bisa diaktifkan lagi atau dihapus) tetapi tidak dihitung sebagai "perlu dibeli".
  const isLow = (i: StockLevel) => i.active && i.status !== 'aman';
  const found = (data ?? []).filter((i) => matches(i.name, search) && (!lowOnly || isLow(i)));
  const list = found.filter((i) => station === 'all' || i.station === station);
  const lowCount = (data ?? []).filter(isLow).length;
  const value = list.reduce((s, i) => s + Math.max(0, i.stock) * i.costPerUnit, 0);
  const requiredCount = (data ?? []).filter((i) => i.active && i.opnameRequired).length;
  const [toggling, setToggling] = useState('');
  // Tandai wajib/opsional opname langsung dari daftar (satu ketukan).
  const toggleOpname = async (i: StockLevel) => {
    setToggling(i.id);
    try {
      await api(`/ingredients/${i.id}`, { method: 'PATCH', body: { opnameRequired: !i.opnameRequired } });
      toast(`${i.name}: ${i.opnameRequired ? 'opsional' : 'wajib'} saat opname`);
      reload();
    } catch (e) {
      toast(errorMessage(e), 'error');
    } finally {
      setToggling('');
    }
  };

  return (
    <>
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <SearchBox value={search} onChange={setSearch} label="Cari bahan" placeholder="Cari nama bahan..." className="max-w-md" />
        <button className="pill bg-surface shadow-card" aria-pressed={lowOnly} onClick={() => setLowOnly((v) => !v)}>
          Menipis / habis
          <span className="rounded-full bg-black/8 px-2 py-0.5 text-xs tabular">{lowCount}</span>
        </button>
        <Button className="ml-auto" icon={<Plus className="size-5" />} onClick={() => setEditing('new')}>
          Tambah bahan
        </Button>
      </div>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <PillNav
          label="Lokasi bahan"
          value={station}
          onChange={setStation}
          options={[{ value: 'all' as const, label: 'Semua lokasi', count: found.length }, ...(['bar', 'kitchen', 'umum'] as Station[]).map((st) => ({ value: st, label: STATION_LABEL[st], count: found.filter((i) => i.station === st).length }))]}
        />
        <span className="text-sm text-fg-muted">
          <ClipboardCheck className="mr-1 inline size-4 align-[-3px]" />
          {requiredCount} bahan wajib opname · nilai stok ± {formatRupiah(value)}
        </span>
      </div>
      <ErrorNote>{error}</ErrorNote>
      {loading && !data && <Spinner className="mx-auto my-10" />}
      {data && !list.length && <Empty title={data.length ? 'Tidak ada bahan yang cocok' : 'Belum ada bahan'} />}
      {list.length > 0 && (
        <div className="overflow-x-auto rounded-2xl border border-line bg-surface">
          <table className="w-full min-w-[820px] text-sm">
            <thead className="bg-surface-2 text-left text-fg-muted">
              <tr>
                <th className="px-3 py-2">Bahan</th>
                <th className="px-3 py-2 text-right">Stok</th>
                <th className="px-3 py-2 text-right">Min.</th>
                <th className="px-3 py-2 text-right">Pakai/hari</th>
                <th className="px-3 py-2 text-right">Habis dalam</th>
                <th className="px-3 py-2">Status</th>
                <th className="px-3 py-2" title="Ketuk untuk mengubah">Opname</th>
                <th className="px-3 py-2 text-right">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {list.map((i) => (
                <tr key={i.id}>
                  <td className="px-3 py-2">
                    <p className={cx('font-semibold', !i.active && 'text-fg-subtle')}>
                      {i.name} {!i.active && <Badge>Nonaktif</Badge>}
                    </p>
                    <p className="text-xs text-fg-muted">
                      {STATION_LABEL[i.station]} · {formatRupiah(i.costPerUnit)}/{i.unit}
                    </p>
                  </td>
                  <td className="px-3 py-2 text-right font-semibold tabular">
                    {formatNumber(i.stock)} {i.unit}
                  </td>
                  <td className="px-3 py-2 text-right text-fg-muted tabular">{formatNumber(i.minStock)}</td>
                  <td className="px-3 py-2 text-right text-fg-muted tabular">{i.avgDailyUsage ? formatNumber(i.avgDailyUsage) : '-'}</td>
                  <td className="px-3 py-2 text-right tabular">{i.daysLeft === null ? '-' : `± ${i.daysLeft} hari`}</td>
                  <td className="px-3 py-2">
                    {i.active ? <Badge tone={i.status === 'aman' ? 'green' : i.status === 'menipis' ? 'amber' : 'red'}>{i.status}</Badge> : <span className="text-fg-subtle">-</span>}
                  </td>
                  <td className="px-3 py-2">
                    <button
                      onClick={() => void toggleOpname(i)}
                      disabled={toggling === i.id}
                      aria-pressed={!!i.opnameRequired}
                      title={i.opnameRequired ? 'Wajib dihitung saat opname. Ketuk untuk jadikan opsional.' : 'Opsional saat opname. Ketuk untuk jadikan wajib.'}
                      className={cx(
                        'press inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-xs font-bold transition-colors disabled:opacity-50',
                        i.opnameRequired ? 'bg-[var(--ink)] text-white' : 'border border-dashed border-line-strong text-fg-muted hover:text-fg',
                      )}
                    >
                      {i.opnameRequired ? <ClipboardCheck className="size-3.5" /> : <Circle className="size-3" />}
                      {i.opnameRequired ? 'Wajib' : 'Opsional'}
                    </button>
                  </td>
                  <td className="px-3 py-2">
                    <div className="flex justify-end gap-1">
                      <IconBtn label="Barang masuk" onClick={() => setMoving({ item: i, type: 'purchase' })}>
                        <PackagePlus className="size-5 text-success" />
                      </IconBtn>
                      <IconBtn label="Terbuang" onClick={() => setMoving({ item: i, type: 'waste' })}>
                        <PackageMinus className="size-5 text-danger" />
                      </IconBtn>
                      <IconBtn label="Koreksi stok" onClick={() => setMoving({ item: i, type: 'adjust' })}>
                        <SlidersHorizontal className="size-5" />
                      </IconBtn>
                      <IconBtn label="Ubah bahan" onClick={() => setEditing(i)}>
                        <Pencil className="size-5" />
                      </IconBtn>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {editing && <IngredientForm item={editing === 'new' ? null : editing} onClose={() => setEditing(null)} onSaved={reload} />}
      {moving && <MovementForm item={moving.item} type={moving.type} onClose={() => setMoving(null)} onSaved={reload} />}
    </>
  );
}

function IconBtn({ label, onClick, children }: { label: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <button aria-label={label} title={label} onClick={onClick} className="grid size-10 place-items-center rounded-lg hover:bg-surface-3">
      {children}
    </button>
  );
}

function IngredientForm({ item, onClose, onSaved }: { item: StockLevel | null; onClose: () => void; onSaved: () => void }) {
  const [form, setForm] = useState({
    name: item?.name ?? '',
    unit: item?.unit ?? 'gr',
    station: item?.station ?? ('bar' as Station),
    minStock: String(item?.minStock ?? ''),
    costPerUnit: String(item?.costPerUnit ?? ''),
    tolerancePct: item?.tolerancePct === null || item?.tolerancePct === undefined ? '' : String(item.tolerancePct),
    packSize: item?.packSize ? String(item.packSize) : '',
    containerWeight: item?.containerWeight ? String(item.containerWeight) : '',
    active: item?.active ?? true,
    opnameRequired: item?.opnameRequired ?? false,
    initialStock: '',
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const set = <K extends keyof typeof form>(k: K, v: (typeof form)[K]) => setForm((f) => ({ ...f, [k]: v }));
  const num = (s: string) => parseFloat(s.replace(',', '.')) || 0;

  const submit = async () => {
    setBusy(true);
    try {
      const body = { name: form.name, unit: form.unit, station: form.station, minStock: num(form.minStock), costPerUnit: num(form.costPerUnit), active: form.active, tolerancePct: form.tolerancePct.trim() === '' ? null : Math.max(0, Math.min(100, num(form.tolerancePct))), packSize: Math.max(0, num(form.packSize)), containerWeight: Math.max(0, num(form.containerWeight)), opnameRequired: form.opnameRequired };
      if (item) await api(`/ingredients/${item.id}`, { method: 'PATCH', body });
      else await api('/ingredients', { method: 'POST', body: { ...body, initialStock: num(form.initialStock) || undefined } });
      toast('Bahan disimpan');
      void refreshBootstrap();
      onSaved();
      onClose();
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!item) return;
    setError('');
    try {
      const usage = await api<{ recipes: string[]; stock: number }>(`/ingredients/${item.id}/usage`);
      // Selama masih di resep, penjualan menu itu tetap memotong bahan ini; jadi harus dikeluarkan dari resep dulu.
      if (usage.recipes.length) return setError(`Masih dipakai di resep ${usage.recipes.length} menu: ${usage.recipes.slice(0, 5).join(', ')}${usage.recipes.length > 5 ? ', ...' : ''}. Keluarkan dari resep dulu, atau cukup matikan “Aktif”.`);
      const ok = await confirmDialog({
        title: `Hapus ${item.name}?`,
        message: `${usage.stock > 0 ? `Sisa stok ${formatNumber(usage.stock)} ${item.unit} tidak dihitung lagi. ` : ''}Bahan hilang dari stok dan opname. Riwayat pergerakan dan opname lamanya tetap tersimpan.`,
        confirmLabel: 'Hapus bahan',
        danger: true,
      });
      if (!ok) return;
      setBusy(true);
      await api(`/ingredients/${item.id}`, { method: 'DELETE' });
      toast(`${item.name} dihapus`);
      void refreshBootstrap();
      onSaved();
      onClose();
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={item ? 'Ubah bahan' : 'Bahan baru'}
      footer={
        <>
          {item && <DeleteButton disabled={busy} onClick={() => void remove()} />}
          <Button className="flex-1" size="lg" loading={busy} disabled={!form.name.trim() || !form.unit.trim()} onClick={submit}>
            Simpan
          </Button>
        </>
      }
    >
      <div className="grid grid-cols-2 gap-4">
        <div className="col-span-2">
          <Field label="Nama bahan">{(id) => <TextInput id={id} value={form.name} onChange={(e) => set('name', e.target.value)} autoFocus />}</Field>
        </div>
        <Field label="Satuan" hint="gr, ml, pcs, lembar">
          {(id) => <TextInput id={id} value={form.unit} onChange={(e) => set('unit', e.target.value)} />}
        </Field>
        <Field label="Stasiun opname">
          {(id) => (
            <SearchSelect id={id} label="Stasiun opname" value={form.station} onChange={(v) => set('station', v)} options={(['bar', 'kitchen', 'umum'] as Station[]).map((st) => ({ value: st, label: STATION_LABEL[st] }))} />
          )}
        </Field>
        <Field label={`Stok minimum (${form.unit})`} hint="Di bawah ini muncul peringatan.">
          {(id) => <TextInput id={id} inputMode="decimal" value={form.minStock} onChange={(e) => set('minStock', e.target.value)} />}
        </Field>
        <Field label={`Harga per ${form.unit || 'satuan'} (Rp)`} hint="Untuk menghitung HPP.">
          {(id) => <TextInput id={id} inputMode="decimal" value={form.costPerUnit} onChange={(e) => set('costPerUnit', e.target.value)} />}
        </Field>
        <div className="col-span-2 rounded-2xl bg-surface-2 p-3">
          <p className="font-semibold">Opname dengan kemasan (opsional)</p>
          <p className="mb-3 text-sm text-fg-muted">Barista cukup mengisi jumlah kemasan segel dan menimbang bahan terbuka bersama wadahnya. Perkalian dan pemotongan berat wadah dilakukan sistem. Bahan cair: 1 gr dianggap 1 {form.unit || 'ml'}.</p>
          <div className="grid grid-cols-2 gap-4">
            <Field label={`Isi bersih per kemasan (${form.unit || 'satuan'})`} hint="Mis. susu 946. Kosongkan bila tidak dihitung per kemasan.">
              {(id) => <TextInput id={id} inputMode="decimal" placeholder="Tidak dipakai" value={form.packSize} onChange={(e) => set('packSize', e.target.value)} />}
            </Field>
            <Field label="Berat kemasan/wadah kosong (gr)" hint="Timbang 1 kemasan kosong. Mis. karton susu 1 L ± 30, karton evaporasi 500 ml ± 20, bungkus beans 1 kg ± 35.">
              {(id) => <TextInput id={id} inputMode="decimal" placeholder="Tidak dipotong" value={form.containerWeight} onChange={(e) => set('containerWeight', e.target.value)} />}
            </Field>
          </div>
        </div>
        <div className="col-span-2">
          <Field label="Toleransi selisih (%)" hint="Kosongkan untuk ikut toleransi bawaan. Contoh: 0 untuk cup/kemasan (harus pas), 5 untuk susu atau sirup.">
            {(id) => <TextInput id={id} inputMode="decimal" placeholder="Ikut bawaan" value={form.tolerancePct} onChange={(e) => set('tolerancePct', e.target.value)} />}
          </Field>
        </div>
        {!item && (
          <Field label={`Stok awal (${form.unit})`}>
            {(id) => <TextInput id={id} inputMode="decimal" value={form.initialStock} onChange={(e) => set('initialStock', e.target.value)} />}
          </Field>
        )}
        <div className="col-span-2 rounded-2xl bg-surface-2 p-3">
          <Toggle checked={form.opnameRequired} onChange={(v) => set('opnameRequired', v)} label="Wajib dihitung saat opname" description="Opname tidak bisa disimpan sebelum bahan ini dihitung. Bila mati, bahan ini opsional dan boleh dilewati." />
        </div>
        <div className="col-span-2">
          <Toggle checked={form.active} onChange={(v) => set('active', v)} label="Aktif" />
        </div>
        <div className="col-span-2">
          <ErrorNote>{error}</ErrorNote>
        </div>
      </div>
    </Modal>
  );
}

function MovementForm({ item, type, onClose, onSaved }: { item: StockLevel; type: MoveType; onClose: () => void; onSaved: () => void }) {
  const [qty, setQty] = useState('');
  const [sign, setSign] = useState<'+' | '-'>('-');
  const [totalCost, setTotalCost] = useState(0);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const amount = parseFloat(qty.replace(',', '.')) || 0;
  const title = type === 'purchase' ? 'Barang masuk' : type === 'waste' ? 'Barang terbuang' : 'Koreksi stok';

  const submit = async () => {
    setBusy(true);
    try {
      await api('/stock/movements', {
        method: 'POST',
        body: { id: uuid(), ingredientId: item.id, type, qty: type === 'adjust' && sign === '-' ? -amount : amount, totalCost: type === 'purchase' && totalCost ? totalCost : undefined, note },
      });
      toast(`${title}: ${item.name}`);
      onSaved();
      onClose();
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  };

  return (
    <Modal open size="sm" onClose={onClose} title={`${title} · ${item.name}`} footer={<Button className="flex-1" size="lg" loading={busy} disabled={amount <= 0} onClick={submit}>Simpan</Button>}>
      <div className="flex flex-col gap-4">
        <p className="text-sm text-fg-muted">
          Stok sekarang: {formatNumber(item.stock)} {item.unit}
        </p>
        {type === 'adjust' && (
          <Segmented
            value={sign}
            onChange={setSign}
            options={[
              { value: '-', label: 'Kurangi' },
              { value: '+', label: 'Tambah' },
            ]}
          />
        )}
        <Field label={`Jumlah (${item.unit})`}>{(id) => <TextInput id={id} inputMode="decimal" value={qty} onChange={(e) => setQty(e.target.value)} autoFocus />}</Field>
        {type === 'purchase' && <Field label="Total harga beli (opsional)">{(id) => <MoneyInput id={id} value={totalCost} onChange={setTotalCost} />}</Field>}
        <Field label="Keterangan">{(id) => <TextInput id={id} value={note} onChange={(e) => setNote(e.target.value)} />}</Field>
        <ErrorNote>{error}</ErrorNote>
      </div>
    </Modal>
  );
}

interface Movement {
  id: string;
  refType: string | null;
  ingredientName: string;
  unit: string;
  qty: number;
  type: string;
  note: string;
  userName: string | null;
  createdAt: string;
}

function Movements() {
  const [range, setRange] = useState({ from: today(), to: today() });
  const [type, setType] = useState('');
  const { data, error, loading, reload } = useApi<Movement[]>(`/stock/movements?from=${range.from}&to=${range.to}${type ? `&type=${type}` : ''}`);
  // Hanya catatan manual (barang masuk, terbuang, koreksi) yang bisa dihapus; pemakaian penjualan & opname mengikuti asalnya.
  const removable = (m: Movement) => !m.refType && ['purchase', 'waste', 'adjust'].includes(m.type);
  const remove = async (m: Movement) => {
    const ok = await confirmDialog({ title: `Hapus catatan ${TYPE_LABEL[m.type]?.toLowerCase() ?? m.type}?`, message: `${m.ingredientName} ${m.qty > 0 ? '+' : ''}${formatNumber(m.qty)} ${m.unit} pada ${formatDateTime(m.createdAt, tz)} dihapus; stok bahan ikut menyesuaikan.`, confirmLabel: 'Hapus', danger: true });
    if (!ok) return;
    try {
      await api(`/stock/movements/${m.id}`, { method: 'DELETE' });
      toast('Catatan dihapus');
      reload();
    } catch (e) {
      toast(errorMessage(e), 'error');
    }
  };
  const tz = storeTimezone();
  return (
    <>
      <DateRangeBar value={range} onChange={setRange} />
      <SearchSelect label="Jenis pergerakan" className="mb-3 max-w-56" value={type} onChange={setType} options={[{ value: '', label: 'Semua jenis' }, ...Object.entries(TYPE_LABEL).map(([k, v]) => ({ value: k, label: v }))]} />
      <ErrorNote>{error}</ErrorNote>
      {loading && !data && <Spinner className="mx-auto my-10" />}
      {data && !data.length && <Empty title="Tidak ada pergerakan" />}
      {data && data.length > 0 && (
        <ul className="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-surface">
          {data.map((m) => (
            <li key={m.id} className="flex items-center justify-between gap-3 px-4 py-2.5 text-sm">
              <div>
                <p className="font-semibold">
                  {m.ingredientName} <Badge>{TYPE_LABEL[m.type]}</Badge>
                </p>
                <p className="text-xs text-fg-muted">
                  {formatDateTime(m.createdAt, tz)}
                  {m.userName && ` · ${m.userName}`}
                  {m.note && ` · ${m.note}`}
                </p>
              </div>
              <span className="flex items-center gap-1">
                <span className={cx('font-semibold tabular', m.qty < 0 ? 'text-danger' : 'text-success')}>
                  {m.qty > 0 ? '+' : ''}
                  {formatNumber(m.qty)} {m.unit}
                </span>
                {removable(m) && (
                  <button aria-label={`Hapus catatan ${m.ingredientName}`} onClick={() => void remove(m)} className="grid size-10 place-items-center rounded-xl text-fg-subtle transition-colors hover:bg-danger/10 hover:text-danger">
                    <Trash2 className="size-4" />
                  </button>
                )}
              </span>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

interface OpnameRow {
  id: string;
  station: Station;
  businessDate: string;
  userName: string;
  itemCount: number;
  diffCount: number;
  diffValue: number;
  /** Bahan yang ditahan menunggu persetujuan owner. */
  pendingCount?: number;
}

interface OpnameDetail {
  items: { ingredientId: string; name: string; unit: string; systemQty: number; countedQty: number; diff: number; diffValue: number; status?: OpnameCheckStatus; allowedQty?: number; state?: 'applied' | 'pending' | 'rejected' | 'superseded'; resolvedBy?: string; detail: { sealed?: number; gross?: number; containers?: number; packSize?: number; tare?: number; physical?: number; inBase?: number } | null }[];
  bases?: { baseId: string; name: string; unit: string; countedQty: number; detail: { gross?: number; tare?: number } | null }[];
}

/** Rincian hitungan: kemasan segel + timbangan, ditambah isi bahan ini di dalam sisa base. */
function countDetail(d: NonNullable<OpnameDetail['items'][number]['detail']>) {
  const sealed = d.sealed ?? 0;
  const gross = d.gross ?? 0;
  const tare = d.tare ?? 0;
  const parts = [sealed > 0 ? `${formatNumber(sealed)} segel × ${formatNumber(d.packSize ?? 0)}` : '', gross > 0 ? (tare > 0 ? `timbang ${formatNumber(gross)} − wadah ${formatNumber(tare)}` : `terbuka ${formatNumber(gross)}`) : ''].filter(Boolean);
  if (d.inBase) return `${parts.length ? parts.join(' + ') : `fisik ${formatNumber(d.physical ?? 0)}`} + dalam base ${formatNumber(d.inBase)}`;
  return parts.join(' + ');
}

const CHECK_BADGE: Record<OpnameCheckStatus, 'red' | 'amber' | 'green' | 'blue' | 'stone'> = { hilang: 'red', wajar: 'amber', lebih: 'blue', patokan: 'stone', cocok: 'green' };

function OpnameHistory() {
  const [range, setRange] = useState({ from: addDays(today(), -6), to: today() });
  const { data, error, loading, reload } = useApi<OpnameRow[]>(`/opname?from=${range.from}&to=${range.to}`);
  const [open, setOpen] = useState<OpnameRow | null>(null);
  const [busy, setBusy] = useState(false);
  const removeOpname = async (o: OpnameRow) => {
    const ok = await confirmDialog({ title: `Hapus opname ${STATION_LABEL[o.station]}?`, message: `Opname ${formatDateLabel(o.businessDate)} oleh ${o.userName} dihapus. Bahan yang belum dihitung lagi kembali ke stok sebelum opname ini; bahan yang sudah dihitung lagi sesudahnya tetap mengikuti hitungan terakhir (selisihnya dibandingkan dengan hitungan sebelum opname ini).`, confirmLabel: 'Hapus opname', danger: true });
    if (!ok) return;
    setBusy(true);
    try {
      await api(`/opname/${o.id}`, { method: 'DELETE' });
      toast('Opname dihapus');
      setOpen(null);
      reload();
    } catch (e) {
      toast(errorMessage(e), 'error');
    } finally {
      setBusy(false);
    }
  };
  const detail = useApi<OpnameDetail>(open ? `/opname/${open.id}` : null);
  return (
    <>
      <DateRangeBar value={range} onChange={setRange} />
      <ErrorNote>{error}</ErrorNote>
      {loading && !data && <Spinner className="mx-auto my-10" />}
      {data && !data.length && <Empty title="Belum ada opname di rentang ini" />}
      <ul className="flex flex-col gap-2">
        {data?.map((o) => (
          <li key={o.id}>
            <button onClick={() => setOpen(o)} className="flex w-full items-center justify-between gap-3 rounded-2xl border border-line bg-surface px-4 py-3 text-left hover:bg-surface-2">
              <div>
                <p className="font-semibold">
                  {formatDateLabel(o.businessDate)} · {STATION_LABEL[o.station]}
                </p>
                <p className="text-sm text-fg-muted">
                  {o.userName} · {o.itemCount} bahan · {o.diffCount} selisih
                </p>
                {!!o.pendingCount && (
                  <span className="mt-1 inline-flex rounded-full bg-warning/18 px-2.5 py-0.5 text-xs font-bold text-[#a16207]">{o.pendingCount} ditahan, menunggu persetujuan</span>
                )}
              </div>
              <span className={cx('font-semibold tabular', o.diffValue < 0 ? 'text-danger' : o.diffValue > 0 ? 'text-success' : 'text-fg-muted')}>{formatRupiah(o.diffValue)}</span>
            </button>
          </li>
        ))}
      </ul>
      {open && (
        <Modal open onClose={() => setOpen(null)} title={`Opname ${STATION_LABEL[open.station]} · ${formatDateLabel(open.businessDate)}`} footer={<DeleteButton disabled={busy} onClick={() => void removeOpname(open)}>Hapus opname</DeleteButton>}>
          {!!open.pendingCount && (
            <Link to={`/stok?station=${open.station}&cek=1`} className="press mb-3 flex items-center justify-between gap-3 rounded-2xl bg-warning/12 px-3.5 py-3 text-sm font-semibold text-[#a16207] hover:bg-warning/20">
              {open.pendingCount} hitungan ditahan dan belum masuk stok. Setujui atau tolak di halaman Stok.
              <ArrowUpRight className="size-4 shrink-0" />
            </Link>
          )}
          {!detail.data ? (
            <Spinner className="mx-auto my-6" />
          ) : (
            <table className="w-full text-sm">
              <thead className="text-left text-fg-muted">
                <tr>
                  <th className="py-1">Bahan</th>
                  <th className="py-1 text-right">Sistem</th>
                  <th className="py-1 text-right">Hitung</th>
                  <th className="py-1 text-right">Selisih</th>
                  <th className="py-1 pl-2 text-right">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {detail.data.items.map((i) => (
                  <tr key={i.ingredientId}>
                    <td className="py-2">
                      {i.name}
                      {i.detail && countDetail(i.detail) && <span className="block text-xs text-fg-subtle tabular">{countDetail(i.detail)}</span>}
                      {i.state && i.state !== 'applied' && (
                        <span className={cx('mt-0.5 block text-xs font-semibold', i.state === 'pending' ? 'text-[#a16207]' : 'text-fg-subtle')}>
                          {i.state === 'pending' ? 'Ditahan: belum masuk stok' : i.state === 'rejected' ? `Ditolak ${i.resolvedBy}: tidak masuk stok` : `Diganti hitungan ${i.resolvedBy}: tidak masuk stok`}
                        </span>
                      )}
                    </td>
                    <td className="py-2 text-right tabular">{formatNumber(i.systemQty)}</td>
                    <td className="py-2 text-right tabular">{formatNumber(i.countedQty)}</td>
                    <td className={cx('py-2 text-right font-semibold tabular', i.diff < 0 ? 'text-danger' : i.diff > 0 ? 'text-success' : 'text-fg-subtle')}>
                      {i.diff > 0 ? '+' : ''}
                      {formatNumber(i.diff)} {i.unit}
                    </td>
                    <td className="py-2 pl-2 text-right whitespace-nowrap" title={i.status && i.allowedQty !== undefined && i.status !== 'cocok' && i.status !== 'patokan' ? `Batas wajar ±${formatNumber(i.allowedQty)} ${i.unit}` : undefined}>
                      {i.status && <Badge tone={CHECK_BADGE[i.status]} className={i.status === 'lebih' ? 'bg-[#3b6fd4]/12! text-[#2f5bea]!' : undefined}>{OPNAME_CHECK_LABEL[i.status]}</Badge>}
                    </td>
                  </tr>
                ))}
              </tbody>
              {!!detail.data.bases?.length && (
                <tbody className="border-t-2 border-line">
                  {detail.data.bases.map((b) => (
                    <tr key={b.baseId}>
                      <td className="py-2" colSpan={2}>
                        <span className="flex items-center gap-1.5 font-semibold">
                          <FlaskConical className="size-4 text-fg-muted" /> Sisa {b.name}
                        </span>
                        {b.detail?.gross ? (
                          <span className="block text-xs text-fg-subtle tabular">
                            timbang {formatNumber(b.detail.gross)} − jug {formatNumber(b.detail.tare ?? 0)}
                          </span>
                        ) : null}
                      </td>
                      <td className="py-2 text-right tabular">
                        {formatNumber(b.countedQty)} {b.unit}
                      </td>
                      <td className="py-2 pl-2 text-right text-xs text-fg-muted" colSpan={2}>
                        isinya masuk hitungan bahan
                      </td>
                    </tr>
                  ))}
                </tbody>
              )}
            </table>
          )}
        </Modal>
      )}
    </>
  );
}
