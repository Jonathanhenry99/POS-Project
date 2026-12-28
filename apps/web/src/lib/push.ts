// Notifikasi aplikasi (Web Push) di HP owner: menyalakan, mematikan, dan memeriksa status di perangkat ini.
import { api } from './api';
import { isAppleMobile, isAppMode } from './install';

export type PushState =
  /** Browser tidak mendukung notifikasi aplikasi. */
  | 'unsupported'
  /** iPhone/iPad: notifikasi hanya bisa dari ikon aplikasi di layar utama (iOS 16.4+). */
  | 'needs-install'
  /** Izin notifikasi ditolak di pengaturan browser/HP. */
  | 'denied'
  | 'off'
  | 'on';

export function pushSupported(): boolean {
  return typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
}

function keyBytes(base64url: string): Uint8Array<ArrayBuffer> {
  const pad = '='.repeat((4 - (base64url.length % 4)) % 4);
  const raw = atob((base64url + pad).replace(/-/g, '+').replace(/_/g, '/'));
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

async function registration(): Promise<ServiceWorkerRegistration | null> {
  if (!('serviceWorker' in navigator)) return null;
  // Tunggu service worker aktif, tapi jangan menggantung bila belum terdaftar (mis. mode pengembangan).
  return Promise.race([navigator.serviceWorker.ready, new Promise<null>((r) => setTimeout(() => r(null), 4000))]);
}

export async function pushState(): Promise<PushState> {
  if (!pushSupported()) return isAppleMobile() && !isAppMode() ? 'needs-install' : 'unsupported';
  if (Notification.permission === 'denied') return 'denied';
  const reg = await registration();
  const sub = await reg?.pushManager.getSubscription();
  if (!sub || Notification.permission !== 'granted') return 'off';
  // Langganan ada di HP ini; pastikan server juga mengenalnya (mis. setelah data dihapus atau HP ganti akun).
  const { endpoints } = await api<{ endpoints: string[] }>('/push/key');
  return endpoints.includes(sub.endpoint) ? 'on' : 'off';
}

/** Minta izin lalu daftarkan HP ini. Harus dipanggil dari sentuhan pengguna (syarat iOS). */
export async function enablePush(): Promise<PushState> {
  if (!pushSupported()) return isAppleMobile() && !isAppMode() ? 'needs-install' : 'unsupported';
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') return permission === 'denied' ? 'denied' : 'off';
  const reg = await registration();
  if (!reg) throw new Error('Aplikasi belum siap. Tutup lalu buka lagi aplikasinya, kemudian coba lagi.');
  const { publicKey } = await api<{ publicKey: string }>('/push/key');
  let sub = await reg.pushManager.getSubscription();
  // Kunci server berganti (jarang): langganan lama tidak berlaku lagi.
  if (sub && sub.options.applicationServerKey) {
    const current = new Uint8Array(sub.options.applicationServerKey);
    const wanted = keyBytes(publicKey);
    if (current.length !== wanted.length || current.some((b, i) => b !== wanted[i])) {
      await sub.unsubscribe();
      sub = null;
    }
  }
  sub ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(publicKey) });
  const json = sub.toJSON();
  await api('/push/subscribe', { method: 'POST', body: { endpoint: sub.endpoint, keys: json.keys } });
  return 'on';
}

export async function disablePush(): Promise<PushState> {
  const reg = await registration();
  const sub = await reg?.pushManager.getSubscription();
  if (sub) {
    await api('/push/unsubscribe', { method: 'POST', body: { endpoint: sub.endpoint } });
    await sub.unsubscribe();
  }
  return 'off';
}

/** basic = cek HP berbunyi; opname/closing = contoh notifikasi SO janggal / tutup toko (tidak mengubah data). */
export async function testPush(kind: 'basic' | 'opname' | 'closing' = 'basic'): Promise<number> {
  const r = await api<{ sent: number }>('/push/test', { method: 'POST', body: { kind } });
  return r.sent;
}
