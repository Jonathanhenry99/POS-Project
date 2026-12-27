// Tipe data yang dipakai bersama oleh web (tablet/HP) dan server.
// Semua nilai uang dalam rupiah bulat (integer), tanpa desimal.

export type Role = 'owner' | 'kasir' | 'barista' | 'kitchen';

export type PaymentMethod = 'cash' | 'qris' | 'card';

export type Station = 'bar' | 'kitchen' | 'umum';

export type RoundingMode = 'none' | 'down' | 'nearest';

export type OrderType = 'dine_in' | 'take_away';

// ---------- Pengaturan toko (disimpan di server, di-cache di tablet) ----------

export interface StoreSettings {
  name: string;
  address: string;
  phone: string;
  footer: string;
  timezone: string;
}

export interface PricingSettings {
  serviceEnabled: boolean;
  servicePct: number;
  taxEnabled: boolean;
  taxPct: number;
  taxLabel: string;
  roundingMode: RoundingMode;
  roundingUnit: number;
}

export interface PolicySettings {
  /** Jika aktif, kasir butuh PIN owner untuk membatalkan (void) transaksi. */
  voidRequiresOwnerPin: boolean;
  /** Batas diskon (persen dari subtotal) yang boleh diberikan kasir tanpa PIN owner. 100 = bebas. */
  maxCashierDiscountPct: number;
  /** Jumlah tablet kasir aktif maksimal. Kasir hanya bisa berjualan dari tablet yang diaktifkan owner. */
  maxDevices: number;
  /** Tutup kasir wajib mengisi settlement EDC dan melampirkan foto struk settlement + uang tunai. */
  requireClosingProof?: boolean;
  /**
   * Tutup kasir buta: kasir menghitung uang laci tanpa melihat angka "seharusnya" (dan rincian tunai)
   * sampai shift ditutup. Owner tetap melihat semuanya.
   */
  blindCashClose: boolean;
}

export interface BrandSettings {
  /** Logo hasil unggahan owner (data URL PNG/JPEG/WebP). Kosong = logo bawaan aplikasi. */
  logo: string;
}

export type LogoSize = 'small' | 'medium' | 'large';
export type LogoDarkness = 'light' | 'normal' | 'dark';

/** Bentuk struk penjualan. Lebar kertas, feed dan cutter tetap diatur per printer di tablet. */
export interface ReceiptSettings {
  showLogo: boolean;
  logoSize: LogoSize;
  /** Ketebalan logo hitam-putih: makin gelap, makin banyak titik yang tercetak hitam. */
  logoDarkness: LogoDarkness;
  showStoreName: boolean;
  /** Teks tambahan di bawah identitas toko, mis. Instagram atau password Wi-Fi. */
  headerNote: string;
  showCashier: boolean;
  /** Nama pelanggan, meja dan jumlah tamu. */
  showCustomer: boolean;
  showOrderType: boolean;
  showItemOptions: boolean;
  showItemNotes: boolean;
  showItemCount: boolean;
}

/** Komplimen karyawan: minuman/makanan jatah staf, dicatat sebagai transaksi Rp 0 atas nama penerima. */
export interface CompSettings {
  enabled: boolean;
  /** Jatah item per karyawan per hari. Lebih dari ini butuh PIN owner. */
  perDay: number;
  /** Harga satuan tertinggi yang boleh dikomplimenkan (0 = bebas). */
  maxUnitPrice: number;
}

export interface StockSettings {
  /** Toleransi selisih bahan bawaan (% dari pemakaian) sebelum dianggap abnormal. */
  tolerancePct: number;
}

export interface GoalsSettings {
  /** Target penjualan bersih per bulan (rupiah). 0 = belum diatur. */
  monthlySales: number;
}

export interface AppSettings {
  store: StoreSettings;
  pricing: PricingSettings;
  policy: PolicySettings;
  /** Master kasir opsional; data lama tetap memakai alur existing. */
  pos?: PosSettings;
  /** Opsional agar data bootstrap lama di tablet tetap terbaca; mergeSettings selalu mengisinya. */
  brand?: BrandSettings;
  receipt?: ReceiptSettings;
  goals?: GoalsSettings;
  comp?: CompSettings;
  stock?: StockSettings;
  attendance?: AttendanceSettings;
}

/** Absensi karyawan dari tablet kasir (PIN + selfie). */
export interface AttendanceSettings {
  enabled: boolean;
  /** Jam masuk "HH:MM" pada zona waktu toko. Absen setelah jam ini + toleransi dihitung telat. */
  startTime: string;
  graceMinutes: number;
  /** Titik toko untuk absen dari HP. Bila diisi, absen dari HP harus berada dalam radius ini. */
  storeLat: number | null;
  storeLng: number | null;
  radiusM: number;
  /**
   * Absensi dihitung sejak tanggal ini (YYYY-MM-DD). Jadwal masuk sebelumnya dianggap hadir (absensi belum dipakai);
   * sejak tanggal ini jadwal masuk yang lewat tanpa absen tidak dibayar. null = otomatis sejak absen pertama tercatat.
   */
  countFrom?: string | null;
}

export interface GeoPoint {
  lat: number;
  lng: number;
  /** Perkiraan ketelitian dari perangkat, dalam meter. */
  accuracy: number;
}

export interface PosSettings {
  tables: string[];
  notes: { text: string; categoryId: string | null }[];
  cancellationReasons: { text: string; kind: 'menu' | 'order' | 'void' }[];
  productStations: Record<string, Station>;
}

// ---------- Katalog menu ----------

export interface Category {
  id: string;
  name: string;
  sort: number;
  active: boolean;
}

export interface MenuOption {
  id: string;
  groupId: string;
  name: string;
  priceDelta: number;
  active: boolean;
  sort: number;
}

export interface OptionGroup {
  id: string;
  name: string;
  /** true = boleh pilih lebih dari satu (add-on); false = pilih satu (varian/ukuran). */
  multi: boolean;
  required: boolean;
  sort: number;
  options: MenuOption[];
}

export interface Product {
  id: string;
  categoryId: string;
  name: string;
  sku: string;
  price: number;
  active: boolean;
  soldOut: boolean;
  sort: number;
  optionGroupIds: string[];
}

export interface Ingredient {
  id: string;
  name: string;
  unit: string;
  station: Station;
  minStock: number;
  costPerUnit: number;
  active: boolean;
  /** Toleransi selisih khusus bahan ini (%). null/kosong = ikut bawaan. */
  tolerancePct?: number | null;
  /** Isi bersih per kemasan segel (satuan bahan). 0 = tidak dipakai. */
  packSize?: number;
  /** Berat wadah/kemasan kosong (satuan bahan), dipotong otomatis saat opname. 0 = tidak dipakai. */
  containerWeight?: number;
  /** raw = bahan mentah (punya stok); base = bahan racikan per batch dari bahan mentah (mis. Base Kopi Susu). */
  kind?: 'raw' | 'base';
  /** Hasil satu batch bahan racikan, dalam satuan bahan itu (mis. 1610 ml). */
  batchYield?: number | null;
  /** Wajib dihitung saat stock opname; selain itu opsional. */
  opnameRequired?: boolean;
}

/** Bahan racikan beserta resep batch-nya. */
export interface BaseIngredient extends Ingredient {
  kind: 'base';
  batchYield: number;
  /** Total biaya satu batch dari bahan penyusun. */
  batchCost: number;
  components: { ingredientId: string; name: string; unit: string; qty: number; costPerUnit: number; cost: number }[];
  /** Menu yang resepnya memakai bahan racikan ini. */
  usedIn: string[];
}

export interface Catalog {
  categories: Category[];
  products: Product[];
  optionGroups: OptionGroup[];
}

// ---------- Pengguna ----------

export interface PublicUser {
  id: string;
  name: string;
  username: string;
  role: Role;
  active: boolean;
}

/** Pengguna yang di-cache di tablet kasir untuk login PIN saat offline. */
export interface CachedUser extends PublicUser {
  pinHash: string;
}

// ---------- Transaksi ----------

export interface OrderItemOption {
  optionId: string;
  groupName: string;
  name: string;
  priceDelta: number;
}

export interface OrderItem {
  id: string;
  productId: string;
  name: string;
  basePrice: number;
  /** Harga satuan = harga dasar + semua tambahan opsi. */
  unitPrice: number;
  qty: number;
  options: OrderItemOption[];
  note: string;
  lineTotal: number;
}

export interface Discount {
  type: 'percent' | 'amount';
  value: number;
  reason: string;
}

export interface Totals {
  subtotal: number;
  discountAmount: number;
  serviceAmount: number;
  taxAmount: number;
  roundingAmount: number;
  total: number;
}

export interface Payment {
  method: PaymentMethod;
  amount: number;
  /** Uang yang diterima (tunai). Untuk non-tunai sama dengan amount. */
  tendered: number;
  change: number;
  reference: string;
}

export type OrderStatus = 'paid' | 'void';

export interface Order extends Totals {
  id: string;
  number: string;
  deviceId: string;
  shiftId: string;
  cashierId: string;
  cashierName: string;
  createdAt: string;
  customerName: string;
  orderType: OrderType;
  tableName?: string;
  pax?: number;
  items: OrderItem[];
  discount: Discount | null;
  /** Snapshot tarif saat transaksi, supaya struk lama tetap konsisten bila pengaturan berubah. */
  servicePct: number;
  taxPct: number;
  taxLabel: string;
  payment: Payment;
  status: OrderStatus;
  voidReason: string;
  voidedAt: string | null;
  voidedById: string | null;
  voidedByName: string;
  voidApprovedById: string | null;
  /** Terisi bila transaksi ini komplimen karyawan (total Rp 0, diskon 100%). */
  comp?: OrderComp | null;
  /** Asal transaksi; 'esb' = diimpor dari ekspor POS lama (hanya di data server/back office). */
  source?: 'pos' | 'esb';
}

export interface OrderComp {
  employeeId: string;
  employeeName: string;
  /** Owner yang menyetujui bila melebihi jatah harian. */
  approvedById: string | null;
}

// ---------- Shift / tutup kasir ----------

export interface CashMovement {
  id: string;
  type: 'in' | 'out';
  amount: number;
  note: string;
  at: string;
  userName: string;
}

export interface ShiftSummary {
  orderCount: number;
  voidCount: number;
  voidAmount: number;
  grossSales: number;
  discountTotal: number;
  serviceTotal: number;
  taxTotal: number;
  netSales: number;
  byMethod: Record<PaymentMethod, number>;
  cashIn: number;
  cashOut: number;
  expectedCash: number;
  /** Komplimen karyawan dihitung terpisah dari penjualan & diskon. Opsional: rekap lama belum punya. */
  compCount?: number;
  compValue?: number;
}

export interface Shift {
  id: string;
  deviceId: string;
  openedById: string;
  openedByName: string;
  openedAt: string;
  openingCash: number;
  cashMovements: CashMovement[];
  closedById: string | null;
  closedByName: string;
  closedAt: string | null;
  countedCash: number | null;
  closingNote: string;
  summary: ShiftSummary | null;
  /** Metadata tambahan; shift lama tetap valid tanpa hari usaha. */
  businessDayId?: string;
  closeMode?: 'shift' | 'day';
  /** Angka dari struk settlement EDC yang diketik saat tutup kasir (null = tidak diisi). */
  settlement?: ShiftSettlement | null;
  /** Hanya dari server untuk owner: daftar foto bukti tutup kasir. */
  proofs?: ShiftProofInfo[];
}

export interface ShiftSettlement {
  qris: number | null;
  card: number | null;
}

export interface ShiftProofInfo {
  id: string;
  kind: 'edc' | 'cash';
  userName: string;
  createdAt: string;
}

/** Hari operasional satu terminal. Tidak mengganti tanggal kalender transaksi/laporan lama. */
export interface BusinessDay {
  id: string;
  deviceId: string;
  businessDate: string;
  openedAt: string;
  openedById: string;
  openedByName: string;
  closedAt: string | null;
  closedById: string | null;
  closedByName: string;
  closingNote: string;
  shiftIds: string[];
  summary: BusinessDaySummary | null;
}

export interface BusinessDaySummary {
  shiftCount: number;
  orderCount: number;
  voidCount: number;
  voidAmount: number;
  grossSales: number;
  discountTotal: number;
  serviceTotal: number;
  taxTotal: number;
  netSales: number;
  byMethod: Record<PaymentMethod, number>;
  cashIn: number;
  cashOut: number;
  /** Modal hanya shift pertama; modal tiap shift tidak dijumlah sebagai pendapatan. */
  openingCash: number;
  lastExpectedCash: number;
  lastCountedCash: number | null;
  cashDifference: number;
}

// ---------- Stok ----------

export type StockMovementType = 'sale' | 'void' | 'purchase' | 'waste' | 'opname' | 'adjust';

export interface StockLevel extends Ingredient {
  stock: number;
  /** Rata-rata pemakaian per hari (7 hari terakhir). */
  avgDailyUsage: number;
  /** Perkiraan stok habis dalam N hari; null bila tidak ada pemakaian. */
  daysLeft: number | null;
  status: 'aman' | 'menipis' | 'habis';
}
