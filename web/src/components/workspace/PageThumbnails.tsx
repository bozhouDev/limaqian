import React from 'react';
import { PanelLeftClose, PanelLeftOpen } from 'lucide-react';
import { t } from '../../i18n/zh-CN';
import { buildAssetUrl } from '../../lib/api';
import type { FieldItem, FieldType, PageInfo } from '../../types/api';

interface PageThumbnailsProps {
  pages: PageInfo[];
  workspaceToken: string;
  fields: FieldItem[];
  activePage: number;
  collapsed: boolean;
  onToggleCollapse: () => void;
  onSelectPage: (pageNumber: number) => void;
}

const BADGE_STYLE: Record<FieldType, { label: string; className: string }> = {
  signature: {
    label: t.workspace.fieldLabels.signature,
    className: 'bg-accent-soft text-accent border-accent-border',
  },
  date: {
    label: t.workspace.fieldLabels.date,
    className: 'bg-amber-50 text-amber-800 border-amber-200',
  },
  text: {
    label: t.workspace.fieldLabels.text,
    className: 'bg-stone-100 text-stone-700 border-stone-300',
  },
  checkbox: {
    label: t.workspace.fieldLabels.checkbox,
    className: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  },
};

export const PageThumbnails: React.FC<PageThumbnailsProps> = ({
  pages,
  workspaceToken,
  fields,
  activePage,
  collapsed,
  onToggleCollapse,
  onSelectPage,
}) => {
  if (collapsed) {
    return (
      <aside className="hidden md:flex flex-col items-center w-11 shrink-0 border-r border-paper-300 bg-paper-50 py-3">
        <button
          type="button"
          onClick={onToggleCollapse}
          title={t.workspace.expandSidebar}
          className="p-2 rounded-lg text-ink-500 hover:text-ink-900 hover:bg-paper-200/70 transition-colors"
        >
          <PanelLeftOpen className="w-4 h-4" />
        </button>
        <div className="mt-4 flex flex-col gap-1.5 items-center">
          {pages.map((p) => {
            const hasFields = fields.some((f) => f.page === p.page);
            const isActive = activePage === p.page;
            return (
              <button
                key={p.page}
                type="button"
                onClick={() => onSelectPage(p.page)}
                title={t.workspace.pageLabel(p.page)}
                className={`relative w-7 h-7 rounded-md text-[11px] font-mono transition-colors ${
                  isActive
                    ? 'bg-accent text-white font-semibold'
                    : 'text-ink-500 hover:bg-paper-200'
                }`}
              >
                {p.page}
                {hasFields && (
                  <span
                    className={`absolute -top-0.5 -right-0.5 w-2 h-2 rounded-full ${
                      isActive ? 'bg-amber-300' : 'bg-accent'
                    }`}
                  />
                )}
              </button>
            );
          })}
        </div>
      </aside>
    );
  }

  return (
    <aside className="hidden md:flex flex-col w-48 lg:w-52 shrink-0 border-r border-paper-300 bg-paper-50/90 h-full overflow-hidden">
      <div className="h-10 px-3 border-b border-paper-200 flex items-center justify-between shrink-0">
        <span className="text-xs font-medium text-ink-500">
          {t.workspace.sidebarTitle} · {t.workspace.pageCountLabel(pages.length)}
        </span>
        <button
          type="button"
          onClick={onToggleCollapse}
          title={t.workspace.collapseSidebar}
          className="p-1 rounded-md text-ink-400 hover:text-ink-800 hover:bg-paper-200/70 transition-colors"
        >
          <PanelLeftClose className="w-3.5 h-3.5" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-3 space-y-3">
        {pages.map((p) => {
          const pageFields = fields.filter((f) => f.page === p.page);
          const uniqueTypes = Array.from(new Set(pageFields.map((f) => f.type)));
          const isActive = activePage === p.page;

          return (
            <button
              key={p.page}
              type="button"
              onClick={() => onSelectPage(p.page)}
              className={`group w-full text-left rounded-xl p-2 transition-all border ${
                isActive
                  ? 'bg-white border-accent shadow-card ring-2 ring-accent/15'
                  : 'bg-white/60 border-paper-200 hover:border-paper-300 hover:bg-white'
              }`}
            >
              <div className="relative rounded-md overflow-hidden border border-paper-200 bg-white">
                <img
                  src={buildAssetUrl(p.image_url, workspaceToken)}
                  alt={t.workspace.pageLabel(p.page)}
                  loading="lazy"
                  className="block w-full h-auto"
                />
              </div>

              <div className="mt-2 flex items-center justify-between gap-1">
                <span
                  className={`text-[11px] font-mono ${
                    isActive ? 'text-accent font-semibold' : 'text-ink-500'
                  }`}
                >
                  {t.workspace.pageLabel(p.page)}
                </span>
                {pageFields.length > 0 && (
                  <span className="text-[10px] font-mono text-ink-400">
                    {pageFields.length}
                  </span>
                )}
              </div>

              {uniqueTypes.length > 0 && (
                <div className="mt-1.5 flex flex-wrap gap-1">
                  {uniqueTypes.map((type) => (
                    <span
                      key={type}
                      className={`text-[10px] px-1.5 py-0.5 rounded border leading-none font-medium ${BADGE_STYLE[type].className}`}
                    >
                      {BADGE_STYLE[type].label}
                    </span>
                  ))}
                </div>
              )}
            </button>
          );
        })}
      </div>
    </aside>
  );
};
