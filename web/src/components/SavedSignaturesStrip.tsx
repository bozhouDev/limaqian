import React, { useEffect, useState } from 'react';
import { BookmarkCheck, Loader2, ShieldCheck, Trash2, X } from 'lucide-react';
import { t } from '../i18n/zh-CN';
import type { SavedLocalSignature } from '../lib/localSignatureStore';
import type { SlotNumber } from '../types/api';

export interface SavedSignaturesStripProps {
  variant: 'desktop' | 'mobile';
  signatures: SavedLocalSignature[];
  disabled?: boolean;
  applyingId?: string | null;
  requiredSlots?: SlotNumber[];
  targetSlot?: SlotNumber;
  onChangeTargetSlot?: (slot: SlotNumber) => void;
  onApply: (sig: SavedLocalSignature) => void;
  onDelete: (id: string) => void;
  onClearAll: () => void;
}

export const SavedSignaturesStrip: React.FC<SavedSignaturesStripProps> = ({
  variant,
  signatures,
  disabled = false,
  applyingId = null,
  requiredSlots,
  targetSlot,
  onChangeTargetSlot,
  onApply,
  onDelete,
  onClearAll,
}) => {
  const [confirmingClear, setConfirmingClear] = useState(false);

  useEffect(() => {
    setConfirmingClear(false);
  }, [signatures.length]);

  if (signatures.length === 0) {
    return null;
  }

  const isMobile = variant === 'mobile';
  const showSlotPicker =
    !isMobile &&
    Boolean(requiredSlots && requiredSlots.length > 1 && targetSlot && onChangeTargetSlot);

  const busy = disabled || Boolean(applyingId);

  return (
    <section
      data-testid={`saved-signatures-strip-${variant}`}
      className={
        isMobile
          ? 'shrink-0 bg-paper-50/95 border-b border-paper-200 px-3 py-2'
          : 'rounded-xl bg-paper-50/85 border border-paper-200 p-2.5'
      }
    >
      {/* Header Row */}
      <div className="flex items-center justify-between gap-2 mb-1.5 min-w-0">
        <div className="flex items-center gap-1.5 min-w-0">
          <BookmarkCheck className="w-3.5 h-3.5 text-accent shrink-0" />
          <span className="text-xs font-semibold text-ink-900 truncate">
            {t.localSignatures.stripTitle}
          </span>
          <span className="text-[10px] font-mono font-medium px-1.5 py-0.5 rounded-full bg-white border border-paper-200 text-ink-500 leading-none shrink-0">
            {signatures.length}
          </span>
        </div>

        <div className="shrink-0 flex items-center gap-1">
          {confirmingClear ? (
            <>
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  setConfirmingClear(false);
                  onClearAll();
                }}
                data-testid="saved-sig-clear-confirm-btn"
                className="px-2 py-0.5 rounded-md bg-rose-600 hover:bg-rose-700 text-white text-[10px] font-medium transition-colors disabled:opacity-50"
              >
                {t.localSignatures.clearConfirmBtn}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => setConfirmingClear(false)}
                className="px-1.5 py-0.5 rounded-md bg-white border border-paper-300 text-ink-600 hover:text-ink-900 text-[10px] font-medium transition-colors"
              >
                {t.localSignatures.cancelBtn}
              </button>
            </>
          ) : (
            <button
              type="button"
              disabled={busy}
              onClick={() => setConfirmingClear(true)}
              data-testid="saved-sig-clear-btn"
              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[11px] font-medium text-ink-500 hover:text-rose-600 hover:bg-rose-50 transition-colors disabled:opacity-50"
            >
              <Trash2 className="w-3 h-3" />
              <span>{t.localSignatures.clearAllBtn}</span>
            </button>
          )}
        </div>
      </div>

      {/* Desktop Multi-Slot Selector */}
      {showSlotPicker && requiredSlots && targetSlot && onChangeTargetSlot && (
        <div className="mb-2 flex items-center justify-between gap-1.5 text-[11px]">
          <span className="text-ink-500 shrink-0">{t.localSignatures.applyTargetLabel}</span>
          <div className="inline-flex items-center bg-white rounded-lg p-0.5 border border-paper-200">
            {requiredSlots.map((slot) => {
              const active = targetSlot === slot;
              return (
                <button
                  key={slot}
                  type="button"
                  disabled={busy}
                  onClick={() => onChangeTargetSlot(slot)}
                  data-testid={`saved-sig-slot-${slot}`}
                  aria-pressed={active}
                  className={`px-2 py-0.5 rounded-md text-[10px] font-medium transition-colors ${
                    active
                      ? 'bg-accent text-white shadow-sm'
                      : 'text-ink-600 hover:text-ink-900'
                  }`}
                >
                  {slot === 1
                    ? t.workspace.fieldLabels.signatureSlot1
                    : t.workspace.fieldLabels.signatureSlot2}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Preview Cards */}
      <div
        className={
          isMobile
            ? 'flex items-stretch gap-2 overflow-x-auto pb-0.5'
            : `grid gap-2 ${signatures.length === 1 ? 'grid-cols-1' : 'grid-cols-2'}`
        }
      >
        {signatures.map((sig) => {
          const isApplying = applyingId === sig.id;
          const sourceLabel = t.localSignatures.sourceLabels[sig.source];
          return (
            <div
              key={sig.id}
              data-testid={`saved-sig-card-${sig.id}`}
              className={`group relative rounded-xl border border-paper-300 bg-white hover:border-accent hover:shadow-sm transition-all overflow-hidden ${
                isMobile ? 'shrink-0 w-[124px]' : 'min-w-0'
              }`}
            >
              <button
                type="button"
                disabled={busy}
                onClick={() => onApply(sig)}
                data-testid={`saved-sig-apply-${sig.id}`}
                title={
                  isMobile
                    ? t.localSignatures.mobileStripHint
                    : t.localSignatures.desktopStripHint
                }
                className="w-full text-left block focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent disabled:opacity-60"
              >
                <div
                  className={`relative w-full signature-checker-bg flex items-center justify-center p-1.5 ${
                    isMobile ? 'h-11' : 'h-14'
                  }`}
                >
                  <img
                    src={sig.dataUrl}
                    alt={sig.label}
                    draggable={false}
                    className="max-w-full max-h-full object-contain pointer-events-none select-none"
                  />
                  {isApplying && (
                    <div className="absolute inset-0 bg-white/75 flex items-center justify-center">
                      <Loader2 className="w-4 h-4 text-accent animate-spin" />
                    </div>
                  )}
                </div>

                <div className="px-2 py-1 border-t border-paper-200 bg-paper-50/75 flex items-center justify-between gap-1 min-w-0">
                  <span className="text-[10px] font-medium text-ink-800 truncate">
                    {sig.label}
                  </span>
                  <span className="shrink-0 text-[9px] font-medium px-1 py-0.5 rounded bg-white border border-paper-200 text-ink-500 leading-none">
                    {sourceLabel}
                  </span>
                </div>
              </button>

              <button
                type="button"
                disabled={busy}
                onClick={(e) => {
                  e.stopPropagation();
                  onDelete(sig.id);
                }}
                aria-label={t.localSignatures.deleteSingleTitle}
                title={t.localSignatures.deleteSingleTitle}
                data-testid={`saved-sig-delete-${sig.id}`}
                className={`absolute top-1 right-1 w-5 h-5 rounded-full bg-white/95 border border-paper-300 text-ink-400 hover:text-rose-600 hover:border-rose-300 flex items-center justify-center shadow-sm transition-opacity disabled:opacity-40 ${
                  isMobile
                    ? 'opacity-90'
                    : 'opacity-80 sm:opacity-0 sm:group-hover:opacity-100 focus:opacity-100'
                }`}
              >
                <X className="w-3 h-3" />
              </button>
            </div>
          );
        })}
      </div>

      {/* Privacy Hint */}
      <div className="mt-1.5 flex items-center justify-between gap-2 text-[10px] text-ink-400">
        <span className="inline-flex items-center gap-1 min-w-0">
          <ShieldCheck className="w-3 h-3 shrink-0 text-accent/70" />
          <span className="truncate">{t.localSignatures.privacyHint}</span>
        </span>
        {!isMobile && (
          <span className="shrink-0 text-ink-400/90">
            {t.localSignatures.clickToApplyHint}
          </span>
        )}
      </div>
    </section>
  );
};
