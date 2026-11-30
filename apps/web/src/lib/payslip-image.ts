// Slip gaji sebagai gambar (canvas): dipakai untuk pratinjau, unduh JPG, PDF (JPG disematkan), dan bagikan ke WhatsApp.
// Satu gambar untuk semuanya, jadi yang terlihat di layar sama persis dengan yang diunduh. Tanpa library.

export interface SlipLineView {
  label: string;
  hint?: string;
  value: number;
}

export interface SlipView {
  storeName: string;
  storeAddress: string;
  /** URL logo (data URL atau path sama-asal); '' = tanpa logo. */
  logo: string;
  month: string;
  period: string;
  name: string;
  role: string;
  stats: { label: string; value: string; tone?: 'good' | 'warn' | 'bad' }[];
  earnings: SlipLineView[];
  deductions: SlipLineView[];
  takeHome: number;
  notes: string[];
  generated: string;
}

const W = 720;
const PAD = 40;
const SCALE = 2;
const FONT = "'Jakarta', ui-sans-serif, system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif";
const C = {
  ink: '#101513',
  muted: '#55605a',
  subtle: '#7b857f',
  line: '#e3e9e4',
  panel: '#f3f6f3',
  lime: '#c8f465',
  limeInk: '#1c3306',
  green: '#0b8457',
  red: '#c2412d',
  amber: '#a86500',
};

const rp = (n: number) => `Rp ${Math.abs(Math.round(n)).toLocaleString('id-ID')}`;
const signed = (n: number) => (n < 0 ? `− ${rp(n)}` : rp(n));

function font(ctx: CanvasRenderingContext2D, size: number, weight = 500) {
  ctx.font = `${weight} ${size}px ${FONT}`;
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/** Potong teks dengan "…" agar muat di lebar tertentu. */
function fit(ctx: CanvasRenderingContext2D, text: string, max: number): string {
  if (ctx.measureText(text).width <= max) return text;
  let t = text;
  while (t.length > 1 && ctx.measureText(`${t}…`).width > max) t = t.slice(0, -1);
  return `${t.trimEnd()}…`;
}

/** Bungkus teks per kata ke beberapa baris. */
function wrap(ctx: CanvasRenderingContext2D, text: string, max: number): string[] {
  const lines: string[] = [];
  let cur = '';
  for (const word of text.split(' ')) {
    const next = cur ? `${cur} ${word}` : word;
    if (ctx.measureText(next).width > max && cur) {
      lines.push(cur);
      cur = word;
    } else cur = next;
  }
  if (cur) lines.push(cur);
  return lines;
}

/** Gambar slip; mengembalikan tinggi total. Dipanggil dua kali: ukur (kanvas kecil) lalu gambar sungguhan. */
function draw(ctx: CanvasRenderingContext2D, v: SlipView, logo: HTMLImageElement | null): number {
  const inner = W - PAD * 2;
  ctx.textBaseline = 'alphabetic';

  // Kepala: gradasi gelap dengan cahaya lime, logo, nama toko, judul.
  const HEAD = 176;
  const grad = ctx.createLinearGradient(0, 0, W, HEAD);
  grad.addColorStop(0, '#17201c');
  grad.addColorStop(0.6, '#24352d');
  grad.addColorStop(1, '#1d2a3a');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, W, HEAD);
  const glow = ctx.createRadialGradient(W - 60, 10, 0, W - 60, 10, 260);
  glow.addColorStop(0, 'rgba(200,244,101,0.35)');
  glow.addColorStop(1, 'rgba(200,244,101,0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, W, HEAD);

  let tx = PAD;
  if (logo) {
    ctx.fillStyle = '#ffffff';
    roundRect(ctx, PAD, 36, 60, 60, 16);
    ctx.fill();
    const s = Math.min(46 / logo.naturalWidth, 46 / logo.naturalHeight);
    const lw = logo.naturalWidth * s;
    const lh = logo.naturalHeight * s;
    ctx.drawImage(logo, PAD + (60 - lw) / 2, 36 + (60 - lh) / 2, lw, lh);
    tx = PAD + 76;
  }
  ctx.fillStyle = '#ffffff';
  font(ctx, 22, 800);
  ctx.fillText(fit(ctx, v.storeName, 330), tx, 64);
  ctx.fillStyle = 'rgba(255,255,255,0.65)';
  font(ctx, 12.5, 500);
  wrap(ctx, v.storeAddress, 300)
    .slice(0, 2)
    .forEach((l, i) => ctx.fillText(l, tx, 86 + i * 17));

  ctx.textAlign = 'right';
  ctx.fillStyle = C.lime;
  font(ctx, 11.5, 800);
  ctx.fillText('S L I P   G A J I', W - PAD, 56);
  ctx.fillStyle = '#ffffff';
  font(ctx, 24, 800);
  ctx.fillText(v.month, W - PAD, 86);
  ctx.textAlign = 'left';

  // Kartu karyawan, menumpang di bawah kepala.
  let y = HEAD - 44;
  const cardH = 92;
  ctx.save();
  ctx.shadowColor = 'rgba(16,21,19,0.16)';
  ctx.shadowBlur = 28;
  ctx.shadowOffsetY = 10;
  ctx.fillStyle = '#ffffff';
  roundRect(ctx, PAD - 12, y, inner + 24, cardH, 22);
  ctx.fill();
  ctx.restore();
  ctx.fillStyle = C.subtle;
  font(ctx, 11.5, 700);
  ctx.fillText('KARYAWAN', PAD + 10, y + 32);
  ctx.fillStyle = C.ink;
  font(ctx, 24, 800);
  ctx.fillText(fit(ctx, v.name, 300), PAD + 10, y + 64);
  const nameW = Math.min(300, ctx.measureText(v.name).width);
  font(ctx, 14, 600);
  ctx.fillStyle = C.muted;
  ctx.fillText(v.role, PAD + 10 + nameW + 10, y + 64);
  ctx.textAlign = 'right';
  ctx.fillStyle = C.subtle;
  font(ctx, 11.5, 700);
  ctx.fillText('PERIODE', W - PAD - 10, y + 32);
  ctx.fillStyle = C.ink;
  font(ctx, 15, 700);
  ctx.fillText(v.period, W - PAD - 10, y + 62);
  ctx.textAlign = 'left';
  y += cardH + 24;

  // Ringkasan kehadiran: kotak-kotak kecil.
  if (v.stats.length) {
    const gap = 10;
    const bw = (inner - gap * (v.stats.length - 1)) / v.stats.length;
    v.stats.forEach((s, i) => {
      const bx = PAD + i * (bw + gap);
      ctx.fillStyle = C.panel;
      roundRect(ctx, bx, y, bw, 66, 16);
      ctx.fill();
      ctx.fillStyle = s.tone === 'bad' ? C.red : s.tone === 'warn' ? C.amber : s.tone === 'good' ? C.green : C.ink;
      font(ctx, 22, 800);
      ctx.fillText(s.value, bx + 14, y + 32);
      ctx.fillStyle = C.muted;
      font(ctx, 12, 600);
      ctx.fillText(fit(ctx, s.label, bw - 28), bx + 14, y + 52);
    });
    y += 66 + 22;
  }

  // Total diterima: blok lime besar.
  const totalH = 104;
  ctx.fillStyle = C.lime;
  roundRect(ctx, PAD, y, inner, totalH, 22);
  ctx.fill();
  ctx.fillStyle = C.limeInk;
  font(ctx, 13, 700);
  ctx.fillText('Total diterima', PAD + 24, y + 36);
  font(ctx, 38, 800);
  ctx.fillText(rp(v.takeHome), PAD + 24, y + 80);
  const earn = v.earnings.reduce((n, l) => n + l.value, 0);
  const ded = v.deductions.reduce((n, l) => n + l.value, 0);
  ctx.textAlign = 'right';
  font(ctx, 12.5, 600);
  ctx.fillStyle = 'rgba(28,51,6,0.75)';
  ctx.fillText(`Pendapatan ${rp(earn)}`, W - PAD - 24, y + 50);
  if (ded) ctx.fillText(`Potongan − ${rp(ded)}`, W - PAD - 24, y + 70);
  ctx.textAlign = 'left';
  y += totalH + 30;

  // Rincian pendapatan & potongan.
  const section = (title: string, lines: SlipLineView[], totalLabel: string, tone: string) => {
    ctx.fillStyle = C.subtle;
    font(ctx, 11.5, 800);
    ctx.fillText(title, PAD, y);
    y += 6;
    for (const l of lines) {
      y += 30;
      font(ctx, 14.5, 600);
      ctx.fillStyle = C.ink;
      const label = fit(ctx, l.label, inner - 170);
      ctx.fillText(label, PAD, y);
      if (l.hint) {
        const lw = ctx.measureText(label).width;
        font(ctx, 12.5, 500);
        ctx.fillStyle = C.subtle;
        ctx.fillText(fit(ctx, l.hint, inner - 170 - lw - 10), PAD + lw + 8, y);
      }
      ctx.textAlign = 'right';
      font(ctx, 14.5, 600);
      ctx.fillStyle = C.ink;
      ctx.fillText(signed(l.value), W - PAD, y);
      ctx.textAlign = 'left';
    }
    y += 16;
    ctx.strokeStyle = C.line;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(PAD, y);
    ctx.lineTo(W - PAD, y);
    ctx.stroke();
    y += 28;
    font(ctx, 14.5, 800);
    ctx.fillStyle = C.ink;
    ctx.fillText(totalLabel, PAD, y);
    ctx.textAlign = 'right';
    ctx.fillStyle = tone;
    ctx.fillText(signed(lines.reduce((n, l) => n + l.value, 0)), W - PAD, y);
    ctx.textAlign = 'left';
    y += 36;
  };
  section('PENDAPATAN', v.earnings, 'Jumlah pendapatan', C.ink);
  if (v.deductions.length) section('POTONGAN', v.deductions, 'Jumlah potongan', C.red);

  // Catatan kehadiran.
  if (v.notes.length) {
    font(ctx, 13, 500);
    const wrapped = v.notes.flatMap((n) => wrap(ctx, n, inner - 40));
    const boxH = 46 + wrapped.length * 20;
    ctx.fillStyle = C.panel;
    roundRect(ctx, PAD, y - 6, inner, boxH, 18);
    ctx.fill();
    ctx.fillStyle = C.subtle;
    font(ctx, 11.5, 800);
    ctx.fillText('CATATAN KEHADIRAN', PAD + 20, y + 20);
    font(ctx, 13, 500);
    ctx.fillStyle = C.muted;
    wrapped.forEach((l, i) => ctx.fillText(l, PAD + 20, y + 44 + i * 20));
    y += boxH + 30;
  }

  // Tanda tangan.
  y += 12;
  const colW = (inner - 40) / 2;
  [
    ['Diterima oleh', v.name],
    ['Owner', ''],
  ].forEach(([label, who], i) => {
    const cx = PAD + i * (colW + 40);
    ctx.textAlign = 'center';
    ctx.fillStyle = C.muted;
    font(ctx, 12.5, 600);
    ctx.fillText(label, cx + colW / 2, y);
    ctx.strokeStyle = '#c8d2ca';
    ctx.beginPath();
    ctx.moveTo(cx, y + 64);
    ctx.lineTo(cx + colW, y + 64);
    ctx.stroke();
    ctx.fillStyle = C.ink;
    font(ctx, 13.5, 700);
    if (who) ctx.fillText(fit(ctx, who, colW), cx + colW / 2, y + 86);
  });
  y += 120;

  ctx.textAlign = 'center';
  ctx.fillStyle = C.subtle;
  font(ctx, 11, 500);
  ctx.fillText(v.generated, W / 2, y);
  ctx.textAlign = 'left';
  return y + 34;
}

async function loadLogo(src: string): Promise<HTMLImageElement | null> {
  if (!src) return null;
  const img = new Image();
  img.decoding = 'async';
  img.src = src;
  try {
    await img.decode();
    return img;
  } catch {
    return null;
  }
}

/** Gambar slip ke kanvas (lebar 1440 px, tinggi menyesuaikan isi). */
export async function renderSlip(v: SlipView): Promise<HTMLCanvasElement> {
  await Promise.all([400, 500, 600, 700, 800].map((w) => document.fonts.load(`${w} 16px Jakarta`).catch(() => [])));
  const logo = await loadLogo(v.logo);
  const probe = document.createElement('canvas').getContext('2d')!;
  const height = Math.ceil(draw(probe, v, logo));
  const canvas = document.createElement('canvas');
  canvas.width = W * SCALE;
  canvas.height = height * SCALE;
  const ctx = canvas.getContext('2d')!;
  ctx.scale(SCALE, SCALE);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, W, height);
  draw(ctx, v, logo);
  return canvas;
}

export function canvasToJpeg(canvas: HTMLCanvasElement, quality = 0.92): Promise<Blob> {
  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Gagal membuat gambar'))), 'image/jpeg', quality));
}
