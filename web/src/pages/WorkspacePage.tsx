import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import { Loader2, X } from 'lucide-react';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { ExpiredView } from '../components/ExpiredView';
import { QrCodeCard } from '../components/QrCodeCard';
import { ToastContainer, type ToastMessage, type ToastTone } from '../components/Toast';
import { ArtSignatureModal, type ArtApplyOptions } from '../components/workspace/ArtSignatureModal';
import {
  CanvasToolbar,
  type ActiveTool,
  type ZoomMode,
} from '../components/workspace/CanvasToolbar';
import { DocumentPage } from '../components/workspace/DocumentPage';
import { PageThumbnails } from '../components/workspace/PageThumbnails';
import { RightPanel } from '../components/workspace/RightPanel';
import { WorkspaceHeader } from '../components/workspace/WorkspaceHeader';
import { t } from '../i18n/zh-CN';
import {
  ApiError,
  buildAssetUrl,
  destroySession,
  exportDocument,
  getWorkspace,
  resolveMobileSignUrl,
  saveFields,
  submitMobileSignature,
} from '../lib/api';
import { getTodayFormatted } from '../lib/dates';
import {
  STORAGE_KEY as LOCAL_SIG_STORAGE_KEY,
  clearSavedSignatures,
  deleteSavedSignature,
  fetchImageUrlAsDataUrl,
  isLocalStorageAvailable,
  listSavedSignatures,
  saveLocalSignature,
  touchSavedSignature,
  type SavedLocalSignature,
} from '../lib/localSignatureStore';
import type { TrimmedSignature } from '../lib/signatureCanvas';
import type {
  ExportFormat,
  FieldItem,
  FieldType,
  SigningStatus,
  SlotNumber,
  SlotsMap,
  WorkspaceData,
} from '../types/api';

function generateFieldId(type: FieldType): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `fld_${type.slice(0, 3)}_${Date.now().toString(36)}_${rand}`;
}

export const WorkspacePage: React.FC = () => {
  const { workspaceToken = '' } = useParams<{ workspaceToken: string }>();

  const [workspace, setWorkspace] = useState<WorkspaceData | null>(null);
  const [fields, setFields] = useState<FieldItem[]>([]);
  const [slots, setSlots] = useState<SlotsMap>({
    '1': { signed: false, updated_at: null, image_url: null, width: null, height: null },
    '2': { signed: false, updated_at: null, image_url: null, width: null, height: null },
  });
  const [signingStatus, setSigningStatus] = useState<SigningStatus>('idle');

  const [loading, setLoading] = useState(true);
  const [expired, setExpired] = useState(false);
  const [expiredMessage, setExpiredMessage] = useState<string | undefined>();
  const [loadError, setLoadError] = useState<string | null>(null);

  const [activeTool, setActiveTool] = useState<ActiveTool>('select');
  const [zoom, setZoom] = useState<ZoomMode>('fit');
  const [selectedFieldId, setSelectedFieldId] = useState<string | null>(null);
  const [pulsingFieldId, setPulsingFieldId] = useState<string | null>(null);
  const [activePage, setActivePage] = useState(1);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);

  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [exporting, setExporting] = useState<ExportFormat | null>(null);
  const [destroyOpen, setDestroyOpen] = useState(false);
  const [destroying, setDestroying] = useState(false);
  const [highlightQr, setHighlightQr] = useState(false);
  const [mobileSheetOpen, setMobileSheetOpen] = useState(false);
  const [artModalOpen, setArtModalOpen] = useState(false);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const [storageAvailable] = useState(() => isLocalStorageAvailable());
  const [savedSignatures, setSavedSignatures] = useState<SavedLocalSignature[]>(() =>
    listSavedSignatures()
  );
  const [applyingSavedId, setApplyingSavedId] = useState<string | null>(null);
  const [savingSlot, setSavingSlot] = useState<SlotNumber | null>(null);
  const [savedSlotStamps, setSavedSlotStamps] = useState<Partial<Record<'1' | '2', string>>>({});

  const pageRefs = useRef<Map<number, HTMLDivElement>>(new Map());
  const fieldsRef = useRef<FieldItem[]>([]);
  const workspaceRef = useRef<WorkspaceData | null>(null);
  const isDirtyRef = useRef(false);
  const isInteractingRef = useRef(false);
  const saveTimerRef = useRef<number | null>(null);
  const inFlightSaveRef = useRef<Promise<void> | null>(null);
  const lastSignedStampRef = useRef<string>('');
  const suppressSseToastUntilRef = useRef<number>(0);

  fieldsRef.current = fields;
  workspaceRef.current = workspace;

  const pushToast = useCallback((text: string, tone: ToastTone = 'info') => {
    const id = `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    setToasts((prev) => [...prev.slice(-2), { id, tone, text }]);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const applyServerSnapshot = useCallback(
    (data: WorkspaceData, options?: { notifyOnNewSignature?: boolean }) => {
      setWorkspace(data);
      setSlots(data.slots);
      setSigningStatus(data.signing_status);

      const newStamp = `${data.slots['1']?.updated_at ?? ''}|${data.slots['2']?.updated_at ?? ''}`;
      if (
        options?.notifyOnNewSignature &&
        lastSignedStampRef.current &&
        newStamp !== lastSignedStampRef.current &&
        (data.slots['1']?.signed || data.slots['2']?.signed)
      ) {
        pushToast(t.workspace.sseSynced, 'success');
      }
      lastSignedStampRef.current = newStamp;

      // Never overwrite local unsaved/active-drag edits
      if (!isDirtyRef.current && !isInteractingRef.current) {
        setFields(data.fields);
      }
    },
    [pushToast]
  );

  // Initial load
  useEffect(() => {
    if (!workspaceToken) {
      setExpired(true);
      setLoading(false);
      return;
    }

    let cancelled = false;
    setLoading(true);
    setLoadError(null);
    setExpired(false);

    getWorkspace(workspaceToken)
      .then((data) => {
        if (cancelled) return;
        isDirtyRef.current = false;
        setWorkspace(data);
        setFields(data.fields);
        setSlots(data.slots);
        setSigningStatus(data.signing_status);
        lastSignedStampRef.current = `${data.slots['1']?.updated_at ?? ''}|${data.slots['2']?.updated_at ?? ''}`;
        setLoading(false);
      })
      .catch((err) => {
        if (cancelled) return;
        if (err instanceof ApiError && err.isExpiredOrDestroyed) {
          setExpired(true);
          setExpiredMessage(err.message);
        } else if (err instanceof ApiError) {
          setLoadError(err.message);
        } else {
          setLoadError(t.common.unknownError);
        }
        setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [workspaceToken]);

  // Flush save immediately
  const flushSave = useCallback(async () => {
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    const ws = workspaceRef.current;
    if (!ws) return;
    if (!isDirtyRef.current) {
      if (inFlightSaveRef.current) {
        await inFlightSaveRef.current;
      }
      return;
    }

    const payload = fieldsRef.current;
    isDirtyRef.current = false;
    setSaveState('saving');

    const run = saveFields(ws.session_id, workspaceToken, payload)
      .then(() => {
        setSaveState('saved');
      })
      .catch((err) => {
        if (err instanceof ApiError && err.isExpiredOrDestroyed) {
          setExpired(true);
          setExpiredMessage(err.message);
          return;
        }
        // Mark dirty again so next change or retry persists
        isDirtyRef.current = true;
        setSaveState('error');
      })
      .finally(() => {
        inFlightSaveRef.current = null;
      });

    inFlightSaveRef.current = run;
    await run;
  }, [workspaceToken]);

  const scheduleSave = useCallback(() => {
    isDirtyRef.current = true;
    setSaveState('saving');
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
    }
    saveTimerRef.current = window.setTimeout(() => {
      saveTimerRef.current = null;
      void flushSave();
    }, 320);
  }, [flushSave]);

  useEffect(() => {
    return () => {
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
      }
    };
  }, []);

  // Sync browser-local saved signatures across tabs (e.g. if saved in mobile preview tab)
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === null || e.key === LOCAL_SIG_STORAGE_KEY) {
        setSavedSignatures(listSavedSignatures());
      }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  // Poll helper (used as SSE fallback & visibilitychange refresh)
  const refreshFromServer = useCallback(
    async (notifyOnNewSignature = true): Promise<WorkspaceData | null> => {
      if (!workspaceToken || expired) return null;
      try {
        const data = await getWorkspace(workspaceToken);
        applyServerSnapshot(data, { notifyOnNewSignature });
        return data;
      } catch (err) {
        if (err instanceof ApiError && err.isExpiredOrDestroyed) {
          setExpired(true);
          setExpiredMessage(err.message);
        }
        return null;
      }
    },
    [workspaceToken, expired, applyServerSnapshot]
  );

  // Real-time SSE + 3-second polling fallback + visibilitychange instant sync
  useEffect(() => {
    const sessionId = workspace?.session_id;
    if (!sessionId || !workspaceToken || expired) return;

    const sseUrl = `/api/v1/sessions/${encodeURIComponent(sessionId)}/events?token=${encodeURIComponent(workspaceToken)}`;
    const es = new EventSource(sseUrl);

    const onSnapshot = (ev: MessageEvent) => {
      try {
        const payload = JSON.parse(ev.data) as Partial<WorkspaceData>;
        if (payload.slots) setSlots(payload.slots);
        if (payload.signing_status) setSigningStatus(payload.signing_status);
        if (payload.fields && !isDirtyRef.current && !isInteractingRef.current) {
          setFields(payload.fields);
        }
      } catch {
        // ignore parse errors
      }
    };

    const onWriting = () => {
      setSigningStatus('writing');
    };

    const onSignatureUpdated = (ev: MessageEvent) => {
      try {
        const payload = JSON.parse(ev.data) as {
          slots?: SlotsMap;
          signing_status?: SigningStatus;
        };
        if (payload.slots) {
          setSlots(payload.slots);
          lastSignedStampRef.current = `${payload.slots['1']?.updated_at ?? ''}|${payload.slots['2']?.updated_at ?? ''}`;
        }
        setSigningStatus(payload.signing_status ?? 'signed');
        if (Date.now() > suppressSseToastUntilRef.current) {
          pushToast(t.workspace.sseSynced, 'success');
        }
      } catch {
        // fall through to refresh
      }
      // Also pull fresh workspace metadata to guarantee consistent slot image URLs & timestamps
      void refreshFromServer(false);
    };

    const onFieldsUpdated = (ev: MessageEvent) => {
      if (isDirtyRef.current || isInteractingRef.current) return;
      try {
        const payload = JSON.parse(ev.data) as { fields?: FieldItem[] };
        if (Array.isArray(payload.fields)) {
          setFields(payload.fields);
        }
      } catch {
        void refreshFromServer(false);
      }
    };

    const onDestroyed = () => {
      setExpired(true);
      setExpiredMessage(t.expired.message);
      es.close();
    };

    es.addEventListener('session.snapshot', onSnapshot);
    es.addEventListener('signature.writing', onWriting);
    es.addEventListener('signature.updated', onSignatureUpdated);
    es.addEventListener('fields.updated', onFieldsUpdated);
    es.addEventListener('session.destroyed', onDestroyed);

    // 3-second polling fallback (PRD §6.2)
    const pollId = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void refreshFromServer(true);
      }
    }, 3000);

    // Instant refresh on visibilitychange
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        void refreshFromServer(true);
      }
    };
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      es.close();
      window.clearInterval(pollId);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [workspace?.session_id, workspaceToken, expired, pushToast, refreshFromServer]);

  // Track visible page in thumbnail sidebar while scrolling
  useEffect(() => {
    if (!workspace || workspace.pages.length === 0) return;
    const observer = new IntersectionObserver(
      (entries) => {
        let bestPage: number | null = null;
        let bestRatio = 0;
        for (const entry of entries) {
          if (entry.isIntersecting && entry.intersectionRatio > bestRatio) {
            const p = Number((entry.target as HTMLElement).dataset.pageNumber);
            if (!Number.isNaN(p)) {
              bestRatio = entry.intersectionRatio;
              bestPage = p;
            }
          }
        }
        if (bestPage !== null) {
          setActivePage(bestPage);
        }
      },
      { threshold: [0.25, 0.5, 0.75] }
    );

    pageRefs.current.forEach((el) => observer.observe(el));
    return () => observer.disconnect();
  }, [workspace]);

  // Keyboard shortcuts
  useEffect(() => {
    if (artModalOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isEditingInput =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);

      if (e.key === 'Escape') {
        if (activeTool !== 'select') {
          setActiveTool('select');
        } else if (selectedFieldId) {
          setSelectedFieldId(null);
        }
        return;
      }

      if ((e.key === 'Delete' || e.key === 'Backspace') && !isEditingInput && selectedFieldId) {
        e.preventDefault();
        setFields((prev) => prev.filter((f) => f.id !== selectedFieldId));
        setSelectedFieldId(null);
        scheduleSave();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeTool, selectedFieldId, scheduleSave, artModalOpen]);

  // Field operations
  const handlePlaceField = useCallback(
    (type: FieldType, pageNum: number, normX: number, normY: number) => {
      const pageInfo = workspaceRef.current?.pages.find((p) => p.page === pageNum);
      const pageAspect =
        pageInfo && pageInfo.width_pt > 0 && pageInfo.height_pt > 0
          ? pageInfo.width_pt / pageInfo.height_pt
          : 595.28 / 841.89;

      let width = 0.22;
      let height = 0.062;
      if (type === 'date') {
        width = 0.19;
        height = 0.032;
      } else if (type === 'text') {
        width = 0.23;
        height = 0.038;
      } else if (type === 'checkbox') {
        width = 0.03;
        height = Number((width * pageAspect).toFixed(5));
      }

      const x = Math.min(Math.max(normX - width / 2, 0), 1 - width);
      const y = Math.min(Math.max(normY - height / 2, 0), 1 - height);

      const newField: FieldItem = {
        id: generateFieldId(type),
        type,
        page: pageNum,
        x: Number(x.toFixed(5)),
        y: Number(y.toFixed(5)),
        width,
        height,
        ...(type === 'signature' ? { slot: 1 as SlotNumber } : {}),
        ...(type === 'date'
          ? {
              value: getTodayFormatted('iso'),
              date_format: 'iso',
              font_size: 12,
              color: '#000000' as const,
            }
          : {}),
        ...(type === 'text'
          ? {
              value: '',
              font_size: 12,
              color: '#000000' as const,
            }
          : {}),
        ...(type === 'checkbox' ? { color: '#000000' as const } : {}),
      };

      setFields((prev) => [...prev, newField]);
      setSelectedFieldId(newField.id);
      setActiveTool('select');
      setActivePage(pageNum);
      scheduleSave();
    },
    [scheduleSave]
  );

  const handleUpdateField = useCallback(
    (id: string, patch: Partial<FieldItem>) => {
      setFields((prev) => prev.map((f) => (f.id === id ? { ...f, ...patch } : f)));
      scheduleSave();
    },
    [scheduleSave]
  );

  const handleDeleteField = useCallback(
    (id: string) => {
      setFields((prev) => prev.filter((f) => f.id !== id));
      setSelectedFieldId((curr) => (curr === id ? null : curr));
      scheduleSave();
    },
    [scheduleSave]
  );

  const handleDuplicateField = useCallback(
    (id: string) => {
      const src = fieldsRef.current.find((f) => f.id === id);
      if (!src) return;
      const dup: FieldItem = {
        ...src,
        id: generateFieldId(src.type),
        x: Number(Math.min(src.x + 0.025, 1 - src.width).toFixed(5)),
        y: Number(Math.min(src.y + 0.03, 1 - src.height).toFixed(5)),
      };
      setFields((prev) => [...prev, dup]);
      setSelectedFieldId(dup.id);
      scheduleSave();
    },
    [scheduleSave]
  );

  const handleInteractionChange = useCallback(
    (active: boolean) => {
      isInteractingRef.current = active;
      if (!active && isDirtyRef.current) {
        scheduleSave();
      }
    },
    [scheduleSave]
  );

  const scrollToPage = useCallback((pageNum: number) => {
    setActivePage(pageNum);
    const el = pageRefs.current.get(pageNum);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }, []);

  const handleFocusField = useCallback((field: FieldItem) => {
    setSelectedFieldId(field.id);
    setActivePage(field.page);
    setPulsingFieldId(field.id);
    const el = pageRefs.current.get(field.page);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
    window.setTimeout(() => {
      setPulsingFieldId((curr) => (curr === field.id ? null : curr));
    }, 1500);
  }, []);

  const signatureFields = useMemo(
    () => fields.filter((f) => f.type === 'signature'),
    [fields]
  );

  const requiredSlots = useMemo(
    () =>
      Array.from(
        new Set<SlotNumber>(signatureFields.map((f) => (f.slot === 2 ? 2 : 1)))
      ).sort((a, b) => a - b),
    [signatureFields]
  );

  const mobileSignUrl = useMemo(() => {
    if (!workspace) return '';
    return resolveMobileSignUrl(workspace.mobile_sign_url, workspace.sign_token);
  }, [workspace]);

  const handleGoMobile = async () => {
    if (signatureFields.length === 0) {
      pushToast(t.workspace.noSignatureToast, 'warning');
      return;
    }
    await flushSave();
    if (window.innerWidth < 1024) {
      setMobileSheetOpen(true);
    } else {
      setHighlightQr(true);
      window.setTimeout(() => setHighlightQr(false), 1800);
    }
  };

  const handleOpenArtSignature = useCallback(async () => {
    if (signatureFields.length === 0) {
      pushToast(t.workspace.noSignatureToast, 'warning');
      return;
    }
    await flushSave();
    setMobileSheetOpen(false);
    setArtModalOpen(true);
  }, [signatureFields.length, flushSave, pushToast]);

  const handleApplyArtSignature = useCallback(
    async (slot: SlotNumber, trimmed: TrimmedSignature, options?: ArtApplyOptions) => {
      const ws = workspaceRef.current;
      if (!ws) return;
      await flushSave();
      suppressSseToastUntilRef.current = Date.now() + 2500;
      try {
        await submitMobileSignature(ws.sign_token, slot, trimmed.dataUrl);
      } catch (err) {
        if (err instanceof ApiError && err.isExpiredOrDestroyed) {
          setArtModalOpen(false);
          setExpired(true);
          setExpiredMessage(err.message);
          return;
        }
        throw err;
      }

      let saveWarning: string | null = null;
      let savedArtToBrowser = false;
      if (options?.saveToBrowser) {
        const saveRes = await saveLocalSignature({
          dataUrl: trimmed.dataUrl,
          width: trimmed.width,
          height: trimmed.height,
          source: 'art',
          label: options.label || t.localSignatures.defaultLabels.artFallback,
        });
        setSavedSignatures(saveRes.items);
        if (saveRes.ok) {
          savedArtToBrowser = true;
        } else {
          saveWarning =
            saveRes.error === 'quota_exceeded'
              ? t.localSignatures.quotaExceededToast
              : saveRes.error === 'unavailable'
                ? t.localSignatures.storageUnavailableToast
                : t.localSignatures.saveFailedToast;
        }
      }

      setSigningStatus('signed');
      setArtModalOpen(false);
      pushToast(t.artSign.applySuccessToast(slot), 'success');
      if (saveWarning) {
        pushToast(saveWarning, 'warning');
      }
      const fresh = await refreshFromServer(false);
      if (savedArtToBrowser) {
        const slotKey = String(slot) as '1' | '2';
        setSavedSlotStamps((prev) => ({
          ...prev,
          [slotKey]: fresh?.slots[slotKey]?.updated_at || 'signed',
        }));
      }
    },
    [flushSave, pushToast, refreshFromServer]
  );

  const handleApplySavedSignature = useCallback(
    async (slot: SlotNumber, sig: SavedLocalSignature) => {
      const ws = workspaceRef.current;
      if (!ws || applyingSavedId) return;
      if (signatureFields.length === 0) {
        pushToast(t.workspace.noSignatureToast, 'warning');
        return;
      }
      setApplyingSavedId(sig.id);
      try {
        await flushSave();
        suppressSseToastUntilRef.current = Date.now() + 2500;
        await submitMobileSignature(ws.sign_token, slot, sig.dataUrl);
        setSavedSignatures(touchSavedSignature(sig.id));
        setSigningStatus('signed');
        setMobileSheetOpen(false);
        pushToast(t.localSignatures.applySuccessToast(slot), 'success');
        const fresh = await refreshFromServer(false);
        const slotKey = String(slot) as '1' | '2';
        setSavedSlotStamps((prev) => ({
          ...prev,
          [slotKey]: fresh?.slots[slotKey]?.updated_at || 'signed',
        }));
      } catch (err) {
        if (err instanceof ApiError && err.isExpiredOrDestroyed) {
          setExpired(true);
          setExpiredMessage(err.message);
        } else if (err instanceof ApiError) {
          pushToast(err.message, 'error');
        } else {
          pushToast(t.localSignatures.applyFailedToast, 'error');
        }
      } finally {
        setApplyingSavedId(null);
      }
    },
    [applyingSavedId, signatureFields.length, flushSave, pushToast, refreshFromServer]
  );

  const handleSaveSlotToBrowser = useCallback(
    async (slot: SlotNumber) => {
      const ws = workspaceRef.current;
      const slotKey = String(slot) as '1' | '2';
      const slotInfo = slots[slotKey];
      if (!ws || !slotInfo?.signed || !slotInfo.image_url || savingSlot !== null) return;

      if (!storageAvailable) {
        pushToast(t.localSignatures.storageUnavailableToast, 'warning');
        return;
      }

      setSavingSlot(slot);
      try {
        const imgUrl = buildAssetUrl(
          slotInfo.image_url,
          workspaceToken,
          slotInfo.updated_at || String(Date.now())
        );
        const { dataUrl, width, height } = await fetchImageUrlAsDataUrl(imgUrl);
        const res = await saveLocalSignature({
          dataUrl,
          width: width || slotInfo.width || 0,
          height: height || slotInfo.height || 0,
          source: 'handwrite',
          label:
            slot === 1
              ? t.localSignatures.defaultLabels.slot1Handwrite
              : t.localSignatures.defaultLabels.slot2Handwrite,
        });
        setSavedSignatures(res.items);
        if (res.ok) {
          setSavedSlotStamps((prev) => ({
            ...prev,
            [slotKey]: slotInfo.updated_at || 'signed',
          }));
          pushToast(
            res.deduplicated
              ? t.localSignatures.savedDedupToast
              : t.localSignatures.savedSuccessToast,
            'success'
          );
        } else if (res.error === 'quota_exceeded') {
          pushToast(t.localSignatures.quotaExceededToast, 'warning');
        } else if (res.error === 'unavailable') {
          pushToast(t.localSignatures.storageUnavailableToast, 'warning');
        } else {
          pushToast(t.localSignatures.saveFailedToast, 'error');
        }
      } catch {
        pushToast(t.localSignatures.saveFailedToast, 'error');
      } finally {
        setSavingSlot(null);
      }
    },
    [slots, savingSlot, storageAvailable, workspaceToken, pushToast]
  );

  const handleDeleteSavedSignature = useCallback(
    (id: string) => {
      setSavedSignatures(deleteSavedSignature(id));
      setSavedSlotStamps({});
      pushToast(t.localSignatures.deletedToast, 'info');
    },
    [pushToast]
  );

  const handleClearSavedSignatures = useCallback(() => {
    clearSavedSignatures();
    setSavedSignatures([]);
    setSavedSlotStamps({});
    pushToast(t.localSignatures.clearedToast, 'info');
  }, [pushToast]);

  const handleExport = async (format: ExportFormat) => {
    if (!workspace) return;
    setExporting(format);
    try {
      await flushSave();
      const { filename } = await exportDocument(
        workspace.session_id,
        workspaceToken,
        format,
        workspace.file_name
      );
      pushToast(`${t.workspace.exportSuccess}：${filename}`, 'success');
    } catch (err) {
      if (err instanceof ApiError && err.isExpiredOrDestroyed) {
        setExpired(true);
        setExpiredMessage(err.message);
      } else if (err instanceof ApiError) {
        pushToast(err.message, 'error');
      } else {
        pushToast(t.workspace.exportFailed, 'error');
      }
    } finally {
      setExporting(null);
    }
  };

  const handleConfirmDestroy = async () => {
    if (!workspace) return;
    setDestroying(true);
    try {
      await destroySession(workspace.session_id, workspaceToken);
      setDestroyOpen(false);
      setExpired(true);
      setExpiredMessage(t.expired.message);
    } catch (err) {
      if (err instanceof ApiError) {
        pushToast(err.message, 'error');
      } else {
        pushToast(t.common.unknownError, 'error');
      }
    } finally {
      setDestroying(false);
    }
  };

  if (expired) {
    return <ExpiredView showUploadButton customMessage={expiredMessage} />;
  }

  if (loading) {
    return (
      <div className="min-h-[100dvh] paper-grid-bg flex flex-col items-center justify-center gap-3 px-4">
        <Loader2 className="w-7 h-7 text-accent animate-spin" />
        <p className="text-sm text-ink-600">{t.workspace.loading}</p>
      </div>
    );
  }

  if (loadError || !workspace) {
    return (
      <div className="min-h-[100dvh] paper-grid-bg flex flex-col items-center justify-center px-4">
        <div className="max-w-md w-full bg-white rounded-2xl border border-paper-300 shadow-sheet p-7 text-center">
          <p className="text-sm text-rose-700">{loadError || t.common.unknownError}</p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="mt-5 px-5 py-2 rounded-xl bg-accent text-white text-sm font-medium hover:bg-accent-hover transition-colors"
          >
            {t.common.retry}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="h-[100dvh] flex flex-col bg-paper-100 overflow-hidden">
      <ToastContainer toasts={toasts} onDismiss={dismissToast} />

      <WorkspaceHeader
        fileName={workspace.file_name}
        expiresAt={workspace.expires_at}
        exportableFormats={workspace.exportable_formats}
        exporting={exporting}
        onGoMobile={() => void handleGoMobile()}
        onExport={(fmt) => void handleExport(fmt)}
        onRequestDestroy={() => setDestroyOpen(true)}
      />

      <div className="flex-1 min-h-0 flex overflow-hidden">
        {/* Left Thumbnail Navigation */}
        <PageThumbnails
          pages={workspace.pages}
          workspaceToken={workspaceToken}
          fields={fields}
          activePage={activePage}
          collapsed={sidebarCollapsed}
          onToggleCollapse={() => setSidebarCollapsed((v) => !v)}
          onSelectPage={scrollToPage}
        />

        {/* Center Continuous Document Canvas */}
        <main className="flex-1 min-w-0 flex flex-col overflow-hidden">
          <CanvasToolbar
            activeTool={activeTool}
            zoom={zoom}
            saveState={saveState}
            onSelectTool={setActiveTool}
            onChangeZoom={setZoom}
          />

          <div
            className="flex-1 overflow-auto paper-grid-bg px-4 sm:px-8 py-6 sm:py-8"
            onClick={() => {
              if (activeTool === 'select') {
                setSelectedFieldId(null);
              }
            }}
          >
            <div className="flex flex-col items-center gap-8 pb-20">
              {workspace.pages.map((page) => (
                <DocumentPage
                  key={page.page}
                  page={page}
                  workspaceToken={workspaceToken}
                  fields={fields.filter((f) => f.page === page.page)}
                  slots={slots}
                  activeTool={activeTool}
                  zoom={zoom}
                  selectedFieldId={selectedFieldId}
                  pulsingFieldId={pulsingFieldId}
                  pageRef={(el) => {
                    if (el) pageRefs.current.set(page.page, el);
                    else pageRefs.current.delete(page.page);
                  }}
                  onSelectField={setSelectedFieldId}
                  onPlaceField={handlePlaceField}
                  onUpdateField={handleUpdateField}
                  onDeleteField={handleDeleteField}
                  onDuplicateField={handleDuplicateField}
                  onInteractionChange={handleInteractionChange}
                />
              ))}
            </div>
          </div>
        </main>

        {/* Right Panel: Mobile QR + Placed Fields */}
        <RightPanel
          mobileSignUrl={mobileSignUrl}
          fields={fields}
          slots={slots}
          signingStatus={signingStatus}
          selectedFieldId={selectedFieldId}
          highlightQr={highlightQr}
          onFocusField={handleFocusField}
          onDeleteField={handleDeleteField}
          onBeforeCopyOrOpenMobile={flushSave}
          onOpenArtSignature={() => void handleOpenArtSignature()}
          savedSignatures={savedSignatures}
          storageAvailable={storageAvailable}
          applyingSavedId={applyingSavedId}
          savingSlot={savingSlot}
          savedSlotStamps={savedSlotStamps}
          onApplySavedSignature={(slot, sig) => void handleApplySavedSignature(slot, sig)}
          onDeleteSavedSignature={handleDeleteSavedSignature}
          onClearSavedSignatures={handleClearSavedSignatures}
          onSaveSlotToBrowser={(slot) => void handleSaveSlotToBrowser(slot)}
        />
      </div>

      {/* Mobile QR Sheet for narrower desktop/tablet viewports (< lg) */}
      {mobileSheetOpen && (
        <div
          className="fixed inset-0 z-50 lg:hidden flex items-center justify-center p-4 bg-ink-900/40 backdrop-blur-[2px]"
          onClick={() => setMobileSheetOpen(false)}
        >
          <div
            className="w-full max-w-sm max-h-[90dvh] overflow-y-auto bg-paper-50 rounded-2xl border border-paper-300 shadow-float p-4 animate-fade-up"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between mb-3 px-1">
              <span className="text-sm font-semibold text-ink-900">
                {t.workspace.mobileCard.modalTitle}
              </span>
              <button
                type="button"
                onClick={() => setMobileSheetOpen(false)}
                className="p-1 rounded-lg text-ink-400 hover:text-ink-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <QrCodeCard
              mobileSignUrl={mobileSignUrl}
              hasSignatureFields={signatureFields.length > 0}
              requiredSlots={requiredSlots}
              slots={slots}
              signingStatus={signingStatus}
              onBeforeCopyOrOpen={flushSave}
              onOpenArtSignature={() => void handleOpenArtSignature()}
              savedSignatures={savedSignatures}
              storageAvailable={storageAvailable}
              applyingSavedId={applyingSavedId}
              savingSlot={savingSlot}
              savedSlotStamps={savedSlotStamps}
              onApplySavedSignature={(slot, sig) => void handleApplySavedSignature(slot, sig)}
              onDeleteSavedSignature={handleDeleteSavedSignature}
              onClearSavedSignatures={handleClearSavedSignatures}
              onSaveSlotToBrowser={(slot) => void handleSaveSlotToBrowser(slot)}
            />
          </div>
        </div>
      )}

      {/* Desktop Art Signature Generator Modal */}
      <ArtSignatureModal
        open={artModalOpen}
        requiredSlots={requiredSlots}
        slots={slots}
        storageAvailable={storageAvailable}
        onClose={() => setArtModalOpen(false)}
        onApply={handleApplyArtSignature}
      />

      {/* Destroy Confirmation Modal */}
      <ConfirmDialog
        open={destroyOpen}
        title={t.workspace.destroyConfirmTitle}
        description={t.workspace.destroyConfirmDesc}
        confirmLabel={destroying ? t.workspace.destroying : t.workspace.destroyConfirmAction}
        cancelLabel={t.workspace.destroyCancel}
        danger
        loading={destroying}
        onConfirm={() => void handleConfirmDestroy()}
        onCancel={() => setDestroyOpen(false)}
      />
    </div>
  );
};
