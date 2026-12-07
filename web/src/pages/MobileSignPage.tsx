import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useParams } from 'react-router-dom';
import { CheckCircle2, Loader2, PenLine, RefreshCw } from 'lucide-react';
import { BrandMark } from '../components/BrandMark';
import { ExpiredView } from '../components/ExpiredView';
import { PlacementPreview } from '../components/mobile/PlacementPreview';
import { SignaturePad, type SignatureOriginMeta } from '../components/mobile/SignaturePad';
import { ToastContainer, type ToastMessage, type ToastTone } from '../components/Toast';
import { t } from '../i18n/zh-CN';
import {
  ApiError,
  getMobileSignInfo,
  postMobileStatus,
  submitMobileSignature,
} from '../lib/api';
import {
  clearSavedSignatures,
  deleteSavedSignature,
  isLocalStorageAvailable,
  listSavedSignatures,
  saveLocalSignature,
  touchSavedSignature,
  type SavedLocalSignature,
} from '../lib/localSignatureStore';
import type { TrimmedSignature } from '../lib/signatureCanvas';
import type { MobileSignData, SlotNumber } from '../types/api';

type MobileStep = 'draw' | 'preview' | 'done';

export const MobileSignPage: React.FC = () => {
  const { signToken = '' } = useParams<{ signToken: string }>();

  const [data, setData] = useState<MobileSignData | null>(null);
  const [loading, setLoading] = useState(true);
  const [expired, setExpired] = useState(false);
  const [expiredMsg, setExpiredMsg] = useState<string | undefined>();
  const [error, setError] = useState<string | null>(null);

  const [step, setStep] = useState<MobileStep>('draw');
  const [activeSlot, setActiveSlot] = useState<SlotNumber>(1);
  const [resignOnlySlot, setResignOnlySlot] = useState(false);
  const [signedSlots, setSignedSlots] = useState<SlotNumber[]>([]);
  const [trimmedSig, setTrimmedSig] = useState<TrimmedSignature | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [showSlotPicker, setShowSlotPicker] = useState(false);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const [storageAvailable] = useState(() => isLocalStorageAvailable());
  const [savedSignatures, setSavedSignatures] = useState<SavedLocalSignature[]>(() =>
    listSavedSignatures()
  );
  const [saveToBrowser, setSaveToBrowser] = useState(false);
  const [pendingOrigin, setPendingOrigin] = useState<{
    source: 'handwrite' | 'art';
    label?: string;
    fromSaved: boolean;
  }>({ source: 'handwrite', fromSaved: false });

  const pushToast = useCallback((text: string, tone: ToastTone = 'info') => {
    const id = `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    setToasts((prev) => [...prev.slice(-2), { id, tone, text }]);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const loadInfo = useCallback(async () => {
    if (!signToken) {
      setExpired(true);
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    setExpired(false);

    try {
      const res = await getMobileSignInfo(signToken);
      setData(res);
      setSignedSlots(res.signed_slots ?? []);

      const reqSlots: SlotNumber[] =
        res.required_slots && res.required_slots.length > 0 ? res.required_slots : [];
      if (reqSlots.length > 0) {
        const firstUnsigned = reqSlots.find((s) => !(res.signed_slots ?? []).includes(s));
        if (firstUnsigned) {
          setActiveSlot(firstUnsigned);
          setStep('draw');
        } else {
          setActiveSlot(reqSlots[0]);
          setStep('done');
        }
      }
    } catch (err) {
      if (err instanceof ApiError && err.isExpiredOrDestroyed) {
        setExpired(true);
        setExpiredMsg(err.message);
      } else if (err instanceof ApiError) {
        setError(err.message);
      } else {
        setError(t.common.unknownError);
      }
    } finally {
      setLoading(false);
    }
  }, [signToken]);

  useEffect(() => {
    void loadInfo();
  }, [loadInfo]);

  // Refresh if user returns to mobile tab on the done screen (e.g. desktop added slot 2)
  useEffect(() => {
    if (step !== 'done' || !signToken || expired) return;
    const onVis = () => {
      if (document.visibilityState === 'visible') {
        void loadInfo();
      }
    };
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, [step, signToken, expired, loadInfo]);

  const requiredSlots = useMemo<SlotNumber[]>(() => {
    if (!data?.required_slots || data.required_slots.length === 0) return [];
    return [...data.required_slots].sort((a, b) => a - b);
  }, [data]);

  const placementsForSlot = useMemo(() => {
    if (!data?.placements) return [];
    return data.placements.filter((p) => p.slot === activeSlot);
  }, [data, activeSlot]);

  const handleFirstStroke = useCallback(() => {
    if (signToken) {
      void postMobileStatus(signToken, 'writing');
    }
  }, [signToken]);

  const handleNextToPreview = useCallback(
    (trimmed: TrimmedSignature, meta?: SignatureOriginMeta) => {
      setTrimmedSig(trimmed);
      setPendingOrigin({
        source: meta?.source ?? 'handwrite',
        label: meta?.label,
        fromSaved: false,
      });
      setSaveToBrowser(false);
      setStep('preview');
    },
    []
  );

  const handleSelectSavedSignature = useCallback((sig: SavedLocalSignature) => {
    setSavedSignatures(touchSavedSignature(sig.id));
    setTrimmedSig({
      dataUrl: sig.dataUrl,
      width: sig.width,
      height: sig.height,
    });
    setPendingOrigin({
      source: sig.source === 'art' ? 'art' : 'handwrite',
      label: sig.label,
      fromSaved: true,
    });
    setSaveToBrowser(false);
    setStep('preview');
  }, []);

  const handleDeleteSavedSignature = useCallback(
    (id: string) => {
      setSavedSignatures(deleteSavedSignature(id));
      pushToast(t.localSignatures.deletedToast, 'info');
    },
    [pushToast]
  );

  const handleClearSavedSignatures = useCallback(() => {
    clearSavedSignatures();
    setSavedSignatures([]);
    pushToast(t.localSignatures.clearedToast, 'info');
  }, [pushToast]);

  const handleSubmitSignature = async () => {
    if (!trimmedSig || !signToken) return;
    setSubmitting(true);
    try {
      await submitMobileSignature(signToken, activeSlot, trimmedSig.dataUrl);

      if (saveToBrowser && !pendingOrigin.fromSaved) {
        const defaultLabel =
          pendingOrigin.source === 'art'
            ? t.localSignatures.defaultLabels.artFallback
            : activeSlot === 1
              ? t.localSignatures.defaultLabels.slot1Handwrite
              : t.localSignatures.defaultLabels.slot2Handwrite;
        const saveRes = await saveLocalSignature({
          dataUrl: trimmedSig.dataUrl,
          width: trimmedSig.width,
          height: trimmedSig.height,
          source: pendingOrigin.source,
          label: pendingOrigin.label || defaultLabel,
        });
        setSavedSignatures(saveRes.items);
        if (saveRes.ok) {
          pushToast(
            saveRes.deduplicated
              ? t.localSignatures.savedDedupToast
              : t.localSignatures.savedSuccessToast,
            'success'
          );
        } else {
          pushToast(
            saveRes.error === 'quota_exceeded'
              ? t.localSignatures.quotaExceededToast
              : saveRes.error === 'unavailable'
                ? t.localSignatures.storageUnavailableToast
                : t.localSignatures.saveFailedToast,
            'warning'
          );
        }
      }

      const nextSigned = Array.from(new Set<SlotNumber>([...signedSlots, activeSlot]));
      setSignedSlots(nextSigned);
      setTrimmedSig(null);
      setSaveToBrowser(false);

      if (!resignOnlySlot) {
        const nextUnsigned = requiredSlots.find((s) => !nextSigned.includes(s));
        if (nextUnsigned) {
          setActiveSlot(nextUnsigned);
          setStep('draw');
          pushToast(t.mobile.submitNextSlotToast, 'success');
          setSubmitting(false);
          return;
        }
      }

      setResignOnlySlot(false);
      setShowSlotPicker(false);
      setStep('done');
    } catch (err) {
      if (err instanceof ApiError && err.isExpiredOrDestroyed) {
        setExpired(true);
        setExpiredMsg(err.message);
      } else if (err instanceof ApiError) {
        pushToast(err.message, 'error');
      } else {
        pushToast(t.mobile.submitFailed, 'error');
      }
    } finally {
      setSubmitting(false);
    }
  };

  const startResignSlot = (slot: SlotNumber) => {
    setActiveSlot(slot);
    setResignOnlySlot(true);
    setTrimmedSig(null);
    setSaveToBrowser(false);
    setShowSlotPicker(false);
    setStep('draw');
  };

  if (expired) {
    return <ExpiredView showUploadButton={false} customMessage={expiredMsg} />;
  }

  if (loading) {
    return (
      <div className="min-h-[100dvh] w-full paper-grid-bg flex flex-col items-center justify-center gap-3 px-4">
        <Loader2 className="w-7 h-7 text-accent animate-spin" />
        <p className="text-sm text-ink-600">{t.mobile.loading}</p>
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="min-h-[100dvh] w-full paper-grid-bg flex items-center justify-center px-4">
        <div className="w-full max-w-sm bg-white rounded-2xl border border-paper-300 shadow-sheet p-6 text-center">
          <p className="text-sm text-rose-700 break-anywhere">
            {error || t.common.unknownError}
          </p>
          <button
            type="button"
            onClick={() => void loadInfo()}
            className="mt-5 inline-flex items-center gap-1.5 px-5 py-2 rounded-xl bg-accent text-white text-sm font-medium"
          >
            <RefreshCw className="w-4 h-4" />
            <span>{t.common.retry}</span>
          </button>
        </div>
      </div>
    );
  }

  if (requiredSlots.length === 0) {
    return (
      <div className="min-h-[100dvh] w-full paper-grid-bg flex items-center justify-center px-4">
        <div className="w-full max-w-sm bg-white rounded-2xl border border-paper-300 shadow-sheet p-7 text-center">
          <div className="flex justify-center mb-5">
            <BrandMark size="sm" />
          </div>
          <h1 className="text-base font-semibold text-ink-900">
            {t.mobile.noPlacementsTitle}
          </h1>
          <p className="mt-2.5 text-xs text-ink-500 leading-relaxed">
            {t.mobile.noPlacementsDesc}
          </p>
          <button
            type="button"
            onClick={() => void loadInfo()}
            className="mt-6 inline-flex items-center justify-center gap-1.5 w-full py-2.5 rounded-xl bg-accent text-white text-sm font-medium"
          >
            <RefreshCw className="w-4 h-4" />
            <span>{t.mobile.refreshBtn}</span>
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="w-full max-w-full overflow-x-hidden">
      <ToastContainer toasts={toasts} onDismiss={dismissToast} />

      {step === 'draw' && (
        <SignaturePad
          fileName={data.file_name}
          activeSlot={activeSlot}
          requiredSlots={requiredSlots}
          onFirstStroke={handleFirstStroke}
          onNext={handleNextToPreview}
          savedSignatures={savedSignatures}
          onSelectSavedSignature={handleSelectSavedSignature}
          onDeleteSavedSignature={handleDeleteSavedSignature}
          onClearSavedSignatures={handleClearSavedSignatures}
        />
      )}

      {step === 'preview' && trimmedSig && (
        <PlacementPreview
          fileName={data.file_name}
          pageCount={data.page_count}
          activeSlot={activeSlot}
          placements={placementsForSlot}
          trimmedSignature={trimmedSig}
          submitting={submitting}
          canSaveToBrowser={storageAvailable && !pendingOrigin.fromSaved}
          saveToBrowser={saveToBrowser}
          onChangeSaveToBrowser={setSaveToBrowser}
          onResign={() => {
            setTrimmedSig(null);
            setSaveToBrowser(false);
            setStep('draw');
          }}
          onSubmit={() => void handleSubmitSignature()}
        />
      )}

      {step === 'done' && (
        <div className="min-h-[100dvh] w-full max-w-full overflow-x-hidden paper-grid-bg flex flex-col items-center justify-center px-4 py-8 safe-area-bottom">
          <div className="w-full max-w-sm bg-white rounded-2xl border border-paper-300 shadow-sheet p-7 text-center animate-fade-up">
            <div className="mx-auto w-14 h-14 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-600 flex items-center justify-center mb-5">
              <CheckCircle2 className="w-7 h-7" />
            </div>

            <h1
              data-testid="mobile-done-title"
              className="text-lg font-semibold text-ink-900 font-serif"
            >
              {t.mobile.doneTitle}
            </h1>

            <p
              data-testid="mobile-done-desc"
              className="mt-2.5 text-sm text-ink-700 leading-relaxed"
            >
              {t.mobile.doneDesc}
            </p>

            <p className="mt-3 text-xs text-ink-500 bg-paper-50 border border-paper-200 rounded-xl px-3.5 py-2.5 leading-relaxed break-anywhere">
              {data.file_name}
            </p>

            <p className="mt-3 text-[11px] text-ink-500 leading-relaxed">
              {t.mobile.doneSubHint}
            </p>

            <div className="mt-6">
              {requiredSlots.length === 1 ? (
                <button
                  type="button"
                  data-testid="mobile-resign-overwrite-btn"
                  onClick={() => startResignSlot(requiredSlots[0])}
                  className="w-full inline-flex items-center justify-center gap-1.5 py-2.5 px-4 rounded-xl border border-paper-300 bg-white hover:bg-paper-50 text-ink-800 text-sm font-medium transition-colors"
                >
                  <PenLine className="w-4 h-4 text-accent" />
                  <span>{t.mobile.resignOverwriteBtn}</span>
                </button>
              ) : !showSlotPicker ? (
                <button
                  type="button"
                  data-testid="mobile-resign-overwrite-btn"
                  onClick={() => setShowSlotPicker(true)}
                  className="w-full inline-flex items-center justify-center gap-1.5 py-2.5 px-4 rounded-xl border border-paper-300 bg-white hover:bg-paper-50 text-ink-800 text-sm font-medium transition-colors"
                >
                  <PenLine className="w-4 h-4 text-accent" />
                  <span>{t.mobile.resignOverwriteBtn}</span>
                </button>
              ) : (
                <div className="space-y-2 text-left bg-paper-50 border border-paper-200 rounded-xl p-3">
                  <p className="text-xs font-medium text-ink-700">
                    {t.mobile.resignSelectSlot}
                  </p>
                  <div className="grid grid-cols-1 gap-2">
                    {requiredSlots.map((slot) => (
                      <button
                        key={slot}
                        type="button"
                        data-testid={`resign-slot-${slot}`}
                        onClick={() => startResignSlot(slot)}
                        className="w-full flex items-center justify-between px-3 py-2 rounded-lg bg-white border border-paper-300 hover:border-accent text-xs font-medium text-ink-800 transition-colors"
                      >
                        <span>
                          {slot === 1 ? t.mobile.slot1Name : t.mobile.slot2Name}
                        </span>
                        <span className="text-accent">重写覆盖</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
