import { ArrowRight, CalendarCheck2 } from 'lucide-react';
import { useMemo } from 'react';
import { formatTime, lateLabel } from '@mourden/shared';
import { cx } from '../../components/ui';
import { summarizeAttendance, type DayState } from '../../lib/attendance-summary';
import { formatDateLabel, today, useApi } from './hooks';

interface TodayData {
  timezone: string;
  today: string;
  countFrom: string | null;
  settings: { enabled: boolean };
  staff: { id: string; name: string }[];
  rows: { userId: string; date: string; clockedAt: string; lateMinutes: number }[];
  schedule: { userId: string; date: string; status: 'masuk' | 'izin' | 'sakit' | 'alpa' }[];
}

const ORDER: Partial<Record<DayState, number>> = { telat: 0, belum: 1, 'tidak-hadir': 2, tepat: 3, sakit: 4, izin: 5, alpa: 6 };

/**
 * Jembatan Jadwal ↔ Absensi: siapa yang terjadwal hari ini dan status absennya (sudah, telat, belum, izin/sakit).
 * Tampil di atas tab Jadwal & Absensi; ketuk untuk pindah ke tab lainnya.
 */
export function TeamToday({ onOpen, openLabel }: { onOpen: () => void; openLabel: string }) {
  const day = today();
  const { data } = useApi<TodayData>(`/attendance?from=${day}&to=${day}`);
  const people = useMemo(() => {
    if (!data) return [];
    const sum = summarizeAttendance({ dates: [data.today], today: data.today, countFrom: data.countFrom, staff: data.staff, rows: data.rows, schedule: data.schedule ?? [] });
    return data.staff
      .map((u, i) => ({ ...u, state: sum[i].days[0].state, row: data.rows.find((r) => r.userId === u.id) }))
      .filter((p) => p.state !== 'libur' && p.state !== 'kosong')
      .sort((a, b) => (ORDER[a.state] ?? 9) - (ORDER[b.state] ?? 9) || a.name.localeCompare(b.name));
  }, [data]);
  if (!data || !data.settings.enabled) return null;

  const present = people.filter((p) => p.state === 'tepat' || p.state === 'telat').length;
  const expected = people.filter((p) => p.state === 'tepat' || p.state === 'telat' || p.state === 'belum' || p.state === 'tidak-hadir').length;
  const pct = expected ? present / expected : 0;

  return (
    <section className="tile animate-rise mb-4 overflow-hidden p-0">
      <div className="flex flex-wrap items-center gap-4 p-4">
        <div className="relative grid size-14 shrink-0 place-items-center">
          <svg viewBox="0 0 36 36" className="absolute inset-0 -rotate-90" aria-hidden="true">
            <circle cx="18" cy="18" r="15.5" fill="none" stroke="var(--surface-3)" strokeWidth="4" />
            <circle cx="18" cy="18" r="15.5" fill="none" stroke="var(--success)" strokeWidth="4" strokeLinecap="round" strokeDasharray={`${pct * 97.4} 97.4`} className="transition-[stroke-dasharray] duration-700" />
          </svg>
          <span className="text-sm font-extrabold tabular">
            {present}/{expected}
          </span>
        </div>
        <div className="min-w-0 flex-1">
          <p className="font-bold">
            <CalendarCheck2 className="mr-1.5 inline size-4 align-[-2px] text-fg-muted" />
            Hari ini · <span className="capitalize">{formatDateLabel(data.today)}</span>
          </p>
          <p className="text-sm text-fg-muted">
            {people.length === 0
              ? 'Belum ada yang dijadwalkan masuk hari ini.'
              : `${present} dari ${expected} sudah absen${people.some((p) => p.state === 'telat') ? `, ${people.filter((p) => p.state === 'telat').length} telat` : ''}${people.some((p) => p.state === 'sakit' || p.state === 'izin') ? `, ${people.filter((p) => p.state === 'sakit' || p.state === 'izin').length} izin/sakit` : ''}.`}
          </p>
        </div>
        <button onClick={onOpen} className="press flex items-center gap-1 text-sm font-semibold text-primary max-sm:ml-[4.5rem] max-sm:basis-full">
          {openLabel} <ArrowRight className="size-4" />
        </button>
      </div>
      {people.length > 0 && (
        <ul className="no-scrollbar flex gap-2 overflow-x-auto border-t border-line bg-surface-2/60 px-4 py-3">
          {people.map((p) => {
            const t =
              p.state === 'tepat'
                ? { cls: 'bg-success/12 text-success', text: `Masuk ${formatTime(p.row!.clockedAt, data.timezone)}` }
                : p.state === 'telat'
                  ? { cls: 'bg-warning/15 text-[#8a5a00]', text: `${lateLabel(p.row!.lateMinutes)} · ${formatTime(p.row!.clockedAt, data.timezone)}` }
                  : p.state === 'sakit' || p.state === 'izin'
                    ? { cls: 'bg-primary/10 text-primary', text: p.state === 'sakit' ? 'Sakit' : 'Izin' }
                    : p.state === 'alpa' || p.state === 'tidak-hadir'
                      ? { cls: 'bg-danger/10 text-danger', text: 'Tidak masuk' }
                      : { cls: 'border border-dashed border-line-strong text-fg-muted', text: 'Belum absen' };
            return (
              <li key={p.id} className="flex shrink-0 items-center gap-2 rounded-2xl bg-surface py-1.5 pr-3 pl-1.5 shadow-card">
                <span className="grid size-8 place-items-center rounded-xl bg-[var(--lime)] text-xs font-extrabold text-[var(--lime-ink)]">{p.name.slice(0, 2).toUpperCase()}</span>
                <span className="text-sm font-semibold">{p.name}</span>
                <span className={cx('rounded-full px-2 py-0.5 text-xs font-semibold whitespace-nowrap', t.cls)}>{t.text}</span>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
