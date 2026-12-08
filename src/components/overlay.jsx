'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import Link from 'next/link';
import { MoreHorizontal, X } from 'lucide-react';
import { buttonClass } from '@/components/ui';

const DURATION = 200;

/**
 * Animasi masuk & keluar: komponen tetap terpasang sebentar setelah ditutup
 * supaya transisi keluar sempat diputar.
 * @returns {{ mounted: boolean, visible: boolean }}
 */
function usePresence(open, ms = DURATION) {
  const [mounted, setMounted] = useState(open);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const timers = [];
    let frame;
    if (open) {
      timers.push(
        setTimeout(() => {
          setMounted(true);
          // dua frame: pastikan elemen sudah tergambar sebelum kelas "terlihat" dipasang
          frame = requestAnimationFrame(() => {
            frame = requestAnimationFrame(() => setVisible(true));
          });
        }, 0),
      );
    } else {
      timers.push(setTimeout(() => setVisible(false), 0));
      timers.push(setTimeout(() => setMounted(false), ms));
    }
    return () => {
      timers.forEach(clearTimeout);
      cancelAnimationFrame(frame);
    };
  }, [open, ms]);
  return { mounted, visible };
}

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
const TEXT_FIELD = 'textarea, input:not([type="checkbox"]):not([type="radio"]):not([type="button"]):not([type="submit"])';

// Dialog yang sedang terbuka, paling atas di akhir. Hanya dialog teratas yang menanggapi Esc dan Tab.
const dialogStack = [];

const focusables = (panel) => [...panel.querySelectorAll(FOCUSABLE)].filter((el) => el.getClientRects().length > 0);

/** Tab dan Shift+Tab berputar di dalam panel, tidak lari ke halaman di belakangnya. */
function trapTab(e, panel) {
  const list = focusables(panel);
  if (list.length === 0) {
    e.preventDefault();
    panel.focus();
    return;
  }
  const first = list[0];
  const last = list.at(-1);
  const active = document.activeElement;
  if (!panel.contains(active)) {
    e.preventDefault();
    first.focus();
  } else if (e.shiftKey && (active === first || active === panel)) {
    e.preventDefault();
    last.focus();
  } else if (!e.shiftKey && active === last) {
    e.preventDefault();
    first.focus();
  }
}

/**
 * Perilaku bersama Sheet, Modal, dan dialog konfirmasi:
 * - fokus pindah ke isian pertama saat dibuka, Tab terkunci di dalam, fokus kembali ke tombol pembuka saat ditutup;
 * - Esc menutup dialog teratas saja; scroll halaman dikunci;
 * - `guard`: kalau ada teks yang sudah diketik, klik latar / Esc minta konfirmasi dulu supaya isian tidak hilang.
 * Tombol Tutup (X) dan Batal tetap langsung menutup karena disengaja.
 */
function useDialog(open, onClose, { guard = false } = {}) {
  const panelRef = useRef(null);
  const dirty = useRef(false);
  const [asking, setAsking] = useState(false);
  const requestClose = () => {
    if (guard && dirty.current) setAsking(true);
    else onClose();
  };
  const requestCloseRef = useRef(requestClose);
  useEffect(() => {
    requestCloseRef.current = requestClose;
  });

  useEffect(() => {
    if (!open) return undefined;
    const token = {};
    dialogStack.push(token);
    dirty.current = false;
    const opener = document.activeElement;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const onKey = (e) => {
      if (dialogStack.at(-1) !== token) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        requestCloseRef.current();
      } else if (e.key === 'Tab' && panelRef.current) {
        trapTab(e, panelRef.current);
      }
    };
    window.addEventListener('keydown', onKey);

    // Panel baru terpasang setelah usePresence; tunggu sampai ada, lalu fokuskan isian pertama
    // (kecuali komponen di dalamnya sudah memindahkan fokus sendiri).
    let frame = requestAnimationFrame(function focusFirst() {
      const panel = panelRef.current;
      if (!panel) {
        frame = requestAnimationFrame(focusFirst);
        return;
      }
      if (panel.contains(document.activeElement)) return;
      const target = panel.querySelector('[autofocus]') ?? panel.querySelector(TEXT_FIELD + ', select') ?? panel;
      target.focus({ preventScroll: true });
    });

    return () => {
      cancelAnimationFrame(frame);
      dialogStack.splice(dialogStack.indexOf(token), 1);
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = overflow;
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true });
    };
  }, [open]);

  const panelProps = {
    ref: panelRef,
    tabIndex: -1,
    onInput: (e) => {
      if (e.target.matches?.(TEXT_FIELD)) dirty.current = true;
    },
  };
  const guardDialog = guard ? (
    <ConfirmDialog
      open={asking}
      title="Buang perubahan?"
      message="Isian yang sudah diketik di form ini belum disimpan dan akan hilang."
      confirmLabel="Buang"
      onConfirm={() => {
        setAsking(false);
        onClose();
      }}
      onCancel={() => setAsking(false)}
    />
  ) : null;
  return { panelProps, requestClose, guardDialog };
}

function Backdrop({ visible, onClick, label }) {
  return (
    <button
      type="button"
      tabIndex={-1}
      aria-label={label}
      onClick={onClick}
      className={`absolute inset-0 h-full w-full bg-navy-900/40 backdrop-blur-[2px] transition-opacity duration-200 ${visible ? 'opacity-100' : 'opacity-0'}`}
    />
  );
}

function Header({ id, title, description, onClose }) {
  return (
    <div className="flex items-start justify-between gap-4 border-b border-slate-200 px-5 py-4">
      <div className="min-w-0">
        <h2 id={id} className="text-base font-semibold text-navy-900">
          {title}
        </h2>
        {description && <div className="mt-0.5 text-[13px] text-slate-600">{description}</div>}
      </div>
      <button type="button" onClick={onClose} className={buttonClass.ghost} aria-label="Tutup">
        <X className="h-5 w-5" />
      </button>
    </div>
  );
}

/**
 * Panel geser: dari kanan di laptop, dari bawah di HP.
 * Dipakai untuk saran AI, tambah/ubah item, dan rekap di HP.
 */
export function Sheet({ open, onClose, title, description, children, footer, size = 'md' }) {
  const { panelProps, requestClose, guardDialog } = useDialog(open, onClose, { guard: true });
  const { mounted, visible } = usePresence(open);
  const titleId = useId();
  if (!mounted || typeof document === 'undefined') return null;
  const width = size === 'lg' ? 'md:max-w-2xl' : 'md:max-w-lg';
  return createPortal(
    <div className="fixed inset-0 z-50 print:hidden" role="dialog" aria-modal="true" aria-labelledby={titleId}>
      <Backdrop visible={visible} onClick={requestClose} label="Tutup panel" />
      <div
        {...panelProps}
        className={`absolute inset-x-0 bottom-0 flex max-h-[92dvh] flex-col outline-none rounded-t-2xl bg-white shadow-2xl transition-transform duration-200 ease-out md:inset-y-0 md:left-auto md:right-0 md:max-h-none md:w-full ${width} md:rounded-none ${
          visible ? 'translate-y-0 md:translate-x-0' : 'translate-y-full md:translate-x-full md:translate-y-0'
        }`}
      >
        <Header id={titleId} title={title} description={description} onClose={onClose} />
        <div className="flex-1 overflow-y-auto px-5 py-4">{children}</div>
        {footer && <div className="border-t border-slate-200 bg-slate-50 px-5 py-3">{footer}</div>}
      </div>
      {guardDialog}
    </div>,
    document.body,
  );
}

/**
 * Popup di tengah layar untuk form edit data (proyek, AHSP, perusahaan, akun).
 * Di HP tampil penuh dari bawah.
 */
export function Modal({ open, onClose, title, description, children, size = 'md' }) {
  const { panelProps, requestClose, guardDialog } = useDialog(open, onClose, { guard: true });
  const { mounted, visible } = usePresence(open);
  const titleId = useId();
  if (!mounted || typeof document === 'undefined') return null;
  const width = { sm: 'sm:max-w-md', md: 'sm:max-w-2xl', lg: 'sm:max-w-4xl' }[size];
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-6 print:hidden" role="dialog" aria-modal="true" aria-labelledby={titleId}>
      <Backdrop visible={visible} onClick={requestClose} label="Tutup" />
      <div
        {...panelProps}
        className={`relative flex max-h-[94dvh] w-full flex-col rounded-t-2xl bg-white shadow-2xl outline-none transition duration-200 ease-out sm:max-h-[90dvh] sm:rounded-2xl ${width} ${
          visible ? 'translate-y-0 opacity-100 sm:scale-100' : 'translate-y-8 opacity-0 sm:translate-y-2 sm:scale-[0.97]'
        }`}
      >
        <Header id={titleId} title={title} description={description} onClose={onClose} />
        <div className="flex-1 overflow-y-auto px-5 py-5">{children}</div>
      </div>
      {guardDialog}
    </div>,
    document.body,
  );
}

/** Dialog konfirmasi pengganti window.confirm. */
function ConfirmDialog({ open, title, message, confirmLabel = 'Hapus', danger = true, busy = false, onConfirm, onCancel }) {
  const { panelProps } = useDialog(open, onCancel);
  const { mounted, visible } = usePresence(open, 150);
  const titleId = useId();
  if (!mounted || typeof document === 'undefined') return null;
  return createPortal(
    <div className="fixed inset-0 z-[55] grid place-items-center p-4 print:hidden" role="alertdialog" aria-modal="true" aria-labelledby={titleId}>
      <Backdrop visible={visible} onClick={onCancel} label="Batal" />
      <div {...panelProps} className={`relative w-full max-w-md rounded-xl bg-white p-5 shadow-2xl outline-none transition duration-150 ease-out ${visible ? 'scale-100 opacity-100' : 'scale-95 opacity-0'}`}>
        <h2 id={titleId} className="text-base font-semibold text-navy-900">
          {title}
        </h2>
        {message && <div className="mt-2 text-sm text-slate-600">{message}</div>}
        <div className="mt-5 flex justify-end gap-2">
          <button type="button" onClick={onCancel} className={buttonClass.secondary} autoFocus>
            Batal
          </button>
          <button type="button" onClick={onConfirm} disabled={busy} className={danger ? `${buttonClass.primary} bg-red-600 hover:bg-red-700` : buttonClass.primary}>
            {busy ? 'Memproses…' : confirmLabel}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

/**
 * Pengganti window.confirm berbasis dialog sendiri.
 * const [confirm, dialog] = useConfirm();  →  if (!(await confirm({ title, message }))) return;  lalu render {dialog}.
 */
export function useConfirm() {
  const [state, setState] = useState(null); // { title, message, confirmLabel, danger, resolve }
  const confirm = (options) => new Promise((resolve) => setState({ confirmLabel: 'Hapus', danger: true, ...options, resolve }));
  const finish = (value) => {
    state?.resolve(value);
    setState(null);
  };
  const dialog = (
    <ConfirmDialog
      open={Boolean(state)}
      title={state?.title}
      message={state?.message}
      confirmLabel={state?.confirmLabel}
      danger={state?.danger}
      onConfirm={() => finish(true)}
      onCancel={() => finish(false)}
    />
  );
  return [confirm, dialog];
}

const MENU_ITEM_HEIGHT = 36;

/** Posisi fixed menu terhadap tombolnya; membuka ke arah yang masih punya ruang. */
function menuPlace(button, count, side, align) {
  const rect = button.getBoundingClientRect();
  const height = count * MENU_ITEM_HEIGHT + 8;
  const roomBelow = window.innerHeight - rect.bottom > height + 8;
  const roomAbove = rect.top > height + 8;
  const up = side === 'top' ? roomAbove || !roomBelow : !roomBelow && roomAbove;
  return {
    up,
    hidden: rect.bottom < 0 || rect.top > window.innerHeight,
    ...(up ? { bottom: window.innerHeight - rect.top + 4 } : { top: rect.bottom + 4 }),
    ...(align === 'right' ? { right: window.innerWidth - rect.right } : { left: rect.left }),
  };
}

/**
 * Menu kecil berisi aksi (tombol "⋯", menu akun).
 * items: [{ label, icon, onClick, danger?, href? }]
 * side: 'bottom' (bawah tombol) atau 'top' (atas tombol, untuk menu di dasar sidebar).
 * Menu dirender di document.body dengan posisi fixed supaya tidak terpotong tabel yang bisa digeser,
 * dan otomatis membuka ke atas kalau ruang di bawah tombol tidak cukup.
 */
export function ActionMenu({ items, label = 'Aksi lainnya', align = 'right', side = 'bottom', buttonClassName = buttonClass.ghost, className = '', children }) {
  const [open, setOpen] = useState(false);
  const [place, setPlace] = useState(null);
  const { mounted, visible } = usePresence(open, 120);
  const buttonRef = useRef(null);
  const menuRef = useRef(null);
  const shown = items.filter(Boolean);

  const count = shown.length;

  const toggle = () => {
    if (open) return setOpen(false);
    setPlace(menuPlace(buttonRef.current, count, side, align));
    setOpen(true);
  };

  useEffect(() => {
    if (!open) return undefined;
    const outside = (e) => {
      if (!buttonRef.current?.contains(e.target) && !menuRef.current?.contains(e.target)) setOpen(false);
    };
    const onKey = (e) => {
      if (e.key === 'Escape') {
        setOpen(false);
        buttonRef.current?.focus();
      }
    };
    // Menu fixed mengikuti tombolnya saat halaman/tabel di-scroll; ditutup kalau tombol keluar layar
    const follow = () => {
      if (!buttonRef.current) return;
      const next = menuPlace(buttonRef.current, count, side, align);
      if (next.hidden) setOpen(false);
      else setPlace(next);
    };
    document.addEventListener('mousedown', outside);
    document.addEventListener('keydown', onKey);
    window.addEventListener('scroll', follow, true);
    window.addEventListener('resize', follow);
    return () => {
      document.removeEventListener('mousedown', outside);
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('scroll', follow, true);
      window.removeEventListener('resize', follow);
    };
  }, [open, count, side, align]);

  // Pola menu ARIA: fokus ke item pertama saat terbuka; panah, Home/End untuk berpindah
  useEffect(() => {
    if (mounted && open) menuRef.current?.querySelector('[role="menuitem"]')?.focus({ preventScroll: true });
  }, [mounted, open]);

  const onMenuKey = (e) => {
    const list = [...(menuRef.current?.querySelectorAll('[role="menuitem"]') ?? [])];
    const index = list.indexOf(document.activeElement);
    const go = (i) => {
      e.preventDefault();
      list[(i + list.length) % list.length]?.focus();
    };
    if (e.key === 'ArrowDown') go(index + 1);
    else if (e.key === 'ArrowUp') go(index - 1);
    else if (e.key === 'Home') go(0);
    else if (e.key === 'End') go(list.length - 1);
    else if (e.key === 'Tab') {
      e.preventDefault();
      setOpen(false);
      buttonRef.current?.focus();
    }
  };

  return (
    <div className={`relative ${className}`}>
      <button ref={buttonRef} type="button" onClick={toggle} className={buttonClassName} aria-label={label} aria-haspopup="menu" aria-expanded={open}>
        {children ?? <MoreHorizontal className="h-4 w-4" />}
      </button>
      {mounted &&
        place &&
        createPortal(
          <div
            ref={menuRef}
            role="menu"
            aria-label={label}
            onKeyDown={onMenuKey}
            style={{ top: place.top, bottom: place.bottom, left: place.left, right: place.right }}
            className={`fixed z-[60] min-w-52 overflow-hidden rounded-lg border border-slate-200 bg-white py-1 text-sm shadow-lg transition duration-100 ease-out print:hidden ${place.up ? 'origin-bottom' : 'origin-top'} ${
              visible ? 'scale-100 opacity-100' : 'scale-95 opacity-0'
            }`}
          >
            {shown.map(({ label: text, icon: Icon, onClick, danger, href }) => {
              const cls = `flex w-full items-center gap-2.5 px-3 py-2 text-left outline-none ${danger ? 'text-red-700 hover:bg-red-50 focus:bg-red-50' : 'text-slate-700 hover:bg-slate-50 focus:bg-slate-100'}`;
              const content = (
                <>
                  {Icon && <Icon className="h-4 w-4 shrink-0" />}
                  {text}
                </>
              );
              return href ? (
                <Link key={text} href={href} role="menuitem" className={cls} onClick={() => setOpen(false)}>
                  {content}
                </Link>
              ) : (
                <button
                  key={text}
                  type="button"
                  role="menuitem"
                  className={cls}
                  onClick={() => {
                    setOpen(false);
                    onClick();
                  }}
                >
                  {content}
                </button>
              );
            })}
          </div>,
          document.body,
        )}
    </div>
  );
}
