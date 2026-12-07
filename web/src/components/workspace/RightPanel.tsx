import React from 'react';
import { Calendar, CheckSquare, Layers, PenTool, Trash2, Type } from 'lucide-react';
import { t } from '../../i18n/zh-CN';
import type { SavedLocalSignature } from '../../lib/localSignatureStore';
import type { FieldItem, SigningStatus, SlotNumber, SlotsMap } from '../../types/api';
import { QrCodeCard } from '../QrCodeCard';

interface RightPanelProps {
  mobileSignUrl: string;
  fields: FieldItem[];
  slots: SlotsMap;
  signingStatus: SigningStatus;
  selectedFieldId: string | null;
  highlightQr: boolean;
  onFocusField: (field: FieldItem) => void;
  onDeleteField: (id: string) => void;
  onBeforeCopyOrOpenMobile: () => Promise<void>;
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

const FIELD_ICON = {
  signature: PenTool,
  date: Calendar,
  text: Type,
  checkbox: CheckSquare,
};

export const RightPanel: React.FC<RightPanelProps> = ({
  mobileSignUrl,
  fields,
  slots,
  signingStatus,
  selectedFieldId,
  highlightQr,
  onFocusField,
  onDeleteField,
  onBeforeCopyOrOpenMobile,
  onOpenArtSignature,
  savedSignatures,
  storageAvailable,
  applyingSavedId,
  savingSlot,
  savedSlotStamps,
  onApplySavedSignature,
  onDeleteSavedSignature,
  onClearSavedSignatures,
  onSaveSlotToBrowser,
}) => {
  const signatureFields = fields.filter((f) => f.type === 'signature');
  const requiredSlots = Array.from(
    new Set<SlotNumber>(signatureFields.map((f) => (f.slot === 2 ? 2 : 1)))
  ).sort((a, b) => a - b);

  // Group fields by page ascending
  const groupedByPage = Array.from(
    fields.reduce((acc, field) => {
      const list = acc.get(field.page) ?? [];
      list.push(field);
      acc.set(field.page, list);
      return acc;
    }, new Map<number, FieldItem[]>())
  ).sort(([a], [b]) => a - b);

  const describeField = (field: FieldItem): { title: string; subtitle: string } => {
    if (field.type === 'signature') {
      const slot = field.slot === 2 ? 2 : 1;
      const signed = slots[String(slot) as '1' | '2']?.signed;
      return {
        title:
          slot === 1
            ? t.workspace.fieldLabels.signatureSlot1
            : t.workspace.fieldLabels.signatureSlot2,
        subtitle: signed
          ? t.workspace.mobileCard.slotStatusSigned
          : t.workspace.mobileCard.slotStatusWaiting,
      };
    }
    if (field.type === 'date') {
      const val = (field.value ?? '').trim();
      return {
        title: t.workspace.fieldLabels.date,
        subtitle: val || t.workspace.fieldList.blankValue,
      };
    }
    if (field.type === 'text') {
      const val = (field.value ?? '').trim();
      return {
        title: field.label || t.workspace.fieldLabels.text,
        subtitle: val || t.workspace.fieldList.blankValue,
      };
    }
    return {
      title: t.workspace.fieldLabels.checkbox,
      subtitle: '✓',
    };
  };

  return (
    <aside className="hidden lg:flex flex-col w-80 xl:w-[340px] shrink-0 border-l border-paper-300 bg-paper-50/90 h-full overflow-hidden">
      <div className="flex-1 overflow-y-auto p-4 space-y-5">
        {/* Mobile QR Connection Card */}
        <QrCodeCard
          mobileSignUrl={mobileSignUrl}
          hasSignatureFields={signatureFields.length > 0}
          requiredSlots={requiredSlots}
          slots={slots}
          signingStatus={signingStatus}
          highlighted={highlightQr}
          onBeforeCopyOrOpen={onBeforeCopyOrOpenMobile}
          onOpenArtSignature={onOpenArtSignature}
          savedSignatures={savedSignatures}
          storageAvailable={storageAvailable}
          applyingSavedId={applyingSavedId}
          savingSlot={savingSlot}
          savedSlotStamps={savedSlotStamps}
          onApplySavedSignature={onApplySavedSignature}
          onDeleteSavedSignature={onDeleteSavedSignature}
          onClearSavedSignatures={onClearSavedSignatures}
          onSaveSlotToBrowser={onSaveSlotToBrowser}
        />

        {/* Placed Fields List */}
        <section className="rounded-2xl bg-white border border-paper-300 shadow-card p-4">
          <div className="flex items-center justify-between gap-2 mb-3">
            <div className="flex items-center gap-2">
              <Layers className="w-4 h-4 text-ink-500" />
              <h3 className="text-sm font-semibold text-ink-900">
                {t.workspace.fieldList.title}
              </h3>
            </div>
            <span className="text-[11px] font-mono text-ink-400">
              {t.workspace.fieldList.count(fields.length)}
            </span>
          </div>

          {fields.length === 0 ? (
            <p className="text-xs text-ink-500 leading-relaxed bg-paper-50 border border-paper-200 rounded-xl p-3">
              {t.workspace.fieldList.empty}
            </p>
          ) : (
            <div className="space-y-3.5" data-testid="placed-fields-list">
              {groupedByPage.map(([pageNum, pageFields]) => (
                <div key={pageNum}>
                  <div className="text-[11px] font-mono font-medium text-ink-400 uppercase tracking-wider mb-1.5 px-1">
                    {t.workspace.pageLabel(pageNum)}
                  </div>
                  <div className="space-y-1.5">
                    {pageFields.map((field) => {
                      const Icon = FIELD_ICON[field.type];
                      const { title, subtitle } = describeField(field);
                      const isSelected = selectedFieldId === field.id;
                      return (
                        <div
                          key={field.id}
                          onClick={() => onFocusField(field)}
                          role="button"
                          tabIndex={0}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              onFocusField(field);
                            }
                          }}
                          className={`group flex items-center gap-2.5 px-2.5 py-2 rounded-xl border cursor-pointer transition-all ${
                            isSelected
                              ? 'bg-accent-soft/75 border-accent-border'
                              : 'bg-paper-50/70 border-paper-200 hover:bg-paper-100 hover:border-paper-300'
                          }`}
                        >
                          <div
                            className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${
                              isSelected
                                ? 'bg-accent text-white'
                                : 'bg-white border border-paper-200 text-ink-600'
                            }`}
                          >
                            <Icon className="w-3.5 h-3.5" />
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="text-xs font-medium text-ink-900 truncate">
                              {title}
                            </div>
                            <div className="text-[11px] text-ink-500 truncate mt-0.5">
                              {subtitle}
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onDeleteField(field.id);
                            }}
                            title={t.workspace.inspector.deleteField}
                            className="p-1.5 rounded-lg text-ink-400 hover:text-rose-600 hover:bg-rose-50 opacity-70 group-hover:opacity-100 transition-all shrink-0"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </aside>
  );
};
