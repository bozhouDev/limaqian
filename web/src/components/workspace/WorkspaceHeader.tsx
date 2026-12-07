import React, { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ChevronDown,
  Clock,
  Download,
  FileText,
  Loader2,
  Smartphone,
  Trash2,
} from 'lucide-react';
import { t } from '../../i18n/zh-CN';
import { formatRemainingTtl } from '../../lib/dates';
import type { ExportFormat } from '../../types/api';
import { BrandMark } from '../BrandMark';

interface WorkspaceHeaderProps {
  fileName: string;
  expiresAt: string;
  exportableFormats: ExportFormat[];
  exporting: ExportFormat | null;
  onGoMobile: () => void;
  onExport: (format: ExportFormat) => void;
  onRequestDestroy: () => void;
}

export const WorkspaceHeader: React.FC<WorkspaceHeaderProps> = ({
  fileName,
  expiresAt,
  exportableFormats,
  exporting,
  onGoMobile,
  onExport,
  onRequestDestroy,
}) => {
  const [ttlText, setTtlText] = useState(() => formatRemainingTtl(expiresAt).text);
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setTtlText(formatRemainingTtl(expiresAt).text);
    const id = window.setInterval(() => {
      setTtlText(formatRemainingTtl(expiresAt).text);
    }, 30000);
    return () => window.clearInterval(id);
  }, [expiresAt]);

  useEffect(() => {
    if (!exportMenuOpen) return;
    const onOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setExportMenuOpen(false);
      }
    };
    window.addEventListener('mousedown', onOutside);
    return () => window.removeEventListener('mousedown', onOutside);
  }, [exportMenuOpen]);

  const supportsDocx = exportableFormats.includes('docx');

  return (
    <header className="sticky top-0 z-40 h-14 bg-white/95 backdrop-blur-md border-b border-paper-300 px-3 sm:px-5 flex items-center justify-between gap-3">
      {/* Left: Brand + Filename + TTL */}
      <div className="flex items-center gap-3 min-w-0 flex-1">
        <Link to="/" className="shrink-0 hover:opacity-85 transition-opacity">
          <BrandMark size="sm" />
        </Link>

        <span className="h-4 w-px bg-paper-300 shrink-0 hidden sm:inline-block" />

        <div className="flex items-center gap-2.5 min-w-0">
          <FileText className="w-4 h-4 text-ink-400 shrink-0 hidden md:block" />
          <h1
            title={fileName}
            data-testid="workspace-filename"
            className="text-sm font-medium text-ink-900 truncate max-w-[140px] sm:max-w-[260px] lg:max-w-[360px]"
          >
            {fileName}
          </h1>
          <span
            data-testid="workspace-ttl"
            className="hidden lg:inline-flex items-center gap-1 text-[11px] font-mono text-ink-500 bg-paper-100 border border-paper-200 px-2 py-0.5 rounded-full shrink-0"
          >
            <Clock className="w-3 h-3 text-ink-400" />
            <span>{ttlText}</span>
          </span>
        </div>
      </div>

      {/* Right: Destroy + Go Mobile + Export */}
      <div className="flex items-center gap-2 shrink-0">
        <button
          type="button"
          onClick={onRequestDestroy}
          data-testid="destroy-session-btn"
          title={t.workspace.destroyBtn}
          className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-lg text-xs font-medium text-rose-700 hover:bg-rose-50 border border-transparent hover:border-rose-200 transition-colors"
        >
          <Trash2 className="w-3.5 h-3.5" />
          <span className="hidden xl:inline">{t.workspace.destroyBtn}</span>
          <span className="xl:hidden hidden sm:inline">销毁文件</span>
        </button>

        <button
          type="button"
          onClick={onGoMobile}
          data-testid="go-mobile-btn"
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs sm:text-sm font-medium text-accent bg-accent-soft hover:bg-indigo-100/80 border border-accent-border transition-colors"
        >
          <Smartphone className="w-4 h-4" />
          <span>{t.workspace.goMobileBtn}</span>
        </button>

        {/* Export action */}
        <div className="relative" ref={menuRef}>
          {supportsDocx ? (
            <>
              <button
                type="button"
                disabled={exporting !== null}
                onClick={() => setExportMenuOpen((v) => !v)}
                data-testid="export-menu-btn"
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs sm:text-sm font-medium text-white bg-accent hover:bg-accent-hover transition-colors shadow-sm disabled:opacity-60"
              >
                {exporting ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Download className="w-4 h-4" />
                )}
                <span>{exporting ? t.workspace.exporting : t.workspace.exportBtn}</span>
                <ChevronDown className="w-3.5 h-3.5 opacity-80" />
              </button>

              {exportMenuOpen && (
                <div
                  className="absolute right-0 mt-2 w-64 rounded-xl bg-white border border-paper-300 shadow-float p-1.5 z-50 animate-fade-up"
                  role="menu"
                >
                  <button
                    type="button"
                    role="menuitem"
                    data-testid="export-pdf-option"
                    onClick={() => {
                      setExportMenuOpen(false);
                      onExport('pdf');
                    }}
                    className="w-full text-left px-3 py-2.5 rounded-lg hover:bg-paper-100 transition-colors"
                  >
                    <div className="text-sm font-medium text-ink-900">
                      {t.workspace.exportPdf}
                    </div>
                    <div className="text-[11px] text-ink-500 mt-0.5">
                      {t.workspace.exportPdfHint}
                    </div>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    data-testid="export-docx-option"
                    onClick={() => {
                      setExportMenuOpen(false);
                      onExport('docx');
                    }}
                    className="w-full text-left px-3 py-2.5 rounded-lg hover:bg-paper-100 transition-colors"
                  >
                    <div className="text-sm font-medium text-ink-900">
                      {t.workspace.exportDocx}
                    </div>
                    <div className="text-[11px] text-ink-500 mt-0.5">
                      {t.workspace.exportDocxHint}
                    </div>
                  </button>
                </div>
              )}
            </>
          ) : (
            <button
              type="button"
              disabled={exporting !== null}
              onClick={() => onExport('pdf')}
              data-testid="export-pdf-direct-btn"
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs sm:text-sm font-medium text-white bg-accent hover:bg-accent-hover transition-colors shadow-sm disabled:opacity-60"
            >
              {exporting ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Download className="w-4 h-4" />
              )}
              <span>{exporting ? t.workspace.exporting : t.workspace.exportPdf}</span>
            </button>
          )}
        </div>
      </div>
    </header>
  );
};
