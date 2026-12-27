"use client";

import React, { useEffect, useId, useRef } from "react";
import { AlertTriangle, X } from "lucide-react";

interface ConfirmDialogProps {
  open: boolean;
  title: string;
  description: string;
  confirmLabel: string;
  cancelLabel?: string;
  variant?: "danger" | "warning" | "primary";
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export const ConfirmDialog: React.FC<ConfirmDialogProps> = ({
  open,
  title,
  description,
  confirmLabel,
  cancelLabel = "Отмена",
  variant = "warning",
  busy = false,
  onConfirm,
  onCancel,
}) => {
  const titleId = useId();
  const descId = useId();
  const confirmRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busy) {
        onCancel();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    const raf = requestAnimationFrame(() => confirmRef.current?.focus());
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      cancelAnimationFrame(raf);
    };
  }, [open, busy, onCancel]);

  if (!open) return null;

  const confirmCls =
    variant === "danger"
      ? "bg-[#F43F5E] hover:bg-[#FB7185] text-white"
      : variant === "primary"
        ? "bg-[#F59E0B] hover:bg-[#FBBF24] text-[#0C0D0F]"
        : "bg-[#F59E0B] hover:bg-[#FBBF24] text-[#0C0D0F]";

  const iconCls =
    variant === "danger"
      ? "bg-[#F43F5E]/15 border-[#F43F5E]/40 text-[#F43F5E]"
      : "bg-[#F59E0B]/15 border-[#F59E0B]/40 text-[#F59E0B]";

  return (
    <div
      className="fixed inset-0 z-[70] bg-black/75 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={() => {
        if (!busy) onCancel();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descId}
        className="w-full sm:max-w-md bg-[#131518] border border-[#323640] border-b-0 sm:border-b rounded-t-2xl sm:rounded-lg shadow-2xl overflow-hidden pb-[env(safe-area-inset-bottom)] sm:pb-0"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="p-4 sm:p-5 flex items-start gap-3">
          <div className={`p-2 rounded-md border shrink-0 ${iconCls}`}>
            <AlertTriangle className="h-4 w-4" />
          </div>
          <div className="flex-1 min-w-0 space-y-1.5">
            <h3 id={titleId} className="text-sm font-semibold text-[#F3F4F6] leading-snug">
              {title}
            </h3>
            <p id={descId} className="text-xs text-[#8E95A2] leading-relaxed">
              {description}
            </p>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={onCancel}
            aria-label="Закрыть диалог"
            className="min-h-[44px] min-w-[44px] sm:min-h-[32px] sm:min-w-[32px] -mr-2 -mt-2 flex items-center justify-center rounded-md text-[#8E95A2] hover:text-[#F3F4F6] hover:bg-[#1A1D22] transition-colors disabled:opacity-50"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="px-4 py-3 sm:px-5 bg-[#0C0D0F] border-t border-[#24272E] flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={onCancel}
            className="min-h-[44px] sm:min-h-[38px] px-4 rounded-md border border-[#24272E] bg-[#131518] hover:bg-[#1A1D22] text-xs font-medium text-[#CBD5E1] transition-colors disabled:opacity-50 active:scale-[0.98]"
          >
            {cancelLabel}
          </button>
          <button
            ref={confirmRef}
            type="button"
            disabled={busy}
            onClick={onConfirm}
            className={`min-h-[44px] sm:min-h-[38px] px-4 rounded-md text-xs font-semibold transition-colors disabled:opacity-50 active:scale-[0.98] ${confirmCls}`}
          >
            {busy ? "Выполняется…" : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
};
