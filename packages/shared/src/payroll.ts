// Gaji tim: jumlah shift masuk x tarif shift (berlaku per tanggal), dikurangi kasbon, ditambah bonus mingguan
// sesuai Mourden Team Bonus Program 2026. Fungsi murni: dipakai server (slip gaji) dan dites tanpa database.

export type ScheduleStatus = 'masuk' | 'izin' | 'sakit' | 'alpa';
export const SCHEDULE_STATUS_LABEL: Record<ScheduleStatus, string> = { masuk: 'Masuk', izin: 'Izin', sakit: 'Sakit', alpa: 'Tidak masuk' };

export interface ShiftTemplate {
  id: string;
  name: string;
  startTime: string;
  endTime: string;
  role: 'barista' | 'kitchen' | 'kasir' | null;
  sort: number;
  active: boolean;
  rates: ShiftRate[];
}
export interface ShiftRate {
  fee: number;
  effectiveFrom: string;
}
export interface ScheduleEntry {
  id: string;
  date: string;
  templateId: string;
  userId: string;
  userName: string;
  status: ScheduleStatus;
  note: string;
  /** Jam khusus orang ini hari itu; null/kosong = ikut jam shift. */
  startTime?: string | null;
  endTime?: string | null;
  /** Lembur: jam tambahan di luar shift, dibayar per jam dengan tarif yang berlaku saat dicatat. */
  overtimeHours?: number;
  overtimeRate?: number;
  overtimeNote?: string;
  /** Hari ini/mendatang dan belum ada absen: belum dinilai, belum dibayar (lihat applyAttendance). */
  pending?: boolean;
  /** Menit telat dari absen yang memotong gaji shift ini (hanya bila owner menyalakan "potong gaji karena telat"). */
  lateMinutes?: number;
}
export interface Kasbon {
  id: string;
  userId: string;
  date: string;
  amount: number;
  note: string;
}
export interface BonusTier {
  /** Omset mingguan minimal untuk tingkat ini. */
  min: number;
  bonus: number;
}
export interface PayrollSettings {
  bonusTiers: BonusTier[];
  /** Tarif lembur per jam untuk catatan lembur baru. */
  overtimeRate: number;
}
export const DEFAULT_OVERTIME_RATE = 10_000;
export interface BonusWeekInput {
  weekStart: string;
  /** Omset dari POS (penjualan bersih Senin-Minggu). */
  posOmset: number;
  omsetOverride: number | null;
  disqualified: string[];
}

/** Sesuai PDF: < 6,5 jt tidak ada; 6,5-7 jt 150 rb; 7-7,5 jt 250 rb; 7,5-8 jt 350 rb; >= 8 jt 500 rb. */
export const DEFAULT_BONUS_TIERS: BonusTier[] = [
  { min: 6_500_000, bonus: 150_000 },
  { min: 7_000_000, bonus: 250_000 },
  { min: 7_500_000, bonus: 350_000 },
  { min: 8_000_000, bonus: 500_000 },
];

export function addDaysIso(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Senin pada minggu tanggal ini. */
export function weekStartOf(date: string): string {
  const day = new Date(`${date}T00:00:00Z`).getUTCDay(); // 0 = Minggu
  return addDaysIso(date, day === 0 ? -6 : 1 - day);
}

/** Minggu (Senin) yang hari Minggu-nya jatuh di bulan ini: bonus minggu itu dibayar bersama gaji bulan ini. */
export function bonusWeeksOfMonth(month: string): string[] {
  const first = `${month}-01`;
  const weeks: string[] = [];
  let start = weekStartOf(first);
  for (;;) {
    const end = addDaysIso(start, 6);
    if (end.slice(0, 7) > month) break;
    if (end.slice(0, 7) === month) weeks.push(start);
    start = addDaysIso(start, 7);
  }
  return weeks;
}

export function monthRange(month: string): { from: string; to: string } {
  const [y, m] = month.split('-').map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { from: `${month}-01`, to: `${month}-${String(last).padStart(2, '0')}` };
}

export function teamBonus(omset: number, tiers: BonusTier[]): number {
  return [...tiers].sort((a, b) => b.min - a.min).find((t) => omset >= t.min)?.bonus ?? 0;
}

/** Tarif shift pada tanggal itu: tarif terakhir yang sudah berlaku. */
export function feeOn(template: Pick<ShiftTemplate, 'rates'> | undefined, date: string): number {
  const rate = [...(template?.rates ?? [])].filter((r) => r.effectiveFrom <= date).sort((a, b) => b.effectiveFrom.localeCompare(a.effectiveFrom))[0];
  return rate?.fee ?? 0;
}

const toMin = (clock: string) => {
  const m = /^(\d{1,2}):(\d{2})/.exec(clock);
  return m ? Number(m[1]) * 60 + Number(m[2]) : 0;
};

/** Lama shift dalam jam (shift yang melewati tengah malam ikut dihitung). */
export function shiftHours(start: string, end: string): number {
  let min = toMin(end) - toMin(start);
  if (min <= 0) min += 24 * 60;
  return min / 60;
}

/**
 * Gaji satu shift. Bila owner mengisi jam khusus yang lebih pendek dari jam shift (mis. datang 15:30 padahal
 * Kitchen 14:00-21:00), gaji dipotong per jam: tarif / lama shift x jam yang dijalani. Contoh: Rp 70.000 / 7 jam =
 * Rp 10.000 per jam; 15:30-21:00 = 5,5 jam -> Rp 55.000 (dibulatkan ke Rp 100). Jam yang lebih panjang tidak menambah gaji shift
 * (kelebihan jam dicatat sebagai lembur).
 */
export function shiftPay(
  template: Pick<ShiftTemplate, 'rates' | 'startTime' | 'endTime'> | undefined,
  entry: { date: string; startTime?: string | null; endTime?: string | null; lateMinutes?: number },
): { fee: number; fullFee: number; hours: number; fullHours: number } {
  const fullFee = feeOn(template, entry.date);
  if (!template) return { fee: fullFee, fullFee, hours: 0, fullHours: 0 };
  const fullHours = shiftHours(template.startTime, template.endTime);
  const planned = Math.min(fullHours, shiftHours(entry.startTime || template.startTime, entry.endTime || template.endTime));
  // Telat dari absen (bila diaktifkan owner) mengurangi jam yang dijalani.
  const hours = Math.max(0, planned - Math.max(0, entry.lateMinutes ?? 0) / 60);
  if (!(hours < fullHours) || fullHours <= 0) return { fee: fullFee, fullFee, hours: fullHours, fullHours };
  // Dibulatkan ke Rp 100 terdekat supaya mudah dibayar (mis. Rp 75.000 / 7 jam tidak bulat per jam).
  return { fee: Math.round((fullFee * hours) / fullHours / 100) * 100, fullFee, hours, fullHours };
}

export interface WeekBonus {
  weekStart: string;
  weekEnd: string;
  omset: number;
  omsetSource: 'pos' | 'manual';
  teamBonus: number;
  totalShifts: number;
  perShift: number;
  /** userId -> { shifts, bonus } */
  people: Record<string, { shifts: number; bonus: number; disqualified: boolean }>;
}

export function computeWeekBonus(week: BonusWeekInput, entries: ScheduleEntry[], tiers: BonusTier[]): WeekBonus {
  const weekEnd = addDaysIso(week.weekStart, 6);
  const counted = entries.filter((e) => e.status === 'masuk' && !e.pending && e.date >= week.weekStart && e.date <= weekEnd);
  const omset = week.omsetOverride ?? week.posOmset;
  const bonus = teamBonus(omset, tiers);
  const perShift = counted.length ? bonus / counted.length : 0;
  const people: WeekBonus['people'] = {};
  for (const e of counted) people[e.userId] = { shifts: (people[e.userId]?.shifts ?? 0) + 1, bonus: 0, disqualified: week.disqualified.includes(e.userId) };
  // Yang tidak memenuhi syarat tidak mendapat bagiannya; bagian orang lain tidak berubah (rumus per shift tetap).
  for (const p of Object.values(people)) p.bonus = p.disqualified ? 0 : Math.round(perShift * p.shifts);
  return { weekStart: week.weekStart, weekEnd, omset, omsetSource: week.omsetOverride === null ? 'pos' : 'manual', teamBonus: bonus, totalShifts: counted.length, perShift: Math.round(perShift), people };
}

export interface PayrollLine {
  date: string;
  templateId: string;
  templateName: string;
  fee: number;
  /** Diisi bila gaji shift dipotong per jam (jam khusus lebih pendek dari jam shift). */
  hours?: number;
  fullHours?: number;
  fullFee?: number;
  /** Menit telat dari absen yang ikut memotong (bila potong gaji karena telat aktif). */
  lateMinutes?: number;
}
export interface PersonPayroll {
  userId: string;
  name: string;
  role: string;
  shifts: PayrollLine[];
  /** Jumlah hari masuk (satu hari bisa berisi lebih dari satu shift). Sama dengan Hadir di Absensi. */
  workDays?: number;
  /** Shift terjadwal yang tidak dihitung (izin/sakit/tidak masuk). */
  absences: { date: string; templateName: string; status: ScheduleStatus; note: string }[];
  /** Shift hari ini/mendatang yang belum ada absennya: belum dibayar sampai ia absen. */
  pending?: { date: string; templateName: string }[];
  gross: number;
  overtime: { date: string; templateName: string; hours: number; rate: number; amount: number; note: string }[];
  overtimeTotal: number;
  kasbon: Kasbon[];
  kasbonTotal: number;
  bonuses: { weekStart: string; weekEnd: string; shifts: number; bonus: number; disqualified: boolean }[];
  bonusTotal: number;
  takeHome: number;
}

/** Catatan pada jadwal "masuk" yang lewat tanpa absen (diperlakukan sebagai tidak masuk, tidak dibayar). */
export const NO_ATTENDANCE_NOTE = 'Tidak absen';

/**
 * Gaji mengikuti absen, dengan aturan yang sama seperti rekap Absensi, untuk setiap jadwal "masuk":
 * - ada absen hari itu: dibayar;
 * - orang itu juga tercatat izin/sakit/alpa hari itu: ikut status tersebut (tidak dibayar);
 * - sebelum absensi dihitung (`countFrom`): dianggap masuk;
 * - sudah lewat tanpa absen: tidak masuk ("Tidak absen", tidak dibayar);
 * - hari ini/mendatang tanpa absen: belum dinilai (`pending`), belum dibayar.
 * `attended` berisi kunci `tanggal|userId` yang ada absennya. countFrom null = absensi tidak dipakai: ikut jadwal saja.
 */
export function applyAttendance<T extends { date: string; userId: string; status: ScheduleStatus; note: string; pending?: boolean }>(
  entries: T[],
  opts: { countFrom: string | null; today: string; attended: Set<string> },
): T[] {
  const from = opts.countFrom;
  if (!from) return entries;
  const rank = { sakit: 3, izin: 2, alpa: 1, masuk: 0 } as const;
  const leave = new Map<string, ScheduleStatus>();
  for (const e of entries) {
    const k = `${e.date}|${e.userId}`;
    if (e.status !== 'masuk' && rank[e.status] > rank[leave.get(k) ?? 'masuk']) leave.set(k, e.status);
  }
  return entries.map((e) => {
    const k = `${e.date}|${e.userId}`;
    if (e.status !== 'masuk' || opts.attended.has(k)) return e;
    const off = leave.get(k);
    if (off) return { ...e, status: off, note: '' };
    if (e.date < from) return e;
    if (e.date < opts.today) return { ...e, status: 'alpa' as const, note: NO_ATTENDANCE_NOTE };
    return { ...e, pending: true };
  });
}

export function computePayroll(input: {
  month: string;
  users: { id: string; name: string; role: string }[];
  templates: ShiftTemplate[];
  entries: ScheduleEntry[];
  kasbon: Kasbon[];
  weeks: WeekBonus[];
}): PersonPayroll[] {
  const { from, to } = monthRange(input.month);
  const tpl = new Map(input.templates.map((t) => [t.id, t]));
  const inMonth = input.entries.filter((e) => e.date >= from && e.date <= to);
  const ids = new Set([...inMonth.map((e) => e.userId), ...input.kasbon.map((k) => k.userId), ...input.weeks.flatMap((w) => Object.keys(w.people))]);
  return input.users
    .filter((u) => ids.has(u.id))
    .map((u) => {
      const mine = inMonth.filter((e) => e.userId === u.id).sort((a, b) => a.date.localeCompare(b.date) || (tpl.get(a.templateId)?.sort ?? 0) - (tpl.get(b.templateId)?.sort ?? 0));
      const shifts: PayrollLine[] = mine
        .filter((e) => e.status === 'masuk' && !e.pending)
        .map((e) => {
          const pay = shiftPay(tpl.get(e.templateId), e);
          const line: PayrollLine = { date: e.date, templateId: e.templateId, templateName: tpl.get(e.templateId)?.name ?? 'Shift', fee: pay.fee };
          return pay.fee < pay.fullFee ? { ...line, hours: pay.hours, fullHours: pay.fullHours, fullFee: pay.fullFee, ...(e.lateMinutes ? { lateMinutes: e.lateMinutes } : {}) } : line;
        });
      const pending = mine.filter((e) => e.status === 'masuk' && e.pending).map((e) => ({ date: e.date, templateName: tpl.get(e.templateId)?.name ?? 'Shift' }));
      const absences = mine.filter((e) => e.status !== 'masuk').map((e) => ({ date: e.date, templateName: tpl.get(e.templateId)?.name ?? 'Shift', status: e.status, note: e.note }));
      const kasbon = input.kasbon.filter((k) => k.userId === u.id && k.date >= from && k.date <= to).sort((a, b) => a.date.localeCompare(b.date));
      const bonuses = input.weeks.filter((w) => w.people[u.id]).map((w) => ({ weekStart: w.weekStart, weekEnd: w.weekEnd, ...w.people[u.id] }));
      const gross = shifts.reduce((n, s) => n + s.fee, 0);
      // Lembur hanya untuk shift yang benar-benar masuk.
      const overtime = mine
        .filter((e) => e.status === 'masuk' && !e.pending && (e.overtimeHours ?? 0) > 0)
        .map((e) => ({ date: e.date, templateName: tpl.get(e.templateId)?.name ?? 'Shift', hours: e.overtimeHours!, rate: e.overtimeRate ?? 0, amount: Math.round(e.overtimeHours! * (e.overtimeRate ?? 0)), note: e.overtimeNote ?? '' }));
      const overtimeTotal = overtime.reduce((n, o) => n + o.amount, 0);
      const kasbonTotal = kasbon.reduce((n, k) => n + k.amount, 0);
      const bonusTotal = bonuses.reduce((n, b) => n + b.bonus, 0);
      return { userId: u.id, name: u.name, role: u.role, shifts, workDays: new Set(shifts.map((x) => x.date)).size, absences, pending, gross, overtime, overtimeTotal, kasbon, kasbonTotal, bonuses, bonusTotal, takeHome: gross + overtimeTotal - kasbonTotal + bonusTotal };
    });
}
