import { expect, it } from 'vitest';
import { applyAttendance, bonusWeeksOfMonth, computePayroll, shiftPay, computeWeekBonus, DEFAULT_BONUS_TIERS, feeOn, teamBonus, weekStartOf, type ScheduleEntry, type ShiftTemplate } from './payroll';

const shift1: ShiftTemplate = { id: 's1', name: 'Shift 1', startTime: '09:00', endTime: '16:00', role: 'barista', sort: 0, active: true, rates: [{ fee: 75000, effectiveFrom: '2026-01-01' }, { fee: 80000, effectiveFrom: '2026-11-16' }] };
const kitchen: ShiftTemplate = { id: 'k', name: 'Kitchen', startTime: '14:00', endTime: '21:00', role: 'kitchen', sort: 2, active: true, rates: [{ fee: 70000, effectiveFrom: '2026-01-01' }] };
let n = 0;
const entry = (userId: string, date: string, templateId = 's1', status: ScheduleEntry['status'] = 'masuk'): ScheduleEntry => ({ id: `e${n++}`, date, templateId, userId, userName: userId, status, note: '' });

it('tingkat bonus sesuai PDF', () => {
  expect(teamBonus(6_499_999, DEFAULT_BONUS_TIERS)).toBe(0);
  expect(teamBonus(6_500_000, DEFAULT_BONUS_TIERS)).toBe(150_000);
  expect(teamBonus(7_250_000, DEFAULT_BONUS_TIERS)).toBe(250_000);
  expect(teamBonus(7_999_999, DEFAULT_BONUS_TIERS)).toBe(350_000);
  expect(teamBonus(12_000_000, DEFAULT_BONUS_TIERS)).toBe(500_000);
});

it('contoh PDF: bonus 250 rb, 20 shift -> 12.500/shift; Daffa 6, Restu 5, Bila 4, Ila 5', () => {
  const week = '2026-11-02'; // Senin
  const days = Array.from({ length: 7 }, (_, i) => `2026-11-0${2 + i}`);
  const entries = [
    ...days.slice(0, 6).map((d) => entry('daffa', d)),
    ...days.slice(0, 5).map((d) => entry('restu', d)),
    ...days.slice(0, 4).map((d) => entry('bila', d, 'k')),
    ...days.slice(0, 5).map((d) => entry('ila', d, 'k')),
    entry('restu', days[6], 's1', 'sakit'),
  ];
  const w = computeWeekBonus({ weekStart: week, posOmset: 7_200_000, omsetOverride: null, disqualified: [] }, entries, DEFAULT_BONUS_TIERS);
  expect(w).toMatchObject({ teamBonus: 250_000, totalShifts: 20, perShift: 12_500, omsetSource: 'pos' });
  expect(Object.fromEntries(Object.entries(w.people).map(([k, v]) => [k, v.bonus]))).toEqual({ daffa: 75_000, restu: 62_500, bila: 50_000, ila: 62_500 });
  // Omset manual & tidak memenuhi syarat: bagian orang lain tidak berubah.
  const w2 = computeWeekBonus({ weekStart: week, posOmset: 7_200_000, omsetOverride: 8_100_000, disqualified: ['bila'] }, entries, DEFAULT_BONUS_TIERS);
  expect(w2.teamBonus).toBe(500_000);
  expect(w2.people.bila).toEqual({ shifts: 4, bonus: 0, disqualified: true });
  expect(w2.people.daffa.bonus).toBe(150_000);
});

it('minggu & tarif: Senin sebagai awal minggu, bonus ikut bulan hari Minggu-nya, tarif berlaku per tanggal', () => {
  expect(weekStartOf('2026-11-08')).toBe('2026-11-02'); // Minggu -> Senin sebelumnya
  expect(weekStartOf('2026-11-02')).toBe('2026-11-02');
  // November 2026: Minggu jatuh pada 1, 8, 15, 22, 29.
  expect(bonusWeeksOfMonth('2026-11')).toEqual(['2026-10-26', '2026-11-02', '2026-11-09', '2026-11-16', '2026-11-23']);
  expect(feeOn(shift1, '2026-11-15')).toBe(75000);
  expect(feeOn(shift1, '2026-11-16')).toBe(80000);
});

it('gaji bulanan = shift masuk x tarif - kasbon + bonus; izin/sakit tidak dihitung', () => {
  const entries = [entry('daffa', '2026-11-03'), entry('daffa', '2026-11-16'), entry('daffa', '2026-11-17', 's1', 'izin'), entry('bila', '2026-11-03', 'k'), entry('daffa', '2026-10-30')];
  const week = computeWeekBonus({ weekStart: '2026-11-02', posOmset: 7_000_000, omsetOverride: null, disqualified: [] }, entries, DEFAULT_BONUS_TIERS);
  const res = computePayroll({
    month: '2026-11',
    users: [{ id: 'daffa', name: 'Daffa', role: 'barista' }, { id: 'bila', name: 'Bila', role: 'kitchen' }, { id: 'kosong', name: 'Kosong', role: 'barista' }],
    templates: [shift1, kitchen],
    entries,
    kasbon: [{ id: 'k1', userId: 'daffa', date: '2026-11-05', amount: 50000, note: 'bensin' }, { id: 'k2', userId: 'daffa', date: '2026-11-20', amount: 30000, note: '' }, { id: 'k3', userId: 'daffa', date: '2026-10-20', amount: 99999, note: 'bulan lalu' }],
    weeks: [week],
  });
  expect(res.map((p) => p.name)).toEqual(['Daffa', 'Bila']);
  const daffa = res[0];
  expect(daffa.shifts.map((s) => s.fee)).toEqual([75000, 80000]);
  expect(daffa.absences).toEqual([{ date: '2026-11-17', templateName: 'Shift 1', status: 'izin', note: '' }]);
  expect(daffa).toMatchObject({ gross: 155000, kasbonTotal: 80000, bonusTotal: 125000, takeHome: 155000 - 80000 + 125000 });
  expect(res[1]).toMatchObject({ gross: 70000, bonusTotal: 125000 });
});

it('lembur: jam x tarif saat dicatat, masuk gaji; lembur di hari izin tidak dibayar', () => {
  const lembur = { ...entry('restu', '2026-11-04'), overtimeHours: 2, overtimeRate: 10_000, overtimeNote: 'sampai 18:00' };
  const izin = { ...entry('restu', '2026-11-05', 's1', 'izin'), overtimeHours: 1, overtimeRate: 10_000 };
  const setengah = { ...entry('restu', '2026-11-06'), overtimeHours: 1.5, overtimeRate: 12_000 };
  const [restu] = computePayroll({ month: '2026-11', users: [{ id: 'restu', name: 'Restu', role: 'barista' }], templates: [shift1], entries: [lembur, izin, setengah], kasbon: [], weeks: [] });
  expect(restu.overtime).toEqual([
    { date: '2026-11-04', templateName: 'Shift 1', hours: 2, rate: 10_000, amount: 20_000, note: 'sampai 18:00' },
    { date: '2026-11-06', templateName: 'Shift 1', hours: 1.5, rate: 12_000, amount: 18_000, note: '' },
  ]);
  expect(restu).toMatchObject({ gross: 150_000, overtimeTotal: 38_000, takeHome: 188_000 });
});

it('gaji mengikuti absen: sebelum absensi dipakai dianggap masuk, setelahnya tanpa absen = tidak masuk, hari ini belum dinilai', () => {
  const e = (date: string, status: ScheduleEntry['status'] = 'masuk'): ScheduleEntry => ({ id: date, date, templateId: 't', userId: 'u', userName: 'U', status, note: '' });
  const out = applyAttendance([e('2026-11-03'), e('2026-11-06'), e('2026-11-07'), e('2026-11-08', 'sakit'), e('2026-11-10')], {
    countFrom: '2026-11-06',
    today: '2026-11-10',
    attended: new Set(['2026-11-07|u']),
  });
  expect(out.map((x) => [x.date, x.status, x.note, !!x.pending])).toEqual([
    ['2026-11-03', 'masuk', '', false],
    ['2026-11-06', 'alpa', 'Tidak absen', false],
    ['2026-11-07', 'masuk', '', false],
    ['2026-11-08', 'sakit', '', false],
    // Hari ini belum absen: belum dinilai, belum dibayar.
    ['2026-11-10', 'masuk', '', true],
  ]);
  expect(applyAttendance([e('2026-11-06')], { countFrom: null, today: '2026-11-10', attended: new Set() })[0].status).toBe('masuk');
});

it('gaji = absensi: dua shift sehari dihitung 2 shift tapi 1 hari; sakit di hari yang sama tanpa absen menggugurkan shift masuknya', () => {
  const tpl: ShiftTemplate[] = [
    { id: 's1', name: 'Shift 1', startTime: '09:00', endTime: '16:00', role: null, sort: 0, active: true, rates: [{ fee: 70000, effectiveFrom: '2026-01-01' }] },
    { id: 's2', name: 'Shift 2', startTime: '15:00', endTime: '22:00', role: null, sort: 1, active: true, rates: [{ fee: 75000, effectiveFrom: '2026-01-01' }] },
  ];
  const e = (date: string, templateId: string, status: ScheduleEntry['status'] = 'masuk') => ({ id: `${date}${templateId}`, date, templateId, userId: 'd', userName: 'Daffa', status, note: '' });
  const entries = applyAttendance(
    // 2 Nov: masuk Shift 1 + sakit Shift 2, sebelum absensi dihitung; 7 Nov: dua shift dan absen; 30 Nov (hari ini): belum absen.
    [e('2026-11-02', 's1'), e('2026-11-02', 's2', 'sakit'), e('2026-11-07', 's1'), e('2026-11-07', 's2'), e('2026-11-30', 's1')],
    { countFrom: '2026-11-06', today: '2026-11-30', attended: new Set(['2026-11-07|d']) },
  );
  const [p] = computePayroll({ month: '2026-11', users: [{ id: 'd', name: 'Daffa', role: 'barista' }], templates: tpl, entries, kasbon: [], weeks: [] });
  expect(p.shifts.map((x) => `${x.date} ${x.templateName}`)).toEqual(['2026-11-07 Shift 1', '2026-11-07 Shift 2']);
  expect(p.workDays).toBe(1);
  expect(p.pending).toEqual([{ date: '2026-11-30', templateName: 'Shift 1' }]);
  expect(p.absences.map((a) => [a.date, a.status])).toEqual([['2026-11-02', 'sakit'], ['2026-11-02', 'sakit']]);
  expect(p.gross).toBe(145000);
});

it('jam khusus lebih pendek: gaji shift dipotong per jam dari tarif & lama shift; lebih panjang tidak menambah', () => {
  const kitchen: ShiftTemplate = { id: 'k', name: 'Kitchen', startTime: '14:00', endTime: '21:00', role: 'kitchen', sort: 0, active: true, rates: [{ fee: 70000, effectiveFrom: '2026-01-01' }] };
  expect(shiftPay(kitchen, { date: '2026-12-10' })).toEqual({ fee: 70000, fullFee: 70000, hours: 7, fullHours: 7 });
  expect(shiftPay(kitchen, { date: '2026-12-10', startTime: '15:30' })).toEqual({ fee: 55000, fullFee: 70000, hours: 5.5, fullHours: 7 });
  expect(shiftPay(kitchen, { date: '2026-12-10', startTime: '14:00', endTime: '20:15' }).fee).toBe(62500);
  expect(shiftPay(kitchen, { date: '2026-12-10', startTime: '13:00', endTime: '21:00' }).fee).toBe(70000);
  const night: ShiftTemplate = { ...kitchen, startTime: '18:00', endTime: '02:00', rates: [{ fee: 80000, effectiveFrom: '2026-01-01' }] };
  expect(shiftPay(night, { date: '2026-12-10', startTime: '20:00' })).toMatchObject({ fee: 60000, hours: 6, fullHours: 8 });
  // Tarif tidak bulat per jam dibulatkan ke Rp 100: Rp 75.000 x 5,5 / 7 = 58.928,6 -> 58.900.
  expect(shiftPay({ ...kitchen, startTime: '15:00', endTime: '22:00', rates: [{ fee: 75000, effectiveFrom: '2026-01-01' }] }, { date: '2026-12-10', endTime: '20:30' }).fee).toBe(58900);

  const e = (date: string, startTime: string | null = null): ScheduleEntry => ({ id: date, date, templateId: 'k', userId: 'b', userName: 'Bila', status: 'masuk', note: '', startTime });
  const [p] = computePayroll({ month: '2026-12', users: [{ id: 'b', name: 'Bila', role: 'kitchen' }], templates: [kitchen], entries: [e('2026-12-01'), e('2026-12-02', '15:30')], kasbon: [], weeks: [] });
  expect(p.gross).toBe(125000);
  expect(p.shifts[1]).toMatchObject({ fee: 55000, hours: 5.5, fullHours: 7, fullFee: 70000 });
  expect(p.shifts[0].hours).toBeUndefined();
});

it('potong karena telat (bila diaktifkan): menit telat mengurangi jam; digabung dengan jam khusus', () => {
  const kitchen: ShiftTemplate = { id: 'k', name: 'Kitchen', startTime: '14:00', endTime: '21:00', role: 'kitchen', sort: 0, active: true, rates: [{ fee: 70000, effectiveFrom: '2026-01-01' }] };
  expect(shiftPay(kitchen, { date: '2026-12-10', lateMinutes: 60 })).toMatchObject({ fee: 60000, hours: 6 });
  expect(shiftPay(kitchen, { date: '2026-12-10', lateMinutes: 0 }).fee).toBe(70000);
  // Jam khusus 15:30 dan telat 30 menit dari 15:30: 5 jam -> Rp 50.000.
  expect(shiftPay(kitchen, { date: '2026-12-10', startTime: '15:30', lateMinutes: 30 })).toMatchObject({ fee: 50000, hours: 5 });
  // Jam lebih panjang tidak menambah, telat tetap memotong dari jam shift normal.
  expect(shiftPay(kitchen, { date: '2026-12-10', startTime: '13:00', lateMinutes: 60 }).fee).toBe(60000);
});

