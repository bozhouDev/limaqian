import React, { useEffect, useRef, useState } from 'react';
import { PenTool } from 'lucide-react';
import { t } from '../../i18n/zh-CN';
import { buildAssetUrl } from '../../lib/api';
import type { FieldItem, SlotInfo } from '../../types/api';
import { FieldInspector } from './FieldInspector';

type CornerHandle = 'nw' | 'ne' | 'sw' | 'se';
type SideHandle = 'e' | 'w';
type ResizeHandle = CornerHandle | SideHandle;

interface FieldOverlayProps {
  field: FieldItem;
  pageWidthPx: number;
  pageHeightPx: number;
  pageHeightPt: number;
  workspaceToken: string;
  slotInfo?: SlotInfo;
  selected: boolean;
  pulsing: boolean;
  onSelect: () => void;
  onUpdate: (patch: Partial<FieldItem>) => void;
  onDelete: () => void;
  onDuplicate: () => void;
  onInteractionChange: (active: boolean) => void;
}

export const FieldOverlay: React.FC<FieldOverlayProps> = ({
  field,
  pageWidthPx,
  pageHeightPx,
  pageHeightPt,
  workspaceToken,
  slotInfo,
  selected,
  pulsing,
  onSelect,
  onUpdate,
  onDelete,
  onDuplicate,
  onInteractionChange,
}) => {
  const [editing, setEditing] = useState(false);
  const inputRef = useRef<HTMLInputElement | HTMLTextAreaElement | null>(null);
  const dragMovedRef = useRef(false);

  useEffect(() => {
    if (!selected) {
      setEditing(false);
    }
  }, [selected]);

  useEffect(() => {
    if (editing && inputRef.current) {
      inputRef.current.focus();
      const len = inputRef.current.value.length;
      try {
        inputRef.current.setSelectionRange(len, len);
      } catch {
        // ignore selection errors
      }
    }
  }, [editing]);

  const isSignedSignature =
    field.type === 'signature' && Boolean(slotInfo?.signed && slotInfo?.image_url);
  const isEmptyText =
    (field.type === 'text' || field.type === 'date') && !(field.value ?? '').trim();

  // Accurate pt -> px scaling matching rendered page height
  const ptScale = pageHeightPx > 0 && pageHeightPt > 0 ? pageHeightPx / pageHeightPt : 1;
  const fontSizePx = Math.max(9, (field.font_size ?? 12) * ptScale);

  const handleDragPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (editing) return;
    if (e.button !== 0) return;
    e.stopPropagation();
    onSelect();

    const startX = e.clientX;
    const startY = e.clientY;
    const origX = field.x;
    const origY = field.y;
    dragMovedRef.current = false;

    const target = e.currentTarget;
    try {
      target.setPointerCapture(e.pointerId);
    } catch {
      // ignore synthetic pointer events
    }
    onInteractionChange(true);

    const onMove = (ev: PointerEvent) => {
      if (pageWidthPx <= 0 || pageHeightPx <= 0) return;
      const dxPx = ev.clientX - startX;
      const dyPx = ev.clientY - startY;
      if (Math.abs(dxPx) > 2 || Math.abs(dyPx) > 2) {
        dragMovedRef.current = true;
      }
      const nextX = Math.min(Math.max(origX + dxPx / pageWidthPx, 0), 1 - field.width);
      const nextY = Math.min(Math.max(origY + dyPx / pageHeightPx, 0), 1 - field.height);
      onUpdate({
        x: Number(nextX.toFixed(5)),
        y: Number(nextY.toFixed(5)),
      });
    };

    const onUp = (ev: PointerEvent) => {
      try {
        target.releasePointerCapture(ev.pointerId);
      } catch {
        // ignore
      }
      target.removeEventListener('pointermove', onMove);
      target.removeEventListener('pointerup', onUp);
      target.removeEventListener('pointercancel', onUp);
      onInteractionChange(false);
    };

    target.addEventListener('pointermove', onMove);
    target.addEventListener('pointerup', onUp);
    target.addEventListener('pointercancel', onUp);
  };

  const handleResizePointerDown = (
    handle: ResizeHandle,
    e: React.PointerEvent<HTMLDivElement>
  ) => {
    e.stopPropagation();
    e.preventDefault();
    onSelect();

    const startX = e.clientX;
    const startY = e.clientY;
    const origX = field.x;
    const origY = field.y;
    const origW = field.width;
    const origH = field.height;

    const origWPx = origW * pageWidthPx;
    const origHPx = origH * pageHeightPx;
    const lockAspect = field.type === 'signature' || field.type === 'checkbox';
    const aspectPx = origHPx > 0 ? origWPx / origHPx : 2.5;

    const minWPx = field.type === 'checkbox' ? 16 : field.type === 'signature' ? 48 : 44;
    const minHPx = field.type === 'checkbox' ? 16 : field.type === 'signature' ? 20 : 18;

    const target = e.currentTarget;
    try {
      target.setPointerCapture(e.pointerId);
    } catch {
      // ignore synthetic pointer events
    }
    onInteractionChange(true);

    const onMove = (ev: PointerEvent) => {
      if (pageWidthPx <= 0 || pageHeightPx <= 0) return;
      const dxPx = ev.clientX - startX;
      const dyPx = ev.clientY - startY;

      let leftPx = origX * pageWidthPx;
      let topPx = origY * pageHeightPx;
      let wPx = origWPx;
      let hPx = origHPx;

      if (lockAspect) {
        // Determine signed width delta based on dragged corner
        const signX = handle === 'ne' || handle === 'se' ? 1 : -1;
        const signY = handle === 'sw' || handle === 'se' ? 1 : -1;
        // Project pointer delta onto diagonal or use dominant axis
        const deltaFromX = dxPx * signX;
        const deltaFromY = dyPx * signY * aspectPx;
        const deltaW = Math.abs(deltaFromX) >= Math.abs(deltaFromY) ? deltaFromX : deltaFromY;

        wPx = Math.max(minWPx, origWPx + deltaW);
        hPx = Math.max(minHPx, wPx / aspectPx);
        wPx = hPx * aspectPx;

        // Anchor opposite corner
        if (handle === 'nw' || handle === 'sw') {
          leftPx = origX * pageWidthPx + (origWPx - wPx);
        }
        if (handle === 'nw' || handle === 'ne') {
          topPx = origY * pageHeightPx + (origHPx - hPx);
        }

        // Clamp within page bounds while preserving aspect ratio
        if (leftPx < 0) {
          const overflow = -leftPx;
          leftPx = 0;
          wPx = Math.max(minWPx, wPx - overflow);
          hPx = wPx / aspectPx;
        }
        if (topPx < 0) {
          const overflow = -topPx;
          topPx = 0;
          hPx = Math.max(minHPx, hPx - overflow);
          wPx = hPx * aspectPx;
        }
        if (leftPx + wPx > pageWidthPx) {
          wPx = Math.max(minWPx, pageWidthPx - leftPx);
          hPx = wPx / aspectPx;
        }
        if (topPx + hPx > pageHeightPx) {
          hPx = Math.max(minHPx, pageHeightPx - topPx);
          wPx = hPx * aspectPx;
        }
      } else {
        // Free resize for date & text
        if (handle === 'e' || handle === 'ne' || handle === 'se') {
          wPx = Math.min(Math.max(minWPx, origWPx + dxPx), pageWidthPx - leftPx);
        }
        if (handle === 'w' || handle === 'nw' || handle === 'sw') {
          const rightPx = origX * pageWidthPx + origWPx;
          const nextLeft = Math.min(Math.max(0, origX * pageWidthPx + dxPx), rightPx - minWPx);
          leftPx = nextLeft;
          wPx = rightPx - nextLeft;
        }
        if (handle === 'se' || handle === 'sw') {
          hPx = Math.min(Math.max(minHPx, origHPx + dyPx), pageHeightPx - topPx);
        }
        if (handle === 'nw' || handle === 'ne') {
          const bottomPx = origY * pageHeightPx + origHPx;
          const nextTop = Math.min(Math.max(0, origY * pageHeightPx + dyPx), bottomPx - minHPx);
          topPx = nextTop;
          hPx = bottomPx - nextTop;
        }
      }

      onUpdate({
        x: Number(Math.max(0, leftPx / pageWidthPx).toFixed(5)),
        y: Number(Math.max(0, topPx / pageHeightPx).toFixed(5)),
        width: Number(Math.min(1, wPx / pageWidthPx).toFixed(5)),
        height: Number(Math.min(1, hPx / pageHeightPx).toFixed(5)),
      });
    };

    const onUp = (ev: PointerEvent) => {
      try {
        target.releasePointerCapture(ev.pointerId);
      } catch {
        // ignore
      }
      target.removeEventListener('pointermove', onMove);
      target.removeEventListener('pointerup', onUp);
      target.removeEventListener('pointercancel', onUp);
      onInteractionChange(false);
    };

    target.addEventListener('pointermove', onMove);
    target.addEventListener('pointerup', onUp);
    target.addEventListener('pointercancel', onUp);
  };

  const handleClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (dragMovedRef.current) {
      dragMovedRef.current = false;
      return;
    }
    if ((field.type === 'text' || field.type === 'date') && selected && !editing) {
      setEditing(true);
    }
  };

  const handleDoubleClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (field.type === 'text' || field.type === 'date') {
      setEditing(true);
    }
  };

  const inspectorPositionClass = [
    field.y < 0.14 ? 'top-full mt-2' : 'bottom-full mb-2',
    field.x > 0.52 ? 'right-0' : 'left-0',
  ].join(' ');

  const slotLabel =
    (field.slot ?? 1) === 1
      ? t.workspace.fieldLabels.signatureSlot1
      : t.workspace.fieldLabels.signatureSlot2;

  const signatureImgUrl =
    isSignedSignature && slotInfo?.image_url
      ? buildAssetUrl(slotInfo.image_url, workspaceToken, slotInfo.updated_at || '1')
      : '';

  // Visual frame styling: clean & borderless for completed items unless selected/hovered
  const containerFrameClass = (() => {
    if (selected) {
      return 'ring-2 ring-accent bg-accent/[0.04]';
    }
    if (field.type === 'signature' && !isSignedSignature) {
      return 'border-2 border-dashed border-accent/60 bg-accent-soft/60 hover:bg-accent-soft/90';
    }
    if (isEmptyText) {
      return 'border border-dashed border-ink-400/70 bg-paper-50/75 hover:border-accent/60';
    }
    return 'border border-transparent hover:border-accent/45 hover:bg-accent/[0.03]';
  })();

  const cornerHandles: { id: CornerHandle; pos: string; cursor: string }[] = [
    { id: 'nw', pos: '-top-1.5 -left-1.5', cursor: 'cursor-nwse-resize' },
    { id: 'ne', pos: '-top-1.5 -right-1.5', cursor: 'cursor-nesw-resize' },
    { id: 'sw', pos: '-bottom-1.5 -left-1.5', cursor: 'cursor-nesw-resize' },
    { id: 'se', pos: '-bottom-1.5 -right-1.5', cursor: 'cursor-nwse-resize' },
  ];

  return (
    <div
      data-field-id={field.id}
      data-testid={`field-overlay-${field.id}`}
      data-field-type={field.type}
      style={{
        left: `${field.x * 100}%`,
        top: `${field.y * 100}%`,
        width: `${field.width * 100}%`,
        height: `${field.height * 100}%`,
      }}
      onPointerDown={handleDragPointerDown}
      onClick={handleClick}
      onDoubleClick={handleDoubleClick}
      className={`group absolute select-none rounded-[4px] transition-shadow ${containerFrameClass} ${
        editing ? 'cursor-text' : 'cursor-move'
      } ${selected ? 'z-30' : 'z-20'} ${pulsing ? 'animate-field-pulse ring-2 ring-accent' : ''}`}
    >
      {/* Floating Inspector when selected */}
      {selected && (
        <div className={`absolute z-40 ${inspectorPositionClass}`}>
          <FieldInspector
            field={field}
            onUpdate={onUpdate}
            onDelete={onDelete}
            onDuplicate={onDuplicate}
          />
        </div>
      )}

      {/* Signature field content */}
      {field.type === 'signature' && (
        <div className="w-full h-full relative flex items-center justify-center overflow-hidden">
          {isSignedSignature ? (
            <img
              src={signatureImgUrl}
              alt={slotLabel}
              draggable={false}
              data-testid={`signature-img-${field.id}`}
              className="w-full h-full object-contain pointer-events-none select-none"
            />
          ) : (
            <div className="flex items-center justify-center gap-1.5 px-2 text-accent text-[11px] font-medium text-center leading-tight pointer-events-none">
              <PenTool className="w-3.5 h-3.5 shrink-0 opacity-80" />
              <span className="truncate">
                {(field.slot ?? 1) === 1
                  ? t.workspace.placeholders.signatureSlot1
                  : t.workspace.placeholders.signatureSlot2}
              </span>
            </div>
          )}

          {/* Subtle slot badge on hover or selection */}
          {(selected || !isSignedSignature) && (
            <span className="pointer-events-none absolute -top-5 left-0 text-[10px] font-medium px-1.5 py-0.5 rounded bg-accent text-white shadow-sm leading-none opacity-95">
              {slotLabel}
            </span>
          )}
        </div>
      )}

      {/* Date field content */}
      {field.type === 'date' && (
        <div className="w-full h-full flex items-center px-1 overflow-hidden">
          {editing ? (
            <input
              ref={(el) => {
                inputRef.current = el;
              }}
              type="text"
              value={field.value ?? ''}
              onChange={(e) => onUpdate({ value: e.target.value })}
              onBlur={() => setEditing(false)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === 'Escape') {
                  setEditing(false);
                }
                e.stopPropagation();
              }}
              onPointerDown={(e) => e.stopPropagation()}
              data-testid={`field-input-${field.id}`}
              style={{
                fontSize: `${fontSizePx}px`,
                color: field.color ?? '#000000',
              }}
              placeholder={t.workspace.placeholders.dateEmpty}
              className="w-full h-full bg-white/85 rounded px-0.5 outline-none leading-none font-sans"
            />
          ) : isEmptyText ? (
            <span className="text-[11px] text-ink-400 italic truncate pointer-events-none">
              {t.workspace.placeholders.dateEmpty}
            </span>
          ) : (
            <span
              style={{
                fontSize: `${fontSizePx}px`,
                color: field.color ?? '#000000',
              }}
              className="leading-none whitespace-nowrap overflow-hidden text-ellipsis pointer-events-none font-sans"
            >
              {field.value}
            </span>
          )}
        </div>
      )}

      {/* Free text field content */}
      {field.type === 'text' && (
        <div className="w-full h-full flex items-start px-1 py-0.5 overflow-hidden">
          {editing ? (
            <textarea
              ref={(el) => {
                inputRef.current = el;
              }}
              value={field.value ?? ''}
              onChange={(e) => onUpdate({ value: e.target.value })}
              onBlur={() => setEditing(false)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  setEditing(false);
                }
                e.stopPropagation();
              }}
              onPointerDown={(e) => e.stopPropagation()}
              data-testid={`field-input-${field.id}`}
              style={{
                fontSize: `${fontSizePx}px`,
                color: field.color ?? '#000000',
                lineHeight: 1.25,
              }}
              placeholder={field.label || t.workspace.placeholders.textEmpty}
              className="w-full h-full bg-white/90 rounded px-0.5 outline-none resize-none font-sans"
            />
          ) : isEmptyText ? (
            <span className="text-[11px] text-ink-400 italic leading-tight line-clamp-2 pointer-events-none">
              {field.label
                ? `${field.label}（${t.workspace.inspector.blankSafeTip}）`
                : t.workspace.placeholders.textEmpty}
            </span>
          ) : (
            <span
              style={{
                fontSize: `${fontSizePx}px`,
                color: field.color ?? '#000000',
                lineHeight: 1.25,
              }}
              className="w-full whitespace-pre-wrap break-words pointer-events-none font-sans"
            >
              {field.value}
            </span>
          )}
        </div>
      )}

      {/* Checkbox field content */}
      {field.type === 'checkbox' && (
        <div className="w-full h-full flex items-center justify-center pointer-events-none">
          <svg
            viewBox="0 0 24 24"
            className="w-[88%] h-[88%]"
            fill="none"
            stroke={field.color ?? '#000000'}
            strokeWidth="2.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <polyline points="4 12.5 9.5 18 20 6.5" />
          </svg>
        </div>
      )}

      {/* Resize handles when selected */}
      {selected && !editing && (
        <>
          {cornerHandles.map((h) => (
            <div
              key={h.id}
              onPointerDown={(e) => handleResizePointerDown(h.id, e)}
              data-testid={`resize-${h.id}-${field.id}`}
              className={`absolute ${h.pos} w-3 h-3 rounded-full bg-white border-2 border-accent shadow-sm ${h.cursor} z-40`}
            />
          ))}
          {(field.type === 'text' || field.type === 'date') && (
            <>
              <div
                onPointerDown={(e) => handleResizePointerDown('e', e)}
                className="absolute top-1/2 -translate-y-1/2 -right-1.5 w-2 h-4 rounded-full bg-white border border-accent shadow-sm cursor-ew-resize z-40"
              />
              <div
                onPointerDown={(e) => handleResizePointerDown('w', e)}
                className="absolute top-1/2 -translate-y-1/2 -left-1.5 w-2 h-4 rounded-full bg-white border border-accent shadow-sm cursor-ew-resize z-40"
              />
            </>
          )}
        </>
      )}
    </div>
  );
};
