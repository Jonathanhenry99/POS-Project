// Notifikasi aplikasi (Web Push) ke HP owner, mis. hitungan opname karyawan yang ditahan. Muncul seperti notifikasi
// aplikasi lain di HP (PWA yang sudah di-install); saat ditap, aplikasi membuka alamat di dalam pesan.
import webpush from 'web-push';
import { STATION_LABEL, type Station } from '@mourden/shared';
import { pool } from './db';
import { background } from './notify';

export interface PushMessage {
  title: string;
  body: string;
  /** Alamat di dalam aplikasi yang dibuka saat notifikasi ditap, mis. /stok?station=bar&cek=1. */
  url: string;
  /** Notifikasi dengan tag sama menggantikan yang lama (tidak menumpuk). */
  tag?: string;
}

interface Keys {
  publicKey: string;
  privateKey: string;
  subject: string;
}
interface Target {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}
export type PushSender = (to: Target, payload: string, keys: Keys) => Promise<{ ok: boolean; gone?: boolean; detail?: string }>;

const webPushSender: PushSender = async (to, payload, k) => {
  try {
    await webpush.sendNotification(to, payload, { vapidDetails: { subject: k.subject || 'mailto:pos@localhost.invalid', publicKey: k.publicKey, privateKey: k.privateKey }, TTL: 12 * 3600, urgency: 'high', timeout: 8000 });
    return { ok: true };
  } catch (e) {
    const status = (e as { statusCode?: number }).statusCode;
    // 404/410: langganan sudah tidak berlaku (notifikasi dimatikan / aplikasi dihapus) -> dibuang.
    return { ok: false, gone: status === 404 || status === 410, detail: `${status ?? ''} ${e instanceof Error ? e.message : ''}`.trim().slice(0, 200) };
  }
};

let sender: PushSender = webPushSender;
/** Dipakai tes untuk mengganti pengirim. */
export function setPushSender(s: PushSender | null) {
  sender = s ?? webPushSender;
}

/** Kunci VAPID server; dibuat sekali lalu disimpan. `subject` = alamat aplikasi dari permintaan pertama. */
export async function vapidKeys(subjectHint?: string): Promise<Keys> {
  const read = async () => (await pool.query<Keys>('select public_key as "publicKey", private_key as "privateKey", subject from push_keys where id = 1')).rows[0];
  let k = await read();
  if (!k) {
    const fresh = webpush.generateVAPIDKeys();
    await pool.query('insert into push_keys (id, public_key, private_key, subject) values (1, $1, $2, $3) on conflict (id) do nothing', [fresh.publicKey, fresh.privateKey, subjectHint ?? '']);
    k = await read();
  }
  if (subjectHint && !k.subject) {
    await pool.query("update push_keys set subject = $1 where id = 1 and subject = ''", [subjectHint]);
    k = { ...k, subject: subjectHint };
  }
  return k;
}

const numId = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 1 });

export interface HeldCount {
  name: string;
  unit: string;
  counted: number;
  system: number;
  diff: number;
}

/** Isi notifikasi ke HP owner untuk hitungan opname karyawan yang ditahan (juga dipakai notifikasi contoh). */
export function opnameHeldMessage(st: Station, by: string, held: HeldCount[]): PushMessage {
  const list = held.slice(0, 4).map((h) => `• ${h.name}: dihitung ${numId.format(h.counted)} ${h.unit}, sistem ${numId.format(h.system)} ${h.unit}`);
  if (held.length > 4) list.push(`• dan ${held.length - 4} bahan lainnya`);
  return {
    title: `SO ${STATION_LABEL[st]} perlu persetujuan Anda`,
    body: `${by} menghitung ${held.length} bahan yang jauh berbeda dari catatan sistem:\n${list.join('\n')}\nStok belum diubah. Tekan untuk setujui atau tolak.`,
    url: `/stok?station=${st}&cek=1`,
    tag: `opname-${st}`,
  };
}

/** Kirim ke semua perangkat owner yang menyalakan notifikasi. Tidak pernah menggagalkan pemanggil. */
export async function pushToOwners(msg: PushMessage): Promise<number> {
  try {
    const { rows: subs } = await pool.query<{ id: string; endpoint: string; p256dh: string; auth: string }>(
      `select s.id, s.endpoint, s.p256dh, s.auth from push_subscriptions s join users u on u.id = s.user_id
       where u.role = 'owner' and u.active and u.deleted_at is null`,
    );
    if (!subs.length) return 0;
    const keys = await vapidKeys();
    const payload = JSON.stringify(msg);
    let sent = 0;
    await Promise.all(
      subs.map(async (s) => {
        const r = await sender({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload, { ...keys, subject: keys.subject || 'mailto:notifikasi@example.com' });
        if (r.ok) sent++;
        if (r.gone) await pool.query('delete from push_subscriptions where id = $1', [s.id]);
        else await pool.query('update push_subscriptions set last_error = $2 where id = $1', [s.id, r.ok ? '' : (r.detail ?? '')]);
      }),
    );
    return sent;
  } catch (e) {
    console.error('[push]', e);
    return 0;
  }
}

/** Kirim di latar supaya jawaban ke tablet/HP karyawan tidak tertahan. */
export async function pushToOwnersLater(msg: PushMessage) {
  await background(pushToOwners(msg));
}
