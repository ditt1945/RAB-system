// Dipakai semua pembaca Excel (import Master AHSP dan import pricelist).

/** Nilai sel Excel (rumus, teks berformat, tautan, tanggal) → teks atau angka biasa. */
export function cellValue(value) {
  if (value == null) return '';
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (typeof value === 'object') {
    if ('result' in value) return cellValue(value.result);
    if (Array.isArray(value.richText)) return value.richText.map((part) => part.text).join('');
    if ('text' in value) return cellValue(value.text);
    if ('error' in value) return String(value.error || '#GALAT'); // "#DIV/0!", "#REF!"
    return '';
  }
  return value;
}
