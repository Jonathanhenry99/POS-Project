// PDF satu halaman berisi satu gambar JPEG (mis. slip gaji), tanpa library: JPEG disematkan apa adanya (DCTDecode).
// Halaman A4 tegak; gambar diperkecil agar muat di dalam margin dan diletakkan di atas-tengah.

const A4 = { w: 595.28, h: 841.89 };

export function jpegToPdf(jpeg: Uint8Array, width: number, height: number, opts: { margin?: number; title?: string } = {}): Uint8Array<ArrayBuffer> {
  const margin = opts.margin ?? 28;
  const scale = Math.min((A4.w - margin * 2) / width, (A4.h - margin * 2) / height);
  const dw = width * scale;
  const dh = height * scale;
  const x = (A4.w - dw) / 2;
  const y = A4.h - margin - dh;
  const content = `q ${dw.toFixed(2)} 0 0 ${dh.toFixed(2)} ${x.toFixed(2)} ${y.toFixed(2)} cm /Im0 Do Q`;
  const title = (opts.title ?? '').replace(/[^\x20-\x7e]/g, '').replace(/([\\()])/g, '\\$1');

  const enc = new TextEncoder();
  const parts: Uint8Array[] = [];
  const offsets: number[] = [];
  let length = 0;
  const push = (p: Uint8Array | string) => {
    const bytes = typeof p === 'string' ? enc.encode(p) : p;
    parts.push(bytes);
    length += bytes.length;
  };
  const obj = (n: number, body: string) => {
    offsets[n] = length;
    push(`${n} 0 obj\n${body}\nendobj\n`);
  };

  // Baris kedua berisi byte > 127 supaya pembaca PDF memperlakukan berkas sebagai biner.
  push('%PDF-1.4\n%\xe2\xe3\xcf\xd3\n');
  obj(1, '<< /Type /Catalog /Pages 2 0 R >>');
  obj(2, '<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
  obj(3, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${A4.w} ${A4.h}] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>`);
  offsets[4] = length;
  push(`4 0 obj\n<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>\nstream\n`);
  push(jpeg);
  push('\nendstream\nendobj\n');
  obj(5, `<< /Length ${enc.encode(content).length} >>\nstream\n${content}\nendstream`);
  obj(6, `<< /Title (${title}) /Producer (Mourden POS) >>`);

  const xref = length;
  const rows = offsets.slice(1).map((o) => `${String(o).padStart(10, '0')} 00000 n \n`);
  push(`xref\n0 ${offsets.length}\n0000000000 65535 f \n${rows.join('')}`);
  push(`trailer\n<< /Size ${offsets.length} /Root 1 0 R /Info 6 0 R >>\nstartxref\n${xref}\n%%EOF\n`);

  const out = new Uint8Array(new ArrayBuffer(length));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}
