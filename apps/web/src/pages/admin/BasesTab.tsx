import { Beaker, ClipboardCheck, FlaskConical, Pencil, Plus, Scale, Trash2, TriangleAlert } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { formatNumber, formatRupiah, STATION_LABEL, type BaseIngredient, type Ingredient, type Station } from '@mourden/shared';
import { confirmDialog, toast } from '../../components/feedback';
import { SearchSelect } from '../../components/SearchSelect';
import { Badge, Button, DeleteButton, Empty, ErrorNote, Field, Modal, Spinner, TextInput, cx } from '../../components/ui';
import { api, errorMessage } from '../../lib/api';
import { refreshBootstrap } from '../../lib/sync';
import { useApi } from './hooks';

/** Harga per satuan kecil (mis. Rp 37,27/ml) tetap terbaca; harga besar dibulatkan biasa. */
export const rpUnit = (v: number) => (v > 0 && v < 100 ? `Rp ${v.toLocaleString('id-ID', { maximumFractionDigits: 2 })}` : formatRupiah(Math.round(v)));
const num = (s: string) => parseFloat(s.replace(',', '.')) || 0;
// Warna tetap per urutan bahan (tidak berulang sampai bahan ke-6): oranye, ungu, zamrud, biru, kuning tua, abu.
const SHARE_COLORS = ['var(--chart-1)', 'var(--chart-2)', 'var(--chart-3)', '#3b6fd4', '#b8860b', '#8a948e'];

/**
 * Bahan racikan (base): dibuat per batch dari bahan mentah, mis. Base Kopi Susu 1.610 ml dari beans, krimer, fresh
 * milk dan evaporasi. Harga per ml dihitung dari bahan penyusun; menu yang memakainya memotong bahan mentah.
 */
export function BasesTab() {
  const bases = useApi<BaseIngredient[]>('/bases');
  const raw = useApi<Ingredient[]>('/ingredients?all=1');
  const [editing, setEditing] = useState<BaseIngredient | 'new' | null>(null);
  // ?edit=<id> (mis. dari pengingat di halaman opname) langsung membuka form racikan itu.
  const [params, setParams] = useSearchParams();
  const editId = params.get('edit');
  useEffect(() => {
    const target = editId && bases.data?.find((b) => b.id === editId);
    if (!target || !raw.data) return;
    setEditing(target);
    setParams((p) => {
      p.delete('edit');
      return p;
    }, { replace: true });
  }, [editId, bases.data, raw.data, setParams]);
  const reload = () => {
    bases.reload();
    raw.reload();
  };
  const rawList = (raw.data ?? []).filter((i) => i.kind !== 'base');

  return (
    <div className="flex flex-col gap-4">
      <section className="bg-grad-header relative overflow-hidden rounded-3xl p-5 text-white shadow-card">
        <div className="bg-grid pointer-events-none absolute inset-0 opacity-30" />
        <div className="relative flex flex-wrap items-center gap-4">
          <span className="grid size-12 shrink-0 place-items-center rounded-2xl bg-white/12">
            <FlaskConical className="size-6 text-[var(--lime)]" />
          </span>
          <div className="min-w-0 flex-1 basis-64">
            <p className="text-lg font-extrabold tracking-tight">Bahan racikan</p>
            <p className="text-sm text-white/75">
              Base yang dibuat per batch dari bahan mentah, mis. base kopi susu. Harga per ml dihitung otomatis dari bahan penyusun. Saat menu terjual, yang terpotong adalah stok bahan mentahnya.
            </p>
          </div>
          <button
            onClick={() => setEditing('new')}
            disabled={!raw.data}
            className="press flex h-12 items-center gap-2 rounded-2xl bg-[var(--lime)] px-5 font-bold text-[var(--lime-ink)] shadow-[0_12px_30px_-12px_rgb(200_244_101/0.8)] disabled:opacity-50"
          >
            <Plus className="size-5" /> Buat racikan
          </button>
        </div>
      </section>

      <ErrorNote>{bases.error || raw.error}</ErrorNote>
      {!bases.data && !bases.error && <Spinner className="mx-auto my-10" />}
      {bases.data && !bases.data.length && (
        <div className="tile">
          <Empty icon={<Beaker className="size-8" />} title="Belum ada bahan racikan">
            Contoh: Base Kopi Susu 1.610 ml per batch dari beans 144 gr, krimer 240 gr, fresh milk 800 ml, dan evaporasi 300 ml. Lalu di Resep &amp; HPP, Kopi Susu Aren cukup diisi base 160 ml + gula aren 15 ml.
          </Empty>
        </div>
      )}
      <div className="grid gap-4 lg:grid-cols-2">
        {bases.data?.map((b, i) => <BaseCard key={b.id} base={b} index={i} onEdit={() => setEditing(b)} />)}
      </div>

      {editing && <BaseForm base={editing === 'new' ? null : editing} raw={rawList} onClose={() => setEditing(null)} onSaved={reload} />}
    </div>
  );
}

function BaseCard({ base: b, index, onEdit }: { base: BaseIngredient; index: number; onEdit: () => void }) {
  const missing = b.components.filter((c) => !c.costPerUnit);
  return (
    <article className={cx('tile animate-rise flex flex-col gap-4 p-5', !b.active && 'opacity-60')} style={{ animationDelay: `${index * 40}ms` }}>
      <header className="flex items-start gap-3">
        <span className="grid size-11 shrink-0 place-items-center rounded-2xl bg-[var(--lime)] text-[var(--lime-ink)]">
          <FlaskConical className="size-5" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-lg font-extrabold tracking-tight">
            {b.name} {!b.active && <Badge>Nonaktif</Badge>}
          </p>
          <p className="text-sm text-fg-muted">
            Batch {formatNumber(b.batchYield)} {b.unit} · {STATION_LABEL[b.station]}
          </p>
        </div>
        <Button size="sm" variant="outline" icon={<Pencil className="size-4" />} onClick={onEdit}>
          Ubah
        </Button>
      </header>

      <div className="grid grid-cols-2 gap-2">
        <div className="rounded-2xl bg-[var(--ink)] p-3.5 text-white">
          <p className="text-xs font-semibold text-white/60">HPP per {b.unit}</p>
          <p className="text-2xl font-extrabold tracking-tight tabular">{rpUnit(b.costPerUnit)}</p>
        </div>
        <div className="rounded-2xl bg-surface-2 p-3.5">
          <p className="text-xs font-semibold text-fg-muted">Biaya per batch</p>
          <p className="text-2xl font-extrabold tracking-tight tabular">{formatRupiah(Math.round(b.batchCost))}</p>
        </div>
      </div>

      <div>
        {b.batchCost > 0 && (
          <div className="mb-3 flex h-2.5 overflow-hidden rounded-full bg-surface-2" role="img" aria-label="Porsi biaya tiap bahan penyusun">
            {b.components.map((c, i) => (
              <span key={c.ingredientId} className="h-full border-r-2 border-surface last:border-r-0" style={{ width: `${(c.cost / b.batchCost) * 100}%`, background: SHARE_COLORS[i % SHARE_COLORS.length] }} />
            ))}
          </div>
        )}
        <ul className="flex flex-col gap-1.5 text-sm">
          {b.components.map((c, i) => (
            <li key={c.ingredientId} className="flex items-center gap-2.5">
              <span className="size-2.5 shrink-0 rounded-full" style={{ background: SHARE_COLORS[i % SHARE_COLORS.length] }} />
              <span className="min-w-0 flex-1 truncate">
                {c.name} <span className="text-fg-muted tabular">· {formatNumber(c.qty)} {c.unit}</span>
              </span>
              <span className={cx('font-semibold tabular', !c.costPerUnit && 'text-[#8a5a00]')}>{c.costPerUnit ? formatRupiah(Math.round(c.cost)) : 'harga kosong'}</span>
              <span className="w-10 text-right text-xs text-fg-muted tabular">{b.batchCost ? `${Math.round((c.cost / b.batchCost) * 100)}%` : ''}</span>
            </li>
          ))}
        </ul>
      </div>

      {b.active && (
        <p className={cx('flex items-start gap-2 rounded-2xl px-3 py-2 text-xs', b.containerWeight ? 'bg-surface-2 text-fg-muted' : 'bg-warning/12 text-[#8a5a00]')}>
          <ClipboardCheck className="mt-0.5 size-4 shrink-0" />
          {b.containerWeight ? (
            <span>
              Opname: barista menimbang sisa base bersama jug; berat jug kosong <b className="text-fg tabular">{formatNumber(b.containerWeight)} gr</b> dipotong otomatis.
            </span>
          ) : (
            <span>Berat jug kosong belum diisi, jadi saat opname barista harus membaca takaran ml sisa base. Isi lewat Ubah supaya cukup ditimbang.</span>
          )}
        </p>
      )}

      {missing.length > 0 && (
        <p className="flex items-start gap-2 rounded-2xl bg-warning/12 px-3 py-2 text-xs text-[#8a5a00]">
          <TriangleAlert className="mt-0.5 size-4 shrink-0" />
          Harga {missing.map((m) => m.name).join(', ')} belum diisi, jadi HPP base ini masih kurang. Isi harganya di tab Stok (Ubah bahan) atau lewat Barang masuk.
        </p>
      )}

      <footer className="border-t border-line pt-3 text-sm">
        {b.usedIn.length ? (
          <p className="flex flex-wrap items-center gap-1.5">
            <span className="text-fg-muted">Dipakai di</span>
            {b.usedIn.slice(0, 8).map((n) => (
              <span key={n} className="rounded-full bg-surface-2 px-2.5 py-0.5 text-xs font-semibold">
                {n}
              </span>
            ))}
            {b.usedIn.length > 8 && <span className="text-xs text-fg-muted">+{b.usedIn.length - 8} menu</span>}
          </p>
        ) : (
          <p className="text-fg-muted">
            Belum dipakai di resep.{' '}
            <Link to="/admin/resep" className="font-semibold text-primary">
              Pakai di Resep &amp; HPP →
            </Link>
          </p>
        )}
      </footer>
    </article>
  );
}

interface Line {
  key: string;
  ingredientId: string;
  qty: string;
}

function BaseForm({ base, raw, onClose, onSaved }: { base: BaseIngredient | null; raw: Ingredient[]; onClose: () => void; onSaved: () => void }) {
  const [name, setName] = useState(base?.name ?? '');
  const [unit, setUnit] = useState(base?.unit ?? 'ml');
  const [station, setStation] = useState<Station>(base?.station ?? 'bar');
  const [batchYield, setBatchYield] = useState(base ? String(base.batchYield) : '');
  const [jug, setJug] = useState(base?.containerWeight ? String(base.containerWeight) : '');
  const [active, setActive] = useState(base?.active ?? true);
  const [lines, setLines] = useState<Line[]>(() =>
    base ? base.components.map((c, i) => ({ key: `${i}`, ingredientId: c.ingredientId, qty: String(c.qty) })) : [{ key: '0', ingredientId: '', qty: '' }],
  );
  const [portion, setPortion] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const byId = useMemo(() => new Map(raw.map((r) => [r.id, r])), [raw]);
  const options = useMemo(
    () => raw.filter((r) => r.active || lines.some((l) => l.ingredientId === r.id)).map((r) => ({ value: r.id, label: r.name, hint: `${r.unit} · ${rpUnit(r.costPerUnit)}/${r.unit}`, group: STATION_LABEL[r.station] })),
    [raw, lines],
  );
  const costs = lines.map((l) => num(l.qty) * (byId.get(l.ingredientId)?.costPerUnit ?? 0));
  const batchCost = costs.reduce((a, b) => a + b, 0);
  const yieldN = num(batchYield);
  const perUnit = yieldN > 0 ? batchCost / yieldN : 0;
  const portionN = portion === '' ? Math.round(yieldN / 10) : num(portion);
  const complete = lines.filter((l) => l.ingredientId && num(l.qty) > 0);
  const valid = name.trim() && unit.trim() && yieldN > 0 && complete.length > 0 && new Set(complete.map((l) => l.ingredientId)).size === complete.length;

  const setLine = (key: string, patch: Partial<Line>) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  const addLine = () => setLines((ls) => [...ls, { key: `${Date.now()}`, ingredientId: '', qty: '' }]);

  const submit = async () => {
    setBusy(true);
    setError('');
    try {
      const body = { name, unit, station, batchYield: yieldN, containerWeight: Math.max(0, num(jug)), active, components: complete.map((l) => ({ ingredientId: l.ingredientId, qty: num(l.qty) })) };
      if (base) await api(`/bases/${base.id}`, { method: 'PUT', body });
      else await api('/bases', { method: 'POST', body });
      toast(`${name} disimpan · ${rpUnit(perUnit)}/${unit}`);
      void refreshBootstrap();
      onSaved();
      onClose();
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!base) return;
    if (base.usedIn.length) return setError(`Masih dipakai di resep ${base.usedIn.length} menu: ${base.usedIn.slice(0, 5).join(', ')}. Keluarkan dari resep dulu, atau nonaktifkan.`);
    const ok = await confirmDialog({ title: `Hapus ${base.name}?`, message: 'Racikan ini hilang dari daftar dan pilihan resep. Bahan mentah penyusunnya tidak berubah.', confirmLabel: 'Hapus racikan', danger: true });
    if (!ok) return;
    setBusy(true);
    try {
      await api(`/ingredients/${base.id}`, { method: 'DELETE' });
      toast(`${base.name} dihapus`);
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
      size="lg"
      onClose={onClose}
      dismissable={!busy}
      title={base ? `Ubah ${base.name}` : 'Racikan baru'}
      footer={
        <>
          {base && <DeleteButton disabled={busy} onClick={() => void remove()} />}
          <Button className="flex-1" size="lg" loading={busy} disabled={!valid} onClick={() => void submit()}>
            Simpan racikan
          </Button>
        </>
      }
    >
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_260px]">
        <div className="flex flex-col gap-4">
          <div className="grid grid-cols-2 gap-3">
            <div className="col-span-2">
              <Field label="Nama racikan">{(id) => <TextInput id={id} value={name} placeholder="mis. Base Kopi Susu" onChange={(e) => setName(e.target.value)} autoFocus={!base} />}</Field>
            </div>
            <Field label="Hasil per batch" hint="Jumlah base jadi dari satu kali buat.">
              {(id) => (
                <div className="flex items-center gap-2">
                  <TextInput id={id} inputMode="decimal" className="tabular" placeholder="1610" value={batchYield} onChange={(e) => setBatchYield(e.target.value)} />
                  <TextInput aria-label="Satuan racikan" className="w-20! shrink-0 text-center" value={unit} onChange={(e) => setUnit(e.target.value)} />
                </div>
              )}
            </Field>
            <Field label="Stasiun">
              {(id) => <SearchSelect id={id} label="Stasiun" value={station} onChange={(v) => setStation(v as Station)} options={(['bar', 'kitchen', 'umum'] as Station[]).map((st) => ({ value: st, label: STATION_LABEL[st] }))} />}
            </Field>
            <div className="col-span-2">
              <Field label="Berat jug/wadah kosong (gr)" hint={`Untuk opname: barista menimbang sisa base bersama jug-nya, sistem memotong berat ini (1 gr dianggap 1 ${unit || 'ml'}). Kosongkan bila barista membaca takaran ml di jug.`}>
                {(id) => (
                  <div className="flex items-center gap-2">
                    <Scale className="size-5 shrink-0 text-fg-subtle" />
                    <TextInput id={id} inputMode="decimal" className="tabular" placeholder="Belum diisi (timbang 1 jug kosong)" value={jug} onChange={(e) => setJug(e.target.value)} />
                  </div>
                )}
              </Field>
            </div>
          </div>

          <section>
            <div className="mb-2 flex items-center justify-between">
              <p className="font-semibold">Bahan per batch</p>
              <span className="text-xs text-fg-muted">dalam satuan bahan masing-masing</span>
            </div>
            <ul className="flex flex-col gap-2">
              {lines.map((l, i) => {
                const ing = byId.get(l.ingredientId);
                return (
                  <li key={l.key} className="flex flex-col gap-2 rounded-2xl border border-line p-2.5">
                    <div className="flex items-center gap-2">
                      <span className="size-2.5 shrink-0 rounded-full" style={{ background: SHARE_COLORS[i % SHARE_COLORS.length] }} />
                      <SearchSelect label={`Bahan ${i + 1}`} placeholder="Pilih bahan mentah..." className="min-w-0 flex-1" value={l.ingredientId} onChange={(v) => setLine(l.key, { ingredientId: v })} options={options} />
                      <button aria-label={`Hapus bahan ${i + 1}`} disabled={lines.length === 1} onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))} className="press grid size-10 shrink-0 place-items-center rounded-xl text-fg-subtle hover:bg-danger/10 hover:text-danger disabled:opacity-30">
                        <Trash2 className="size-4" />
                      </button>
                    </div>
                    <div className="flex items-center gap-2 pl-[18px]">
                      <TextInput aria-label={`Jumlah bahan ${i + 1}`} inputMode="decimal" className="w-28! text-right tabular" placeholder="0" value={l.qty} onChange={(e) => setLine(l.key, { qty: e.target.value })} />
                      <span className="text-sm text-fg-muted">{ing?.unit ?? ''}</span>
                      <span className="ml-auto text-right text-sm tabular">
                        {ing && costs[i] ? (
                          <>
                            <span className="text-xs text-fg-muted">{rpUnit(ing.costPerUnit)}/{ing.unit} · </span>
                            <b>{formatRupiah(Math.round(costs[i]))}</b>
                          </>
                        ) : ing && !ing.costPerUnit ? (
                          <span className="text-xs font-semibold text-[#8a5a00]">harga bahan belum diisi</span>
                        ) : (
                          <span className="text-fg-subtle">-</span>
                        )}
                      </span>
                    </div>
                  </li>
                );
              })}
            </ul>
            <Button size="sm" variant="outline" className="mt-2" icon={<Plus className="size-4" />} onClick={addLine}>
              Tambah bahan
            </Button>
          </section>

          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" className="size-4 accent-[var(--primary)]" checked={active} onChange={(e) => setActive(e.target.checked)} />
            Aktif (bisa dipilih di resep)
          </label>
          <ErrorNote>{error}</ErrorNote>
        </div>

        {/* Ringkasan HPP langsung, mengikuti isian di kiri. */}
        <aside className="order-first flex flex-col gap-3 self-start rounded-3xl bg-[var(--ink)] p-4 text-white lg:sticky lg:top-0 lg:order-none">
          <p className="text-xs font-semibold tracking-wide text-white/55 uppercase">HPP racikan</p>
          <div>
            <p className="text-3xl font-extrabold tracking-tight tabular">{rpUnit(perUnit)}</p>
            <p className="text-sm text-white/60">per {unit || 'satuan'}</p>
          </div>
          <div className="h-px bg-white/10" />
          <p className="flex justify-between text-sm">
            <span className="text-white/60">Biaya per batch</span>
            <span className="font-semibold tabular">{formatRupiah(Math.round(batchCost))}</span>
          </p>
          <p className="flex justify-between text-sm">
            <span className="text-white/60">Hasil per batch</span>
            <span className="font-semibold tabular">
              {yieldN ? formatNumber(yieldN) : '-'} {unit}
            </span>
          </p>
          <div className="rounded-2xl bg-white/8 p-3">
            <p className="mb-1.5 text-xs font-semibold text-white/60">Hitung takaran</p>
            <div className="flex items-center gap-2">
              <input
                aria-label="Takaran"
                inputMode="decimal"
                value={portion === '' ? (portionN ? String(portionN) : '') : portion}
                onChange={(e) => setPortion(e.target.value)}
                className="h-10 w-20 rounded-xl bg-white/10 px-2 text-right font-bold text-white tabular outline-none focus:ring-2 focus:ring-[var(--lime)]"
              />
              <span className="text-sm text-white/60">{unit}</span>
              <span className="ml-auto text-lg font-extrabold text-[var(--lime)] tabular">{formatRupiah(Math.round(perUnit * portionN))}</span>
            </div>
            <p className="mt-1.5 text-[11px] text-white/45">mis. 160 ml untuk satu gelas kopi susu</p>
          </div>
        </aside>
      </div>
    </Modal>
  );
}
