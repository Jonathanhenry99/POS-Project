import { describe, expect, it } from 'vitest';
import { jpegToPdf } from './jpeg-pdf';

const latin1 = (b: Uint8Array) => Array.from(b, (c) => String.fromCharCode(c)).join('');

describe('jpegToPdf', () => {
  it('PDF valid: gambar disematkan utuh, tabel xref menunjuk tepat ke tiap objek', () => {
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 0xff, 0xd9]);
    const pdf = jpegToPdf(jpeg, 1440, 2000, { title: 'Slip gaji Daffa (Nov)' });
    const s = latin1(pdf);
    expect(s.startsWith('%PDF-1.4\n')).toBe(true);
    expect(s.trimEnd().endsWith('%%EOF')).toBe(true);
    expect(s).toContain('/Width 1440 /Height 2000');
    expect(s).toContain(`/Length ${jpeg.length} >>\nstream\n${latin1(jpeg)}\nendstream`);
    expect(s).toContain('/Title (Slip gaji Daffa \\(Nov\\))');

    const startxref = Number(/startxref\n(\d+)/.exec(s)![1]);
    expect(s.slice(startxref, startxref + 4)).toBe('xref');
    const rows = s.slice(startxref).split('\n').slice(3, 9);
    rows.forEach((row, i) => {
      const off = Number(row.slice(0, 10));
      expect(row).toHaveLength(19);
      expect(s.slice(off, off + `${i + 1} 0 obj`.length)).toBe(`${i + 1} 0 obj`);
    });
  });

  it('gambar tinggi diperkecil agar muat satu halaman A4', () => {
    const s = latin1(jpegToPdf(new Uint8Array([0xff, 0xd8, 0xff, 0xd9]), 1000, 4000));
    const [w, h, x, y] = /q ([\d.]+) 0 0 ([\d.]+) ([\d.]+) ([\d.]+) cm/.exec(s)!.slice(1).map(Number);
    expect(h).toBeCloseTo(841.89 - 56, 1);
    expect(w).toBeCloseTo(h / 4, 1);
    expect(x).toBeCloseTo((595.28 - w) / 2, 1);
    expect(y).toBeCloseTo(28, 1);
  });
});
