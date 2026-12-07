import React, { useMemo, useState } from 'react';
import { Check, Eye, Loader2, RotateCcw, ZoomIn } from 'lucide-react';
import { t } from '../../i18n/zh-CN';
import { buildAssetUrl } from '../../lib/api';
import type { TrimmedSignature } from '../../lib/signatureCanvas';
import type { MobilePlacement, SlotNumber } from '../../types/api';

interface PlacementPreviewProps {
  fileName: string;
  pageCount: number;
  activeSlot: SlotNumber;
  placements: MobilePlacement[];
  trimmedSignature: TrimmedSignature;
  submitting: boolean;
  canSaveToBrowser?: boolean;
  saveToBrowser?: boolean;
  onChangeSaveToBrowser?: (checked: boolean) => void;
  onResign: () => void;
  onSubmit: () => void;
}

export const PlacementPreview: React.FC<PlacementPreviewProps> = ({
  fileName,
  pageCount,
  activeSlot,
  placements,
  trimmedSignature,
  submitting,
  canSaveToBrowser = false,
  saveToBrowser = false,
  onChangeSaveToBrowser,
  onResign,
  onSubmit,
}) => {
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [fullPageMode, setFullPageMode] = useState(false);

  const safeIdx = Math.min(selectedIndex, Math.max(0, placements.length - 1));
  const current = placements[safeIdx];

  const overlayRect = useMemo(() => {
    if (!current) {
      return { left: 0, top: 0, width: 0, height: 0 };
    }
    if (fullPageMode) {
      return {
        left: current.x * 100,
        top: current.y * 100,
        width: current.width * 100,
        height: current.height * 100,
      };
    }
    const cb = current.crop_box;
    const cw = Math.max(cb.width, 0.0001);
    const ch = Math.max(cb.height, 0.0001);
    return {
      left: ((current.x - cb.x) / cw) * 100,
      top: ((current.y - cb.y) / ch) * 100,
      width: (current.width / cw) * 100,
      height: (current.height / ch) * 100,
    };
  }, [current, fullPageMode]);

  const imgSrc = current
    ? buildAssetUrl(fullPageMode ? current.page_image_url : current.crop_image_url)
    : '';

  return (
    <div className="h-[100dvh] w-full max-w-full overflow-hidden bg-paper-100 flex flex-col">
      {/* Header */}
      <header className="shrink-0 bg-white border-b border-paper-300 px-3.5 py-2 safe-area-top">
        <div className="flex items-start justify-between gap-2 min-w-0">
          <div className="min-w-0 flex-1">
            <h1
              title={fileName}
              data-testid="step2-filename"
              className="text-sm font-medium text-ink-900 leading-snug line-clamp-2 break-anywhere"
            >
              {fileName}
            </h1>
            <div className="mt-1 flex items-center gap-2 flex-wrap text-xs text-ink-500">
              {current && (
                <span
                  data-testid="step2-page-indicator"
                  className="font-mono font-medium text-accent bg-accent-soft px-2 py-0.5 rounded-full"
                >
                  {t.mobile.pageIndicator(current.page, pageCount)}
                </span>
              )}
              <span>
                {activeSlot === 1 ? t.mobile.slot1Name : t.mobile.slot2Name}
              </span>
            </div>
          </div>
        </div>

        {/* Multi-placement selector pills */}
        {placements.length > 1 && (
          <div className="mt-2.5 flex items-center gap-1.5 flex-wrap">
            {placements.map((p, idx) => {
              const active = idx === safeIdx;
              return (
                <button
                  key={p.field_id}
                  type="button"
                  onClick={() => setSelectedIndex(idx)}
                  className={`text-[11px] font-medium px-2.5 py-1 rounded-full border transition-colors ${
                    active
                      ? 'bg-accent text-white border-accent'
                      : 'bg-paper-50 text-ink-700 border-paper-300'
                  }`}
                >
                  {t.mobile.placementPill(idx + 1, placements.length, p.page)}
                </button>
              );
            })}
          </div>
        )}
      </header>

      {/* Main Zoomed / Full-page Preview Card */}
      <main className="flex-1 min-h-0 overflow-y-auto px-3.5 py-2.5 flex flex-col items-center">
        <div className="w-full max-w-lg bg-white rounded-2xl border border-paper-300 shadow-card overflow-hidden shrink-0">
          <div className="px-3.5 py-2.5 border-b border-paper-200 flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-ink-700">
              {fullPageMode ? '整页位置总览' : '签字栏局部放大预览'}
            </span>
            <button
              type="button"
              onClick={() => setFullPageMode((v) => !v)}
              data-testid="toggle-full-page-btn"
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-medium text-accent bg-accent-soft hover:bg-indigo-100 border border-accent-border transition-colors"
            >
              {fullPageMode ? (
                <>
                  <ZoomIn className="w-3.5 h-3.5" />
                  <span>{t.mobile.viewZoomed}</span>
                </>
              ) : (
                <>
                  <Eye className="w-3.5 h-3.5" />
                  <span>{t.mobile.viewFullPage}</span>
                </>
              )}
            </button>
          </div>

          <div className="p-3 bg-paper-50 flex items-center justify-center">
            {current ? (
              <div
                data-testid="step2-preview-stage"
                className="relative inline-block w-full rounded-lg overflow-hidden border border-paper-300 bg-white shadow-sm"
              >
                <img
                  src={imgSrc}
                  alt={fullPageMode ? '整页预览' : '签字栏局部放大预览'}
                  data-testid="step2-preview-image"
                  className="block w-full h-auto select-none"
                />
                {/* Accurately overlaid trimmed transparent signature */}
                <div
                  data-testid="step2-signature-overlay"
                  style={{
                    left: `${overlayRect.left}%`,
                    top: `${overlayRect.top}%`,
                    width: `${overlayRect.width}%`,
                    height: `${overlayRect.height}%`,
                  }}
                  className="absolute pointer-events-none ring-1 ring-accent/35 bg-accent/[0.03] rounded-[2px] flex items-center justify-center"
                >
                  <img
                    src={trimmedSignature.dataUrl}
                    alt="手写签名预览"
                    className="w-full h-full object-contain"
                  />
                </div>
              </div>
            ) : (
              <div className="py-10 text-center text-xs text-ink-500">
                暂无落点预览图，签名将直接同步至电脑工作台
              </div>
            )}
          </div>
        </div>

        <p className="mt-2.5 text-[11px] text-ink-500 text-center max-w-md px-2">
          {t.mobile.step2Hint}
        </p>
      </main>

      {/* Bottom Action Bar */}
      <footer className="shrink-0 bg-white border-t border-paper-300 px-3.5 pt-2.5 safe-area-bottom">
        {canSaveToBrowser && onChangeSaveToBrowser && (
          <div className="max-w-lg mx-auto mb-2.5 px-1">
            <label className="flex items-start gap-2 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={saveToBrowser}
                disabled={submitting}
                onChange={(e) => onChangeSaveToBrowser(e.target.checked)}
                data-testid="mobile-save-to-browser-checkbox"
                className="mt-0.5 w-4 h-4 rounded border-paper-300 text-accent accent-[#1E3A8A] focus:ring-accent cursor-pointer shrink-0"
              />
              <span className="min-w-0 leading-snug">
                <span className="block text-xs font-medium text-ink-800">
                  {t.localSignatures.mobileOptInLabel}
                </span>
                <span className="block text-[10px] text-ink-400">
                  {t.localSignatures.mobileOptInHint}
                </span>
              </span>
            </label>
          </div>
        )}

        <div className="max-w-lg mx-auto grid grid-cols-2 gap-2.5">
          <button
            type="button"
            disabled={submitting}
            onClick={onResign}
            data-testid="mobile-resign-btn"
            className="inline-flex items-center justify-center gap-1.5 py-3 rounded-xl border border-paper-300 bg-white hover:bg-paper-50 text-ink-800 text-sm font-medium transition-colors disabled:opacity-50"
          >
            <RotateCcw className="w-4 h-4" />
            <span>{t.mobile.resignBtn}</span>
          </button>

          <button
            type="button"
            disabled={submitting}
            onClick={onSubmit}
            data-testid="mobile-submit-btn"
            className="inline-flex items-center justify-center gap-1.5 py-3 rounded-xl bg-accent hover:bg-accent-hover text-white text-sm font-semibold shadow-sm transition-colors disabled:opacity-60"
          >
            {submitting ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Check className="w-4 h-4" />
            )}
            <span>{submitting ? t.mobile.submitting : t.mobile.submitBtn}</span>
          </button>
        </div>
      </footer>
    </div>
  );
};
