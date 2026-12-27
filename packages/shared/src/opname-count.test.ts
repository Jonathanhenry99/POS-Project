import { describe, expect, it } from 'vitest';
import { baseEquivalents, countFromBreakdown, usesPackaging } from './opname-count';

describe('hitung opname dengan kemasan', () => {
  const susu = { packSize: 946, containerWeight: 30 };

  it('10 karton segel + 1 karton terbuka ditimbang 280 (karton 30) = 9.710', () => {
    expect(countFromBreakdown({ sealed: 10, gross: 280, containers: 1 }, susu)).toMatchObject({ qty: 9710, sealedQty: 9460, openQty: 250, tare: 30, error: '' });
  });

  it('dua wadah ditimbang bersama: berat wadah dipotong dua kali', () => {
    expect(countFromBreakdown({ sealed: 0, gross: 1260, containers: 2 }, susu)).toMatchObject({ qty: 1200, tare: 60 });
  });

  it('hanya segel, atau hanya terbuka; jumlah wadah otomatis 1 bila ada berat', () => {
    expect(countFromBreakdown({ sealed: 3, gross: 0, containers: 0 }, susu).qty).toBe(2838);
    expect(countFromBreakdown({ sealed: 0, gross: 530, containers: 0 }, susu)).toMatchObject({ qty: 500, tare: 30 });
    expect(countFromBreakdown({ sealed: 0, gross: 0, containers: 0 }, susu)).toMatchObject({ qty: 0, tare: 0, error: '' });
  });

  it('beans dengan toples saja (tanpa kemasan segel)', () => {
    const beans = { packSize: 0, containerWeight: 350 };
    expect(countFromBreakdown({ sealed: 0, gross: 1190.5, containers: 1 }, beans).qty).toBe(840.5);
    expect(countFromBreakdown({ sealed: 2, gross: 0, containers: 0 }, beans).error).toContain('Isi per kemasan');
  });

  it('menolak berat timbangan di bawah berat wadah dan segel pecahan', () => {
    expect(countFromBreakdown({ sealed: 0, gross: 20, containers: 1 }, susu).error).toContain('lebih kecil');
    expect(countFromBreakdown({ sealed: 1.5, gross: 0, containers: 0 }, susu).error).toContain('bilangan bulat');
  });

  it('bahan tanpa pengaturan kemasan tidak memakai mode ini', () => {
    expect(usesPackaging({ packSize: 0, containerWeight: 0 })).toBe(false);
    expect(usesPackaging(susu)).toBe(true);
  });
});

describe('isi bahan mentah di sisa base', () => {
  // Base Kopi Susu: batch 1610 ml = beans 144 gr, krimer 240 gr, fresh milk 800 ml, evaporasi 300 ml.
  const kopiSusu = { batchYield: 1610, components: [{ ingredientId: 'beans', qty: 144 }, { ingredientId: 'krimer', qty: 240 }, { ingredientId: 'milk', qty: 800 }, { ingredientId: 'evap', qty: 300 }] };

  it('proporsional terhadap hasil batch', () => {
    const eq = baseEquivalents([{ qty: 160, base: kopiSusu }]);
    expect(eq.get('milk')).toBe(79.503);
    expect(eq.get('evap')).toBe(29.814);
    expect(eq.get('beans')).toBe(14.311);
    expect(baseEquivalents([{ qty: 1610, base: kopiSusu }]).get('milk')).toBe(800);
  });

  it('beberapa base yang memakai bahan sama dijumlahkan; sisa 0 atau batch kosong diabaikan', () => {
    const latte = { batchYield: 1000, components: [{ ingredientId: 'milk', qty: 900 }] };
    const eq = baseEquivalents([{ qty: 805, base: kopiSusu }, { qty: 100, base: latte }, { qty: 0, base: latte }, { qty: 50, base: { batchYield: 0, components: [{ ingredientId: 'x', qty: 1 }] } }]);
    expect(eq.get('milk')).toBe(400 + 90);
    expect(eq.has('x')).toBe(false);
    expect(baseEquivalents([{ qty: 0, base: kopiSusu }]).size).toBe(0);
  });
});
