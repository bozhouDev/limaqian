import React, { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import {
  BookmarkCheck,
  BookmarkPlus,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  Loader2,
  PenLine,
  Smartphone,
  Sparkles,
} from 'lucide-react';
import { t } from '../i18n/zh-CN';
import type { SavedLocalSignature } from '../lib/localSignatureStore';
import type { SigningStatus, SlotNumber, SlotsMap } from '../types/api';
import { SavedSignaturesStrip } from './SavedSignaturesStrip';

interface QrCodeCardProps {
  mobileSignUrl: string;
  hasSignatureFields: boolean;
  requiredSlots: SlotNumber[];
  slots: SlotsMap;
  signingStatus: SigningStatus;
  highlighted?: boolean;
  onBeforeCopyOrOpen?: () => Promise<void>;
  onOpenArtSignature?: () => void;
  savedSignatures?: SavedLocalSignature[];
  storageAvailable?: boolean;
  applyingSavedId?: string | null;
  savingSlot?: SlotNumber | null;
  savedSlotStamps?: Partial<Record<'1' | '2', string>>;
  onApplySavedSignature?: (slot: SlotNumber, sig: SavedLocalSignature) => void;
  onDeleteSavedSignature?: (id: string) => void;
  onClearSavedSignatures?: () => void;
  onSaveSlotToBrowser?: (slot: SlotNumber) => void;
}

export const QrCodeCard: React.FC<QrCodeCardProps> = ({
  mobileSignUrl,
  hasSignatureFields,
  requiredSlots,
  slots,
  signingStatus,
  highlighted = false,
  onBeforeCopyOrOpen,
  onOpenArtSignature,
  savedSignatures = [],
  storageAvailable = false,
  applyingSavedId = null,
  savingSlot = null,
  savedSlotStamps = {},
  onApplySavedSignature,
  onDeleteSavedSignature,
  onClearSavedSignatures,
  onSaveSlotToBrowser,
}) => {
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [copied, setCopied] = useState(false);
  const [targetSlot, setTargetSlot] = useState<SlotNumber>(() => {
    const firstUnsigned = requiredSlots.find((s) => !slots[String(s) as '1' | '2']?.signed);
    return firstUnsigned ?? requiredSlots[0] ?? 1;
  });

  useEffect(() => {
    if (requiredSlots.length === 0) return;
    if (!requiredSlots.includes(targetSlot)) {
      const firstUnsigned = requiredSlots.find((s) => !slots[String(s) as '1' | '2']?.signed);
      setTargetSlot(firstUnsigned ?? requiredSlots[0]);
    }
  }, [requiredSlots, slots, targetSlot]);

  useEffect(() => {
    if (!hasSignatureFields || !mobileSignUrl) {
      setQrDataUrl('');
      return;
    }
    let cancelled = false;
    QRCode.toDataURL(mobileSignUrl, {
      width: 220,
      margin: 2,
      errorCorrectionLevel: 'M',
      color: {
        dark: '#111827',
        light: '#FFFFFF',
      },
    })
      .then((url) => {
        if (!cancelled) setQrDataUrl(url);
      })
      .catch(() => {
        if (!cancelled) setQrDataUrl('');
      });

    return () => {
      cancelled = true;
    };
  }, [mobileSignUrl, hasSignatureFields]);

  const handleCopy = async () => {
    if (onBeforeCopyOrOpen) {
      await onBeforeCopyOrOpen();
    }
    try {
      await navigator.clipboard.writeText(mobileSignUrl);
    } catch {
      const textarea = document.createElement('textarea');
      textarea.value = mobileSignUrl;
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand('copy');
      document.body.removeChild(textarea);
    }
    setCopied(true);
    window.setTimeout(() => setCopied(false), 2200);
  };

  const allRequiredSigned =
    requiredSlots.length > 0 &&
    requiredSlots.every((slot) => slots[String(slot) as '1' | '2']?.signed);

  const effectiveStatus: SigningStatus =
    signingStatus === 'writing'
      ? 'writing'
      : allRequiredSigned || signingStatus === 'signed'
        ? 'signed'
        : 'idle';

  const statusBadge = {
    idle: {
      dot: 'bg-amber-500',
      bg: 'bg-amber-50 text-amber-900 border-amber-200',
      label: t.workspace.mobileCard.status.idle,
    },
    writing: {
      dot: 'bg-accent animate-ping',
      bg: 'bg-accent-soft text-accent border-accent-border',
      label: t.workspace.mobileCard.status.writing,
    },
    signed: {
      dot: 'bg-emerald-500',
      bg: 'bg-emerald-50 text-emerald-900 border-emerald-200',
      label: t.workspace.mobileCard.status.signed,
    },
  }[effectiveStatus];

  return (
    <div
      className={`rounded-2xl bg-white border transition-all duration-300 ${
        highlighted
          ? 'border-accent ring-4 ring-accent/15'
          : 'border-paper-300 shadow-card'
      } p-4`}
    >
      <div className="mb-3 space-y-2">
        <div className="flex items-center gap-2">
          <Smartphone className="w-4 h-4 text-accent shrink-0" />
          <h3 className="text-sm font-semibold text-ink-900 whitespace-nowrap">
            {t.workspace.mobileCard.title}
          </h3>
        </div>
        {hasSignatureFields && (
          <div>
            <span
              className={`inline-flex items-center gap-1.5 text-[11px] font-medium px-2.5 py-0.5 rounded-full border whitespace-nowrap ${statusBadge.bg}`}
              data-testid="mobile-signing-status"
            >
              <span className="relative flex h-2 w-2 shrink-0">
                <span
                  className={`absolute inline-flex h-full w-full rounded-full ${statusBadge.dot}`}
                />
                <span
                  className={`relative inline-flex rounded-full h-2 w-2 ${
                    effectiveStatus === 'writing'
                      ? 'bg-accent'
                      : effectiveStatus === 'signed'
                        ? 'bg-emerald-500'
                        : 'bg-amber-500'
                  }`}
                />
              </span>
              <span>{statusBadge.label}</span>
            </span>
          </div>
        )}
      </div>

      {!hasSignatureFields ? (
        <div className="rounded-xl bg-paper-50 border border-dashed border-paper-300 px-3.5 py-5 text-center">
          <PenLine className="w-5 h-5 text-ink-400 mx-auto mb-2" />
          <p className="text-xs text-ink-500 leading-relaxed">
            {t.workspace.mobileCard.emptyPrompt}
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {/* One-click reuse from browser-local saved signatures (no phone QR needed) */}
          {savedSignatures.length > 0 &&
            onApplySavedSignature &&
            onDeleteSavedSignature &&
            onClearSavedSignatures && (
              <SavedSignaturesStrip
                variant="desktop"
                signatures={savedSignatures}
                applyingId={applyingSavedId}
                requiredSlots={requiredSlots}
                targetSlot={targetSlot}
                onChangeTargetSlot={setTargetSlot}
                onApply={(sig) => onApplySavedSignature(targetSlot, sig)}
                onDelete={onDeleteSavedSignature}
                onClearAll={onClearSavedSignatures}
              />
            )}

          <div className="flex flex-col items-center rounded-xl bg-paper-50 border border-paper-200 p-3.5">
            {qrDataUrl ? (
              <img
                src={qrDataUrl}
                alt="手机手写签名二维码"
                className="w-40 h-40 rounded-lg bg-white p-1.5 border border-paper-200 shadow-sm"
                data-testid="mobile-qr-image"
              />
            ) : (
              <div className="w-40 h-40 rounded-lg bg-paper-200/70 animate-pulse" />
            )}
            <p className="mt-2.5 text-[11px] text-ink-500 text-center">
              {t.workspace.mobileCard.scanHint}
            </p>
          </div>

          {requiredSlots.length > 0 && (
            <div className="space-y-1.5">
              {requiredSlots.map((slot) => {
                const slotKey = String(slot) as '1' | '2';
                const info = slots[slotKey];
                const signed = Boolean(info?.signed);
                const isSavingThis = savingSlot === slot;
                const currentStamp = info?.updated_at || 'signed';
                const alreadySavedThis =
                  signed && Boolean(savedSlotStamps[slotKey]) && savedSlotStamps[slotKey] === currentStamp;

                return (
                  <div
                    key={slot}
                    className={`rounded-lg border px-2.5 py-1.5 text-xs ${
                      signed
                        ? 'bg-emerald-50/70 border-emerald-200 text-emerald-900'
                        : 'bg-paper-50 border-paper-200 text-ink-600'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1.5">
                      <span className="font-medium truncate">
                        {slot === 1
                          ? t.workspace.fieldLabels.signatureSlot1
                          : t.workspace.fieldLabels.signatureSlot2}
                      </span>
                      <span className="inline-flex items-center gap-1 text-[11px] shrink-0">
                        {signed ? (
                          <>
                            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                            <span>{t.workspace.mobileCard.slotStatusSigned}</span>
                          </>
                        ) : (
                          <span className="text-ink-400">
                            {t.workspace.mobileCard.slotStatusWaiting}
                          </span>
                        )}
                      </span>
                    </div>

                    {signed && storageAvailable && onSaveSlotToBrowser && (
                      <div className="mt-1.5 pt-1.5 border-t border-emerald-200/70 flex items-center justify-between gap-2">
                        <span className="text-[10px] text-emerald-800/80 truncate">
                          {t.localSignatures.privacyHint}
                        </span>
                        <button
                          type="button"
                          disabled={isSavingThis || savingSlot !== null || alreadySavedThis}
                          onClick={() => onSaveSlotToBrowser(slot)}
                          title={t.localSignatures.saveSlotTitle}
                          data-testid={`save-slot-${slot}-to-browser-btn`}
                          className={`shrink-0 inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-medium border transition-colors ${
                            alreadySavedThis
                              ? 'bg-emerald-100/80 border-emerald-300 text-emerald-800 cursor-default'
                              : 'bg-white hover:bg-emerald-50 border-emerald-300 text-emerald-900 shadow-sm disabled:opacity-60'
                          }`}
                        >
                          {isSavingThis ? (
                            <>
                              <Loader2 className="w-3 h-3 animate-spin" />
                              <span>{t.localSignatures.savingSlotBtn}</span>
                            </>
                          ) : alreadySavedThis ? (
                            <>
                              <BookmarkCheck className="w-3 h-3 text-emerald-700" />
                              <span>{t.localSignatures.savedSlotBtn}</span>
                            </>
                          ) : (
                            <>
                              <BookmarkPlus className="w-3 h-3 text-accent" />
                              <span>{t.localSignatures.saveSlotBtn}</span>
                            </>
                          )}
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleCopy}
              data-testid="copy-mobile-link-btn"
              className={`flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-xs font-medium transition-colors border ${
                copied
                  ? 'bg-emerald-50 text-emerald-800 border-emerald-300'
                  : 'bg-accent hover:bg-accent-hover text-white border-accent'
              }`}
            >
              {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copied ? t.workspace.mobileCard.copied : t.workspace.mobileCard.copyLink}</span>
            </button>
            <a
              href={mobileSignUrl}
              target="_blank"
              rel="noopener noreferrer"
              onClick={async (e) => {
                if (onBeforeCopyOrOpen) {
                  e.preventDefault();
                  await onBeforeCopyOrOpen();
                  window.open(mobileSignUrl, '_blank', 'noopener,noreferrer');
                }
              }}
              title={t.workspace.mobileCard.openPreview}
              className="inline-flex items-center justify-center p-2 rounded-xl border border-paper-300 bg-white hover:bg-paper-50 text-ink-700 transition-colors"
            >
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
          </div>

          {onOpenArtSignature && (
            <div className="pt-2.5 border-t border-paper-200">
              <button
                type="button"
                onClick={onOpenArtSignature}
                data-testid="desktop-art-sign-btn"
                className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-xl text-xs font-semibold text-accent bg-accent-soft/80 hover:bg-indigo-100/90 border border-accent-border transition-colors"
              >
                <Sparkles className="w-3.5 h-3.5 shrink-0" />
                <span>{t.artSign.desktopEntryBtn}</span>
              </button>
              <p className="mt-1.5 text-[11px] text-ink-400 text-center">
                {t.artSign.desktopEntryHint}
              </p>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
