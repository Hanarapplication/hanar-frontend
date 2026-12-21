'use client';

import { useEffect } from 'react';
import { AppDialogView } from '@/components/AppDialog';

export interface ConfirmModalProps {
  open: boolean;
  onClose: () => void;
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  onConfirm: () => void;
  variant?: 'danger' | 'default';
  /** @deprecated Kept for API compatibility; the shared dialog no longer shows a brand label. */
  brand?: string;
}

/** Controlled confirm popup; renders the shared site-wide `AppDialogView`. */
export default function ConfirmModal({
  open,
  onClose,
  title,
  message,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  onConfirm,
  variant = 'default',
}: ConfirmModalProps) {
  useEffect(() => {
    if (!open) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prev;
    };
  }, [open]);

  return (
    <AppDialogView
      open={open}
      title={title}
      message={message}
      tone={variant === 'danger' ? 'danger' : 'warning'}
      confirmLabel={confirmLabel}
      cancelLabel={cancelLabel}
      onConfirm={() => {
        onConfirm();
        onClose();
      }}
      onCancel={onClose}
    />
  );
}
