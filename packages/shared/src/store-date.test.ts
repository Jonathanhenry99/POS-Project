import { describe, expect, it } from 'vitest';
import { businessDate, storeDate } from './format';

describe('storeDate (hari toko)', () => {
  const tz = 'Asia/Jakarta';
  it('lewat tengah malam sampai sebelum jam 05.00 masih hari sebelumnya', () => {
    // 00.30 WIB tanggal 29 = 17.30 UTC tanggal 28
    expect(businessDate('2026-12-28T17:30:00Z', tz)).toBe('2026-12-29');
    expect(storeDate('2026-12-28T17:30:00Z', tz)).toBe('2026-12-28');
    // 04.59 WIB masih hari kemarin; 05.00 WIB sudah hari baru
    expect(storeDate('2026-12-28T21:59:00Z', tz)).toBe('2026-12-28');
    expect(storeDate('2026-12-28T22:00:00Z', tz)).toBe('2026-12-29');
  });
  it('siang dan malam sebelum tengah malam sama dengan tanggal kalender', () => {
    expect(storeDate('2026-12-28T15:40:00Z', tz)).toBe('2026-12-28'); // 22.40 WIB
    expect(storeDate('2026-12-28T03:00:00Z', tz)).toBe('2026-12-28'); // 10.00 WIB
  });
});
