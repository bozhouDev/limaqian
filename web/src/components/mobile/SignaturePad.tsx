import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  Eraser,
  Maximize2,
  Minimize2,
  PenLine,
  RotateCcw,
  Sparkles,
} from 'lucide-react';
import { t } from '../../i18n/zh-CN';
import { getArtSignatureStyle } from '../../lib/artSignature';
import type { SavedLocalSignature } from '../../lib/localSignatureStore';
import {
  computeStrokeWidth,
  exportTrimmedSignature,
  renderAllStrokes,
  type Stroke,
  type TrimmedSignature,
} from '../../lib/signatureCanvas';
import type { SlotNumber } from '../../types/api';
import { ArtSignatureGenerator } from '../ArtSignatureGenerator';
import { SavedSignaturesStrip } from '../SavedSignaturesStrip';

type InkColor = '#000000' | '#0B3D91';
type SignMode = 'handwrite' | 'art';

export interface SignatureOriginMeta {
  source: 'handwrite' | 'art';
  label?: string;
}

interface SignaturePadProps {
  fileName: string;
  activeSlot: SlotNumber;
  requiredSlots: SlotNumber[];
  onFirstStroke: () => void;
  onNext: (trimmed: TrimmedSignature, meta?: SignatureOriginMeta) => void;
  savedSignatures?: SavedLocalSignature[];
  onSelectSavedSignature?: (sig: SavedLocalSignature) => void;
  onDeleteSavedSignature?: (id: string) => void;
  onClearSavedSignatures?: () => void;
}

export const SignaturePad: React.FC<SignaturePadProps> = ({
  fileName,
  activeSlot,
  requiredSlots,
  onFirstStroke,
  onNext,
  savedSignatures = [],
  onSelectSavedSignature,
  onDeleteSavedSignature,
  onClearSavedSignatures,
}) => {
  const [signMode, setSignMode] = useState<SignMode>('handwrite');
  const [inkColor, setInkColor] = useState<InkColor>('#000000');
  const [strokeCount, setStrokeCount] = useState(0);
  const [rotatedFullscreen, setRotatedFullscreen] = useState(false);
  const [isNativeLandscape, setIsNativeLandscape] = useState(() =>
    typeof window !== 'undefined'
      ? window.innerWidth > window.innerHeight && window.innerHeight <= 520
      : false
  );

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const strokesRef = useRef<Stroke[]>([]);
  const activeStrokeRef = useRef<Stroke | null>(null);
  const drawingPointerIdRef = useRef<number | null>(null);
  const velocityRef = useRef({ value: 0 });
  const notifiedWritingRef = useRef(false);
  const logicalSizeRef = useRef({ width: 320, height: 220 });

  // Reset strokes when switching slots
  useEffect(() => {
    strokesRef.current = [];
    activeStrokeRef.current = null;
    drawingPointerIdRef.current = null;
    notifiedWritingRef.current = false;
    setStrokeCount(0);
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (canvas && ctx) {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
    }
  }, [activeSlot]);

  useEffect(() => {
    const onResize = () => {
      const nativeLand = window.innerWidth > window.innerHeight && window.innerHeight <= 520;
      setIsNativeLandscape(nativeLand);
      if (nativeLand && rotatedFullscreen) {
        setRotatedFullscreen(false);
      }
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [rotatedFullscreen]);

  const syncCanvasResolution = useCallback(() => {
    const canvas = canvasRef.current;
    const wrap = wrapRef.current;
    if (!canvas || !wrap) return;

    // offsetWidth / offsetHeight give unrotated logical dimensions even inside CSS rotate(90deg)
    const logicalW = Math.max(100, Math.round(wrap.clientWidth));
    const logicalH = Math.max(100, Math.round(wrap.clientHeight));

    const prev = logicalSizeRef.current;
    const dpr = Math.min(Math.max(window.devicePixelRatio || 2, 2), 3);

    // If logical dimensions changed and strokes exist, scale existing strokes proportionally
    if (
      strokesRef.current.length > 0 &&
      prev.width > 0 &&
      prev.height > 0 &&
      (Math.abs(prev.width - logicalW) > 4 || Math.abs(prev.height - logicalH) > 4)
    ) {
      const sx = logicalW / prev.width;
      const sy = logicalH / prev.height;
      const uniform = Math.min(sx, sy);
      const offsetX = (logicalW - prev.width * uniform) / 2;
      const offsetY = (logicalH - prev.height * uniform) / 2;
      strokesRef.current = strokesRef.current.map((stroke) => ({
        ...stroke,
        points: stroke.points.map((pt) => ({
          ...pt,
          x: pt.x * uniform + offsetX,
          y: pt.y * uniform + offsetY,
        })),
      }));
    }

    logicalSizeRef.current = { width: logicalW, height: logicalH };
    canvas.width = Math.round(logicalW * dpr);
    canvas.height = Math.round(logicalH * dpr);

    const ctx = canvas.getContext('2d');
    if (ctx) {
      renderAllStrokes(ctx, strokesRef.current, logicalW, logicalH, dpr);
    }
  }, []);

  useEffect(() => {
    if (signMode !== 'handwrite') return;
    const raf = requestAnimationFrame(syncCanvasResolution);
    const wrap = wrapRef.current;
    if (!wrap) return () => cancelAnimationFrame(raf);

    const ro = new ResizeObserver(() => {
      syncCanvasResolution();
    });
    ro.observe(wrap);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, [syncCanvasResolution, rotatedFullscreen, isNativeLandscape, signMode]);

  const notifyWritingOnce = useCallback(() => {
    if (!notifiedWritingRef.current) {
      notifiedWritingRef.current = true;
      onFirstStroke();
    }
  }, [onFirstStroke]);

  const handleChangeSignMode = (nextMode: SignMode) => {
    if (nextMode === 'art' && rotatedFullscreen) {
      setRotatedFullscreen(false);
    }
    setSignMode(nextMode);
  };

  const redraw = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const { width, height } = logicalSizeRef.current;
    const dpr = canvas.width / Math.max(width, 1);
    renderAllStrokes(ctx, strokesRef.current, width, height, dpr);
  }, []);

  const getLogicalPoint = (clientX: number, clientY: number) => {
    const canvas = canvasRef.current;
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    const { width, height } = logicalSizeRef.current;

    if (rotatedFullscreen) {
      // Container rotated 90deg clockwise at left: 100%, transformOrigin: 0 0
      const x = ((clientY - rect.top) / Math.max(rect.height, 1)) * width;
      const y = ((rect.right - clientX) / Math.max(rect.width, 1)) * height;
      return { x, y };
    }

    const x = ((clientX - rect.left) / Math.max(rect.width, 1)) * width;
    const y = ((clientY - rect.top) / Math.max(rect.height, 1)) * height;
    return { x, y };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    e.preventDefault();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore synthetic pointer events
    }
    drawingPointerIdRef.current = e.pointerId;

    const { x, y } = getLogicalPoint(e.clientX, e.clientY);
    const now = performance.now();
    const w = computeStrokeWidth(null, x, y, now, velocityRef.current);
    const newStroke: Stroke = {
      color: inkColor,
      points: [{ x, y, t: now, w }],
    };

    activeStrokeRef.current = newStroke;
    strokesRef.current = [...strokesRef.current, newStroke];
    setStrokeCount(strokesRef.current.length);
    redraw();

    notifyWritingOnce();
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (drawingPointerIdRef.current !== e.pointerId || !activeStrokeRef.current) return;
    e.preventDefault();

    const events =
      typeof e.nativeEvent.getCoalescedEvents === 'function'
        ? e.nativeEvent.getCoalescedEvents()
        : [e.nativeEvent];

    const stroke = activeStrokeRef.current;
    let added = false;

    for (const ev of events) {
      const { x, y } = getLogicalPoint(ev.clientX, ev.clientY);
      const prev = stroke.points[stroke.points.length - 1];
      if (prev && Math.hypot(x - prev.x, y - prev.y) < 1.1) {
        continue;
      }
      const now = ev.timeStamp || performance.now();
      const w = computeStrokeWidth(prev, x, y, now, velocityRef.current);
      stroke.points.push({ x, y, t: now, w });
      added = true;
    }

    if (added) {
      redraw();
    }
  };

  const finishPointer = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (drawingPointerIdRef.current !== e.pointerId) return;
    e.preventDefault();
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    drawingPointerIdRef.current = null;
    activeStrokeRef.current = null;
  };

  const handleUndo = () => {
    if (strokesRef.current.length === 0) return;
    strokesRef.current = strokesRef.current.slice(0, -1);
    setStrokeCount(strokesRef.current.length);
    redraw();
  };

  const handleClear = () => {
    strokesRef.current = [];
    activeStrokeRef.current = null;
    setStrokeCount(0);
    redraw();
  };

  const handleProceed = () => {
    const { width, height } = logicalSizeRef.current;
    const trimmed = exportTrimmedSignature(strokesRef.current, width, height);
    if (!trimmed) return;
    setRotatedFullscreen(false);
    onNext(trimmed, { source: 'handwrite' });
  };

  const slotIdx = Math.max(1, requiredSlots.indexOf(activeSlot) + 1);
  const isMultiSlot = requiredSlots.length > 1;
  const hasInk = strokeCount > 0;

  const containerStyle: React.CSSProperties | undefined = rotatedFullscreen
    ? {
        position: 'fixed',
        top: 0,
        left: '100%',
        width: '100dvh',
        height: '100dvw',
        transformOrigin: '0 0',
        transform: 'rotate(90deg)',
        zIndex: 60,
      }
    : undefined;

  const compactBar = isNativeLandscape || rotatedFullscreen;

  return (
    <div
      style={containerStyle}
      className={`${
        rotatedFullscreen
          ? 'bg-paper-100 flex flex-col overflow-hidden overscroll-none'
          : 'h-[100dvh] w-full max-w-full overflow-hidden overscroll-none bg-paper-100 flex flex-col'
      }`}
    >
      {/* Top Info Header */}
      <header
        className={`shrink-0 bg-white border-b border-paper-300 px-3.5 ${
          compactBar ? 'py-2' : 'py-2.5 safe-area-top'
        }`}
      >
        <div className="flex items-start justify-between gap-2.5 min-w-0">
          <div className="min-w-0 flex-1">
            <h1
              title={fileName}
              data-testid="mobile-filename"
              className={`font-medium text-ink-900 break-anywhere ${
                compactBar ? 'text-xs line-clamp-1' : 'text-sm leading-snug line-clamp-2'
              }`}
            >
              {fileName}
            </h1>
            <div className="mt-1 flex items-center gap-1.5 flex-wrap">
              {isMultiSlot ? (
                requiredSlots.map((slot, i) => {
                  const isCurrent = slot === activeSlot;
                  return (
                    <span
                      key={slot}
                      className={`text-[11px] font-medium px-2 py-0.5 rounded-full border ${
                        isCurrent
                          ? 'bg-accent text-white border-accent'
                          : 'bg-paper-100 text-ink-500 border-paper-200'
                      }`}
                    >
                      {t.mobile.slotStep(i + 1, requiredSlots.length, slot)}
                    </span>
                  );
                })
              ) : (
                <span className="text-[11px] text-ink-500">
                  {t.mobile.singleSlotTitle(activeSlot)}
                </span>
              )}
              {isMultiSlot && compactBar && (
                <span className="sr-only">
                  {t.mobile.slotStep(slotIdx, requiredSlots.length, activeSlot)}
                </span>
              )}
            </div>
          </div>

          {/* Landscape canvas toggle (handwrite mode only; hidden in native landscape) */}
          {signMode === 'handwrite' && !isNativeLandscape && (
            <button
              type="button"
              onClick={() => setRotatedFullscreen((v) => !v)}
              data-testid="landscape-toggle-btn"
              className={`shrink-0 inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                rotatedFullscreen
                  ? 'bg-ink-900 text-white border-ink-900'
                  : 'bg-accent-soft text-accent border-accent-border hover:bg-indigo-100'
              }`}
            >
              {rotatedFullscreen ? (
                <>
                  <Minimize2 className="w-3.5 h-3.5" />
                  <span>{t.mobile.exitLandscapeBtn}</span>
                </>
              ) : (
                <>
                  <Maximize2 className="w-3.5 h-3.5" />
                  <span>{t.mobile.landscapeBtn}</span>
                </>
              )}
            </button>
          )}
        </div>

        {/* Mode Switcher: Handwrite vs Art Signature */}
        <div
          className={`${compactBar ? 'mt-1.5' : 'mt-2'} grid grid-cols-2 gap-1 p-0.5 rounded-xl bg-paper-100 border border-paper-200`}
          role="tablist"
          aria-label="签名方式"
        >
          <button
            type="button"
            role="tab"
            aria-selected={signMode === 'handwrite'}
            onClick={() => handleChangeSignMode('handwrite')}
            data-testid="sign-mode-handwrite"
            className={`inline-flex items-center justify-center gap-1.5 rounded-lg text-xs font-medium transition-all ${
              compactBar ? 'py-1 px-2' : 'py-1.5 px-2.5'
            } ${
              signMode === 'handwrite'
                ? 'bg-white text-ink-900 shadow-sm border border-paper-200/80'
                : 'text-ink-500 hover:text-ink-900 border border-transparent'
            }`}
          >
            <PenLine className="w-3.5 h-3.5 shrink-0 text-accent" />
            <span>{t.artSign.modeHandwrite}</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={signMode === 'art'}
            onClick={() => handleChangeSignMode('art')}
            data-testid="sign-mode-art"
            className={`inline-flex items-center justify-center gap-1.5 rounded-lg text-xs font-medium transition-all ${
              compactBar ? 'py-1 px-2' : 'py-1.5 px-2.5'
            } ${
              signMode === 'art'
                ? 'bg-white text-accent shadow-sm border border-paper-200/80'
                : 'text-ink-500 hover:text-ink-900 border border-transparent'
            }`}
          >
            <Sparkles className="w-3.5 h-3.5 shrink-0 text-accent" />
            <span>{t.artSign.modeArt}</span>
          </button>
        </div>
      </header>

      {/* One-tap reuse strip for browser-local saved signatures (hidden in compact landscape) */}
      {!compactBar &&
        savedSignatures.length > 0 &&
        onSelectSavedSignature &&
        onDeleteSavedSignature &&
        onClearSavedSignatures && (
          <SavedSignaturesStrip
            variant="mobile"
            signatures={savedSignatures}
            onApply={(sig) => {
              setRotatedFullscreen(false);
              onSelectSavedSignature(sig);
            }}
            onDelete={onDeleteSavedSignature}
            onClearAll={onClearSavedSignatures}
          />
        )}

      {signMode === 'art' ? (
        <ArtSignatureGenerator
          key={activeSlot}
          variant="mobile"
          submitLabel={t.mobile.nextBtn}
          submitTestId="mobile-next-btn"
          onFirstInput={notifyWritingOnce}
          onGenerate={(trimmed, meta) => {
            setRotatedFullscreen(false);
            const styleName = getArtSignatureStyle(meta.styleId).name;
            const label = meta.text
              ? `${meta.text} · ${styleName}`
              : t.localSignatures.defaultLabels.artFallback;
            onNext(trimmed, { source: 'art', label });
          }}
        />
      ) : (
        <>
          {/* Main Handwriting Canvas Area */}
          <main className={`flex-1 min-h-0 flex flex-col ${compactBar ? 'p-2' : 'p-3'}`}>
            <div
              ref={wrapRef}
              className="relative flex-1 min-h-0 w-full rounded-2xl border border-paper-300 shadow-card signature-guide-bg overflow-hidden"
            >
              {!hasInk && (
                <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center px-6 text-center select-none">
                  <p className="text-sm sm:text-base font-serif text-ink-400/80 tracking-wide">
                    {t.mobile.canvasPlaceholder}
                  </p>
                  <p className="mt-1 text-[11px] text-ink-400/70">
                    支持手指或手写笔 · 提交时自动裁去四周空白
                  </p>
                </div>
              )}

              <canvas
                ref={canvasRef}
                data-testid="mobile-signature-canvas"
                style={{ touchAction: 'none' }}
                onPointerDown={handlePointerDown}
                onPointerMove={handlePointerMove}
                onPointerUp={finishPointer}
                onPointerCancel={finishPointer}
                className="block w-full h-full cursor-crosshair select-none"
              />
            </div>
          </main>

          {/* Bottom Control Bar */}
          <footer
            className={`shrink-0 bg-white border-t border-paper-300 px-3.5 ${
              compactBar ? 'py-2' : 'pt-2.5 safe-area-bottom'
            }`}
          >
            {compactBar ? (
              /* Single-row ultra-compact landscape bar */
              <div className="flex items-center justify-between gap-2 min-w-0">
                <div className="flex items-center gap-1.5 shrink-0">
                  {(['#000000', '#0B3D91'] as InkColor[]).map((c) => {
                    const selected = inkColor === c;
                    return (
                      <button
                        key={c}
                        type="button"
                        onClick={() => setInkColor(c)}
                        data-testid={c === '#000000' ? 'ink-black' : 'ink-blue'}
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 border transition-colors ${
                          selected
                            ? 'border-accent bg-accent-soft text-accent'
                            : 'border-paper-300 bg-white text-ink-700'
                        }`}
                      >
                        <span
                          className="w-3 h-3 rounded-full shrink-0"
                          style={{ backgroundColor: c }}
                        />
                        <span>{c === '#000000' ? t.mobile.inkBlack : t.mobile.inkBlue}</span>
                      </button>
                    );
                  })}

                  <button
                    type="button"
                    disabled={!hasInk}
                    onClick={handleUndo}
                    data-testid="mobile-undo-btn"
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 border border-paper-300 text-ink-700 disabled:opacity-40"
                  >
                    <RotateCcw className="w-3.5 h-3.5 shrink-0" />
                    <span>{t.mobile.undoBtn}</span>
                  </button>

                  <button
                    type="button"
                    disabled={!hasInk}
                    onClick={handleClear}
                    data-testid="mobile-clear-btn"
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 border border-paper-300 text-ink-700 disabled:opacity-40"
                  >
                    <Eraser className="w-3.5 h-3.5 shrink-0" />
                    <span>{t.mobile.clearBtn}</span>
                  </button>
                </div>

                <button
                  type="button"
                  disabled={!hasInk}
                  onClick={handleProceed}
                  data-testid="mobile-next-btn"
                  className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-accent hover:bg-accent-hover text-white text-xs font-semibold transition-colors disabled:opacity-40 shrink-0"
                >
                  <span>{t.mobile.nextBtn}</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
            ) : (
              /* Portrait 2-row ergonomic bar */
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-1.5 min-w-0">
                  {/* Ink colors */}
                  <div className="flex items-center gap-1.5 shrink-0">
                    {(['#000000', '#0B3D91'] as InkColor[]).map((c) => {
                      const selected = inkColor === c;
                      const fullLabel = c === '#000000' ? t.mobile.inkBlack : t.mobile.inkBlue;
                      const shortLabel = c === '#000000' ? '黑笔' : '深蓝';
                      return (
                        <button
                          key={c}
                          type="button"
                          onClick={() => setInkColor(c)}
                          title={fullLabel}
                          aria-label={fullLabel}
                          data-testid={c === '#000000' ? 'ink-black' : 'ink-blue'}
                          className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 border transition-colors ${
                            selected
                              ? 'border-accent bg-accent-soft text-accent'
                              : 'border-paper-300 bg-paper-50 text-ink-700'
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
                  </div>

                  {/* Undo & Clear */}
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      disabled={!hasInk}
                      onClick={handleUndo}
                      title={t.mobile.undoBtn}
                      aria-label={t.mobile.undoBtn}
                      data-testid="mobile-undo-btn"
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 border border-paper-300 bg-white text-ink-700 active:bg-paper-100 disabled:opacity-40"
                    >
                      <RotateCcw className="w-3.5 h-3.5 shrink-0" />
                      <span>撤销</span>
                    </button>
                    <button
                      type="button"
                      disabled={!hasInk}
                      onClick={handleClear}
                      title={t.mobile.clearBtn}
                      aria-label={t.mobile.clearBtn}
                      data-testid="mobile-clear-btn"
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap shrink-0 border border-paper-300 bg-white text-ink-700 active:bg-paper-100 disabled:opacity-40"
                    >
                      <Eraser className="w-3.5 h-3.5 shrink-0" />
                      <span>清空</span>
                    </button>
                  </div>
                </div>

                <button
                  type="button"
                  disabled={!hasInk}
                  onClick={handleProceed}
                  data-testid="mobile-next-btn"
                  className="w-full inline-flex items-center justify-center gap-2 py-3 rounded-xl bg-accent hover:bg-accent-hover active:scale-[0.99] text-white text-sm font-semibold shadow-sm transition-all disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  <span>{t.mobile.nextBtn}</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              </div>
            )}
          </footer>
        </>
      )}
    </div>
  );
};
