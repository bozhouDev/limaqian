import React, { useEffect, useState } from 'react';
import { CheckCircle2, Sparkles, X } from 'lucide-react';
import { t } from '../../i18n/zh-CN';
import { getArtSignatureStyle } from '../../lib/artSignature';
import type { TrimmedSignature } from '../../lib/signatureCanvas';
import type { SlotNumber, SlotsMap } from '../../types/api';
import { ArtSignatureGenerator, type ArtSignatureMeta } from '../ArtSignatureGenerator';

export interface ArtApplyOptions {
  saveToBrowser?: boolean;
  label?: string;
}

interface ArtSignatureModalProps {
  open: boolean;
  requiredSlots: SlotNumber[];
  slots: SlotsMap;
  storageAvailable?: boolean;
  onClose: () => void;
  onApply: (
    slot: SlotNumber,
    trimmed: TrimmedSignature,
    options?: ArtApplyOptions
  ) => Promise<void>;
}

export const ArtSignatureModal: React.FC<ArtSignatureModalProps> = ({
  open,
  requiredSlots,
  slots,
  storageAvailable = false,
  onClose,
  onApply,
}) => {
  const [selectedSlot, setSelectedSlot] = useState<SlotNumber>(1);
  const [saveToBrowser, setSaveToBrowser] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Pick the first unsigned slot and reset opt-in checkbox ONLY when modal opens
  // (avoids resetting user selection during 3-second background workspace polling)
  useEffect(() => {
    if (!open) return;
    setErrorMsg(null);
    setSaveToBrowser(false);
    const list: SlotNumber[] = requiredSlots.length > 0 ? requiredSlots : [1];
    const firstUnsigned = list.find((s) => !slots[String(s) as '1' | '2']?.signed);
    setSelectedSlot(firstUnsigned ?? list[0]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const list: SlotNumber[] = requiredSlots.length > 0 ? requiredSlots : [1];
    if (!list.includes(selectedSlot)) {
      setSelectedSlot(list[0]);
    }
  }, [open, requiredSlots, selectedSlot]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !submitting) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, submitting, onClose]);

  if (!open) return null;

  const availableSlots: SlotNumber[] = requiredSlots.length > 0 ? requiredSlots : [1];
  const isMultiSlot = availableSlots.length > 1;

  const handleGenerate = async (trimmed: TrimmedSignature, meta: ArtSignatureMeta) => {
    setSubmitting(true);
    setErrorMsg(null);
    try {
      const styleName = getArtSignatureStyle(meta.styleId).name;
      const label = meta.text
        ? `${meta.text} · ${styleName}`
        : t.localSignatures.defaultLabels.artFallback;
      await onApply(selectedSlot, trimmed, { saveToBrowser, label });
    } catch (err) {
      const msg =
        err instanceof Error && err.message ? err.message : t.artSign.applyFailed;
      setErrorMsg(msg);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[75] flex items-center justify-center p-3 sm:p-5 bg-ink-900/45 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="art-signature-modal-title"
      onClick={() => !submitting && onClose()}
    >
      <div
        className="w-full max-w-3xl max-h-[92dvh] rounded-2xl bg-white border border-paper-300 shadow-float flex flex-col overflow-hidden animate-fade-up"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Modal Header */}
        <header className="shrink-0 px-5 sm:px-6 py-4 border-b border-paper-200 bg-paper-50/70">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-start gap-3 min-w-0">
              <div className="w-9 h-9 rounded-xl bg-accent-soft border border-accent-border text-accent flex items-center justify-center shrink-0 mt-0.5">
                <Sparkles className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <h2
                    id="art-signature-modal-title"
                    className="text-base font-semibold text-ink-900"
                  >
                    {t.artSign.modalTitle}
                  </h2>
                  {!isMultiSlot && (
                    <span className="inline-flex items-center gap-1 text-[11px] font-medium px-2 py-0.5 rounded-full bg-white border border-paper-300 text-ink-700">
                      {selectedSlot === 1 ? t.mobile.slot1Name : t.mobile.slot2Name}
                    </span>
                  )}
                </div>
                <p className="mt-0.5 text-xs text-ink-500 leading-relaxed">
                  {t.artSign.modalSubtitle}
                </p>
              </div>
            </div>

            <button
              type="button"
              disabled={submitting}
              onClick={onClose}
              aria-label={t.common.close}
              className="p-1.5 rounded-lg text-ink-400 hover:text-ink-700 hover:bg-paper-200/60 transition-colors disabled:opacity-40 shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Multi-slot selector when contract has both slot 1 & slot 2 */}
          {isMultiSlot && (
            <div className="mt-3 pt-3 border-t border-paper-200/80 flex items-center gap-2 flex-wrap">
              <span className="text-xs font-medium text-ink-700 shrink-0">
                {t.artSign.slotSelectorLabel}：
              </span>
              <div className="flex items-center gap-2 flex-wrap">
                {availableSlots.map((slot) => {
                  const active = selectedSlot === slot;
                  const signed = Boolean(slots[String(slot) as '1' | '2']?.signed);
                  return (
                    <button
                      key={slot}
                      type="button"
                      disabled={submitting}
                      onClick={() => setSelectedSlot(slot)}
                      data-testid={`art-slot-${slot}`}
                      aria-pressed={active}
                      className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-xl text-xs font-medium border transition-all ${
                        active
                          ? 'border-accent bg-accent text-white shadow-sm'
                          : 'border-paper-300 bg-white text-ink-700 hover:border-accent/50 hover:bg-paper-50'
                      }`}
                    >
                      <span>
                        {slot === 1 ? t.workspace.inspector.slot1 : t.workspace.inspector.slot2}
                      </span>
                      <span
                        className={`inline-flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded-full ${
                          active
                            ? signed
                              ? 'bg-white/20 text-white'
                              : 'bg-white/15 text-white/90'
                            : signed
                              ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                              : 'bg-paper-100 text-ink-500'
                        }`}
                      >
                        {signed && <CheckCircle2 className="w-3 h-3" />}
                        <span>
                          {signed
                            ? t.workspace.mobileCard.slotStatusSigned
                            : t.workspace.mobileCard.slotStatusWaiting}
                        </span>
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </header>

        {errorMsg && (
          <div
            role="alert"
            className="shrink-0 mx-5 sm:mx-6 mt-3 rounded-xl bg-rose-50 border border-rose-200 px-3.5 py-2 text-xs text-rose-700"
          >
            {errorMsg}
          </div>
        )}

        {/* Art Signature Generator */}
        <ArtSignatureGenerator
          variant="desktop"
          submitLabel={t.artSign.applyDesktopBtn}
          submittingLabel={t.artSign.applyingBtn}
          submitting={submitting}
          submitTestId="art-apply-btn"
          onGenerate={handleGenerate}
          onCancel={onClose}
          beforeFooter={
            storageAvailable ? (
              <div className="shrink-0 bg-white border-t border-paper-200 px-5 sm:px-6 py-2.5">
                <label className="inline-flex items-center gap-2 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={saveToBrowser}
                    disabled={submitting}
                    onChange={(e) => setSaveToBrowser(e.target.checked)}
                    data-testid="art-save-to-browser-checkbox"
                    className="w-4 h-4 rounded border-paper-300 text-accent accent-[#1E3A8A] focus:ring-accent cursor-pointer"
                  />
                  <span className="text-xs font-medium text-ink-800">
                    {t.localSignatures.artOptInLabel}
                  </span>
                  <span className="hidden sm:inline text-[11px] text-ink-400">
                    · {t.localSignatures.privacyHint}
                  </span>
                </label>
              </div>
            ) : undefined
          }
        />
      </div>
    </div>
  );
};
