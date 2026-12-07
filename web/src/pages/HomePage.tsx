import React, { useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  AlertCircle,
  CheckCircle2,
  FileText,
  Loader2,
  Shield,
  UploadCloud,
} from 'lucide-react';
import { BrandMark } from '../components/BrandMark';
import { t } from '../i18n/zh-CN';
import { ApiError, createSession } from '../lib/api';

const ALLOWED_EXTENSIONS = ['.pdf', '.docx', '.doc'];
const MAX_FILE_BYTES = 25 * 1024 * 1024;

function validateFile(file: File): string | null {
  const lower = file.name.toLowerCase();
  const hasValidExt = ALLOWED_EXTENSIONS.some((ext) => lower.endsWith(ext));
  if (!hasValidExt) {
    return t.home.errors.unsupportedExt;
  }
  if (file.size > MAX_FILE_BYTES) {
    return t.home.errors.fileTooLarge;
  }
  return null;
}

export const HomePage: React.FC = () => {
  const navigate = useNavigate();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadingName, setUploadingName] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleFile = async (file: File) => {
    setErrorMsg(null);
    const localErr = validateFile(file);
    if (localErr) {
      setErrorMsg(localErr);
      return;
    }

    setUploading(true);
    setUploadingName(file.name);
    try {
      const res = await createSession(file);
      navigate(`/w/${res.workspace_token}`);
    } catch (err) {
      if (err instanceof ApiError) {
        setErrorMsg(err.message);
      } else {
        setErrorMsg(t.home.errors.uploadFailed);
      }
      setUploading(false);
      setUploadingName('');
    }
  };

  const triggerPicker = () => {
    if (uploading) return;
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
      fileInputRef.current.click();
    }
  };

  const onInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      void handleFile(file);
    }
  };

  const onDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    if (!uploading) setDragActive(true);
  };

  const onDragLeave = (e: React.DragEvent<HTMLDivElement>) => {
    if (!e.currentTarget.contains(e.relatedTarget as Node)) {
      setDragActive(false);
    }
  };

  const onDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragActive(false);
    if (uploading) return;
    const file = e.dataTransfer.files?.[0];
    if (file) {
      void handleFile(file);
    }
  };

  return (
    <div className="min-h-[100dvh] w-full paper-grid-bg flex flex-col">
      {/* Minimal editorial header */}
      <header className="w-full max-w-5xl mx-auto px-5 sm:px-8 pt-6 pb-2 flex items-center justify-between">
        <BrandMark size="md" showTagline />
        <div className="hidden sm:inline-flex items-center gap-1.5 text-xs text-ink-500 bg-white/80 border border-paper-300 px-3 py-1.5 rounded-full shadow-sm">
          <Shield className="w-3.5 h-3.5 text-accent" />
          <span>{t.home.eyebrow}</span>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 w-full max-w-4xl mx-auto px-5 sm:px-8 py-8 sm:py-12 flex flex-col justify-center">
        <div className="text-center max-w-2xl mx-auto animate-fade-up">
          <p className="sm:hidden inline-flex items-center gap-1.5 text-[11px] font-medium text-accent bg-accent-soft border border-accent-border px-2.5 py-1 rounded-full mb-4">
            <Shield className="w-3 h-3" />
            <span>{t.home.eyebrow}</span>
          </p>
          <h1 className="text-2xl sm:text-4xl font-semibold text-ink-900 font-serif tracking-tight leading-snug">
            {t.home.heroTitle}
          </h1>
          <p className="mt-3.5 text-sm sm:text-base text-ink-500 leading-relaxed">
            {t.home.heroDesc}
          </p>
        </div>

        {/* Upload Paper Card */}
        <section className="mt-8 sm:mt-10 animate-fade-up">
          <div
            onDragOver={onDragOver}
            onDragLeave={onDragLeave}
            onDrop={onDrop}
            onClick={() => !uploading && triggerPicker()}
            role="button"
            tabIndex={0}
            data-testid="upload-dropzone"
            onKeyDown={(e) => {
              if ((e.key === 'Enter' || e.key === ' ') && !uploading) {
                e.preventDefault();
                triggerPicker();
              }
            }}
            className={`relative rounded-2xl bg-white border-2 transition-all duration-200 shadow-sheet px-6 py-10 sm:px-10 sm:py-14 text-center ${
              uploading
                ? 'border-accent/40 cursor-wait'
                : dragActive
                  ? 'border-accent bg-accent-soft/40 scale-[1.005] cursor-copy'
                  : 'border-dashed border-paper-300 hover:border-accent/60 hover:bg-paper-50/40 cursor-pointer'
            }`}
          >
            <input
              ref={fileInputRef}
              type="file"
              accept=".pdf,.docx,.doc,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/msword"
              onChange={onInputChange}
              data-testid="file-upload-input"
              className="hidden"
            />

            {uploading ? (
              <div className="py-3 flex flex-col items-center" data-testid="upload-loading">
                <div className="w-12 h-12 rounded-2xl bg-accent-soft border border-accent-border flex items-center justify-center text-accent mb-4">
                  <Loader2 className="w-6 h-6 animate-spin" />
                </div>
                <p className="text-base font-semibold text-ink-900">
                  {t.home.uploadingTitle}
                </p>
                {uploadingName && (
                  <p className="mt-1.5 inline-flex items-center gap-1.5 text-xs text-ink-700 bg-paper-100 border border-paper-200 px-3 py-1 rounded-full max-w-full truncate">
                    <FileText className="w-3.5 h-3.5 text-ink-400 shrink-0" />
                    <span className="truncate">{uploadingName}</span>
                  </p>
                )}
                <p className="mt-3 text-xs text-ink-500 max-w-md leading-relaxed">
                  {t.home.uploadingHint}
                </p>
              </div>
            ) : (
              <div className="flex flex-col items-center">
                <div
                  className={`w-14 h-14 rounded-2xl border flex items-center justify-center transition-colors mb-4 ${
                    dragActive
                      ? 'bg-accent text-white border-accent'
                      : 'bg-paper-50 text-accent border-paper-200'
                  }`}
                >
                  <UploadCloud className="w-7 h-7 stroke-[1.7]" />
                </div>

                <h2 className="text-base sm:text-lg font-semibold text-ink-900">
                  {t.home.dropzoneTitle}
                </h2>
                <p className="mt-2 text-xs sm:text-sm text-ink-500">
                  {t.home.dropzoneHint}
                </p>

                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    triggerPicker();
                  }}
                  className="mt-6 inline-flex items-center justify-center gap-2 px-6 py-2.5 rounded-xl bg-accent hover:bg-accent-hover text-white text-sm font-medium shadow-sm transition-colors"
                >
                  <span>{t.home.selectFileBtn}</span>
                </button>
              </div>
            )}
          </div>

          {/* Readable in-viewport error banner */}
          {errorMsg && (
            <div
              role="alert"
              data-testid="upload-error-banner"
              className="mt-4 rounded-xl bg-rose-50 border border-rose-200 px-4 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 animate-fade-up"
            >
              <div className="flex items-start gap-2.5 text-rose-900">
                <AlertCircle className="w-4.5 h-4.5 text-rose-600 shrink-0 mt-0.5" />
                <p className="text-sm leading-snug break-anywhere">{errorMsg}</p>
              </div>
              <button
                type="button"
                onClick={triggerPicker}
                className="shrink-0 inline-flex items-center justify-center px-3.5 py-1.5 rounded-lg bg-white hover:bg-rose-100/70 text-rose-800 border border-rose-300 text-xs font-medium transition-colors"
              >
                {t.home.reuploadBtn}
              </button>
            </div>
          )}
        </section>

        {/* 3-Step Editorial Strip */}
        <section className="mt-10 sm:mt-12 grid grid-cols-1 sm:grid-cols-3 gap-4">
          {t.home.steps.map((step) => (
            <div
              key={step.num}
              className="rounded-xl bg-white/85 border border-paper-300/90 p-4 sm:p-5 shadow-card"
            >
              <div className="flex items-baseline gap-2">
                <span className="font-mono text-xs font-semibold text-accent">
                  {step.num}
                </span>
                <h3 className="text-sm font-semibold text-ink-900">{step.title}</h3>
              </div>
              <p className="mt-2 text-xs text-ink-500 leading-relaxed">{step.desc}</p>
            </div>
          ))}
        </section>
      </main>

      {/* Footer trust strip */}
      <footer className="w-full max-w-5xl mx-auto px-5 sm:px-8 py-6 border-t border-paper-300/70">
        <div className="flex flex-wrap items-center justify-center gap-x-6 gap-y-2 text-xs text-ink-500">
          {t.home.trustBadges.map((badge) => (
            <span key={badge} className="inline-flex items-center gap-1.5">
              <CheckCircle2 className="w-3.5 h-3.5 text-accent/80" />
              <span>{badge}</span>
            </span>
          ))}
        </div>
      </footer>
    </div>
  );
};
