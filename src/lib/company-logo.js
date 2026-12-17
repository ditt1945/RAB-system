// Logo perusahaan untuk kop RAB: file yang diunggah (disimpan di database) atau URL https.
// Tanpa import server, jadi juga bisa dipakai komponen client. Pengambilan untuk PDF ada di lib/pdf/logo.js.

export const MAX_LOGO_BYTES = 1024 * 1024;

/**
 * Jenis gambar dibaca dari isi file (bukan dari nama atau tipe yang dikirim browser).
 * Hanya PNG dan JPEG, karena hanya dua format itu yang bisa dipakai pembuat PDF.
 * @param {Uint8Array} bytes
 * @returns {'image/png' | 'image/jpeg' | null}
 */
export function detectLogoType(bytes) {
  if (bytes.length >= 8 && [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((b, i) => bytes[i] === b)) return 'image/png';
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  return null;
}

/** Alamat gambar logo untuk tag <img>: file unggahan lebih dulu, lalu URL. */
export function companyLogoSrc(company) {
  if (company?.logoUpdatedAt) return `/api/company-settings/logo?v=${new Date(company.logoUpdatedAt).getTime()}`;
  return company?.logoUrl || null;
}
