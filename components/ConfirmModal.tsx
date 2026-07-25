'use client';

import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';

export interface ConfirmModalProps {
  open: boolean;
  onClose: () => void;
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  onConfirm: () => void;
  variant?: 'danger' | 'default';
  /** Brand label shown above the title (never a URL). Defaults to Hanar. */
  brand?: string;
}

export default function ConfirmModal({
  open,
  onClose,
  title,
  message,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  onConfirm,
  variant = 'default',
  brand = 'Hanar',
}: ConfirmModalProps) {
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    if (open) {
      document.body.style.overflow = 'hidden';
    }
    return () => {
      document.body.style.overflow = '';
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const handleEscape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', handleEscape);
    return () => document.removeEventListener('keydown', handleEscape);
  }, [open, onClose]);

  if (!open || !mounted) return null;

  const handleConfirm = () => {
    onConfirm();
    onClose();
  };

  return createPortal(
    <div
      className="fixed inset-0 z-[9999] flex items-center justify-center p-4"
      style={{ position: 'fixed', top: 0, left: 0, right: 0, bottom: 0 }}
      role="dialog"
      aria-modal="true"
      aria-labelledby="confirm-modal-title"
      aria-describedby="confirm-modal-desc"
    >
      <div
        className="absolute inset-0 bg-slate-950/50 backdrop-blur-sm"
        onClick={onClose}
        aria-hidden="true"
      />
      <div className="relative z-10 my-auto w-full max-w-[22rem] overflow-hidden rounded-2xl border border-slate-200/90 bg-white shadow-2xl shadow-slate-900/15 dark:border-gray-700 dark:bg-gray-900">
        <div className="border-b border-slate-100 px-5 pt-5 pb-4 dark:border-gray-800">
          <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-slate-400 dark:text-gray-500">
            {brand}
          </p>
          <h2
            id="confirm-modal-title"
            className="mt-1.5 text-lg font-semibold tracking-tight text-slate-900 dark:text-gray-50"
          >
            {title}
          </h2>
        </div>
        <div className="px-5 py-4">
          <p
            id="confirm-modal-desc"
            className="text-sm leading-relaxed text-slate-600 whitespace-pre-line dark:text-gray-300"
          >
            {message}
          </p>
        </div>
        <div className="flex gap-2.5 justify-end border-t border-slate-100 bg-slate-50/80 px-5 py-4 dark:border-gray-800 dark:bg-gray-950/40">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl px-4 py-2.5 text-sm font-medium text-slate-700 transition hover:bg-white dark:text-gray-200 dark:hover:bg-gray-800"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            onClick={handleConfirm}
            className={
              variant === 'danger'
                ? 'rounded-xl px-4 py-2.5 text-sm font-semibold text-white bg-rose-600 transition hover:bg-rose-500 shadow-sm shadow-rose-600/25'
                : 'rounded-xl px-4 py-2.5 text-sm font-semibold text-white bg-slate-900 transition hover:bg-slate-800 dark:bg-indigo-600 dark:hover:bg-indigo-500'
            }
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}
