// Format angka untuk tampilan. Aman dipakai di server maupun client.

/**
 * Rp12.371.832. Sen hanya ditampilkan kalau ada (Rp85.915,50), supaya
 * volume × harga satuan di dokumen selalu sama dengan kolom jumlah.
 */
export function rupiah(value) {
  const n = Number(value) || 0;
  const digits = Math.round(Math.abs(n) * 100) % 100 !== 0 ? 2 : 0;
  return new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: 'IDR',
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(n);
}

export function angka(value, maxDigits = 3) {
  return new Intl.NumberFormat('id-ID', { maximumFractionDigits: maxDigits }).format(Number(value) || 0);
}

/** Persentase porsi 1 desimal. Porsi yang ada tetapi terlalu kecil ditulis "<0,1%", bukan "0%". */
export function porsi(percent, value) {
  return Number(value) > 0 && Number(percent) === 0 ? '<0,1%' : `${angka(percent, 1)}%`;
}

/**
 * Teks angka yang diketik pengguna → number, atau null kalau bukan angka.
 * Format Indonesia: koma = desimal, titik = ribuan ("1.234,5", "1.500" = 1500).
 * Titik yang bukan pola ribuan dianggap desimal ("12.5", "0.025").
 * Spasi diabaikan. Angka negatif tetap dikembalikan; pemanggil yang menolaknya.
 */
export function parseAngka(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value !== 'string') return null;
  const t = value.replace(/\s/g, '');
  if (!/^-?[\d.,]*\d[\d.,]*$/.test(t)) return null;
  const thousands = /^-?[1-9]\d{0,2}(\.\d{3})+$/.test(t);
  const normalized = t.includes(',') || thousands ? t.replace(/\./g, '').replace(',', '.') : t;
  if (!/^-?(\d+(\.\d*)?|\.\d+)$/.test(normalized)) return null;
  return Number(normalized);
}

/** Volume yang diketik → angka ≥ 0, atau null kalau kosong / tidak valid. */
export function parseVolume(value) {
  const n = parseAngka(value);
  return n !== null && n >= 0 ? n : null;
}

// Tanggal selalu WIB: server cloud berjalan di UTC, jadi tanpa ini dokumen
// yang dibuat pukul 00:00–07:00 WIB tercetak dengan tanggal kemarin.
const TZ = 'Asia/Jakarta';

export function tanggal(value) {
  if (!value) return '-';
  return new Intl.DateTimeFormat('id-ID', { day: 'numeric', month: 'long', year: 'numeric', timeZone: TZ }).format(new Date(value));
}

/** 25 Nov 2026 */
export function tanggalPendek(value) {
  if (!value) return '-';
  return new Intl.DateTimeFormat('id-ID', { day: 'numeric', month: 'short', year: 'numeric', timeZone: TZ }).format(new Date(value));
}

/** "baru saja", "3 jam lalu", "2 hari lalu", lalu tanggal pendek untuk lebih dari seminggu */
export function waktuRelatif(value, now = new Date()) {
  if (!value) return '-';
  const minutes = Math.floor((now - new Date(value)) / 60000);
  if (minutes < 1) return 'baru saja';
  if (minutes < 60) return `${minutes} menit lalu`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} jam lalu`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days} hari lalu`;
  return tanggalPendek(value);
}

/** Rp47,5 jt / Rp1,2 M: untuk angka besar di kartu ringkas */
export function rupiahRingkas(value) {
  const n = Number(value) || 0;
  if (Math.abs(n) >= 1e9) return `Rp${angka(n / 1e9, 1)} M`;
  if (Math.abs(n) >= 1e6) return `Rp${angka(n / 1e6, 1)} jt`;
  return rupiah(n);
}

export const STATUS_LABEL = {
  planning: 'Perencanaan',
  progress: 'Berjalan',
  completed: 'Selesai',
  cancelled: 'Dibatalkan',
};

/** Proyek Selesai atau Dibatalkan dikunci: RAB-nya tidak boleh berubah sampai statusnya diubah lagi. */
export const LOCKED_STATUSES = ['completed', 'cancelled'];
export const isProjectLocked = (project) => LOCKED_STATUSES.includes(project?.status);

export const RESOURCE_TYPE_LABEL = { upah: 'Upah', bahan: 'Bahan', alat: 'Alat' };

const SATUAN = ['', 'satu', 'dua', 'tiga', 'empat', 'lima', 'enam', 'tujuh', 'delapan', 'sembilan', 'sepuluh', 'sebelas'];

function terbilangRaw(n) {
  if (n < 12) return SATUAN[n];
  if (n < 20) return `${terbilangRaw(n - 10)} belas`;
  if (n < 100) return `${terbilangRaw(Math.floor(n / 10))} puluh ${terbilangRaw(n % 10)}`;
  if (n < 200) return `seratus ${terbilangRaw(n - 100)}`;
  if (n < 1000) return `${terbilangRaw(Math.floor(n / 100))} ratus ${terbilangRaw(n % 100)}`;
  if (n < 2000) return `seribu ${terbilangRaw(n - 1000)}`;
  if (n < 1e6) return `${terbilangRaw(Math.floor(n / 1000))} ribu ${terbilangRaw(n % 1000)}`;
  if (n < 1e9) return `${terbilangRaw(Math.floor(n / 1e6))} juta ${terbilangRaw(n % 1e6)}`;
  if (n < 1e12) return `${terbilangRaw(Math.floor(n / 1e9))} miliar ${terbilangRaw(n % 1e9)}`;
  return `${terbilangRaw(Math.floor(n / 1e12))} triliun ${terbilangRaw(n % 1e12)}`;
}

/** 12820000 → "Dua belas juta delapan ratus dua puluh ribu rupiah" */
export function terbilang(value) {
  const n = Math.floor(Math.abs(Number(value) || 0));
  if (n === 0) return 'Nol rupiah';
  const text = terbilangRaw(n).replace(/\s+/g, ' ').trim();
  return `${text.charAt(0).toUpperCase()}${text.slice(1)} rupiah`;
}
