import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react';

export interface ConfirmOptions {
  title: string;
  message?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
}

export type NoticeTone = 'error' | 'info' | 'success';

interface DialogContextValue {
  confirm: (options: ConfirmOptions) => Promise<boolean>;
  notify: (message: string, tone?: NoticeTone) => void;
}

interface PendingConfirm {
  options: ConfirmOptions;
  resolve: (value: boolean) => void;
}

interface ToastItem {
  id: number;
  message: string;
  tone: NoticeTone;
}

const DialogContext = createContext<DialogContextValue | null>(null);

export const DialogProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [activeConfirm, setActiveConfirm] = useState<PendingConfirm | null>(null);
  const queueRef = useRef<PendingConfirm[]>([]);
  const activeConfirmRef = useRef<PendingConfirm | null>(null);
  activeConfirmRef.current = activeConfirm;

  const cancelBtnRef = useRef<HTMLButtonElement | null>(null);

  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const toastIdRef = useRef(0);
  const toastTimersRef = useRef<Map<number, number>>(new Map());

  const showNextConfirm = useCallback(() => {
    const next = queueRef.current.shift() || null;
    setActiveConfirm(next);
  }, []);

  const settleConfirm = useCallback(
    (result: boolean) => {
      const current = activeConfirmRef.current;
      if (!current) return;
      activeConfirmRef.current = null;
      current.resolve(result);
      showNextConfirm();
    },
    [showNextConfirm]
  );

  const confirm = useCallback((options: ConfirmOptions): Promise<boolean> => {
    return new Promise<boolean>((resolve) => {
      const item: PendingConfirm = { options, resolve };
      if (!activeConfirmRef.current) {
        activeConfirmRef.current = item;
        setActiveConfirm(item);
      } else {
        queueRef.current.push(item);
      }
    });
  }, []);

  const dismissToast = useCallback((id: number) => {
    const timer = toastTimersRef.current.get(id);
    if (timer !== undefined) {
      window.clearTimeout(timer);
      toastTimersRef.current.delete(id);
    }
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const notify = useCallback(
    (message: string, tone: NoticeTone = 'error') => {
      const id = ++toastIdRef.current;
      setToasts((prev) => [...prev.slice(-3), { id, message, tone }]);
      const timer = window.setTimeout(() => {
        dismissToast(id);
      }, 4500);
      toastTimersRef.current.set(id, timer);
    },
    [dismissToast]
  );

  // Clean up timers and pending promises on unmount
  useEffect(() => {
    const timers = toastTimersRef.current;
    return () => {
      timers.forEach((t) => window.clearTimeout(t));
      timers.clear();
      if (activeConfirmRef.current) {
        activeConfirmRef.current.resolve(false);
      }
      for (const queued of queueRef.current) {
        queued.resolve(false);
      }
      queueRef.current = [];
    };
  }, []);

  // Keyboard shortcuts (Y / N / Escape) while confirmation dialog is open
  useEffect(() => {
    if (!activeConfirm) return;
    cancelBtnRef.current?.focus();

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const key = e.key.toLowerCase();
      if (key === 'escape' || key === 'n') {
        e.preventDefault();
        e.stopPropagation();
        settleConfirm(false);
      } else if (key === 'y') {
        e.preventDefault();
        e.stopPropagation();
        settleConfirm(true);
      }
    };

    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [activeConfirm, settleConfirm]);

  const confirmOpts = activeConfirm?.options;

  return (
    <DialogContext.Provider value={{ confirm, notify }}>
      {children}

      {confirmOpts && (
        <div
          className="modal-backdrop confirm-backdrop"
          onClick={() => settleConfirm(false)}
          role="presentation"
        >
          <div
            className="modal-card confirm-dialog"
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="atlas-confirm-title"
            aria-describedby={confirmOpts.message ? 'atlas-confirm-msg' : undefined}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="confirm-dialog-header">
              <strong id="atlas-confirm-title" className="confirm-dialog-title">
                {confirmOpts.title}
              </strong>
              <button
                type="button"
                className="btn btn-ghost btn-icon"
                onClick={() => settleConfirm(false)}
                aria-label="Cancel"
              >
                <X size={15} />
              </button>
            </div>

            {confirmOpts.message && (
              <p id="atlas-confirm-msg" className="confirm-dialog-message">
                {confirmOpts.message}
              </p>
            )}

            <div className="confirm-dialog-actions">
              <button
                ref={cancelBtnRef}
                type="button"
                className="btn"
                onClick={() => settleConfirm(false)}
              >
                {confirmOpts.cancelLabel || 'No'}
                <kbd className="dialog-kbd">N</kbd>
              </button>
              <button
                type="button"
                className={`btn ${confirmOpts.danger ? 'btn-danger-solid' : 'btn-primary'}`}
                onClick={() => settleConfirm(true)}
              >
                {confirmOpts.confirmLabel || 'Yes'}
                <kbd className="dialog-kbd dialog-kbd-on-solid">Y</kbd>
              </button>
            </div>
          </div>
        </div>
      )}

      {toasts.length > 0 && (
        <div className="toast-stack" role="status" aria-live="polite">
          {toasts.map((toast) => (
            <div key={toast.id} className={`toast-item toast-${toast.tone}`}>
              <span className="toast-icon" aria-hidden="true">
                {toast.tone === 'error' ? (
                  <AlertCircle size={15} />
                ) : toast.tone === 'success' ? (
                  <CheckCircle2 size={15} />
                ) : (
                  <Info size={15} />
                )}
              </span>
              <span className="toast-message">{toast.message}</span>
              <button
                type="button"
                className="btn btn-ghost btn-icon toast-close"
                onClick={() => dismissToast(toast.id)}
                aria-label="Dismiss notification"
              >
                <X size={13} />
              </button>
            </div>
          ))}
        </div>
      )}
    </DialogContext.Provider>
  );
};

export function useDialog(): DialogContextValue {
  const ctx = useContext(DialogContext);
  if (!ctx) {
    throw new Error('useDialog must be used within a DialogProvider');
  }
  return ctx;
}
