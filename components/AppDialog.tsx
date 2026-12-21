'use client';

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { AlertTriangle, CheckCircle2, Info, Loader2, Trash2 } from 'lucide-react';
import { useLanguage } from '@/context/LanguageContext';
import { t } from '@/utils/translations';

export type AppDialogTone = 'danger' | 'warning' | 'info' | 'success';

export type AppDialogViewProps = {
  open: boolean;
  title: string;
  message?: React.ReactNode;
  tone?: AppDialogTone;
  confirmLabel?: string;
  /** `null` renders a single-button alert. */
  cancelLabel?: string | null;
  busy?: boolean;
  busyLabel?: string;
  onConfirm: () => void;
  onCancel: () => void;
};

const TONE_STYLES: Record<AppDialogTone, { badge: string; button: string; icon: React.ReactNode }> = {
  danger: {
    badge: 'bg-red-500/15 text-red-600 dark:bg-red-500/20 dark:text-red-400',
    button: 'bg-red-600 shadow-red-600/25 hover:bg-red-700',
    icon: <Trash2 className="h-5 w-5" aria-hidden />,
  },
  warning: {
    badge: 'bg-amber-500/15 text-amber-600 dark:bg-amber-500/20 dark:text-amber-400',
    button: 'bg-amber-600 shadow-amber-600/25 hover:bg-amber-700',
    icon: <AlertTriangle className="h-5 w-5" aria-hidden />,
  },
  info: {
    badge: 'bg-indigo-500/15 text-indigo-600 dark:bg-indigo-500/20 dark:text-indigo-400',
    button: 'bg-indigo-600 shadow-indigo-600/25 hover:bg-indigo-700',
    icon: <Info className="h-5 w-5" aria-hidden />,
  },
  success: {
    badge: 'bg-emerald-500/15 text-emerald-600 dark:bg-emerald-500/20 dark:text-emerald-400',
    button: 'bg-emerald-600 shadow-emerald-600/25 hover:bg-emerald-700',
    icon: <CheckCircle2 className="h-5 w-5" aria-hidden />,
  },
};

/** The single site-wide warning/confirmation popup: top-aligned, frosted-glass backdrop. */
export function AppDialogView({
  open,
  title,
  message,
  tone = 'warning',
  confirmLabel,
  cancelLabel,
  busy = false,
  busyLabel,
  onConfirm,
  onCancel,
}: AppDialogViewProps) {
  const { effectiveLang } = useLanguage();
  const confirmRef = useRef<HTMLButtonElement | null>(null);
  const [mounted, setMounted] = useState(false);

  useEffect(() => setMounted(true), []);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) onCancel();
    };
    window.addEventListener('keydown', onKey);
    const id = requestAnimationFrame(() => confirmRef.current?.focus());
    return () => {
      window.removeEventListener('keydown', onKey);
      cancelAnimationFrame(id);
    };
  }, [open, busy, onCancel]);

  if (!open || !mounted) return null;

  const styles = TONE_STYLES[tone];
  const isAlert = cancelLabel === null;
  const resolvedConfirm = confirmLabel ?? t(effectiveLang, isAlert ? 'OK' : tone === 'danger' ? 'Delete' : 'Confirm');
  const resolvedCancel = cancelLabel ?? t(effectiveLang, 'Cancel');

  return createPortal(
    <div
      className="fixed inset-0 z-[11000] flex items-start justify-center px-3 pt-[max(1rem,env(safe-area-inset-top,0px))] sm:pt-6"
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="app-dialog-title"
      data-no-pull-refresh="true"
    >
      <button
        type="button"
        tabIndex={-1}
        aria-label={resolvedCancel}
        className="absolute inset-0 cursor-default bg-slate-900/35 backdrop-blur-md [-webkit-tap-highlight-color:transparent]"
        onClick={() => {
          if (!busy) onCancel();
        }}
      />
      <div className="relative w-full max-w-sm overflow-hidden rounded-2xl border border-white/60 bg-white/80 p-5 shadow-2xl ring-1 ring-slate-900/5 backdrop-blur-xl dark:border-white/15 dark:bg-gray-900/80 dark:ring-white/10">
        <div className="flex items-start gap-3.5">
          <span className={`inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full ${styles.badge}`}>
            {styles.icon}
          </span>
          <div className="min-w-0 flex-1">
            <h2 id="app-dialog-title" className="text-base font-bold text-slate-900 dark:text-white">
              {title}
            </h2>
            {message ? (
              <div className="mt-1 whitespace-pre-line text-sm leading-relaxed text-slate-600 dark:text-gray-300">
                {message}
              </div>
            ) : null}
          </div>
        </div>
        <div className="mt-5 flex items-center justify-end gap-2">
          {!isAlert ? (
            <button
              type="button"
              disabled={busy}
              onClick={onCancel}
              className="touch-manipulation rounded-xl border border-slate-200/80 bg-white/70 px-4 py-2 text-sm font-semibold text-slate-700 transition hover:bg-white active:scale-[0.98] disabled:opacity-50 dark:border-white/15 dark:bg-white/10 dark:text-gray-200 dark:hover:bg-white/15"
            >
              {resolvedCancel}
            </button>
          ) : null}
          <button
            ref={confirmRef}
            type="button"
            disabled={busy}
            onClick={onConfirm}
            className={`inline-flex touch-manipulation items-center gap-1.5 rounded-xl px-4 py-2 text-sm font-semibold text-white shadow-sm transition active:scale-[0.98] disabled:opacity-60 ${styles.button}`}
          >
            {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null}
            {busy ? busyLabel ?? resolvedConfirm : resolvedConfirm}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

/* ------------------------------------------------------------------ */
/* Imperative API: `await confirmDialog({...})` / `await alertDialog()` */
/* ------------------------------------------------------------------ */

type QueuedDialog = {
  id: number;
  title: string;
  message?: string;
  tone: AppDialogTone;
  confirmLabel?: string;
  cancelLabel?: string | null;
  resolve: (value: boolean) => void;
};

export type ConfirmDialogOptions = {
  title: string;
  message?: string;
  tone?: AppDialogTone;
  confirmLabel?: string;
  cancelLabel?: string;
};

export type AlertDialogOptions = {
  title: string;
  message?: string;
  tone?: AppDialogTone;
  confirmLabel?: string;
};

let queue: QueuedDialog[] = [];
let nextId = 1;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

function enqueue(dialog: Omit<QueuedDialog, 'id' | 'resolve'>): Promise<boolean> {
  if (typeof window === 'undefined') return Promise.resolve(false);
  return new Promise<boolean>((resolve) => {
    queue = [...queue, { ...dialog, id: nextId++, resolve }];
    emit();
  });
}

/** Site-wide replacement for `window.confirm()`. Resolves `true` when confirmed. */
export function confirmDialog(options: ConfirmDialogOptions): Promise<boolean> {
  return enqueue({
    title: options.title,
    message: options.message,
    tone: options.tone ?? 'danger',
    confirmLabel: options.confirmLabel,
    cancelLabel: options.cancelLabel,
  });
}

/** Site-wide replacement for `window.alert()`. */
export async function alertDialog(options: AlertDialogOptions | string): Promise<void> {
  const opts = typeof options === 'string' ? { title: options } : options;
  await enqueue({
    title: opts.title,
    message: opts.message,
    tone: opts.tone ?? 'warning',
    confirmLabel: opts.confirmLabel,
    cancelLabel: null,
  });
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
const getSnapshot = () => queue;
const getServerSnapshot = (): QueuedDialog[] => [];

/** Mounted once in the root layout; renders queued `confirmDialog` / `alertDialog` calls. */
export function AppDialogHost() {
  const { effectiveLang } = useLanguage();
  const current = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot)[0];

  const settle = useCallback(
    (value: boolean) => {
      if (!current) return;
      queue = queue.filter((d) => d.id !== current.id);
      emit();
      current.resolve(value);
    },
    [current],
  );

  if (!current) return null;

  return (
    <AppDialogView
      key={current.id}
      open
      title={t(effectiveLang, current.title)}
      message={current.message ? t(effectiveLang, current.message) : undefined}
      tone={current.tone}
      confirmLabel={current.confirmLabel ? t(effectiveLang, current.confirmLabel) : undefined}
      cancelLabel={
        current.cancelLabel === null ? null : current.cancelLabel ? t(effectiveLang, current.cancelLabel) : undefined
      }
      onConfirm={() => settle(true)}
      onCancel={() => settle(false)}
    />
  );
}
