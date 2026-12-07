import React from 'react';
import {
  Calendar,
  Check,
  CheckSquare,
  Loader2,
  MousePointer2,
  PenTool,
  Type,
  ZoomIn,
} from 'lucide-react';
import { t } from '../../i18n/zh-CN';
import type { FieldType } from '../../types/api';

export type ActiveTool = 'select' | FieldType;
export type ZoomMode = 'fit' | '100' | '125' | '150';

interface CanvasToolbarProps {
  activeTool: ActiveTool;
  zoom: ZoomMode;
  saveState: 'idle' | 'saving' | 'saved' | 'error';
  onSelectTool: (tool: ActiveTool) => void;
  onChangeZoom: (zoom: ZoomMode) => void;
}

const TOOL_ITEMS: {
  id: ActiveTool;
  label: string;
  icon: React.FC<{ className?: string }>;
  draggable: boolean;
}[] = [
  { id: 'select', label: t.workspace.tools.select, icon: MousePointer2, draggable: false },
  { id: 'signature', label: t.workspace.tools.signature, icon: PenTool, draggable: true },
  { id: 'date', label: t.workspace.tools.date, icon: Calendar, draggable: true },
  { id: 'text', label: t.workspace.tools.text, icon: Type, draggable: true },
  { id: 'checkbox', label: t.workspace.tools.checkbox, icon: CheckSquare, draggable: true },
];

export const CanvasToolbar: React.FC<CanvasToolbarProps> = ({
  activeTool,
  zoom,
  saveState,
  onSelectTool,
  onChangeZoom,
}) => {
  return (
    <div className="sticky top-0 z-30 bg-paper-100/95 backdrop-blur-md border-b border-paper-300 px-3 sm:px-4 py-2">
      <div className="flex flex-wrap items-center justify-between gap-2 max-w-5xl mx-auto">
        {/* Tools */}
        <div
          className="flex items-center gap-1 bg-white border border-paper-300 rounded-xl p-1 shadow-sm overflow-x-auto max-w-full"
          role="toolbar"
          aria-label="图层控件工具栏"
        >
          {TOOL_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive = activeTool === item.id;
            return (
              <button
                key={item.id}
                type="button"
                draggable={item.draggable}
                data-testid={`tool-${item.id}`}
                onDragStart={(e) => {
                  if (!item.draggable) return;
                  e.dataTransfer.setData('application/x-quicksign-tool', item.id);
                  e.dataTransfer.setData('text/plain', item.id);
                  e.dataTransfer.effectAllowed = 'copy';
                }}
                onClick={() => onSelectTool(item.id)}
                className={`inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap transition-all ${
                  isActive
                    ? 'bg-accent text-white shadow-sm'
                    : 'text-ink-700 hover:bg-paper-100 hover:text-ink-900'
                } ${item.draggable ? 'cursor-grab active:cursor-grabbing' : ''}`}
              >
                <Icon className="w-3.5 h-3.5 shrink-0" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>

        {/* Right side: Save status + Zoom */}
        <div className="flex items-center gap-2.5 ml-auto">
          <div className="hidden sm:flex items-center gap-1 text-[11px] text-ink-500">
            {saveState === 'saving' && (
              <>
                <Loader2 className="w-3 h-3 animate-spin text-accent" />
                <span>{t.workspace.saving}</span>
              </>
            )}
            {saveState === 'saved' && (
              <>
                <Check className="w-3 h-3 text-emerald-600" />
                <span>{t.workspace.saved}</span>
              </>
            )}
            {saveState === 'error' && (
              <span className="text-rose-600">{t.workspace.saveError}</span>
            )}
          </div>

          <div className="inline-flex items-center gap-1 bg-white border border-paper-300 rounded-lg px-2 py-1 shadow-sm">
            <ZoomIn className="w-3.5 h-3.5 text-ink-400" />
            <select
              aria-label="画布缩放比例"
              value={zoom}
              onChange={(e) => onChangeZoom(e.target.value as ZoomMode)}
              className="text-xs font-medium text-ink-700 bg-transparent focus:outline-none cursor-pointer pr-1"
            >
              <option value="fit">{t.workspace.zoomFit}</option>
              <option value="100">100%</option>
              <option value="125">125%</option>
              <option value="150">150%</option>
            </select>
          </div>
        </div>
      </div>

      {/* Placement mode hint */}
      {activeTool !== 'select' && (
        <div className="mt-2 max-w-5xl mx-auto">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-lg bg-accent-soft border border-accent-border text-accent text-xs font-medium">
            <span className="w-1.5 h-1.5 rounded-full bg-accent animate-pulse" />
            <span>
              {t.workspace.toolHint(t.workspace.tools[activeTool])}
            </span>
          </div>
        </div>
      )}
    </div>
  );
};
