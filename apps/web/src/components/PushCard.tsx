import { BellOff, BellRing, ClipboardCheck, Send, Smartphone, Store } from 'lucide-react';
import { useEffect, useState } from 'react';
import { errorMessage } from '../lib/api';
import { disablePush, enablePush, pushState, testPush, type PushState } from '../lib/push';
import { toast } from './feedback';
import { Button, cx } from './ui';

const HIDE_KEY = 'mourden.pushBanner.hidden';

const HINT: Partial<Record<PushState, string>> = {
  'needs-install':
    'Di iPhone/iPad, notifikasi hanya bisa dari aplikasi di layar utama (iOS 16.4 ke atas). Buka situs ini di Safari, tekan Bagikan → Tambah ke Layar Utama, lalu buka Mourden POS dari ikon itu dan tekan Nyalakan di sini.',
  denied: 'Izin notifikasi untuk aplikasi ini diblokir. Buka pengaturan HP (atau ikon gembok di Chrome), izinkan Notifikasi untuk Mourden POS, lalu tekan Nyalakan lagi.',
  unsupported: 'Browser ini belum mendukung notifikasi aplikasi. Pakai Chrome di Android, atau Safari di iPhone (iOS 16.4+) lewat ikon di layar utama.',
};

/**
 * Notifikasi aplikasi di HP owner: diberi tahu (seperti notifikasi sosmed) saat hitungan opname karyawan janggal
 * dan ditahan. `compact` = ajakan singkat di halaman Stok yang hilang setelah aktif; `full` = kontrol di Pengaturan.
 */
export function PushCard({ compact = false }: { compact?: boolean }) {
  const [state, setState] = useState<PushState | null>(null);
  const [busy, setBusy] = useState<'' | 'on' | 'off' | 'test' | 'opname' | 'closing'>('');
  const [hidden, setHidden] = useState(() => compact && localStorage.getItem(HIDE_KEY) === '1');
  useEffect(() => {
    pushState()
      .then(setState)
      .catch(() => setState('off'));
  }, []);

  const run = async (kind: 'on' | 'off' | 'test' | 'opname' | 'closing') => {
    setBusy(kind);
    try {
      if (kind === 'test' || kind === 'opname' || kind === 'closing') {
        const sent = await testPush(kind === 'test' ? 'basic' : kind);
        toast(sent ? `Notifikasi uji dikirim ke ${sent} HP. Cek layar HP Anda.` : 'Belum ada HP yang terdaftar.', sent ? 'success' : 'error');
        return;
      }
      const next = kind === 'on' ? await enablePush() : await disablePush();
      setState(next);
      if (next === 'on') toast('Notifikasi aktif di HP ini');
      else if (kind === 'off') toast('Notifikasi dimatikan di HP ini', 'info');
    } catch (e) {
      toast(errorMessage(e), 'error');
    } finally {
      setBusy('');
    }
  };

  if (state === null || (compact && (hidden || state === 'on' || state === 'unsupported'))) return null;
  const on = state === 'on';
  const hint = HINT[state];
  return (
    <section className={cx('animate-rise flex flex-col gap-3 rounded-3xl border p-4', on ? 'border-success/25 bg-success/6' : 'border-primary/25 bg-surface shadow-card')}>
      <div className="flex items-start gap-3">
        <span className={cx('grid size-11 shrink-0 place-items-center rounded-2xl text-white', on ? 'bg-grad-success' : 'bg-grad-accent')}>
          {on ? <BellRing className="size-5" /> : <Smartphone className="size-5" />}
        </span>
        <div className="min-w-0 flex-1">
          <p className="font-bold">{on ? 'Notifikasi aktif di HP ini' : 'Dapat notifikasi di HP ini'}</p>
          <p className="mt-0.5 text-sm text-fg-muted">
            {on
              ? 'HP ini diberi tahu saat toko ditutup (penjualan, kas, kondisi SO) dan bila hitungan opname karyawan janggal ditahan. Tekan notifikasinya untuk langsung ke bagian yang perlu dicek.'
              : 'Seperti notifikasi sosmed: ringkasan saat toko ditutup (penjualan, kas sesuai atau tidak, SO aman atau tidak) dan pemberitahuan bila hitungan opname karyawan janggal, tanpa perlu membuka aplikasi.'}
          </p>
        </div>
      </div>
      {hint && <p className="rounded-2xl bg-surface-2 px-3.5 py-2.5 text-xs text-fg-muted">{hint}</p>}
      <div className="flex flex-wrap gap-2">
        {on ? (
          <>
            <Button size="sm" variant="outline" icon={<Send className="size-4" />} loading={busy === 'test'} onClick={() => void run('test')}>
              Kirim notifikasi uji
            </Button>
            {!compact && (
              <Button size="sm" variant="outline" icon={<ClipboardCheck className="size-4" />} loading={busy === 'opname'} onClick={() => void run('opname')}>
                Tes notifikasi SO janggal
              </Button>
            )}
            {!compact && (
              <Button size="sm" variant="outline" icon={<Store className="size-4" />} loading={busy === 'closing'} onClick={() => void run('closing')}>
                Tes notifikasi tutup toko
              </Button>
            )}
            <Button size="sm" variant="ghost" icon={<BellOff className="size-4" />} loading={busy === 'off'} onClick={() => void run('off')}>
              Matikan di HP ini
            </Button>
          </>
        ) : (
          state !== 'unsupported' && (
            <Button size="sm" icon={<BellRing className="size-4" />} loading={busy === 'on'} disabled={state === 'needs-install'} onClick={() => void run('on')}>
              Nyalakan notifikasi
            </Button>
          )
        )}
        {compact && (
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              localStorage.setItem(HIDE_KEY, '1');
              setHidden(true);
            }}
          >
            Nanti saja
          </Button>
        )}
      </div>
    </section>
  );
}
