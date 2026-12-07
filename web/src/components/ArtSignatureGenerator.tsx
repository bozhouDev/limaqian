import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  Check,
  Loader2,
  PenTool,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  X,
} from 'lucide-react';
import { t } from '../i18n/zh-CN';
import {
  ART_SIGNATURE_STYLES,
  ensureArtFontsLoaded,
  exportTrimmedArtSignature,
  renderArtSignatureToCanvas,
  type ArtInkColor,
  type ArtSignatureOptions,
  type ArtSignatureStyle,
} from '../lib/artSignature';
import type { TrimmedSignature } from '../lib/signatureCanvas';

const MAX_NAME_LENGTH = 20;

export interface ArtSignatureMeta {
  text: string;
  styleId: string;
  color: ArtInkColor;
}

export interface ArtSignatureGeneratorProps {
  variant: 'mobile' | 'desktop';
  submitLabel: string;
  submittingLabel?: string;
  submitting?: boolean;
  submitTestId?: string;
  initialName?: string;
  onFirstInput?: () => void;
  onGenerate: (trimmed: TrimmedSignature, meta: ArtSignatureMeta) => void | Promise<void>;
  /** Optional desktop-only cancel button handler rendered beside submit */
  onCancel?: () => void;
  /** Optional content rendered directly above the action footer (e.g. opt-in save checkbox) */
  beforeFooter?: React.ReactNode;
}

interface StyleCardPreviewProps {
  style: ArtSignatureStyle;
  previewText: string;
  color: ArtInkColor;
  flourish: boolean;
  slant: number;
  spacing: number;
  strokeWeight: number;
  isSelected: boolean;
  fontRevision: number;
  compact: boolean;
  onSelect: () => void;
}

const StyleCardPreview: React.FC<StyleCardPreviewProps> = ({
  style,
  previewText,
  color,
  flourish,
  slant,
  spacing,
  strokeWeight,
  isSelected,
  fontRevision,
  compact,
  onSelect,
}) => {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const drawCard = useCallback(() => {
    const wrap = wrapRef.current;
    const canvas = canvasRef.current;
    if (!wrap || !canvas) return;
    const logicalW = Math.max(80, Math.round(wrap.clientWidth));
    const logicalH = Math.max(40, Math.round(wrap.clientHeight));
    const dpr = Math.min(Math.max(window.devicePixelRatio || 2, 2), 3);

    const targetW = Math.round(logicalW * dpr);
    const targetH = Math.round(logicalH * dpr);
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    renderArtSignatureToCanvas(
      ctx,
      {
        text: previewText,
        styleId: style.id,
        color,
        flourish: style.supportsFlourish ? flourish : false,
        slant,
        spacing,
        strokeWeight,
      },
      logicalW,
      logicalH,
      dpr
    );
  }, [previewText, style.id, style.supportsFlourish, color, flourish, slant, spacing, strokeWeight]);

  useEffect(() => {
    const raf = requestAnimationFrame(drawCard);
    const wrap = wrapRef.current;
    if (!wrap) return () => cancelAnimationFrame(raf);

    const ro = new ResizeObserver(() => {
      requestAnimationFrame(drawCard);
    });
    ro.observe(wrap);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, [drawCard, fontRevision]);

  return (
    <button
      type="button"
      onClick={onSelect}
      aria-pressed={isSelected}
      data-testid={`art-style-card-${style.id}`}
      className={`group relative flex flex-col rounded-xl border text-left transition-all overflow-hidden focus:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
        isSelected
          ? 'border-accent ring-2 ring-accent/15 bg-white shadow-card'
          : 'border-paper-300 bg-white hover:border-accent/50 hover:shadow-sm'
      }`}
    >
      {/* Live Canvas Preview Area */}
      <div
        ref={wrapRef}
        className={`relative w-full ${
          compact ? 'h-14' : 'h-[72px]'
        } ${isSelected ? 'bg-accent-soft/25' : 'bg-paper-50/70 group-hover:bg-paper-50'} transition-colors`}
      >
        <canvas
          ref={canvasRef}
          className="block w-full h-full pointer-events-none select-none"
        />
        {isSelected && (
          <span
            aria-hidden="true"
            className="absolute top-1.5 right-1.5 w-4 h-4 rounded-full bg-accent text-white flex items-center justify-center shadow-sm"
          >
            <Check className="w-2.5 h-2.5 stroke-[3]" />
          </span>
        )}
      </div>

      {/* Style Meta Footer */}
      <div
        className={`px-2.5 py-1.5 border-t flex items-center justify-between gap-1.5 min-w-0 ${
          isSelected ? 'border-accent/20 bg-accent-soft/35' : 'border-paper-200 bg-white'
        }`}
      >
        <span
          className={`text-xs font-semibold truncate ${
            isSelected ? 'text-accent' : 'text-ink-900'
          }`}
        >
          {style.name}
        </span>
        {style.tag && (
          <span
            className={`shrink-0 text-[10px] font-medium px-1.5 py-0.5 rounded-full leading-none ${
              isSelected
                ? 'bg-accent text-white'
                : 'bg-paper-100 text-ink-500 border border-paper-200'
            }`}
          >
            {style.tag}
          </span>
        )}
      </div>
    </button>
  );
};

export const ArtSignatureGenerator: React.FC<ArtSignatureGeneratorProps> = ({
  variant,
  submitLabel,
  submittingLabel,
  submitting = false,
  submitTestId = 'art-apply-btn',
  initialName = '',
  onFirstInput,
  onGenerate,
  onCancel,
  beforeFooter,
}) => {
  const defaultStyle = ART_SIGNATURE_STYLES[0];

  const [name, setName] = useState(initialName);
  const [styleId, setStyleId] = useState<string>(defaultStyle?.id ?? 'one-stroke');
  const [inkColor, setInkColor] = useState<ArtInkColor>('#000000');
  const [flourish, setFlourish] = useState<boolean>(true);
  const [slant, setSlant] = useState<number>(defaultStyle?.defaultSlant ?? 0);
  const [spacing, setSpacing] = useState<number>(defaultStyle?.defaultSpacing ?? 0);
  const [strokeWeight, setStrokeWeight] = useState<number>(
    defaultStyle?.defaultStrokeWeight ?? 0.5
  );
  const [showFineTune, setShowFineTune] = useState(false);

  const [fontsLoaded, setFontsLoaded] = useState(false);
  const [fontRevision, setFontRevision] = useState(0);
  const [exporting, setExporting] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);

  const mainWrapRef = useRef<HTMLDivElement | null>(null);
  const mainCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const firstInputNotifiedRef = useRef(false);

  const selectedStyle = useMemo<ArtSignatureStyle>(
    () =>
      ART_SIGNATURE_STYLES.find((item) => item.id === styleId) ??
      ART_SIGNATURE_STYLES[0],
    [styleId]
  );

  const trimmedName = name.trim();
  const hasUserText = trimmedName.length > 0;
  const previewText = hasUserText ? trimmedName : selectedStyle?.sampleText || '林清晏';

  const isCustomized = useMemo(() => {
    if (!selectedStyle) return false;
    return (
      Math.abs(slant - selectedStyle.defaultSlant) > 0.01 ||
      Math.abs(spacing - selectedStyle.defaultSpacing) > 0.005 ||
      Math.abs(strokeWeight - selectedStyle.defaultStrokeWeight) > 0.01
    );
  }, [selectedStyle, slant, spacing, strokeWeight]);

  // Load all preset art fonts on mount and trigger crisp redraws once ready
  useEffect(() => {
    let cancelled = false;

    const bump = () => {
      if (!cancelled) {
        setFontsLoaded(true);
        setFontRevision((v) => v + 1);
      }
    };

    ensureArtFontsLoaded()
      .then(bump)
      .catch(bump);

    if (typeof document !== 'undefined' && 'fonts' in document) {
      const fontSet = document.fonts;
      fontSet.ready.then(bump).catch(() => {});
      const onLoadingDone = () => {
        if (!cancelled) setFontRevision((v) => v + 1);
      };
      fontSet.addEventListener?.('loadingdone', onLoadingDone);
      return () => {
        cancelled = true;
        fontSet.removeEventListener?.('loadingdone', onLoadingDone);
      };
    }

    return () => {
      cancelled = true;
    };
  }, []);

  // Also ensure the newly chosen style & typed characters' unicode-range slices are loaded
  useEffect(() => {
    let cancelled = false;
    ensureArtFontsLoaded(undefined, trimmedName || undefined)
      .then(() => {
        if (!cancelled) {
          setFontsLoaded(true);
          setFontRevision((v) => v + 1);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [styleId, trimmedName]);

  const handleSelectStyle = (style: ArtSignatureStyle) => {
    setStyleId(style.id);
    setSlant(style.defaultSlant);
    setSpacing(style.defaultSpacing);
    setStrokeWeight(style.defaultStrokeWeight);
    setLocalError(null);
  };

  const handleResetFineTune = () => {
    if (!selectedStyle) return;
    setSlant(selectedStyle.defaultSlant);
    setSpacing(selectedStyle.defaultSpacing);
    setStrokeWeight(selectedStyle.defaultStrokeWeight);
  };

  const handleNameChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const next = e.target.value.slice(0, MAX_NAME_LENGTH);
    setName(next);
    setLocalError(null);
    if (next.trim().length > 0 && !firstInputNotifiedRef.current) {
      firstInputNotifiedRef.current = true;
      onFirstInput?.();
    }
  };

  const currentOptions = useMemo<ArtSignatureOptions>(
    () => ({
      text: previewText,
      styleId: selectedStyle?.id ?? styleId,
      color: inkColor,
      flourish: selectedStyle?.supportsFlourish ? flourish : false,
      slant,
      spacing,
      strokeWeight,
    }),
    [previewText, selectedStyle, styleId, inkColor, flourish, slant, spacing, strokeWeight]
  );

  // Main preview canvas rendering
  const drawMainCanvas = useCallback(() => {
    const wrap = mainWrapRef.current;
    const canvas = mainCanvasRef.current;
    if (!wrap || !canvas) return;

    const logicalW = Math.max(120, Math.round(wrap.clientWidth));
    const logicalH = Math.max(80, Math.round(wrap.clientHeight));
    const dpr = Math.min(Math.max(window.devicePixelRatio || 2, 2), 3);

    const targetW = Math.round(logicalW * dpr);
    const targetH = Math.round(logicalH * dpr);
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    renderArtSignatureToCanvas(ctx, currentOptions, logicalW, logicalH, dpr);
  }, [currentOptions]);

  useEffect(() => {
    const raf = requestAnimationFrame(drawMainCanvas);
    const wrap = mainWrapRef.current;
    if (!wrap) return () => cancelAnimationFrame(raf);

    const ro = new ResizeObserver(() => {
      requestAnimationFrame(drawMainCanvas);
    });
    ro.observe(wrap);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, [drawMainCanvas, fontRevision]);

  const busy = exporting || submitting;

  const handleSubmit = async () => {
    if (!hasUserText || busy) return;
    setExporting(true);
    setLocalError(null);
    try {
      const trimmed = await exportTrimmedArtSignature({
        ...currentOptions,
        text: trimmedName,
      });
      if (!trimmed) {
        setLocalError(t.artSign.exportFailed);
        return;
      }
      await onGenerate(trimmed, {
        text: trimmedName,
        styleId: currentOptions.styleId,
        color: inkColor,
      });
    } catch {
      setLocalError(t.artSign.exportFailed);
    } finally {
      setExporting(false);
    }
  };

  const isMobile = variant === 'mobile';
  const flourishSupported = Boolean(selectedStyle?.supportsFlourish);

  return (
    <div
      className={
        isMobile
          ? 'flex-1 min-h-0 flex flex-col w-full max-w-full overflow-hidden'
          : 'flex-1 min-h-0 flex flex-col overflow-hidden'
      }
    >
      {/* Scrollable Body */}
      <div
        className={
          isMobile
            ? 'flex-1 min-h-0 overflow-y-auto overflow-x-hidden px-3 py-2.5 space-y-2.5'
            : 'flex-1 min-h-0 overflow-y-auto overflow-x-hidden px-5 sm:px-6 py-4 space-y-4'
        }
      >
        {/* Name Input Bar */}
        <div>
          <div className="flex items-center justify-between gap-2 mb-1.5">
            <label
              htmlFor={`art-sign-name-input-${variant}`}
              className="text-xs font-semibold text-ink-900 flex items-center gap-1.5"
            >
              <PenTool className="w-3.5 h-3.5 text-accent" />
              <span>{t.artSign.nameLabel}</span>
            </label>
            <span className="text-[11px] font-mono text-ink-400">
              {name.length}/{MAX_NAME_LENGTH}
            </span>
          </div>

          <div className="relative flex items-center rounded-xl bg-white border border-paper-300 shadow-sm transition-all focus-within:border-accent focus-within:ring-2 focus-within:ring-accent/15">
            <input
              id={`art-sign-name-input-${variant}`}
              type="text"
              value={name}
              onChange={handleNameChange}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && hasUserText && !busy) {
                  e.preventDefault();
                  void handleSubmit();
                }
              }}
              maxLength={MAX_NAME_LENGTH}
              autoComplete="name"
              placeholder={t.artSign.namePlaceholder}
              data-testid="art-name-input"
              className={`w-full bg-transparent text-ink-900 placeholder:text-ink-400 focus:outline-none ${
                isMobile ? 'pl-3.5 pr-9 py-2.5 text-sm' : 'pl-4 pr-10 py-2.5 text-sm'
              }`}
            />
            {name.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setName('');
                  setLocalError(null);
                }}
                aria-label={t.artSign.clearName}
                title={t.artSign.clearName}
                className="absolute right-2 p-1 rounded-lg text-ink-400 hover:text-ink-700 hover:bg-paper-100 transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>

        {/* Main High-DPI Paper Preview Card (header & footer separated from Canvas ink area) */}
        <div className="w-full rounded-2xl border border-paper-300 shadow-card bg-white overflow-hidden">
          {/* Top Style Header Bar */}
          <div className="px-3 py-1.5 bg-paper-50/80 border-b border-paper-200/80 flex items-center justify-between gap-2 min-w-0">
            {selectedStyle ? (
              <div className="flex items-center gap-1.5 min-w-0">
                <span className="text-xs font-semibold text-ink-900 truncate">
                  {selectedStyle.name}
                </span>
                {selectedStyle.tag && (
                  <span className="shrink-0 text-[10px] font-medium px-1.5 py-0.5 rounded-full bg-accent-soft text-accent border border-accent-border/70 leading-none">
                    {selectedStyle.tag}
                  </span>
                )}
              </div>
            ) : (
              <span />
            )}

            <div className="shrink-0 flex items-center gap-1.5">
              {!fontsLoaded ? (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium bg-accent-soft text-accent border border-accent-border">
                  <Loader2 className="w-3 h-3 animate-spin" />
                  <span>{t.artSign.loadingFonts}</span>
                </span>
              ) : !hasUserText ? (
                <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-medium bg-paper-100 border border-paper-200 text-ink-500">
                  {t.artSign.previewSampleBadge}
                </span>
              ) : null}
            </div>
          </div>

          {/* Pure Unobstructed Signature Canvas Stage */}
          <div
            ref={mainWrapRef}
            className={`relative w-full signature-guide-bg overflow-hidden ${
              isMobile ? 'h-[120px] sm:h-36' : 'h-36 sm:h-44'
            }`}
          >
            <canvas
              ref={mainCanvasRef}
              data-testid="art-preview-canvas"
              className={`block w-full h-full select-none transition-opacity duration-200 ${
                hasUserText ? 'opacity-100' : 'opacity-45'
              }`}
            />
          </div>

          {/* Bottom Description Bar */}
          <div className="px-3 py-1.5 bg-paper-50/60 border-t border-paper-200/70 flex items-center justify-between gap-2">
            <span className="text-[11px] text-ink-500 truncate">
              {!hasUserText
                ? t.artSign.previewEmptyHint
                : selectedStyle?.description || ''}
            </span>
          </div>
        </div>

        {/* Compact Control Row: Ink + Flourish + Fine-Tune Toggle */}
        <div className="flex items-center justify-between gap-1.5 flex-wrap">
          <div className="flex items-center gap-1.5 flex-wrap">
            {(['#000000', '#0B3D91'] as ArtInkColor[]).map((c) => {
              const selected = inkColor === c;
              const fullLabel = c === '#000000' ? t.mobile.inkBlack : t.mobile.inkBlue;
              const shortLabel = isMobile ? (c === '#000000' ? '黑笔' : '深蓝') : fullLabel;
              return (
                <button
                  key={c}
                  type="button"
                  onClick={() => setInkColor(c)}
                  title={fullLabel}
                  aria-label={fullLabel}
                  aria-pressed={selected}
                  data-testid={c === '#000000' ? 'ink-black' : 'ink-blue'}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 border transition-colors ${
                    selected
                      ? 'border-accent bg-accent-soft text-accent'
                      : 'border-paper-300 bg-white text-ink-700 hover:bg-paper-50'
                  }`}
                >
                  <span
                    className="w-3 h-3 rounded-full shrink-0"
                    style={{ backgroundColor: c }}
                  />
                  <span>{shortLabel}</span>
                </button>
              );
            })}

            {/* Flourish Toggle */}
            <button
              type="button"
              disabled={!flourishSupported}
              onClick={() => setFlourish((v) => !v)}
              aria-pressed={flourishSupported ? flourish : false}
              title={
                flourishSupported ? t.artSign.flourishLabel : t.artSign.flourishUnsupported
              }
              data-testid="art-flourish-toggle"
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 border transition-colors disabled:opacity-45 disabled:cursor-not-allowed ${
                flourishSupported && flourish
                  ? 'border-accent bg-accent-soft text-accent'
                  : 'border-paper-300 bg-white text-ink-700 hover:bg-paper-50'
              }`}
            >
              <Sparkles className="w-3.5 h-3.5 shrink-0" />
              <span>{t.artSign.flourishLabel}</span>
              <span
                className={`inline-block w-1.5 h-1.5 rounded-full ${
                  flourishSupported && flourish ? 'bg-accent' : 'bg-paper-300'
                }`}
              />
            </button>
          </div>

          {/* Collapsible Fine-Tune Toggle */}
          <button
            type="button"
            onClick={() => setShowFineTune((v) => !v)}
            aria-expanded={showFineTune}
            className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 border transition-colors ${
              showFineTune || isCustomized
                ? 'border-accent/60 bg-accent-soft/60 text-accent'
                : 'border-paper-300 bg-white text-ink-700 hover:bg-paper-50'
            }`}
          >
            <SlidersHorizontal className="w-3.5 h-3.5 shrink-0" />
            <span>{t.artSign.tuneToggle}</span>
            {isCustomized && (
              <span className="w-1.5 h-1.5 rounded-full bg-accent shrink-0" />
            )}
          </button>
        </div>

        {/* Collapsible Fine-Tune Panel */}
        {showFineTune && (
          <div className="rounded-xl bg-paper-50 border border-paper-200 px-3.5 py-3 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-medium text-ink-500">
                细节微调（仅影响当前预览与导出）
              </span>
              <button
                type="button"
                disabled={!isCustomized}
                onClick={handleResetFineTune}
                className="inline-flex items-center gap-1 text-[11px] font-medium text-accent hover:text-accent-hover disabled:opacity-40 disabled:cursor-not-allowed"
              >
                <RotateCcw className="w-3 h-3" />
                <span>{t.artSign.tuneReset}</span>
              </button>
            </div>

            <div
              className={`grid gap-3 ${
                isMobile ? 'grid-cols-1' : 'grid-cols-3'
              }`}
            >
              <label className="block space-y-1">
                <div className="flex items-center justify-between text-[11px] text-ink-700">
                  <span>{t.artSign.tuneSlant}</span>
                  <span className="font-mono text-ink-500">{slant}°</span>
                </div>
                <input
                  type="range"
                  min={-16}
                  max={16}
                  step={1}
                  value={slant}
                  onChange={(e) => setSlant(Number(e.target.value))}
                  className="w-full accent-[#1E3A8A] h-1.5 bg-paper-200 rounded-lg cursor-pointer"
                />
              </label>

              <label className="block space-y-1">
                <div className="flex items-center justify-between text-[11px] text-ink-700">
                  <span>{t.artSign.tuneSpacing}</span>
                  <span className="font-mono text-ink-500">
                    {spacing >= 0 ? `+${spacing.toFixed(2)}` : spacing.toFixed(2)}
                  </span>
                </div>
                <input
                  type="range"
                  min={-0.25}
                  max={0.25}
                  step={0.02}
                  value={spacing}
                  onChange={(e) => setSpacing(Number(e.target.value))}
                  className="w-full accent-[#1E3A8A] h-1.5 bg-paper-200 rounded-lg cursor-pointer"
                />
              </label>

              <label className="block space-y-1">
                <div className="flex items-center justify-between text-[11px] text-ink-700">
                  <span>{t.artSign.tuneWeight}</span>
                  <span className="font-mono text-ink-500">{strokeWeight.toFixed(1)}</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={2}
                  step={0.1}
                  value={strokeWeight}
                  onChange={(e) => setStrokeWeight(Number(e.target.value))}
                  className="w-full accent-[#1E3A8A] h-1.5 bg-paper-200 rounded-lg cursor-pointer"
                />
              </label>
            </div>
          </div>
        )}

        {/* Style Preset Cards Grid */}
        <section className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-xs font-semibold text-ink-700">
              {t.artSign.styleSectionTitle}
            </h3>
            <span className="text-[11px] font-mono text-ink-400">
              {t.artSign.styleCount(ART_SIGNATURE_STYLES.length)}
            </span>
          </div>

          <div
            className={`grid gap-2 ${
              isMobile ? 'grid-cols-2' : 'grid-cols-2 sm:grid-cols-3 gap-2.5'
            }`}
          >
            {ART_SIGNATURE_STYLES.map((style) => {
              const isSelected = style.id === selectedStyle?.id;
              const cardText = hasUserText ? trimmedName : style.sampleText;
              return (
                <StyleCardPreview
                  key={style.id}
                  style={style}
                  previewText={cardText}
                  color={inkColor}
                  flourish={flourish}
                  slant={isSelected ? slant : style.defaultSlant}
                  spacing={isSelected ? spacing : style.defaultSpacing}
                  strokeWeight={isSelected ? strokeWeight : style.defaultStrokeWeight}
                  isSelected={isSelected}
                  fontRevision={fontRevision}
                  compact={isMobile}
                  onSelect={() => handleSelectStyle(style)}
                />
              );
            })}
          </div>
        </section>

        {localError && (
          <div
            role="alert"
            className="rounded-xl bg-rose-50 border border-rose-200 px-3 py-2 text-xs text-rose-700"
          >
            {localError}
          </div>
        )}
      </div>

      {beforeFooter}

      {/* Bottom Action Bar */}
      {isMobile ? (
        <footer className="shrink-0 bg-white border-t border-paper-300 px-3.5 pt-2.5 safe-area-bottom">
          <button
            type="button"
            disabled={!hasUserText || busy}
            onClick={() => void handleSubmit()}
            data-testid={submitTestId}
            className="w-full inline-flex items-center justify-center gap-2 py-3 rounded-xl bg-accent hover:bg-accent-hover active:scale-[0.99] text-white text-sm font-semibold shadow-sm transition-all disabled:opacity-40 disabled:cursor-not-allowed"
          >
            {busy ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>{submittingLabel || t.artSign.generating}</span>
              </>
            ) : (
              <>
                <span>{submitLabel}</span>
                <ArrowRight className="w-4 h-4" />
              </>
            )}
          </button>
        </footer>
      ) : (
        <footer className="shrink-0 bg-paper-50/90 border-t border-paper-200 px-5 sm:px-6 py-3.5 flex items-center justify-between gap-3">
          <div className="min-w-0 text-xs text-ink-500 hidden sm:flex items-center gap-2">
            <span className="font-medium text-ink-900 truncate">
              {selectedStyle?.name}
            </span>
            <span className="text-paper-300">|</span>
            <span>{inkColor === '#000000' ? t.mobile.inkBlack : t.mobile.inkBlue}</span>
          </div>

          <div className="flex items-center gap-2.5 ml-auto">
            {onCancel && (
              <button
                type="button"
                disabled={busy}
                onClick={onCancel}
                className="px-4 py-2 rounded-xl text-sm font-medium text-ink-700 bg-white border border-paper-300 hover:bg-paper-100 transition-colors disabled:opacity-50"
              >
                {t.common.close}
              </button>
            )}
            <button
              type="button"
              disabled={!hasUserText || busy}
              onClick={() => void handleSubmit()}
              data-testid={submitTestId}
              className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-accent hover:bg-accent-hover active:scale-[0.99] text-white text-sm font-semibold shadow-sm transition-all disabled:opacity-40 disabled:cursor-not-allowed"
            >
              {busy ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>{submittingLabel || t.artSign.generating}</span>
                </>
              ) : (
                <>
                  <Sparkles className="w-4 h-4" />
                  <span>{submitLabel}</span>
                </>
              )}
            </button>
          </div>
        </footer>
      )}
    </div>
  );
};
