import {
  ArrowLeft,
  Check,
  CheckCircle2,
  ClipboardCheck,
  Clock3,
  FlaskConical,
  History,
  LogOut,
  PackageMinus,
  PackagePlus,
  RotateCcw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  StickyNote,
  TriangleAlert,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router';
import { businessDate, can, defaultStation, storeDate, formatNumber, formatRupiah, formatTime, OPNAME_CHECK_LABEL, ROLE_LABEL, STATION_LABEL, type OpnameCheckStatus, type StockLevel, type Station, baseEquivalents, countFromBreakdown, usesPackaging, type CountResult } from '@mourden/shared';
import { confirmDialog, toast } from '../../components/feedback';
import { Badge, Button, Empty, ErrorNote, Field, Modal, MoneyInput, Skeleton, TextInput, cx, inputClass } from '../../components/ui';
import { api, errorMessage } from '../../lib/api';
import { uuid } from '../../lib/id';
import { logout } from '../../lib/session';
import { BrandLogo } from '../../components/BrandLogo';
import { useApp } from '../../lib/state';
import { TabletSidebar } from '../../components/TabletSidebar';
import { useMyAttendance } from '../../lib/my-attendance';
import { currentWeekStart, useWeek } from '../../lib/schedule';
import { TodayShiftCard } from '../../components/WeekSchedule';
import { PushCard } from '../../components/PushCard';

/** Bahan racikan yang sisanya wajib diisi saat opname stasiun ini. */
interface SheetBase {
  id: string;
  name: string;
  unit: string;
  batchYield: number;
  /** Berat jug kosong (gr). 0 = barista mengisi isi bersih langsung. */
  containerWeight: number;
  components: { ingredientId: string; name: string; unit: string; qty: number }[];
}

interface Sheet {
  station: Station;
  businessDate: string;
  items: StockLevel[];
  bases?: SheetBase[];
  doneToday: { id: string; userName: string; createdAt: string } | null;
  /** Owner: hitungan karyawan yang ditahan menunggu persetujuan (semua stasiun). */
  pending?: { id: string; station: Station; userName: string; createdAt: string; count: number }[];
}

/** applied = sudah jadi stok; pending = ditahan menunggu owner; rejected = ditolak owner; superseded = sudah dihitung lagi. */
type ItemState = 'applied' | 'pending' | 'rejected' | 'superseded';

interface OpnameResult {
  opname: { id: string; userName: string; createdAt: string; note?: string; businessDate?: string };
  items: {
    ingredientId: string;
    name: string;
    unit: string;
    systemQty: number;
    countedQty: number;
    diff: number;
    diffValue: number;
    /** Penilaian server: selisih dibandingkan pemakaian sejak hitungan sebelumnya. */
    status: OpnameCheckStatus;
    usageQty: number;
    allowedQty: number;
    tolerancePct: number;
    excessValue: number;
    /** Hitungan sebelumnya bahan ini (pembanding): siapa & kapan. */
    prevAt?: string | null;
    prevBy?: string | null;
    prevId?: string | null;
    /** physical = hitungan fisik bahan itu sendiri; inBase = isi bahan ini di dalam sisa base. */
    detail?: { physical?: number; inBase?: number } | null;
    state?: ItemState;
    resolvedBy?: string;
    resolvedAt?: string | null;
  }[];
  bases?: { baseId: string; name: string; unit: string; countedQty: number; detail: { gross?: number; tare?: number } | null }[];
}

type Mode = 'opname' | 'purchase' | 'waste';

const STATIONS: Station[] = ['bar', 'kitchen', 'umum'];
const STATION_HUE: Record<Station, string> = { bar: '#2f5bea', kitchen: '#ff7a1a', umum: '#0e9f8f' };

function initials(name: string) {
  const w = name.split(/\s+/).filter(Boolean);
  return ((w[0]?.[0] ?? '') + (w[1]?.[0] ?? w[0]?.[1] ?? '')).toUpperCase();
}

function greeting() {
  const h = new Date().getHours();
  return h < 11 ? 'Selamat pagi' : h < 15 ? 'Selamat siang' : h < 19 ? 'Selamat sore' : 'Selamat malam';
}

export function StockPage() {
  const user = useApp((s) => s.user)!;
  const appMode = useApp((s) => s.mode);
  const navigate = useNavigate();
  const [mode, setMode] = useState<Mode>('opname');
  const canSell = appMode === 'tablet' && can(user.role, 'pos.sell');

  return (
    <div className="flex h-full">
      {appMode === 'tablet' && <TabletSidebar />}
      <div className="flex min-w-0 flex-1 flex-col overflow-y-auto">
        <header className="bg-grad-header sticky top-0 z-20 text-white">
          <div className="bg-grid pointer-events-none absolute inset-0 opacity-50" />
          <div className="relative mx-auto flex h-14 w-full max-w-3xl items-center gap-2 px-3">
            {(canSell || can(user.role, 'admin')) && (
              <Link to={canSell ? '/kasir' : '/admin'} className="press grid size-11 place-items-center rounded-xl hover:bg-white/12" aria-label="Kembali">
                <ArrowLeft className="size-5" />
              </Link>
            )}
            {appMode !== 'tablet' && <BrandLogo className="h-10 w-12" />}
            <div className="min-w-0 flex-1 leading-tight">
              <p className="text-[17px] font-extrabold tracking-tight">Stok</p>
              <p className="truncate text-xs text-white/75">
                {user.name} · {ROLE_LABEL[user.role]}
              </p>
            </div>
            <AttendanceChip />
            <button
              aria-label="Keluar"
              className="press grid size-11 place-items-center rounded-xl bg-white/12 hover:bg-white/20"
              onClick={() => {
                logout();
                navigate('/login', { replace: true });
              }}
            >
              <LogOut className="size-5" />
            </button>
          </div>
        </header>

        <div className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-4 p-4">
          <StaffToday />
          <div className="grid grid-cols-3 gap-2">
            <ModeTile active={mode === 'opname'} onClick={() => setMode('opname')} icon={<ClipboardCheck className="size-6" />} label="Stock opname" hint="Hitung stok" />
            <ModeTile active={mode === 'purchase'} onClick={() => setMode('purchase')} icon={<PackagePlus className="size-6" />} label="Barang masuk" hint="Belanja / kiriman" />
            <ModeTile active={mode === 'waste'} onClick={() => setMode('waste')} icon={<PackageMinus className="size-6" />} label="Terbuang" hint="Rusak / basi" tone="danger" />
          </div>
          {mode === 'opname' ? <Opname /> : <RecordMovement key={mode} type={mode} />}
        </div>
      </div>
    </div>
  );
}

/** Karyawan di HP: jadwal shift hari ini langsung terlihat saat aplikasi dibuka. */
function StaffToday() {
  const applies = useApp((s) => s.mode === 'online' && !s.preview && !!s.user && s.user.role !== 'owner');
  const week = useWeek(applies ? currentWeekStart() : '');
  if (!applies || !week.data) return null;
  return <TodayShiftCard data={week.data} to="/jadwal" />;
}

/** Status absen hari ini untuk karyawan di HP; ketuk untuk membuka layar absen dan riwayatnya. */
function AttendanceChip() {
  const applies = useApp((s) => s.mode === 'online' && !s.preview && !!s.user && s.user.role !== 'owner');
  const { data } = useMyAttendance(applies);
  if (!applies || !data?.enabled) return null;
  const done = data.today;
  return (
    <Link to="/absen" className="press flex h-10 items-center gap-1.5 rounded-full bg-white/12 px-3 text-xs font-semibold hover:bg-white/20">
      <span className={cx('size-2 rounded-full', done ? (done.lateMinutes ? 'bg-warning' : 'bg-[var(--lime)]') : 'bg-white/40')} />
      {done ? `Absen ${formatTime(done.clockedAt, data.timezone)}` : 'Belum absen'}
    </Link>
  );
}

function ModeTile({ active, onClick, icon, label, hint, tone }: { active: boolean; onClick: () => void; icon: ReactNode; label: string; hint: string; tone?: 'danger' }) {
  return (
    <button
      onClick={onClick}
      className={cx(
        'press flex flex-col items-center gap-1 rounded-2xl border-2 px-2 py-3 text-center',
        active
          ? tone === 'danger'
            ? 'border-danger bg-danger/8 text-danger'
            : 'border-primary bg-primary/8 text-primary shadow-[0_10px_24px_-16px_var(--primary)]'
          : 'border-line bg-surface text-fg-muted hover:border-line-strong',
      )}
    >
      {icon}
      <span className="text-sm leading-tight font-bold">{label}</span>
      <span className="text-[11px] leading-tight opacity-75">{hint}</span>
    </button>
  );
}

// ---------------------------------------------------------------- Opname

function useStoreTz() {
  return useApp((s) => s.data?.settings.store.timezone) ?? 'Asia/Jakarta';
}

function Opname() {
  const user = useApp((s) => s.user)!;
  const tz = useStoreTz();
  const isOwner = can(user.role, 'admin');
  // Dibuka dari notifikasi: /stok?station=bar&cek=1 -> stasiun itu, lalu gulir ke bagian persetujuan.
  const [params, setParams] = useSearchParams();
  const location = useLocation();
  const urlStation = STATIONS.find((x) => x === params.get('station'));
  const wantCheck = isOwner && params.get('cek') === '1';
  const [station, setStation] = useState<Station>(urlStation ?? defaultStation(user.role));
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [error, setError] = useState('');
  const [counts, setCounts] = useState<Record<string, string>>({});
  // Bahan dengan kemasan: jumlah segel + berat timbangan (dengan wadah) + jumlah wadah.
  const [parts, setParts] = useState<Record<string, Part>>({});
  // Sisa base racikan: berat timbangan bersama jug (atau isi bersih bila berat jug belum diatur) + jumlah jug.
  const [baseParts, setBaseParts] = useState<Record<string, Part>>({});
  const [note, setNote] = useState('');
  const [showNote, setShowNote] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<OpnameResult | null>(null);
  const [reload, setReload] = useState(0);
  // Opname hari ini sudah ada: tampilkan hasilnya dulu; formulir baru muncul bila memilih "Hitung ulang".
  const [redo, setRedo] = useState(false);
  const [done, setDone] = useState<OpnameResult | null>(null);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<'semua' | 'belum' | 'sudah'>('semua');
  const draftKey = sheet ? `mourden.opname.${station}.${sheet.businessDate}` : null;

  // Notifikasi ditekan saat halaman ini sudah terbuka: pindah stasiun dan muat ulang daftar yang ditahan.
  const firstVisit = useRef(true);
  useEffect(() => {
    if (firstVisit.current) {
      firstVisit.current = false;
      return;
    }
    if (!wantCheck) return;
    if (urlStation) setStation(urlStation);
    setReload((n) => n + 1);
  }, [location.key]);
  const clearCheck = () => {
    const next = new URLSearchParams(params);
    next.delete('cek');
    next.delete('station');
    setParams(next, { replace: true });
  };

  useEffect(() => {
    setSheet(null);
    setResult(null);
    setDone(null);
    setRedo(false);
    setError('');
    api<Sheet>(`/opname/sheet?station=${station}`)
      .then((s) => {
        setSheet(s);
        let draftCounts: Record<string, string> = {};
        let draftParts: Record<string, Part> = {};
        let draftBases: Record<string, Part> = {};
        try {
          // Draf lama hanya berisi angka per bahan; draf baru { counts, parts, bases }.
          const draft = JSON.parse(localStorage.getItem(`mourden.opname.${station}.${s.businessDate}`) ?? '{}');
          const isNew = draft && typeof draft === 'object' && 'counts' in draft;
          draftCounts = (isNew ? draft.counts : draft) ?? {};
          draftParts = (isNew ? draft.parts : {}) ?? {};
          draftBases = (isNew ? draft.bases : {}) ?? {};
        } catch {
          /* draf rusak: mulai kosong */
        }
        setCounts(draftCounts);
        setParts(draftParts);
        setBaseParts(draftBases);
        // Owner masih punya draf hitung ulang yang belum disimpan: langsung buka formulirnya.
        // Karyawan tidak bisa menghitung ulang stasiun yang sudah dihitung hari ini (ditolak server).
        const hasDraft = Object.values(draftCounts).some((v) => v !== '') || Object.keys(draftParts).length > 0 || Object.keys(draftBases).length > 0;
        setRedo(hasDraft && isOwner);
        if (s.doneToday) {
          api<OpnameResult>(`/opname/${s.doneToday.id}`)
            .then(setDone)
            .catch((e) => setError(errorMessage(e)));
        }
      })
      .catch((e) => setError(errorMessage(e)));
  }, [station, reload]);

  const saveDraft = (nextCounts: Record<string, string>, nextParts: Record<string, Part>, nextBases: Record<string, Part> = baseParts) => {
    if (!draftKey) return;
    try {
      localStorage.setItem(draftKey, JSON.stringify({ counts: nextCounts, parts: nextParts, bases: nextBases }));
    } catch {
      /* abaikan */
    }
  };
  const clean = (v: string) => v.replace(',', '.').replace(/[^\d.]/g, '');
  const setCount = (id: string, v: string) => {
    const next = { ...counts, [id]: clean(v) };
    setCounts(next);
    saveDraft(next, parts);
  };
  const setPart = (id: string, key: keyof Part, v: string) => {
    const next = { ...parts, [id]: { ...EMPTY_PART, ...parts[id], [key]: clean(v) } };
    setParts(next);
    saveDraft(counts, next);
  };
  const setBasePart = (id: string, key: keyof Part, v: string) => {
    const next = { ...baseParts, [id]: { ...EMPTY_PART, ...baseParts[id], [key]: clean(v) } };
    setBaseParts(next);
    saveDraft(counts, parts, next);
  };

  const packed = (i: StockLevel) => usesPackaging(packagingOf(i));
  const breakdownOf = (i: StockLevel) => {
    const p = parts[i.id] ?? EMPTY_PART;
    const gross = parseFloat(p.gross) || 0;
    return { sealed: parseFloat(p.sealed) || 0, gross, containers: gross > 0 ? Math.max(1, Math.round(parseFloat(p.containers) || 1)) : 0 };
  };
  const isFilled = (id: string) => {
    const item = sheet?.items.find((x) => x.id === id);
    if (item && packed(item)) return !!parts[id] && (parts[id].sealed !== '' || parts[id].gross !== '');
    return counts[id] !== undefined && counts[id] !== '';
  };
  const items = sheet?.items ?? [];
  const bases = sheet?.bases ?? [];
  const baseFilled = (id: string) => (baseParts[id]?.gross ?? '') !== '';
  const filled = items.filter((i) => isFilled(i.id));
  // Bahan wajib dan sisa base harus diisi sebelum opname bisa disimpan; bahan opsional boleh dilewati.
  const required = items.filter((i) => i.opnameRequired);
  const requiredLeft = required.filter((i) => !isFilled(i.id));
  const basesLeft = bases.filter((b) => !baseFilled(b.id));
  const mustTotal = required.length + bases.length;
  const mustLeft = requiredLeft.length + basesLeft.length;
  const progress = mustTotal ? (mustTotal - mustLeft) / mustTotal : items.length ? filled.length / items.length : 0;
  const matchesQuery = (name: string) => !query.trim() || name.toLowerCase().includes(query.trim().toLowerCase());
  const visible = items.filter((i) => {
    if (!matchesQuery(i.name)) return false;
    if (filter === 'belum') return !isFilled(i.id);
    if (filter === 'sudah') return isFilled(i.id);
    return true;
  });
  const visibleBases = bases.filter((b) => matchesQuery(`Sisa ${b.name}`) && (filter === 'semua' || (filter === 'sudah') === baseFilled(b.id)));

  const submit = async () => {
    if (!sheet) return;
    const invalid = filled.find((i) => packed(i) && countFromBreakdown(breakdownOf(i), packagingOf(i)).error);
    if (invalid) {
      setError(`${invalid.name}: ${countFromBreakdown(breakdownOf(invalid), packagingOf(invalid)).error}`);
      return;
    }
    const badBase = bases.find((b) => baseFilled(b.id) && baseResult(b, baseParts[b.id]).error);
    if (badBase) {
      setError(`Sisa ${badBase.name}: ${baseResult(badBase, baseParts[badBase.id]).error}`);
      return;
    }
    if (mustLeft) {
      setError(`Wajib diisi: ${[...requiredLeft.map((i) => i.name), ...basesLeft.map((b) => `Sisa ${b.name}`)].join(', ')}`);
      return;
    }
    const missing = sheet.items.length - filled.length;
    const ok = await confirmDialog({
      title: 'Simpan hasil opname?',
      message: missing
        ? `Semua bahan wajib sudah dihitung. ${missing} bahan opsional dilewati dan stoknya tidak diubah. Stok sistem bahan yang dihitung akan disesuaikan.`
        : 'Semua bahan sudah dihitung. Stok sistem akan disesuaikan dengan hitungan Anda.',
      confirmLabel: 'Simpan',
    });
    if (!ok) return;
    setBusy(true);
    setError('');
    try {
      const res = await api<OpnameResult>(`/opname/${uuid()}`, {
        method: 'PUT',
        body: {
          station,
          note,
          items: filled.map((i) =>
            packed(i)
              ? { ingredientId: i.id, countedQty: countFromBreakdown(breakdownOf(i), packagingOf(i)).qty, breakdown: breakdownOf(i) }
              : { ingredientId: i.id, countedQty: parseFloat(counts[i.id]) },
          ),
          bases: bases.map((b) => {
            const p = baseParts[b.id] ?? EMPTY_PART;
            return b.containerWeight > 0
              ? { baseId: b.id, countedQty: baseResult(b, p).qty, breakdown: baseBreakdown(p) }
              : { baseId: b.id, countedQty: parseFloat(p.gross) || 0 };
          }),
        },
      });
      if (draftKey) localStorage.removeItem(draftKey);
      setResult(res);
      setCounts({});
      setParts({});
      setBaseParts({});
      setNote('');
      toast('Opname tersimpan');
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  if (result) return <OpnameResultView result={result} station={station} isOwner={isOwner} onDone={() => setReload((n) => n + 1)} />;

  const showDone = !!sheet?.doneToday && !redo;
  const verdict = done ? opnameVerdict(done) : null;

  return (
    <div className="flex flex-col gap-3">
      {/* Kartu tugas */}
      <section className="bg-grad-header relative overflow-hidden rounded-3xl p-4 text-white shadow-card">
        <div className="bg-grid pointer-events-none absolute inset-0 opacity-40" />
        <div className="relative">
          <p className="text-sm text-white/80">
            {greeting()}, {user.name}
          </p>
          <p className="mt-0.5 text-lg font-extrabold tracking-tight">Opname {STATION_LABEL[station]} hari ini</p>
          {sheet?.doneToday ? (
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <p className="inline-flex items-center gap-1.5 rounded-full bg-white/18 px-3 py-1 text-sm font-semibold">
                <CheckCircle2 className="size-4" /> Sudah dilakukan {sheet.doneToday.userName} pukul{' '}
                {formatTime(sheet.doneToday.createdAt, tz)}
              </p>
              {redo && (
                <button onClick={() => setRedo(false)} className="press inline-flex h-8 items-center gap-1 rounded-full bg-white px-3 text-sm font-bold text-slate-900">
                  <History className="size-4" /> Lihat hasil
                </button>
              )}
            </div>
          ) : (
            <p className="mt-2 inline-flex items-center gap-1.5 rounded-full bg-white/18 px-3 py-1 text-sm font-semibold">
              <Clock3 className="size-4" /> Belum dikerjakan
            </p>
          )}
          {showDone ? (
            <HeroVerdict verdict={verdict} isOwner={isOwner} />
          ) : (
          <>
          <div className="mt-3 flex items-center gap-3">
            <div className="h-2.5 flex-1 overflow-hidden rounded-full bg-white/20">
              <div className="h-full rounded-full bg-white transition-all duration-500" style={{ width: `${progress * 100}%` }} />
            </div>
            <span className="text-sm font-bold tabular">
              {mustTotal ? `Wajib ${mustTotal - mustLeft}/${mustTotal}` : `${filled.length}/${items.length}`}
            </span>
          </div>
          <p className="mt-2 text-xs text-white/75">
            {required.length
              ? `${required.length} bahan wajib dihitung${bases.length ? ' + sisa base' : ''}; ${items.length - required.length} lainnya opsional. Draf tersimpan otomatis.`
              : 'Hitung fisik setiap bahan lalu isi jumlahnya. Draf tersimpan otomatis.'}{' '}
            {!isOwner && 'Stok sistem disembunyikan supaya hitungan jujur.'}
          </p>
          </>
          )}
        </div>
      </section>

      {isOwner && sheet && (!!sheet.pending?.length || wantCheck) && (
        <ApprovalPanel pending={sheet.pending ?? []} focus={wantCheck} onFocused={clearCheck} onChanged={() => setReload((n) => n + 1)} />
      )}
      {isOwner && <PushCard compact />}

      {/* Pilih stasiun */}
      <div className="no-scrollbar flex gap-2 overflow-x-auto">
        {STATIONS.map((s) => (
          <button
            key={s}
            onClick={() => setStation(s)}
            className={cx(
              'press flex h-11 shrink-0 items-center gap-2 rounded-xl border px-4 text-sm font-semibold',
              station === s ? 'bg-grad-accent border-transparent text-white' : 'border-line-strong bg-surface text-fg-muted',
            )}
          >
            <span className="size-2.5 rounded-full" style={{ background: station === s ? 'white' : STATION_HUE[s] }} />
            {STATION_LABEL[s]}
          </button>
        ))}
      </div>

      {isOwner && sheet && <SetupReminder items={sheet.items} bases={bases} />}

      {showDone ? (
        <TodayOpnameView done={done} verdict={verdict} isOwner={isOwner} error={error} onRedo={() => setRedo(true)} onChanged={() => setReload((n) => n + 1)} />
      ) : (
      <>
      {/* Cari + filter */}
      <div className="flex gap-2">
        <label className="flex h-12 min-w-0 flex-1 items-center rounded-2xl border border-line bg-surface focus-within:border-primary focus-within:ring-4 focus-within:ring-primary/12">
          <Search className="ml-3 size-5 shrink-0 text-fg-subtle" />
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Cari bahan…" aria-label="Cari bahan" className="h-full min-w-0 flex-1 bg-transparent px-2.5 outline-none placeholder:text-fg-subtle" />
          {query && (
            <button aria-label="Hapus pencarian" onClick={() => setQuery('')} className="mr-1 grid size-10 place-items-center text-fg-muted">
              <X className="size-4" />
            </button>
          )}
        </label>
        <div className="flex shrink-0 rounded-2xl border border-line bg-surface-2 p-1">
          {(
            [
              ['semua', 'Semua'],
              ['belum', 'Belum'],
              ['sudah', 'Sudah'],
            ] as const
          ).map(([v, l]) => (
            <button key={v} onClick={() => setFilter(v)} className={cx('press h-10 rounded-xl px-3 text-sm font-semibold', filter === v ? 'bg-surface text-fg shadow-card ring-1 ring-primary/30' : 'text-fg-muted')}>
              {l}
            </button>
          ))}
        </div>
      </div>

      <ErrorNote>{error}</ErrorNote>
      {!sheet && !error && (
        <div className="flex flex-col gap-2">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-[72px]" />
          ))}
        </div>
      )}
      {sheet && !items.length && <Empty icon={<ClipboardCheck className="size-8" />} title={`Belum ada bahan di stasiun ${STATION_LABEL[station]}`}>Owner menambahkan bahan di Admin → Inventori.</Empty>}
      {sheet && items.length > 0 && !visible.length && !visibleBases.length && <Empty icon={<Search className="size-8" />} title="Tidak ada bahan yang cocok" />}

      {visibleBases.length > 0 && (
        <section className="flex flex-col gap-2">
          <p className="flex items-center gap-2 px-1 pt-1 text-xs font-bold tracking-wide text-fg-muted uppercase">
            <span className="size-2 rounded-full bg-danger" /> Sisa base racikan · wajib, isi 0 bila habis
          </p>
          <ul className="flex flex-col gap-2">
            {visibleBases.map((b) => (
              <BaseLeftover key={b.id} base={b} part={baseParts[b.id] ?? EMPTY_PART} done={baseFilled(b.id)} isOwner={isOwner} onChange={(k, v) => setBasePart(b.id, k, v)} />
            ))}
          </ul>
        </section>
      )}

      {(
        [
          ['wajib', visible.filter((i) => i.opnameRequired)],
          ['opsional', visible.filter((i) => !i.opnameRequired)],
        ] as const
      ).map(([group, list]) =>
        list.length === 0 ? null : (
          <section key={group} className="flex flex-col gap-2">
            {mustTotal > 0 && (
              <p className="flex items-center gap-2 px-1 pt-1 text-xs font-bold tracking-wide text-fg-muted uppercase">
                {group === 'wajib' ? (
                  <>
                    <span className="size-2 rounded-full bg-danger" /> Wajib dihitung · {list.filter((i) => isFilled(i.id)).length}/{list.length}
                  </>
                ) : (
                  <>
                    <span className="size-2 rounded-full bg-line-strong" /> Opsional · boleh dilewati
                  </>
                )}
              </p>
            )}
            <ul className="flex flex-col gap-2">
              {list.map((i, idx) => {
          const done = isFilled(i.id);
          if (packed(i)) return <PackedItem key={i.id} item={i} part={parts[i.id] ?? EMPTY_PART} result={countFromBreakdown(breakdownOf(i), packagingOf(i))} done={done} isOwner={isOwner} onChange={(k, v) => setPart(i.id, k, v)} />;
          return (
            <li
              key={i.id}
              style={{ animationDelay: `${Math.min(idx, 10) * 25}ms` }}
              className={cx('animate-rise flex items-center gap-3 rounded-2xl border-2 bg-surface p-3 transition-colors', done ? 'border-success/50 bg-success/5' : 'border-transparent shadow-card')}
            >
              <span
                className="grid size-11 shrink-0 place-items-center rounded-xl text-sm font-extrabold text-white"
                style={{ background: done ? 'var(--success)' : STATION_HUE[i.station] }}
              >
                {done ? <Check className="size-5" strokeWidth={3} /> : initials(i.name)}
              </span>
              <div className="min-w-0 flex-1">
                <p className="leading-tight font-semibold">
                  {i.name}
                  {i.opnameRequired && !done && <span className="ml-1.5 rounded-full bg-danger/12 px-1.5 py-px align-[2px] text-[10px] font-bold text-danger">WAJIB</span>}
                </p>
                <p className="mt-0.5 text-xs text-fg-muted">
                  Satuan {i.unit}
                  {isOwner && <> · sistem {formatNumber(i.stock)}</>}
                </p>
              </div>
              <label className={cx('flex h-12 w-32 shrink-0 items-center rounded-xl border bg-surface-2 focus-within:border-primary focus-within:ring-4 focus-within:ring-primary/15', done ? 'border-success/50' : 'border-line')}>
                <input
                  inputMode="decimal"
                  value={counts[i.id] ?? ''}
                  onChange={(e) => setCount(i.id, e.target.value)}
                  placeholder="0"
                  aria-label={`Jumlah ${i.name}`}
                  className="h-full min-w-0 flex-1 bg-transparent pl-3 text-right text-lg font-bold outline-none tabular placeholder:font-normal placeholder:text-fg-subtle"
                />
                <span className="px-2.5 text-sm font-semibold text-fg-subtle">{i.unit}</span>
              </label>
            </li>
          );
        })}
            </ul>
          </section>
        ),
      )}

      {sheet && items.length > 0 && (
        <div className="sticky bottom-0 z-10 -mx-4 -mb-4 border-t border-line bg-surface/95 px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] backdrop-blur">
          <div className="flex w-full flex-col gap-2">
            {showNote && (
              <TextInput value={note} onChange={(e) => setNote(e.target.value.slice(0, 300))} placeholder="Catatan opname (opsional), mis. susu 2 karton belum dibuka" autoFocus />
            )}
            <div className="flex items-center gap-2">
              <button
                onClick={() => setShowNote((v) => !v)}
                aria-label="Tambah catatan"
                className={cx('press grid size-12 shrink-0 place-items-center rounded-xl border', note ? 'border-primary text-primary' : 'border-line text-fg-muted')}
              >
                <StickyNote className="size-5" />
              </button>
              <Button size="lg" variant="success" className="flex-1" icon={<ClipboardCheck className="size-5" />} loading={busy} disabled={!filled.length || mustLeft > 0} onClick={submit}>
                {mustLeft ? `${mustLeft} isian wajib belum diisi` : `Simpan opname · ${filled.length}/${items.length}`}
              </Button>
            </div>
          </div>
        </div>
      )}
      </>
      )}
    </div>
  );
}

/**
 * Pengingat untuk owner: bahan wajib yang belum diatur kemasannya dan base yang belum diisi berat jug-nya. Tanpa itu
 * barista harus mengalikan/memotong berat wadah sendiri. Hilang sendiri setelah diatur; bisa disembunyikan.
 */
function SetupReminder({ items, bases }: { items: StockLevel[]; bases: SheetBase[] }) {
  const todo = [
    ...items.filter((i) => i.opnameRequired && !usesPackaging(packagingOf(i))).map((i) => ({ id: i.id, name: i.name, what: 'isi per kemasan & berat kemasan kosong', to: `/admin/stok?edit=${i.id}` })),
    ...bases.filter((b) => !b.containerWeight).map((b) => ({ id: b.id, name: b.name, what: 'berat jug kosong', to: `/admin/stok?tab=racikan&edit=${b.id}` })),
  ];
  const key = 'mourden.setupReminder.hidden';
  const sig = todo.map((t) => t.id).sort().join(',');
  const [hidden, setHidden] = useState(() => {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  });
  if (!todo.length || hidden === sig) return null;
  return (
    <section className="animate-rise rounded-2xl border border-warning/40 bg-warning/8 p-3.5">
      <p className="flex items-center gap-2 text-sm font-bold">
        <TriangleAlert className="size-4 shrink-0 text-warning" /> Pengingat owner: biar opname cepat tanpa hitung manual
      </p>
      <ul className="mt-2 flex flex-col gap-1.5">
        {todo.map((t) => (
          <li key={t.id} className="flex items-center gap-2 text-sm">
            <span className="min-w-0 flex-1">
              <b>{t.name}</b> <span className="text-fg-muted">· {t.what}</span>
            </span>
            <Link to={t.to} className="press shrink-0 rounded-lg bg-surface px-3 py-1.5 text-xs font-bold text-primary shadow-card">
              Atur
            </Link>
          </li>
        ))}
      </ul>
      <button
        onClick={() => {
          setHidden(sig);
          try {
            localStorage.setItem(key, sig);
          } catch {
            /* abaikan */
          }
        }}
        className="mt-2 text-xs font-semibold text-fg-muted underline decoration-dotted underline-offset-4 hover:text-fg"
      >
        Sembunyikan pengingat ini
      </button>
    </section>
  );
}

// ---------------------------------------------------------------- Hasil opname hari ini

interface Verdict {
  /** aman: tidak ada kurang/lebih di atas batas; lebih: hanya ada yang lebih; kurang: ada yang kurang. */
  level: 'aman' | 'lebih' | 'kurang';
  safe: boolean;
  counted: number;
  match: number;
  fine: number;
  flagged: OpnameResult['items'];
  more: number;
  baseline: number;
  diffCount: number;
  /** Karyawan: semua bahan yang hitungannya berbeda dari sistem (termasuk yang ditahan/ditolak). */
  staffDiffs: number;
  /** Rupiah bagian kurang yang melewati batas wajar. */
  excessValue: number;
  /** Total nilai selisih (minus = kurang). */
  diffValue: number;
}

/** Hitungan yang ditolak owner atau sudah diganti hitungan lain tidak pernah masuk stok. */
const inactive = (i: { state?: ItemState }) => i.state === 'rejected' || i.state === 'superseded';

function opnameVerdict(r: OpnameResult): Verdict {
  const live = r.items.filter((i) => !inactive(i));
  const by = (s: OpnameCheckStatus) => live.filter((i) => i.status === s);
  const flagged = by('hilang');
  const more = by('lebih').length;
  return {
    level: flagged.length ? 'kurang' : more ? 'lebih' : 'aman',
    safe: flagged.length === 0 && more === 0,
    counted: r.items.length,
    match: by('cocok').length,
    fine: by('wajar').length,
    flagged,
    more,
    baseline: by('patokan').length,
    diffCount: live.filter((i) => i.diff !== 0).length,
    staffDiffs: r.items.filter((i) => i.diff !== 0).length,
    excessValue: flagged.reduce((n, i) => n + i.excessValue, 0),
    diffValue: live.reduce((n, i) => n + i.diffValue, 0),
  };
}

/** Pengganti progress bar di kartu atas setelah opname hari ini selesai. */
function HeroVerdict({ verdict, isOwner }: { verdict: Verdict | null; isOwner: boolean }) {
  if (!verdict) return <div className="mt-3 h-[60px] animate-pulse rounded-2xl bg-white/10" />;
  // Karyawan hanya melihat ringkasan; penilaian aman/perlu dicek (dan batasnya) untuk owner.
  if (!isOwner)
    return (
      <p className="mt-3 rounded-2xl bg-white/10 px-3.5 py-3 text-sm text-white/85">
        {verdict.counted} bahan dihitung · {verdict.counted - verdict.staffDiffs} cocok · {verdict.staffDiffs} ada selisih. Terima kasih!
      </p>
    );
  const tone = { aman: 'bg-grad-success', lebih: 'bg-[#3b6fd4]', kurang: 'bg-grad-danger' }[verdict.level];
  return (
    <div className="animate-rise mt-3 flex items-center gap-3 rounded-2xl bg-white/10 p-3 ring-1 ring-white/15">
      <span className={cx('grid size-11 shrink-0 place-items-center rounded-xl text-white', tone)}>
        {verdict.safe ? <ShieldCheck className="size-6" /> : <ShieldAlert className="size-6" />}
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-lg leading-tight font-extrabold">{verdict.safe ? 'Aman' : 'Perlu dicek'}</p>
        <p className="mt-0.5 text-xs text-white/75">
          {verdict.level === 'kurang'
            ? `${verdict.flagged.length} bahan kurang melebihi batas wajar (± ${formatRupiah(verdict.excessValue)})${verdict.more ? `, ${verdict.more} lebih` : ''}`
            : verdict.level === 'lebih'
              ? `${verdict.more} bahan fisiknya lebih dari sistem. Pastikan bukan hitungan yang dilebihkan.`
              : verdict.diffCount
                ? 'Selisih masih dalam batas wajar pemakaian.'
                : 'Semua hitungan cocok dengan sistem.'}
        </p>
      </div>
      <span className="shrink-0 text-right">
        <span className="block text-[10px] font-bold tracking-wider text-white/60 uppercase">Selisih</span>
        <span className="block font-extrabold tabular">{formatRupiah(verdict.diffValue)}</span>
      </span>
    </div>
  );
}

const CHECK_TONE: Record<OpnameCheckStatus, { pill: string; dot: string }> = {
  hilang: { pill: 'bg-danger/12 text-danger', dot: 'var(--danger)' },
  lebih: { pill: 'bg-[#3b6fd4]/12 text-[#2f5bea]', dot: '#3b6fd4' },
  wajar: { pill: 'bg-warning/15 text-[#a16207]', dot: 'var(--warning)' },
  patokan: { pill: 'bg-surface-3 text-fg-muted', dot: 'var(--line-strong)' },
  cocok: { pill: 'bg-success/12 text-success', dot: 'var(--success)' },
};
const CHECK_RANK: Record<OpnameCheckStatus, number> = { hilang: 0, lebih: 1, wajar: 2, patokan: 3, cocok: 4 };

function TodayOpnameView({ done, verdict, isOwner, error, onRedo, onChanged }: { done: OpnameResult | null; verdict: Verdict | null; isOwner: boolean; error: string; onRedo: () => void; onChanged: () => void }) {
  const [showAll, setShowAll] = useState(false);
  const [cancelling, setCancelling] = useState('');
  const tz = useStoreTz();
  if (error) return <ErrorNote>{error}</ErrorNote>;
  if (!done || !verdict)
    return (
      <div className="flex flex-col gap-2">
        {[0, 1, 2].map((i) => (
          <Skeleton key={i} className="h-[72px]" />
        ))}
      </div>
    );
  const sorted = [...done.items].sort((a, b) => Number(inactive(a)) - Number(inactive(b)) || CHECK_RANK[a.status] - CHECK_RANK[b.status] || a.diffValue - b.diffValue || a.name.localeCompare(b.name));
  // Bahan yang cocok persis disembunyikan dulu supaya yang perlu perhatian langsung terlihat.
  const attention = sorted.filter((i) => i.status !== 'cocok');
  const list = showAll || !attention.length ? sorted : attention;
  const staffList = sorted.filter((i) => i.diff !== 0);
  // Hitungan lain di hari yang sama yang menjadi pembanding (mis. hitungan karyawan yang lalu dihitung ulang owner).
  const sameDayPrev = isOwner
    ? [...new Map(done.items.filter((i) => i.prevId && i.prevAt && i.prevBy !== done.opname.userName && storeDate(i.prevAt, tz) === storeDate(done.opname.createdAt, tz)).map((i) => [i.prevId!, { id: i.prevId!, by: i.prevBy ?? '', at: i.prevAt! }])).values()]
    : [];
  const cancelPrev = async (p: { id: string; by: string; at: string }) => {
    const label = `${p.by} ${formatTime(p.at, tz)}`;
    const ok = await confirmDialog({
      title: `Batalkan hitungan ${label}?`,
      message: `Pakai ini bila hitungan itu salah input. Hitungan itu dihapus dari riwayat (tercatat di log). Stok tetap mengikuti hitungan ini; selisihnya dibandingkan lagi dengan hitungan sebelumnya (mis. hitungan kemarin malam) dikurangi penjualan sejak itu.`,
      confirmLabel: 'Batalkan hitungan',
      danger: true,
    });
    if (!ok) return;
    setCancelling(p.id);
    try {
      await api(`/opname/${p.id}`, { method: 'DELETE' });
      toast(`Hitungan ${label} dibatalkan`);
      onChanged();
    } catch (e) {
      toast(errorMessage(e), 'error');
    } finally {
      setCancelling('');
    }
  };
  return (
    <div className="flex flex-col gap-3">
      {isOwner ? (
        <div className="grid grid-cols-4 gap-2">
          <Stat label="Cocok" value={String(verdict.match)} tone="good" />
          <Stat label="Wajar" value={String(verdict.fine + verdict.baseline)} tone="good" />
          <Stat label="Lebih" value={String(verdict.more)} tone={verdict.more ? 'info' : 'good'} />
          <Stat label="Kurang" value={String(verdict.flagged.length)} tone={verdict.flagged.length ? 'bad' : 'good'} />
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-2">
          <Stat label="Cocok" value={String(verdict.counted - verdict.staffDiffs)} tone="good" />
          <Stat label="Ada selisih" value={String(verdict.staffDiffs)} tone={verdict.staffDiffs ? 'warn' : 'good'} />
        </div>
      )}

      {sameDayPrev.map((p) => (
        <section key={p.id} className="flex flex-wrap items-center gap-3 rounded-2xl border border-line bg-surface-2 px-3.5 py-3">
          <RotateCcw className="size-5 shrink-0 text-fg-muted" />
          <p className="min-w-0 flex-1 basis-56 text-sm text-fg-muted">
            Dibandingkan dengan <b className="text-fg">hitungan {p.by} {formatTime(p.at, tz)}</b>. Bila hitungan itu salah input, batalkan supaya hasil ini dibandingkan dengan hitungan sebelumnya.
          </p>
          <Button size="sm" variant="outline" loading={cancelling === p.id} onClick={() => void cancelPrev(p)}>
            Batalkan hitungan {p.by}
          </Button>
        </section>
      ))}

      {isOwner ? (
        <section className="rounded-3xl border border-line bg-surface p-2 shadow-card">
          <ul className="divide-y divide-line">
            {list.map((i, idx) => (
              <li key={i.ingredientId} style={{ animationDelay: `${Math.min(idx, 10) * 25}ms` }} className="animate-rise flex items-center gap-3 px-2.5 py-3">
                <span className="size-2.5 shrink-0 rounded-full" style={{ background: inactive(i) ? 'var(--line-strong)' : CHECK_TONE[i.status].dot }} />
                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5 leading-tight font-semibold">
                    <span className="min-w-0">{i.name}</span>
                    <span className={cx('rounded-full px-2 py-px text-[10px] font-bold tracking-wide uppercase', CHECK_TONE[i.status].pill)}>{OPNAME_CHECK_LABEL[i.status]}</span>
                    <StatePill item={i} />
                  </p>
                  <p className="mt-0.5 text-xs text-fg-muted tabular">
                    Sistem {formatNumber(i.systemQty)} → dihitung {formatNumber(i.countedQty)} {i.unit}
                    {inBaseNote(i)}
                  </p>
                  {i.state && i.state !== 'applied' && i.state !== 'pending' && (
                    <p className="text-xs text-fg-subtle">
                      {i.state === 'rejected' ? `Ditolak ${i.resolvedBy || 'owner'}: stok tidak diubah` : `Diganti hitungan ${i.resolvedBy || 'berikutnya'}`}
                      {i.resolvedAt ? ` · ${whenLabel(i.resolvedAt, done.opname.createdAt, tz)}` : ''}
                    </p>
                  )}
                  {(i.status === 'hilang' || i.status === 'wajar' || i.status === 'lebih') && (
                    <p className="text-xs text-fg-subtle tabular">
                      {i.usageQty > 0 ? `Terpakai ${formatNumber(i.usageQty)} ${i.unit}` : 'Tidak ada penjualan'} sejak hitungan{' '}
                      {i.prevBy && i.prevAt ? `${i.prevBy} ${whenLabel(i.prevAt, done.opname.createdAt, tz)}` : 'lalu'}
                      {i.usageQty > 0 && ` · batas wajar ±${formatNumber(i.allowedQty)} ${i.unit} (${formatNumber(i.tolerancePct)}%)`}
                    </p>
                  )}
                </div>
                <span className="shrink-0 text-right">
                  {i.diff === 0 ? (
                    <Check className="ml-auto size-5 text-success" />
                  ) : (
                    <>
                      <span className={cx('block rounded-lg px-2 py-0.5 text-sm font-bold tabular', inactive(i) ? 'bg-surface-3 text-fg-subtle line-through' : i.diff < 0 ? 'bg-danger/10 text-danger' : 'bg-success/10 text-success')}>
                        {i.diff > 0 ? '+' : ''}
                        {formatNumber(i.diff)} {i.unit}
                      </span>
                      <span className="mt-0.5 block text-xs text-fg-muted tabular">{formatRupiah(i.diffValue)}</span>
                    </>
                  )}
                </span>
              </li>
            ))}
          </ul>
          {attention.length > 0 && verdict.match > 0 && (
            <button onClick={() => setShowAll((v) => !v)} className="press mt-1 w-full rounded-2xl py-2.5 text-sm font-semibold text-fg-muted hover:bg-surface-2 hover:text-fg">
              {showAll ? 'Sembunyikan yang cocok' : `Tampilkan ${verdict.match} bahan yang cocok`}
            </button>
          )}
        </section>
      ) : staffList.length > 0 ? (
        <section className="rounded-3xl border border-line bg-surface p-4 shadow-card">
          <p className="mb-2 flex items-center gap-2 font-bold">
            <TriangleAlert className="size-5 text-warning" /> Bahan dengan selisih
          </p>
          <ul className="divide-y divide-line">
            {staffList.map((i) => (
              <li key={i.ingredientId} className="flex items-center justify-between gap-3 py-2.5">
                <span className="min-w-0">
                  <span className="flex flex-wrap items-center gap-x-2 font-semibold">
                    {i.name} <StatePill item={i} />
                  </span>
                  <span className="text-xs text-fg-muted">
                    Dihitung {formatNumber(i.countedQty)} {i.unit}
                    {inBaseNote(i)}
                  </span>
                </span>
                <span className={cx('rounded-lg px-2.5 py-1 text-sm font-bold tabular', inactive(i) ? 'bg-surface-3 text-fg-subtle line-through' : i.diff < 0 ? 'bg-danger/10 text-danger' : 'bg-success/10 text-success')}>
                  {i.diff > 0 ? '+' : ''}
                  {formatNumber(i.diff)} {i.unit}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : (
        <p className="flex items-center justify-center gap-2 rounded-2xl bg-success/10 p-3 font-semibold text-success">
          <Sparkles className="size-5" /> Semua cocok dengan sistem.
        </p>
      )}

      {!isOwner && <HeldNote items={done.items} />}

      <BaseSummary bases={done.bases} />

      {isOwner && verdict.more > 0 && (
        <p className="flex items-start gap-2 rounded-2xl border border-[#3b6fd4]/25 bg-[#3b6fd4]/6 px-3.5 py-2.5 text-xs text-fg-muted">
          <PackagePlus className="mt-px size-4 shrink-0 text-[#2f5bea]" />
          <span>
            <b className="text-fg">{verdict.more} bahan lebih banyak dari sistem.</b> Penyebab umum: barang masuk belum dicatat, takaran resep lebih besar dari kenyataan, atau hitungan yang dilebihkan. Hitungan owner langsung jadi stok; hitungan karyawan yang janggal ditahan dulu sampai Anda setujui. Bila hitungan yang dilebihkan ikut disetujui, opname berikutnya akan menunjukkan kekurangan yang sama.
          </span>
        </p>
      )}

      {isOwner && verdict.baseline > 0 && (
        <p className="flex items-start gap-2 rounded-2xl border border-line bg-surface-2 px-3.5 py-2.5 text-xs text-fg-muted">
          <Sparkles className="mt-px size-4 shrink-0 text-primary" />
          <span>
            <b className="text-fg">{verdict.baseline} bahan baru pertama kali dihitung</b>, jadi belum ada pembanding. Hitungan ini menjadi patokan; penilaian aman/tidaknya mulai dari opname berikutnya.
          </span>
        </p>
      )}

      {done.opname.note && (
        <p className="flex items-start gap-2 rounded-2xl border border-line bg-surface px-3.5 py-2.5 text-sm">
          <StickyNote className="mt-0.5 size-4 shrink-0 text-fg-muted" />
          <span className="min-w-0">{done.opname.note}</span>
        </p>
      )}

      <div className="sticky bottom-0 z-10 -mx-4 -mb-4 flex gap-2 border-t border-line bg-surface/95 px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] backdrop-blur">
        {isOwner ? (
          <>
            <Link to="/admin/stok?tab=opname" className="press flex h-14 shrink-0 items-center gap-2 rounded-2xl border border-line px-4 font-semibold text-fg-muted hover:text-fg">
              <History className="size-5" /> Riwayat
            </Link>
            <Button size="lg" variant="outline" className="flex-1" icon={<RotateCcw className="size-5" />} onClick={onRedo}>
              Hitung ulang
            </Button>
          </>
        ) : (
          <p className="flex min-h-14 flex-1 items-center gap-2 rounded-2xl bg-surface-2 px-4 py-2 text-sm text-fg-muted">
            <CheckCircle2 className="size-5 shrink-0 text-success" /> Stasiun ini sudah dihitung hari ini. Bila ada yang salah hitung, minta owner menghitung ulang.
          </p>
        )}
      </div>
    </div>
  );
}

interface Part {
  sealed: string;
  gross: string;
  containers: string;
}
const EMPTY_PART: Part = { sealed: '', gross: '', containers: '' };
const packagingOf = (i: StockLevel) => ({ packSize: i.packSize ?? 0, containerWeight: i.containerWeight ?? 0 });

/**
 * Bahan berkemasan: barista mengisi jumlah kemasan segel dan berat timbangan bahan terbuka BERSAMA wadahnya.
 * Perkalian isi bersih dan pemotongan berat wadah dilakukan sistem.
 */
function PackedItem({ item: i, part, result, done, isOwner, onChange }: { item: StockLevel; part: Part; result: CountResult; done: boolean; isOwner: boolean; onChange: (key: keyof Part, value: string) => void }) {
  const cfg = packagingOf(i);
  const sealed = parseFloat(part.sealed) || 0;
  const gross = parseFloat(part.gross) || 0;
  // Bahan terbuka yang ditimbang bersama kemasannya (karton susu, bungkus beans): timbangan menunjukkan gram (bahan cair 1 gr dianggap 1 ml).
  const weighed = cfg.containerWeight > 0;
  const [manyOpen, setManyOpen] = useState(false);
  const showContainers = weighed && (manyOpen || (parseFloat(part.containers) || 1) > 1);
  const formula = [sealed > 0 && cfg.packSize > 0 ? `${formatNumber(sealed)} × ${formatNumber(cfg.packSize)}` : '', gross > 0 ? (result.tare > 0 ? `(${formatNumber(gross)} − ${formatNumber(result.tare)} kemasan)` : formatNumber(gross)) : ''].filter(Boolean).join(' + ');
  return (
    <li className={cx('animate-rise flex flex-col gap-3 rounded-2xl border-2 bg-surface p-3 transition-colors', result.error && done ? 'border-danger/50' : done ? 'border-success/50 bg-success/5' : 'border-transparent shadow-card')}>
      <div className="flex items-center gap-3">
        <span className="grid size-11 shrink-0 place-items-center rounded-xl text-sm font-extrabold text-white" style={{ background: done && !result.error ? 'var(--success)' : STATION_HUE[i.station] }}>
          {done && !result.error ? <Check className="size-5" strokeWidth={3} /> : initials(i.name)}
        </span>
        <div className="min-w-0 flex-1">
          <p className="leading-tight font-semibold">
            {i.name}
            {i.opnameRequired && !done && <span className="ml-1.5 rounded-full bg-danger/12 px-1.5 py-px align-[2px] text-[10px] font-bold text-danger">WAJIB</span>}
          </p>
          <p className="mt-0.5 text-xs text-fg-muted">
            {cfg.packSize > 0 && <>1 segel = {formatNumber(cfg.packSize)} {i.unit}</>}
            {cfg.packSize > 0 && cfg.containerWeight > 0 && ' · '}
            {cfg.containerWeight > 0 && <>kemasan kosong {formatNumber(cfg.containerWeight)} gr</>}
            {isOwner && <> · sistem {formatNumber(i.stock)}</>}
          </p>
        </div>
        {done && !result.error && (
          <p className="shrink-0 text-right">
            <span className="block text-lg leading-tight font-extrabold tabular">{formatNumber(result.qty)}</span>
            <span className="text-xs font-semibold text-fg-subtle">{i.unit} bersih</span>
          </p>
        )}
      </div>
      {/* Dua kolom: jumlah segel + timbangan yang terbuka BERSAMA kemasannya. Kemasan terbuka dianggap 1; bila lebih,
          barista bisa menambah jumlahnya supaya berat semua kemasan ikut dipotong. */}
      <div className={cx('grid gap-2', showContainers ? 'grid-cols-[1fr_1.25fr_0.7fr]' : 'grid-cols-2')}>
        {cfg.packSize > 0 && <PartInput label="Masih segel" suffix="pcs" value={part.sealed} onChange={(v) => onChange('sealed', v)} name={`Kemasan segel ${i.name}`} />}
        <PartInput label={cfg.containerWeight > 0 ? 'Terbuka + kemasan' : 'Yang terbuka'} suffix={weighed ? 'gr' : i.unit} value={part.gross} onChange={(v) => onChange('gross', v)} name={`Berat terbuka ${i.name}`} />
        {showContainers && <PartInput label="Kemasan terbuka" suffix="" placeholder="1" value={part.containers} onChange={(v) => onChange('containers', v)} name={`Jumlah wadah ${i.name}`} />}
      </div>
      {cfg.containerWeight > 0 && !showContainers && (
        <button type="button" onClick={() => setManyOpen(true)} className="-mt-1 self-start text-xs font-semibold text-fg-muted underline decoration-dotted underline-offset-4 hover:text-fg">
          Lebih dari 1 kemasan terbuka ditimbang bersama?
        </button>
      )}
      {done && (result.error ? <p className="text-sm font-semibold text-danger">{result.error}</p> : formula && <p className="text-xs text-fg-muted tabular">{formula} = <b className="text-fg">{formatNumber(result.qty)} {i.unit}</b></p>)}
    </li>
  );
}

const BASE_HUE = '#8b5e34';

function baseBreakdown(p: Part = EMPTY_PART) {
  const gross = parseFloat(p.gross) || 0;
  return { gross, containers: gross > 0 ? Math.max(1, Math.round(parseFloat(p.containers) || 1)) : 0 };
}

/** Isi bersih sisa base: ditimbang bersama jug (berat jug dipotong), atau diisi langsung bila berat jug belum diatur. */
function baseResult(b: SheetBase, p: Part = EMPTY_PART): CountResult {
  if (b.containerWeight > 0) return countFromBreakdown({ sealed: 0, ...baseBreakdown(p) }, { packSize: 0, containerWeight: b.containerWeight });
  const qty = Math.max(0, parseFloat(p.gross) || 0);
  return { qty, sealedQty: 0, openQty: qty, tare: 0, error: '' };
}

/**
 * Sisa base racikan (mis. Base Kopi Susu di jug kulkas). Isi bahan mentahnya ikut dihitung sebagai stok bahan mentah,
 * karena stoknya baru terpotong saat menu terjual. Barista cukup menimbang jug berisi base; berat jug dipotong sistem.
 */
function BaseLeftover({ base: b, part, done, isOwner, onChange }: { base: SheetBase; part: Part; done: boolean; isOwner: boolean; onChange: (key: keyof Part, value: string) => void }) {
  const weighed = b.containerWeight > 0;
  const result = baseResult(b, part);
  const gross = parseFloat(part.gross) || 0;
  const [manyJugs, setManyJugs] = useState(false);
  const showContainers = weighed && (manyJugs || (parseFloat(part.containers) || 1) > 1);
  const ok = done && !result.error;
  const eq = ok && result.qty > 0 ? baseEquivalents([{ qty: result.qty, base: b }]) : null;
  return (
    <li className={cx('animate-rise flex flex-col gap-3 rounded-2xl border-2 bg-surface p-3 transition-colors', result.error && done ? 'border-danger/50' : ok ? 'border-success/50 bg-success/5' : 'border-transparent shadow-card')}>
      <div className="flex items-center gap-3">
        <span className="grid size-11 shrink-0 place-items-center rounded-xl text-white" style={{ background: ok ? 'var(--success)' : BASE_HUE }}>
          {ok ? <Check className="size-5" strokeWidth={3} /> : <FlaskConical className="size-5" />}
        </span>
        <div className="min-w-0 flex-1">
          <p className="leading-tight font-semibold">
            Sisa {b.name}
            {!done && <span className="ml-1.5 rounded-full bg-danger/12 px-1.5 py-px align-[2px] text-[10px] font-bold text-danger">WAJIB</span>}
          </p>
          <p className="mt-0.5 text-xs text-fg-muted">
            {weighed ? <>Timbang jug berisi base · jug kosong {formatNumber(b.containerWeight)} gr</> : <>Isi {b.unit} sisa base (lihat garis takaran di jug)</>}
          </p>
        </div>
        {ok && (
          <p className="shrink-0 text-right">
            <span className="block text-lg leading-tight font-extrabold tabular">{formatNumber(result.qty)}</span>
            <span className="text-xs font-semibold text-fg-subtle">{b.unit} bersih</span>
          </p>
        )}
      </div>
      <div className={cx('grid gap-2', showContainers ? 'grid-cols-[1.6fr_0.7fr]' : 'grid-cols-1')}>
        <PartInput label={weighed ? 'Berat sisa base + jug (habis = 0)' : `Sisa base (habis = 0)`} suffix={weighed ? 'gr' : b.unit} value={part.gross} onChange={(v) => onChange('gross', v)} name={`Sisa ${b.name}`} />
        {showContainers && <PartInput label="Jumlah jug" suffix="" placeholder="1" value={part.containers} onChange={(v) => onChange('containers', v)} name={`Jumlah jug ${b.name}`} />}
      </div>
      {weighed && !showContainers && (
        <button type="button" onClick={() => setManyJugs(true)} className="-mt-1 self-start text-xs font-semibold text-fg-muted underline decoration-dotted underline-offset-4 hover:text-fg">
          Base ada di lebih dari 1 jug dan ditimbang bersama?
        </button>
      )}
      {done && result.error && <p className="text-sm font-semibold text-danger">{result.error}</p>}
      {ok && weighed && gross > 0 && (
        <p className="text-xs text-fg-muted tabular">
          ({formatNumber(gross)} − {formatNumber(result.tare)} jug) = <b className="text-fg">{formatNumber(result.qty)} {b.unit}</b>
        </p>
      )}
      {eq && (
        <p className="rounded-xl bg-surface-2 px-3 py-2 text-xs text-fg-muted">
          Isi base ini setara:{' '}
          {b.components.map((c, idx) => (
            <span key={c.ingredientId} className="tabular">
              {idx > 0 && ' · '}
              <b className="font-semibold text-fg">{c.name}</b> {formatNumber(eq.get(c.ingredientId) ?? 0)} {c.unit}
            </span>
          ))}
        </p>
      )}
      {!weighed && isOwner && (
        <p className="flex items-start gap-2 text-xs text-fg-muted">
          <TriangleAlert className="mt-px size-4 shrink-0 text-warning" />
          <span>
            Berat jug kosong belum diatur, jadi barista harus membaca takaran ml.{' '}
            <Link to={`/admin/stok?tab=racikan&edit=${b.id}`} className="font-semibold text-primary">
              Atur berat jug →
            </Link>
          </span>
        </p>
      )}
    </li>
  );
}

function PartInput({ label, suffix, value, onChange, name, placeholder = '0' }: { label: string; suffix: string; value: string; onChange: (v: string) => void; name: string; placeholder?: string }) {
  return (
    <label className="min-w-0">
      <span className="mb-1 block truncate text-xs font-semibold text-fg-muted">{label}</span>
      <span className="flex h-12 items-center rounded-xl border border-line bg-surface-2 focus-within:border-primary focus-within:ring-4 focus-within:ring-primary/15">
        <input inputMode="decimal" value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} aria-label={name} className="h-full min-w-0 flex-1 bg-transparent pl-3 text-right text-lg font-bold outline-none tabular placeholder:font-normal placeholder:text-fg-subtle" />
        <span className={cx('text-xs font-semibold text-fg-subtle', suffix ? 'px-2' : 'pr-3')}>{suffix}</span>
      </span>
    </label>
  );
}

function OpnameResultView({ result, station, isOwner, onDone }: { result: OpnameResult; station: Station; isOwner: boolean; onDone: () => void }) {
  const diffs = result.items.filter((i) => i.diff !== 0);
  const value = diffs.reduce((s, i) => s + i.diffValue, 0);
  const match = result.items.length - diffs.length;
  const held = result.items.filter((i) => i.state === 'pending').length;
  return (
    <div className="animate-rise flex flex-col gap-3">
      <section className="flex flex-col items-center gap-2 rounded-3xl border border-line bg-surface p-6 text-center shadow-card">
        <span className="bg-grad-success animate-pop grid size-16 place-items-center rounded-full text-white shadow-[0_14px_30px_-10px_rgb(18_168_101/0.7)]">
          <Check className="size-8" strokeWidth={3} />
        </span>
        <p className="mt-1 text-xl font-extrabold tracking-tight">Opname {STATION_LABEL[station]} tersimpan</p>
        <p className="text-fg-muted">{held ? 'Terima kasih! Sebagian hitungan dicek owner dulu sebelum masuk stok.' : 'Terima kasih! Stok sistem sudah disesuaikan dengan hitungan Anda.'}</p>
      </section>
      <div className={cx('grid gap-2', isOwner ? 'grid-cols-3' : 'grid-cols-2')}>
        <Stat label="Cocok" value={String(match)} tone="good" />
        <Stat label="Ada selisih" value={String(diffs.length)} tone={diffs.length ? 'warn' : 'good'} />
        {isOwner && <Stat label="Nilai selisih" value={formatRupiah(value)} tone={value < 0 ? 'warn' : 'good'} />}
      </div>
      {diffs.length > 0 ? (
        <section className="rounded-3xl border border-line bg-surface p-4 shadow-card">
          <p className="mb-2 flex items-center gap-2 font-bold">
            <TriangleAlert className="size-5 text-warning" /> Bahan dengan selisih
          </p>
          <ul className="divide-y divide-line">
            {diffs.map((i) => (
              <li key={i.ingredientId} className="flex items-center justify-between gap-3 py-2.5">
                <span className="min-w-0">
                  <span className="flex flex-wrap items-center gap-x-2 font-semibold">
                    {i.name} <StatePill item={i} />
                  </span>
                  <span className="text-xs text-fg-muted">
                    Dihitung {formatNumber(i.countedQty)} {i.unit}
                    {inBaseNote(i)}
                  </span>
                </span>
                <span className={cx('rounded-lg px-2.5 py-1 text-sm font-bold tabular', i.diff < 0 ? 'bg-danger/10 text-danger' : 'bg-success/10 text-success')}>
                  {i.diff > 0 ? '+' : ''}
                  {formatNumber(i.diff)} {i.unit}
                </span>
              </li>
            ))}
          </ul>
          <p className="mt-2 text-xs text-fg-muted">Minus = stok fisik lebih sedikit dari catatan sistem. Owner akan melihat ringkasan ini di dashboard.</p>
        </section>
      ) : (
        <p className="flex items-center justify-center gap-2 rounded-2xl bg-success/10 p-3 font-semibold text-success">
          <Sparkles className="size-5" /> Semua cocok dengan sistem. Mantap!
        </p>
      )}
      {!isOwner && <HeldNote items={result.items} />}
      <BaseSummary bases={result.bases} />
      <Button size="lg" onClick={onDone}>
        Selesai
      </Button>
    </div>
  );
}

const STATE_PILL: Partial<Record<ItemState, { label: string; cls: string }>> = {
  pending: { label: 'Ditahan', cls: 'bg-warning/18 text-[#a16207]' },
  rejected: { label: 'Ditolak', cls: 'bg-surface-3 text-fg-muted' },
  superseded: { label: 'Diganti', cls: 'bg-surface-3 text-fg-muted' },
};

function StatePill({ item }: { item: { state?: ItemState } }) {
  const p = item.state ? STATE_PILL[item.state] : undefined;
  if (!p) return null;
  return <span className={cx('rounded-full px-2 py-px text-[10px] font-bold tracking-wide uppercase', p.cls)}>{p.label}</span>;
}

/** Karyawan: hitungan yang janggal tidak langsung jadi stok; dijelaskan netral tanpa menuduh. */
function HeldNote({ items }: { items: OpnameResult['items'] }) {
  const held = items.filter((i) => i.state === 'pending').length;
  if (!held) return null;
  return (
    <p className="flex items-start gap-2 rounded-2xl border border-warning/30 bg-warning/8 px-3.5 py-2.5 text-sm text-fg-muted">
      <ShieldCheck className="mt-0.5 size-4 shrink-0 text-[#a16207]" />
      <span>
        <b className="text-fg">{held} hitungan dicek owner dulu</b> sebelum masuk stok, karena selisihnya cukup besar. Tidak perlu menghitung ulang; bila ada yang salah ketik, beri tahu owner.
      </span>
    </p>
  );
}

/**
 * Owner: hitungan karyawan yang janggal (kurang/lebih melewati batas wajar, atau belum ada pembanding) ditahan dan
 * belum mengubah stok. Setujui = selisihnya masuk stok pada jam hitungan itu; tolak = stok tetap.
 */
function ApprovalPanel({ pending, focus, onFocused, onChanged }: { pending: NonNullable<Sheet['pending']>; focus: boolean; onFocused: () => void; onChanged: () => void }) {
  const tz = useStoreTz();
  const [details, setDetails] = useState<OpnameResult[] | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const key = pending.map((p) => p.id).join(',');
  useEffect(() => {
    setError('');
    if (!pending.length) {
      setDetails([]);
      return;
    }
    Promise.all(pending.map((p) => api<OpnameResult>(`/opname/${p.id}`)))
      .then(setDetails)
      .catch((e) => setError(errorMessage(e)));
  }, [key]);
  useEffect(() => {
    if (!focus || details === null) return;
    document.getElementById('persetujuan')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    onFocused();
  }, [focus, details]);

  const resolve = async (d: OpnameResult, action: 'approve' | 'reject', ingredientIds?: string[]) => {
    setBusy(`${d.opname.id}:${ingredientIds?.[0] ?? 'all'}:${action}`);
    try {
      const r = await api<{ count: number }>(`/opname/${d.opname.id}/resolve`, { method: 'POST', body: { action, ingredientIds } });
      toast(action === 'approve' ? `${r.count} hitungan disetujui dan masuk stok` : `${r.count} hitungan ditolak, stok tetap`, action === 'approve' ? 'success' : 'info');
    } catch (e) {
      toast(errorMessage(e), 'error');
    } finally {
      setBusy('');
      onChanged();
    }
  };

  const now = new Date().toISOString();
  const total = pending.reduce((n, p) => n + p.count, 0);
  if (!pending.length)
    return (
      <p id="persetujuan" className="animate-rise flex scroll-mt-20 items-center gap-2 rounded-2xl bg-success/10 px-4 py-3 text-sm font-semibold text-success">
        <ShieldCheck className="size-5 shrink-0" /> Tidak ada hitungan yang menunggu persetujuan.
      </p>
    );
  return (
    <section id="persetujuan" className="animate-rise scroll-mt-20 rounded-3xl border border-warning/40 bg-surface p-4 shadow-card">
      <div className="flex items-start gap-3">
        <span className="relative grid size-11 shrink-0 place-items-center rounded-2xl bg-warning text-on-warning">
          <ShieldAlert className="size-6" />
          <span className="absolute -top-1.5 -right-1.5 grid h-5 min-w-5 place-items-center rounded-full bg-danger px-1 text-[11px] font-extrabold text-white tabular">{total}</span>
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-lg leading-tight font-extrabold tracking-tight">Menunggu persetujuan</p>
          <p className="mt-0.5 text-xs text-fg-muted">
            Hitungan karyawan yang janggal belum mengubah stok. <b className="text-fg">Setujui</b> = angkanya jadi stok. <b className="text-fg">Tolak</b> = salah hitung, stok tetap. Menghitung ulang sendiri juga otomatis menggantikannya.
          </p>
        </div>
      </div>
      {error && (
        <div className="mt-3">
          <ErrorNote>{error}</ErrorNote>
        </div>
      )}
      {!details && !error && <Skeleton className="mt-3 h-28" />}
      {details?.map((d) => {
        const st = pending.find((p) => p.id === d.opname.id)?.station;
        const items = d.items.filter((i) => i.state === 'pending').sort((a, b) => a.diffValue - b.diffValue);
        if (!items.length) return null;
        return (
          <div key={d.opname.id} className="mt-3 overflow-hidden rounded-2xl border border-line">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 bg-surface-2 px-3.5 py-2.5 text-sm">
              {st && <span className="size-2.5 rounded-full" style={{ background: STATION_HUE[st] }} />}
              <b>{st ? STATION_LABEL[st] : 'Opname'}</b>
              <span className="text-fg-muted">
                · {d.opname.userName} · {whenLabel(d.opname.createdAt, now, tz)}
              </span>
              {items.length > 1 && (
                <span className="ml-auto flex gap-1.5">
                  <Button size="sm" variant="soft" loading={busy === `${d.opname.id}:all:approve`} disabled={!!busy} onClick={() => void resolve(d, 'approve')}>
                    Setujui semua
                  </Button>
                  <Button size="sm" variant="ghost" loading={busy === `${d.opname.id}:all:reject`} disabled={!!busy} onClick={() => void resolve(d, 'reject')}>
                    Tolak semua
                  </Button>
                </span>
              )}
            </div>
            <ul className="divide-y divide-line">
              {items.map((i) => (
                <li key={i.ingredientId} className="flex flex-col gap-2.5 px-3.5 py-3">
                  <div className="flex items-start gap-3">
                    <div className="min-w-0 flex-1">
                      <p className="flex flex-wrap items-center gap-x-2 leading-tight font-semibold">
                        {i.name}
                        <span className={cx('rounded-full px-2 py-px text-[10px] font-bold tracking-wide uppercase', CHECK_TONE[i.status].pill)}>
                          {i.status === 'patokan' ? 'Belum ada pembanding' : OPNAME_CHECK_LABEL[i.status]}
                        </span>
                      </p>
                      <p className="mt-0.5 text-xs text-fg-muted tabular">
                        Sistem {formatNumber(i.systemQty)} → dihitung <b className="text-fg">{formatNumber(i.countedQty)}</b> {i.unit}
                        {inBaseNote(i)}
                      </p>
                      {i.status !== 'patokan' && (
                        <p className="text-xs text-fg-subtle tabular">
                          {i.usageQty > 0 ? `Terpakai ${formatNumber(i.usageQty)} ${i.unit}` : 'Tidak ada penjualan'} sejak hitungan{' '}
                          {i.prevBy && i.prevAt ? `${i.prevBy} ${whenLabel(i.prevAt, d.opname.createdAt, tz)}` : 'lalu'}
                          {i.usageQty > 0 && ` · batas wajar ±${formatNumber(i.allowedQty)} ${i.unit}`}
                        </p>
                      )}
                    </div>
                    <span className="shrink-0 text-right">
                      <span className={cx('block rounded-lg px-2 py-0.5 text-sm font-bold tabular', i.diff < 0 ? 'bg-danger/10 text-danger' : 'bg-success/10 text-success')}>
                        {i.diff > 0 ? '+' : ''}
                        {formatNumber(i.diff)} {i.unit}
                      </span>
                      <span className="mt-0.5 block text-xs text-fg-muted tabular">{formatRupiah(i.diffValue)}</span>
                    </span>
                  </div>
                  <div className="flex gap-2">
                    <Button variant="success" className="flex-1" icon={<Check className="size-5" />} loading={busy === `${d.opname.id}:${i.ingredientId}:approve`} disabled={!!busy} onClick={() => void resolve(d, 'approve', [i.ingredientId])}>
                      Setujui
                    </Button>
                    <Button variant="outline" className="flex-1" icon={<X className="size-5" />} loading={busy === `${d.opname.id}:${i.ingredientId}:reject`} disabled={!!busy} onClick={() => void resolve(d, 'reject', [i.ingredientId])}>
                      Tolak
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        );
      })}
    </section>
  );
}

/** Jam hitungan pembanding; bila bukan hari yang sama: "kemarin 22:49" atau "26/12 22:49". */
function whenLabel(at: string, ref: string, tz: string) {
  // Dibandingkan per hari toko: hitungan 22.40 dan 00.30 di malam yang sama tidak disebut "kemarin".
  const days = Math.round((Date.parse(storeDate(ref, tz)) - Date.parse(storeDate(at, tz))) / 86_400_000);
  const time = formatTime(at, tz);
  if (days === 0) return time;
  if (days === 1) return `kemarin ${time}`;
  const d = businessDate(at, tz);
  return `${d.slice(8)}/${d.slice(5, 7)} ${time}`;
}

const inBaseNote = (i: OpnameResult['items'][number]) =>
  i.detail?.inBase ? ` (fisik ${formatNumber(i.detail.physical ?? 0)} + dalam base ${formatNumber(i.detail.inBase)})` : '';

/** Sisa base yang tercatat di opname ini; isi bahan mentahnya sudah masuk ke hitungan bahan masing-masing. */
function BaseSummary({ bases }: { bases?: OpnameResult['bases'] }) {
  if (!bases?.length) return null;
  return (
    <section className="flex flex-col gap-2 rounded-2xl border border-line bg-surface px-3.5 py-3">
      {bases.map((b) => (
        <p key={b.baseId} className="flex items-center gap-2.5 text-sm">
          <span className="grid size-8 shrink-0 place-items-center rounded-lg text-white" style={{ background: BASE_HUE }}>
            <FlaskConical className="size-4" />
          </span>
          <span className="min-w-0 flex-1 font-semibold">Sisa {b.name}</span>
          {b.detail?.gross ? (
            <span className="text-xs text-fg-muted tabular">
              {formatNumber(b.detail.gross)} − jug {formatNumber(b.detail.tare ?? 0)} =
            </span>
          ) : null}
          <b className="tabular">
            {formatNumber(b.countedQty)} {b.unit}
          </b>
        </p>
      ))}
      <p className="text-xs text-fg-muted">Bahan mentah di dalam sisa base sudah ditambahkan ke hitungan bahannya.</p>
    </section>
  );
}

const STAT_TONE = {
  good: 'border-success/25 bg-success/6',
  warn: 'border-warning/30 bg-warning/8',
  bad: 'border-danger/30 bg-danger/8 text-danger',
  info: 'border-[#3b6fd4]/30 bg-[#3b6fd4]/8 text-[#2f5bea]',
};

function Stat({ label, value, tone }: { label: string; value: string; tone: keyof typeof STAT_TONE }) {
  return (
    <div className={cx('min-w-0 rounded-2xl border p-3 text-center', STAT_TONE[tone])}>
      <p className="truncate text-xs font-semibold text-fg-muted">{label}</p>
      <p className="text-xl font-extrabold tabular">{value}</p>
    </div>
  );
}

// ---------------------------------------------------------------- Barang masuk / terbuang

interface LocalEntry {
  id: string;
  type: 'purchase' | 'waste';
  name: string;
  qty: number;
  unit: string;
  note: string;
  at: string;
}

const NOTE_CHIPS: Record<'purchase' | 'waste', string[]> = {
  purchase: ['Belanja pasar', 'Kiriman supplier', 'Ambil gudang'],
  waste: ['Basi', 'Kedaluwarsa', 'Tumpah', 'Rusak', 'Salah buat'],
};

function todayKey(userId: string) {
  return `mourden.stok-catatan.${userId}.${new Date().toDateString()}`;
}

function RecordMovement({ type }: { type: 'purchase' | 'waste' }) {
  const user = useApp((s) => s.user)!;
  const tz = useStoreTz();
  const [items, setItems] = useState<StockLevel[] | null>(null);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<StockLevel | null>(null);
  const [entries, setEntries] = useState<LocalEntry[]>(() => {
    try {
      return JSON.parse(localStorage.getItem(todayKey(user.id)) ?? '[]');
    } catch {
      return [];
    }
  });

  useEffect(() => {
    api<StockLevel[]>('/ingredients')
      .then(setItems)
      .catch((e) => setError(errorMessage(e)));
  }, []);

  const mine = defaultStation(user.role);
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    // Bahan stasiun sendiri (bar untuk barista, kitchen untuk kitchen) tampil lebih dulu.
    return (items ?? []).filter((i) => !q || i.name.toLowerCase().includes(q)).sort((a, b) => Number(b.station === mine) - Number(a.station === mine));
  }, [items, query, mine]);
  const [showAll, setShowAll] = useState(false);

  const saved = (entry: LocalEntry, fresh: StockLevel[]) => {
    const next = [entry, ...entries].slice(0, 30);
    setEntries(next);
    try {
      localStorage.setItem(todayKey(user.id), JSON.stringify(next));
    } catch {
      /* abaikan */
    }
    if (fresh.length) setItems(fresh);
    setSelected(null);
  };

  const isWaste = type === 'waste';
  return (
    <div className="flex flex-col gap-3">
      <p className={cx('rounded-2xl p-3 text-sm', isWaste ? 'bg-danger/8 text-danger' : 'bg-primary/8 text-primary')}>
        {isWaste
          ? 'Catat bahan yang terbuang (basi, tumpah, rusak) supaya stok tetap sesuai dan owner tahu penyebabnya.'
          : 'Catat bahan yang baru datang. Isi total harga bila ada, agar modal (HPP) menu ikut terbarui.'}
      </p>
      {entries.length > 0 && (
        <section className="rounded-3xl border border-line bg-surface p-4 shadow-card">
          <div className="mb-1 flex items-center justify-between">
            <p className="font-bold">Dicatat hari ini ({entries.length})</p>
            {entries.length > 3 && (
              <button onClick={() => setShowAll((v) => !v)} className="text-sm font-semibold text-primary">
                {showAll ? 'Ringkas' : 'Lihat semua'}
              </button>
            )}
          </div>
          <ul className="divide-y divide-line">
            {(showAll ? entries : entries.slice(0, 3)).map((e) => (
              <li key={e.id} className="flex items-center gap-3 py-2.5">
                <span className={cx('grid size-9 shrink-0 place-items-center rounded-xl', e.type === 'waste' ? 'bg-danger/10 text-danger' : 'bg-success/10 text-success')}>
                  {e.type === 'waste' ? <PackageMinus className="size-5" /> : <PackagePlus className="size-5" />}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-semibold">{e.name}</span>
                  <span className="text-xs text-fg-muted">
                    {formatTime(e.at, tz)}
                    {e.note && ` · ${e.note}`}
                  </span>
                </span>
                <span className={cx('font-bold tabular', e.type === 'waste' ? 'text-danger' : 'text-success')}>
                  {e.type === 'waste' ? '−' : '+'}
                  {formatNumber(e.qty)} {e.unit}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
      <label className="flex h-12 items-center rounded-2xl border border-line bg-surface focus-within:border-primary focus-within:ring-4 focus-within:ring-primary/12">
        <Search className="ml-3 size-5 shrink-0 text-fg-subtle" />
        <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Cari bahan…" aria-label="Cari bahan" className="h-full min-w-0 flex-1 bg-transparent px-2.5 outline-none placeholder:text-fg-subtle" />
      </label>
      <ErrorNote>{error}</ErrorNote>
      {!items && !error && (
        <div className="grid grid-cols-2 gap-2">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-24" />
          ))}
        </div>
      )}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        {filtered.map((i, idx) => (
          <button
            key={i.id}
            onClick={() => setSelected(i)}
            style={{ animationDelay: `${Math.min(idx, 12) * 20}ms` }}
            className="press animate-rise flex flex-col items-start gap-2 rounded-2xl border border-line bg-surface p-3 text-left shadow-card hover:border-primary/40"
          >
            <span className="flex w-full items-center justify-between gap-2">
              <span className="grid size-9 place-items-center rounded-xl text-xs font-extrabold text-white" style={{ background: STATION_HUE[i.station] }}>
                {initials(i.name)}
              </span>
              {i.status !== 'aman' ? <Badge tone={i.status === 'habis' ? 'red' : 'amber'}>{i.status}</Badge> : <span className="text-xs text-fg-subtle">{STATION_LABEL[i.station]}</span>}
            </span>
            <span className="leading-tight font-semibold">{i.name}</span>
            <span className="text-xs text-fg-muted">Satuan {i.unit}</span>
          </button>
        ))}
      </div>
      {items && !filtered.length && <Empty icon={<Search className="size-8" />} title="Bahan tidak ditemukan" />}


      {selected && <MovementSheet item={selected} type={type} onClose={() => setSelected(null)} onSaved={saved} />}
    </div>
  );
}

function MovementSheet({
  item,
  type,
  onClose,
  onSaved,
}: {
  item: StockLevel;
  type: 'purchase' | 'waste';
  onClose: () => void;
  onSaved: (entry: LocalEntry, fresh: StockLevel[]) => void;
}) {
  const [qty, setQty] = useState('');
  const [totalCost, setTotalCost] = useState(0);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const amount = parseFloat(qty) || 0;
  const isWaste = type === 'waste';
  const steps = item.unit === 'gr' || item.unit === 'ml' ? [50, 100, 500, 1000] : [1, 5, 10, 20];

  const submit = async () => {
    setBusy(true);
    setError('');
    try {
      const id = uuid();
      await api('/stock/movements', {
        method: 'POST',
        body: { id, ingredientId: item.id, type, qty: amount, totalCost: type === 'purchase' && totalCost ? totalCost : undefined, note },
      });
      toast(`${isWaste ? 'Barang terbuang' : 'Barang masuk'} tercatat: ${item.name}`);
      const fresh = await api<StockLevel[]>('/ingredients').catch(() => null);
      onSaved({ id, type, name: item.name, qty: amount, unit: item.unit, note, at: new Date().toISOString() }, fresh ?? []);
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={
        <span className="flex items-center gap-2">
          {isWaste ? <PackageMinus className="size-5 text-danger" /> : <PackagePlus className="size-5 text-success" />}
          {isWaste ? 'Terbuang' : 'Barang masuk'} · {item.name}
        </span>
      }
      footer={
        <Button size="lg" variant={isWaste ? 'danger' : 'success'} className="flex-1" loading={busy} disabled={!(amount > 0)} onClick={submit}>
          Simpan {amount > 0 && `${isWaste ? '−' : '+'}${formatNumber(amount)} ${item.unit}`}
        </Button>
      }
    >
      <div className="flex flex-col gap-4">
        <Field label={`Jumlah (${item.unit})`}>
          {(id) => (
            <div className="flex flex-col gap-2">
              <input
                id={id}
                inputMode="decimal"
                value={qty}
                onChange={(e) => setQty(e.target.value.replace(',', '.').replace(/[^\d.]/g, ''))}
                placeholder="0"
                autoFocus
                className={cx(inputClass, 'h-14 text-right text-2xl font-extrabold tabular')}
              />
              <div className="grid grid-cols-4 gap-2">
                {steps.map((s) => (
                  <button key={s} onClick={() => setQty(String(Math.round((amount + s) * 1000) / 1000))} className="press h-11 rounded-xl border border-line bg-surface-2 text-sm font-bold tabular">
                    +{formatNumber(s)}
                  </button>
                ))}
              </div>
            </div>
          )}
        </Field>
        {!isWaste && (
          <Field label="Total harga beli (opsional)" hint="Dipakai untuk menghitung modal (HPP) terbaru.">
            {(id) => <MoneyInput id={id} value={totalCost} onChange={setTotalCost} />}
          </Field>
        )}
        <div>
          <p className="mb-1.5 text-sm font-semibold text-fg-muted">{isWaste ? 'Alasan' : 'Keterangan'}</p>
          <div className="mb-2 flex flex-wrap gap-2">
            {NOTE_CHIPS[type].map((c) => (
              <button
                key={c}
                onClick={() => setNote(c)}
                className={cx('press h-10 rounded-xl px-3 text-sm font-semibold', note === c ? (isWaste ? 'bg-danger text-white' : 'bg-primary text-white') : 'bg-surface-2 text-fg-muted')}
              >
                {c}
              </button>
            ))}
          </div>
          <TextInput value={note} onChange={(e) => setNote(e.target.value.slice(0, 200))} placeholder={isWaste ? 'Alasan lain' : 'Keterangan lain'} />
        </div>
        <ErrorNote>{error}</ErrorNote>
      </div>
    </Modal>
  );
}
