'use client';

import { useLayoutEffect, useRef, useState } from 'react';
import { inputClass } from '@/components/ui';
import { tanggal } from '@/lib/format';

const groupThousands = (digits) => digits.replace(/\B(?=(\d{3})+(?!\d))/g, '.');

/** "1234567,5" (string mentah) → "1.234.567,5" untuk ditampilkan */
function formatId(raw) {
  if (raw === '' || raw == null) return '';
  const [int, dec] = String(raw).replace('.', ',').split(',');
  return dec !== undefined ? `${groupThousands(int)},${dec}` : groupThousands(int);
}

/** Teks yang diketik pengguna ("1.234.567,5") → angka string untuk API ("1234567.5") */
function parseId(text, decimals) {
  const cleaned = text.replace(/[^\d,]/g, '');
  const [int = '', ...rest] = cleaned.split(',');
  const dec = rest.join('').slice(0, decimals);
  const intDigits = int.replace(/^0+(?=\d)/, '');
  if (!intDigits && !dec) return '';
  return dec !== '' || (decimals > 0 && cleaned.endsWith(',')) ? `${intDigits || '0'}.${dec}` : intDigits;
}

/**
 * Teks tempelan berformat Inggris ("1,234,567.89" / "1234.5") diubah ke format Indonesia.
 * Format Indonesia ("1.234.567,89") dibiarkan.
 */
export function normalizePastedNumber(text) {
  const t = text.trim().replace(/^Rp\.?\s*/i, '').replace(/\s/g, '');
  const enGrouped = /^\d{1,3}(,\d{3})+(\.\d+)?$/.test(t);
  const enDecimal = /^\d+\.\d{1,2}$/.test(t);
  return enGrouped || enDecimal ? t.replace(/,/g, '').replace('.', ',') : t;
}

/** Jumlah karakter penting (digit dan koma) sebelum posisi kursor. */
const significantBefore = (text, caret) => text.slice(0, caret).replace(/[^\d,]/g, '').length;

/** Posisi kursor di teks baru setelah `count` karakter penting. */
function caretAfter(text, count) {
  if (count === 0) return 0;
  let seen = 0;
  for (let i = 0; i < text.length; i += 1) {
    if (/[\d,]/.test(text[i])) seen += 1;
    if (seen === count) return i + 1;
  }
  return text.length;
}

/**
 * Input rupiah dengan awalan "Rp" dan pemisah ribuan otomatis (10.000.000).
 * value/onChange memakai string angka biasa ("10000000") supaya langsung bisa dikirim ke API.
 * Kursor tetap di posisinya saat mengedit di tengah angka (titik ribuan ditambah/dihapus otomatis).
 */
export function MoneyInput({ value, onChange, className = '', decimals = 2, ...props }) {
  const [text, setText] = useState(null); // teks saat sedang diketik
  const inputRef = useRef(null);
  const caret = useRef(null); // jumlah karakter penting sebelum kursor, dipulihkan setelah render
  const shown = text ?? formatId(value === null || value === undefined ? '' : String(value));

  useLayoutEffect(() => {
    if (caret.current == null || !inputRef.current) return;
    const position = caretAfter(inputRef.current.value, caret.current);
    inputRef.current.setSelectionRange(position, position);
    caret.current = null;
  }, [text]);

  const update = (typed, caretPosition) => {
    const raw = parseId(typed, decimals);
    const [int, dec] = raw.split('.');
    caret.current = significantBefore(typed, caretPosition);
    setText(dec !== undefined ? `${groupThousands(int)},${dec}` : groupThousands(raw));
    onChange(raw);
  };

  return (
    <div className="relative">
      <span className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-sm text-slate-500">Rp</span>
      <input
        {...props}
        inputMode="decimal"
        className={`${inputClass} pl-9 text-right tabular-nums ${className}`}
        ref={inputRef}
        value={shown}
        onChange={(e) => update(e.target.value, e.target.selectionStart ?? e.target.value.length)}
        onPaste={(e) => {
          const pasted = normalizePastedNumber(e.clipboardData.getData('text'));
          const el = e.currentTarget;
          e.preventDefault();
          const start = el.selectionStart ?? el.value.length;
          const end = el.selectionEnd ?? el.value.length;
          update(el.value.slice(0, start) + pasted + el.value.slice(end), start + pasted.length);
        }}
        onBlur={(e) => {
          setText(null);
          props.onBlur?.(e);
        }}
      />
    </div>
  );
}

/**
 * Input angka dengan akhiran satuan, mis. "%" atau "m³".
 * Sengaja input teks: type="number" mengosongkan "11,5" di browser berbahasa Inggris.
 * Server membaca koma maupun titik desimal.
 */
export function SuffixInput({ suffix, className = '', ...props }) {
  return (
    <div className="relative">
      <input type="text" inputMode="decimal" autoComplete="off" {...props} className={`${inputClass} pr-10 text-right tabular-nums ${className}`} />
      <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-sm text-slate-500">{suffix}</span>
    </div>
  );
}

/** Input tanggal; tanggal terpilih ditulis ulang dalam format Indonesia di bawahnya. */
export function DateInput({ value, ...props }) {
  return (
    <div>
      <input type="date" {...props} value={value} className={inputClass} />
      {value && <span className="mt-1 block text-xs text-slate-500">{tanggal(value)}</span>}
    </div>
  );
}
