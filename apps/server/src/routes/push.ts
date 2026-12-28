// Owner menyalakan/mematikan notifikasi aplikasi di HP-nya, dan mengirim notifikasi uji.
import { Router } from 'express';
import { z } from 'zod';
import { need } from '../auth';
import { audit, pool } from '../db';
import { badRequest, parse } from '../http';
import { opnameHeldMessage, pushToOwners, vapidKeys, type HeldCount } from '../push';
import { getStockLevels } from '../repo';
import type { Station } from '@mourden/shared';

export const pushRouter = Router();

/** Alamat aplikasi (https://host) dari permintaan; dipakai sebagai identitas pengirim notifikasi. */
function origin(req: { get(name: string): string | undefined; protocol: string }): string {
  const host = req.get('x-forwarded-host') ?? req.get('host') ?? '';
  const proto = req.get('x-forwarded-proto')?.split(',')[0] ?? req.protocol;
  return host ? `${proto}://${host}` : '';
}

pushRouter.get('/push/key', need('admin'), async (req, res) => {
  const k = await vapidKeys(origin(req).startsWith('https://') ? origin(req) : undefined);
  const { rows } = await pool.query<{ endpoint: string }>('select endpoint from push_subscriptions where user_id = $1', [req.auth.user!.id]);
  res.json({ publicKey: k.publicKey, endpoints: rows.map((r) => r.endpoint) });
});

const subscription = z.object({
  endpoint: z.url().max(1000),
  keys: z.object({ p256dh: z.string().min(10).max(200), auth: z.string().min(8).max(100) }),
});

pushRouter.post('/push/subscribe', need('admin'), async (req, res) => {
  const b = parse(subscription, req.body);
  if (!b.endpoint.startsWith('https://')) throw badRequest('Alamat notifikasi tidak valid');
  const o = origin(req);
  await vapidKeys(o.startsWith('https://') ? o : undefined);
  await pool.query(
    `insert into push_subscriptions (user_id, endpoint, p256dh, auth, user_agent) values ($1,$2,$3,$4,$5)
     on conflict (endpoint) do update set user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth, user_agent = excluded.user_agent, last_error = ''`,
    [req.auth.user!.id, b.endpoint, b.keys.p256dh, b.keys.auth, (req.get('user-agent') ?? '').slice(0, 200)],
  );
  await audit(pool, req.auth.user!.id, 'create', 'push-subscription', null, { userAgent: (req.get('user-agent') ?? '').slice(0, 80) });
  res.status(201).json({ ok: true });
});

pushRouter.post('/push/unsubscribe', need('admin'), async (req, res) => {
  const b = parse(z.object({ endpoint: z.string().max(1000) }), req.body);
  await pool.query('delete from push_subscriptions where endpoint = $1 and user_id = $2', [b.endpoint, req.auth.user!.id]);
  res.json({ ok: true });
});

/** Contoh hitungan janggal: bahan wajib di stasiun pertama yang punya bahan, seolah dihitung 0. Tidak menyimpan apa pun. */
async function sampleHeld(): Promise<{ station: Station; held: HeldCount[] }> {
  for (const station of ['bar', 'kitchen', 'umum'] as const) {
    const levels = (await getStockLevels(pool, { station })).sort((a, b) => Number(b.opnameRequired) - Number(a.opnameRequired) || b.stock - a.stock);
    if (levels.length) return { station, held: levels.slice(0, 2).map((l) => ({ name: l.name, unit: l.unit, counted: 0, system: l.stock, diff: -l.stock })) };
  }
  return { station: 'bar', held: [{ name: 'Fresh Milk', unit: 'ml', counted: 0, system: 10000, diff: -10000 }] };
}

/**
 * Notifikasi uji ke semua perangkat owner. `basic` = memastikan HP berbunyi; `opname` = contoh bentuk notifikasi
 * hitungan janggal yang ditahan (ditandai "contoh", tidak ada data yang dibuat atau diubah).
 */
pushRouter.post('/push/test', need('admin'), async (req, res) => {
  const { kind } = parse(z.object({ kind: z.enum(['basic', 'opname']).default('basic') }), req.body ?? {});
  let msg = { title: 'Notifikasi aktif', body: 'HP ini akan diberi tahu bila ada hitungan opname yang perlu Anda setujui.', url: '/stok?cek=1', tag: 'test' };
  if (kind === 'opname') {
    const sample = await sampleHeld();
    const real = opnameHeldMessage(sample.station, 'Barista', sample.held);
    msg = { ...real, title: `${real.title} (contoh)`, tag: 'test-opname' };
  }
  const sent = await pushToOwners(msg);
  res.json({ ok: sent > 0, sent });
});
