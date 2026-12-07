import React, { useEffect, useRef, useState } from 'react';
import { t } from '../../i18n/zh-CN';
import { buildAssetUrl } from '../../lib/api';
import type { FieldItem, FieldType, PageInfo, SlotsMap } from '../../types/api';
import type { ActiveTool, ZoomMode } from './CanvasToolbar';
import { FieldOverlay } from './FieldOverlay';

interface DocumentPageProps {
  page: PageInfo;
  workspaceToken: string;
  fields: FieldItem[];
  slots: SlotsMap;
  activeTool: ActiveTool;
  zoom: ZoomMode;
  selectedFieldId: string | null;
  pulsingFieldId: string | null;
  pageRef: (el: HTMLDivElement | null) => void;
  onSelectField: (id: string | null) => void;
  onPlaceField: (type: FieldType, page: number, normX: number, normY: number) => void;
  onUpdateField: (id: string, patch: Partial<FieldItem>) => void;
  onDeleteField: (id: string) => void;
  onDuplicateField: (id: string) => void;
  onInteractionChange: (active: boolean) => void;
}

const ZOOM_MAX_WIDTH: Record<ZoomMode, string> = {
  fit: 'min(100%, 820px)',
  '100': '794px',
  '125': '992px',
  '150': '1190px',
};

export const DocumentPage: React.FC<DocumentPageProps> = ({
  page,
  workspaceToken,
  fields,
  slots,
  activeTool,
  zoom,
  selectedFieldId,
  pulsingFieldId,
  pageRef,
  onSelectField,
  onPlaceField,
  onUpdateField,
  onDeleteField,
  onDuplicateField,
  onInteractionChange,
}) => {
  const sheetRef = useRef<HTMLDivElement | null>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [dragOver, setDragOver] = useState(false);

  useEffect(() => {
    const el = sheetRef.current;
    if (!el) return;

    const measure = () => {
      const rect = el.getBoundingClientRect();
      setSize({ width: rect.width, height: rect.height });
    };

    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [zoom]);

  const computeNormPoint = (clientX: number, clientY: number) => {
    const el = sheetRef.current;
    if (!el) return { x: 0.5, y: 0.5 };
    const rect = el.getBoundingClientRect();
    const x = Math.min(Math.max((clientX - rect.left) / rect.width, 0), 1);
    const y = Math.min(Math.max((clientY - rect.top) / rect.height, 0), 1);
    return { x, y };
  };

  const handleSheetClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (activeTool !== 'select') {
      const { x, y } = computeNormPoint(e.clientX, e.clientY);
      onPlaceField(activeTool, page.page, x, y);
      return;
    }
    onSelectField(null);
  };

  const handleDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    if (!dragOver) setDragOver(true);
  };

  const handleDragLeave = (e: React.DragEvent<HTMLDivElement>) => {
    if (!e.currentTarget.contains(e.relatedTarget as Node)) {
      setDragOver(false);
    }
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragOver(false);
    const rawTool =
      e.dataTransfer.getData('application/x-quicksign-tool') ||
      e.dataTransfer.getData('text/plain');
    if (
      rawTool === 'signature' ||
      rawTool === 'date' ||
      rawTool === 'text' ||
      rawTool === 'checkbox'
    ) {
      const { x, y } = computeNormPoint(e.clientX, e.clientY);
      onPlaceField(rawTool, page.page, x, y);
    }
  };

  const aspectRatio =
    page.width_pt > 0 && page.height_pt > 0 ? page.width_pt / page.height_pt : 595.28 / 841.89;

  return (
    <div
      ref={pageRef}
      data-page-number={page.page}
      className="flex flex-col items-center w-full"
    >
      {/* Subtle page divider label */}
      <div
        className="w-full flex items-center justify-between mb-1.5 px-1"
        style={{ width: ZOOM_MAX_WIDTH[zoom] }}
      >
        <span className="text-[11px] font-mono text-ink-400">
          {t.workspace.pageLabel(page.page)}
        </span>
        {fields.length > 0 && (
          <span className="text-[11px] text-ink-400">
            {fields.length} 处图层
          </span>
        )}
      </div>

      {/* Paper Sheet */}
      <div
        ref={sheetRef}
        data-testid={`document-page-${page.page}`}
        onClick={handleSheetClick}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        style={{
          width: ZOOM_MAX_WIDTH[zoom],
          aspectRatio: `${aspectRatio}`,
        }}
        className={`relative bg-white rounded-sm shadow-sheet border transition-all ${
          dragOver
            ? 'border-accent ring-4 ring-accent/20'
            : activeTool !== 'select'
              ? 'border-accent/50 cursor-crosshair'
              : 'border-paper-300'
        }`}
      >
        <img
          src={buildAssetUrl(page.image_url, workspaceToken)}
          alt={t.workspace.pageLabel(page.page)}
          draggable={false}
          className="block w-full h-full object-contain pointer-events-none select-none rounded-sm"
        />

        {/* Overlay Layer */}
        {fields.map((field) => {
          const slotKey = String(field.slot ?? 1) as '1' | '2';
          return (
            <FieldOverlay
              key={field.id}
              field={field}
              pageWidthPx={size.width}
              pageHeightPx={size.height}
              pageHeightPt={page.height_pt}
              workspaceToken={workspaceToken}
              slotInfo={field.type === 'signature' ? slots[slotKey] : undefined}
              selected={selectedFieldId === field.id}
              pulsing={pulsingFieldId === field.id}
              onSelect={() => onSelectField(field.id)}
              onUpdate={(patch) => onUpdateField(field.id, patch)}
              onDelete={() => onDeleteField(field.id)}
              onDuplicate={() => onDuplicateField(field.id)}
              onInteractionChange={onInteractionChange}
            />
          );
        })}
      </div>
    </div>
  );
};
