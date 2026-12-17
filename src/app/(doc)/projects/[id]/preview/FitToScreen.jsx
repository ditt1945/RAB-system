'use client';

import { useLayoutEffect, useRef, useState } from 'react';
import { Maximize2, Minimize2 } from 'lucide-react';

const A4_WIDTH_PX = (210 * 96) / 25.4; // 210 mm pada 96 dpi

/**
 * Dokumen A4 diperkecil (CSS zoom) supaya muat selebar layar HP, tanpa mengubah tata letaknya.
 * Saat dicetak zoom kembali 1, jadi hasil cetak & PDF tetap sama. Pengguna bisa beralih ke ukuran asli.
 */
export default function FitToScreen({ children }) {
  const box = useRef(null);
  const [scale, setScale] = useState(1);
  const [fit, setFit] = useState(true);

  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => {
      const style = getComputedStyle(el);
      const available = el.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
      setScale(Math.min(1, Math.max(0.3, available / A4_WIDTH_PX)));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const shrunk = scale < 0.99;
  const zoom = shrunk && fit ? scale : 1;

  return (
    <div ref={box} className="overflow-x-auto px-2 pb-10 sm:px-4 print:overflow-visible print:p-0">
      {shrunk && (
        <div className="mb-2 flex items-center justify-center gap-2 text-xs text-slate-600 print:hidden">
          <span>{fit ? `Ukuran ${Math.round(scale * 100)}% agar muat layar` : 'Ukuran asli, geser ke samping'}</span>
          <button
            type="button"
            onClick={() => setFit((v) => !v)}
            className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2 py-1 font-medium text-navy-900 shadow-xs"
          >
            {fit ? <Maximize2 className="h-3.5 w-3.5" aria-hidden /> : <Minimize2 className="h-3.5 w-3.5" aria-hidden />}
            {fit ? 'Lihat ukuran asli' : 'Muat layar'}
          </button>
        </div>
      )}
      <div style={{ '--doc-zoom': zoom }} className="[zoom:var(--doc-zoom)] print:[zoom:1]">
        {children}
      </div>
    </div>
  );
}
