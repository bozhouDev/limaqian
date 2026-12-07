import React from 'react';
import { Link } from 'react-router-dom';
import { ShieldCheck, Upload } from 'lucide-react';
import { t } from '../i18n/zh-CN';
import { BrandMark } from './BrandMark';

interface ExpiredViewProps {
  showUploadButton?: boolean;
  customMessage?: string;
}

export const ExpiredView: React.FC<ExpiredViewProps> = ({
  showUploadButton = true,
  customMessage,
}) => {
  return (
    <div className="min-h-[100dvh] w-full paper-grid-bg flex flex-col items-center justify-center px-4 py-10">
      <div className="w-full max-w-md bg-white rounded-2xl border border-paper-300 shadow-sheet p-7 sm:p-9 text-center animate-fade-up">
        <div className="flex justify-center mb-6">
          <BrandMark size="sm" />
        </div>

        <div className="mx-auto w-14 h-14 rounded-2xl bg-paper-100 border border-paper-200 flex items-center justify-center text-ink-700 mb-5">
          <ShieldCheck className="w-7 h-7 stroke-[1.7]" />
        </div>

        <h1 className="text-xl font-semibold text-ink-900 font-serif tracking-tight">
          {t.expired.title}
        </h1>

        <p className="mt-3 text-sm sm:text-[15px] text-ink-700 leading-relaxed break-anywhere">
          {customMessage || t.expired.message}
        </p>

        <p className="mt-4 text-xs text-ink-500 leading-relaxed bg-paper-50 border border-paper-200 rounded-xl px-4 py-3">
          {t.expired.subNote}
        </p>

        {showUploadButton && (
          <div className="mt-7">
            <Link
              to="/"
              className="inline-flex items-center justify-center gap-2 w-full sm:w-auto px-6 py-2.5 rounded-xl bg-accent hover:bg-accent-hover text-white text-sm font-medium transition-colors shadow-sm"
            >
              <Upload className="w-4 h-4" />
              <span>{t.expired.uploadNewBtn}</span>
            </Link>
          </div>
        )}
      </div>
    </div>
  );
};
