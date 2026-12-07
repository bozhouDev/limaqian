import React from 'react';
import { CalendarCheck, CopyPlus, Minus, Plus, Trash2 } from 'lucide-react';
import { t } from '../../i18n/zh-CN';
import {
  DATE_PRESETS,
  detectDatePreset,
  formatDateByPreset,
  parseLooseDate,
} from '../../lib/dates';
import type { FieldItem, SlotNumber, TextColor } from '../../types/api';

interface FieldInspectorProps {
  field: FieldItem;
  onUpdate: (patch: Partial<FieldItem>) => void;
  onDelete: () => void;
  onDuplicate: () => void;
}

export const FieldInspector: React.FC<FieldInspectorProps> = ({
  field,
  onUpdate,
  onDelete,
  onDuplicate,
}) => {
  const stopProp = (e: React.SyntheticEvent) => {
    e.stopPropagation();
  };

  const fontSize = field.font_size ?? 12;
  const color: TextColor = field.color ?? '#000000';

  const adjustFontSize = (delta: number) => {
    const next = Math.min(24, Math.max(10, fontSize + delta));
    onUpdate({ font_size: next });
  };

  return (
    <div
      onMouseDown={stopProp}
      onPointerDown={stopProp}
      onClick={stopProp}
      data-testid="field-inspector"
      className="flex flex-wrap items-center gap-1.5 bg-white border border-paper-300 rounded-xl shadow-float px-2 py-1.5 text-xs text-ink-800 whitespace-nowrap"
    >
      {/* Signature slot toggle */}
      {field.type === 'signature' && (
        <div className="inline-flex items-center bg-paper-100 rounded-lg p-0.5 border border-paper-200">
          {([1, 2] as SlotNumber[]).map((slot) => {
            const active = (field.slot ?? 1) === slot;
            return (
              <button
                key={slot}
                type="button"
                data-testid={`slot-toggle-${slot}`}
                onClick={() => onUpdate({ slot })}
                className={`px-2 py-1 rounded-md text-[11px] font-medium transition-colors ${
                  active
                    ? 'bg-accent text-white shadow-sm'
                    : 'text-ink-600 hover:text-ink-900'
                }`}
              >
                {slot === 1 ? t.workspace.inspector.slot1 : t.workspace.inspector.slot2}
              </button>
            );
          })}
        </div>
      )}

      {/* Date quick controls */}
      {field.type === 'date' && (
        <>
          <button
            type="button"
            data-testid="date-fill-today"
            onClick={() => {
              const presetId = field.date_format || detectDatePreset(field.value);
              onUpdate({
                value: formatDateByPreset(new Date(), presetId),
                date_format: presetId,
              });
            }}
            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-accent-soft text-accent hover:bg-indigo-100 font-medium transition-colors"
          >
            <CalendarCheck className="w-3.5 h-3.5" />
            <span>{t.workspace.inspector.fillToday}</span>
          </button>

          <select
            aria-label={t.workspace.inspector.dateFormat}
            data-testid="date-format-select"
            value={field.date_format || detectDatePreset(field.value)}
            onChange={(e) => {
              const presetId = e.target.value;
              const baseDate = parseLooseDate(field.value);
              onUpdate({
                date_format: presetId,
                value: formatDateByPreset(baseDate, presetId),
              });
            }}
            className="h-7 rounded-lg border border-paper-300 bg-paper-50 px-2 text-[11px] font-medium text-ink-800 focus:outline-none focus:border-accent"
          >
            {DATE_PRESETS.map((preset) => (
              <option key={preset.id} value={preset.id}>
                {preset.format(parseLooseDate(field.value))}
              </option>
            ))}
          </select>
        </>
      )}

      {/* Font size for date & text */}
      {(field.type === 'date' || field.type === 'text') && (
        <div className="inline-flex items-center gap-0.5 bg-paper-100 border border-paper-200 rounded-lg px-1 py-0.5">
          <button
            type="button"
            onClick={() => adjustFontSize(-1)}
            disabled={fontSize <= 10}
            aria-label="减小字号"
            className="p-0.5 rounded hover:bg-white text-ink-600 disabled:opacity-35"
          >
            <Minus className="w-3 h-3" />
          </button>
          <span className="font-mono text-[11px] px-1 min-w-[34px] text-center">
            {fontSize}pt
          </span>
          <button
            type="button"
            onClick={() => adjustFontSize(1)}
            disabled={fontSize >= 24}
            aria-label="增大字号"
            className="p-0.5 rounded hover:bg-white text-ink-600 disabled:opacity-35"
          >
            <Plus className="w-3 h-3" />
          </button>
        </div>
      )}

      {/* Color for date, text, checkbox */}
      {(field.type === 'date' || field.type === 'text' || field.type === 'checkbox') && (
        <div className="inline-flex items-center gap-1 px-1">
          {(['#000000', '#222222'] as TextColor[]).map((c) => (
            <button
              key={c}
              type="button"
              onClick={() => onUpdate({ color: c })}
              title={
                c === '#000000'
                  ? t.workspace.inspector.colorBlack
                  : t.workspace.inspector.colorDarkGray
              }
              className={`w-5 h-5 rounded-full flex items-center justify-center border transition-transform ${
                color === c
                  ? 'border-accent ring-2 ring-accent/25 scale-105'
                  : 'border-paper-300 hover:scale-105'
              }`}
            >
              <span
                className="w-3.5 h-3.5 rounded-full block"
                style={{ backgroundColor: c }}
              />
            </button>
          ))}
        </div>
      )}

      <span className="w-px h-4 bg-paper-200 mx-0.5" />

      <button
        type="button"
        onClick={onDuplicate}
        title={t.workspace.inspector.duplicateField}
        className="p-1.5 rounded-lg text-ink-500 hover:text-ink-900 hover:bg-paper-100 transition-colors"
      >
        <CopyPlus className="w-3.5 h-3.5" />
      </button>

      <button
        type="button"
        onClick={onDelete}
        data-testid="inspector-delete-btn"
        title={t.workspace.inspector.deleteField}
        className="p-1.5 rounded-lg text-rose-600 hover:text-rose-700 hover:bg-rose-50 transition-colors"
      >
        <Trash2 className="w-3.5 h-3.5" />
      </button>
    </div>
  );
};
