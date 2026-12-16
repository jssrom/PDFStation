import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
} from 'react';
import { getDeviceCapabilities } from '@core/device/capabilities';
import { runDesktopBatchFolder } from '@core/desktop/tauriBatchBridge';
import { COMPRESSION_PRESETS } from '@core/engines/wasm/compressionProfiles';
import { documentStore } from '@core/memory/opfsStorage';
import {
  clearRecoverableSessionMeta,
  loadRecoverableSession,
  persistSessionBackup,
  removeRecoverableDocMeta,
  restoreFilesFromSession,
  type RecoverableDocMeta,
} from '@core/memory/sessionRecovery';
import { ThumbnailLruCache } from '@core/memory/thumbnailLruCache';
import { cloneBufferForTransfer } from '@core/memory/transferables';
import { PdfThumbnailRenderer } from '@core/rendering/thumbnailRenderer';
import {
  asDocumentId,
  asJobId,
  type DocumentId,
  type ImageInputItem,
  type JobId,
  type OperationResult,
  type PageReference,
  type PageRotation,
  type PdfInspectionReport,
  type SupportedImageMime,
} from '@core/types';
import type { SavedPipeline, ScannerFilter, ScannerImageFrame } from '@core/types.campus';
import type { ReceiptEntryInput } from '@core/types.everyday';
import type { DesktopBatchProgress } from '@core/types.v2';
import type { ActiveWorkspaceTool, UnifiedToolOperation } from '@core/types.unified';
import { loadSavedPipelines, savePipelines } from '@core/utils/pipelineStorage';
import {
  loadUserPreferences,
  recordRecentTool,
  saveUserPreferences,
  togglePinnedTool,
  type UserPreferences,
} from '@core/utils/preferencesStore';
import { pdfWorkerPool } from '@core/workers/workerPool';
import { useI18n } from '@i18n/I18nProvider';
import { offlineGuard, type OfflineGuardState } from '@pwa/offlineGuard';
import { registerPwaFileLaunchConsumer } from '@pwa/shareTarget';
import { BeforeAfterSlider } from '@ui/components/BeforeAfterSlider';
import type { CampusOptionsState } from '@ui/components/CampusToolPanels';
import { CommandPalette, type CommandPaletteItem } from '@ui/components/CommandPalette';
import type { EverydayOptionsState } from '@ui/components/EverydayToolPanels';
import { InspectionAlerts } from '@ui/components/InspectionAlerts';
import { IntentHome } from '@ui/components/IntentHome';
import { LightboxModal } from '@ui/components/LightboxModal';
import { PanicClearButton } from '@ui/components/PanicClearButton';
import { PrivacyBadge } from '@ui/components/PrivacyBadge';
import { QuickViewerModal } from '@ui/components/QuickViewerModal';
import { ResultCard } from '@ui/components/ResultCard';
import { ToolPanel, type ToolOptionsState } from '@ui/components/ToolPanel';
import { useUndoRedo } from '@ui/hooks/useUndoRedo';

interface LoadedDocument {
  readonly id: DocumentId;
  readonly report: PdfInspectionReport;
  readonly storage: 'memory' | 'opfs';
  readonly memoryBuffer?: ArrayBuffer;
}

interface SidebarToolSpec {
  readonly id: ActiveWorkspaceTool;
  readonly ar: string;
  readonly en: string;
  readonly keywords: string;
  readonly tag?: string;
}

const THEME_STORAGE_KEY = 'pdftoolbox.theme';
const GENERATOR_TOOLS = new Set<ActiveWorkspaceTool>(['images-to-pdf', 'camera-scanner', 'id-card-merge', 'receipts-binder', 'markdown-to-pdf']);
const READ_ONLY_TOOLS = new Set<ActiveWorkspaceTool>(['print-preflight', 'arabic-text-fixer', 'extract-images', 'extract-tables-csv', 'visual-diff', 'pdf-to-images']);
const MULTI_DOC_TOOLS = new Set<ActiveWorkspaceTool>(['merge', 'organize', 'visual-diff', 'replace-page', 'desktop-batch']);

const INITIAL_OPTIONS: ToolOptionsState = {
  preserveOutline: true,
  splitKind: 'ranges',
  splitRangeExpr: '1-1',
  splitInterval: 2,
  splitAsZip: true,
  compressionPreset: 'balanced',
  flattenForms: true,
  flattenAnnotations: true,
  removeScripts: true,
  metaTitle: '',
  metaAuthor: '',
  metaSubject: '',
  metaKeywords: '',
  paperSize: 'A4',
  orientation: 'auto',
  marginMm: 10,
  exportImageFormat: 'image/png',
  exportImageDpi: 150,
  exportImagesAsZip: true,
  userPassword: '',
  ownerPassword: '',
  unlockPassword: '',
  permissions: { allowPrinting: true, allowCopying: false, allowModifying: false, allowAnnotations: false },
  watermarkText: '',
  watermarkPosition: 'diagonal',
  watermarkOpacity: 0.25,
  watermarkFontSize: 42,
  enablePageNumbers: true,
  pageNumberFormat: 'arabic-indic',
  pageNumberTemplate: 'صفحة {n} من {total}',
  arabicFontName: null,
  batchInputDir: '',
  batchOutputDir: '',
  batchRecursive: true,
  batchOperationKind: 'compress',
};

const INITIAL_CAMPUS: CampusOptionsState = {
  nupSlidesPerPage: 4,
  nupIncludeNotes: true,
  nupOrientation: 'portrait',
  invertOnlyDark: true,
  invertDpi: 150,
  cropPaddingPt: 12,
  cropWhiteThreshold: 242,
  notePattern: 'ruled',
  noteInsertMode: 'after-each',
  noteInterval: 1,
  normalizeTargetSize: 'A4',
  normalizeOrientation: 'portrait',
  normalizeMarginMm: 8,
  targetSizeMb: 2,
  targetStripMetadata: true,
  coverDirection: 'ltr',
  coverUniversity: 'University Name',
  coverDepartment: 'Department',
  coverCourse: 'CS301',
  coverTitle: 'Project Report',
  coverStudentName: '',
  coverStudentId: '',
  coverInstructor: '',
  coverDate: new Date().toISOString().slice(0, 10),
  coverLogoName: null,
  bookmarks: [{ id: 'bm-1', title: 'Chapter 1: Introduction', pageNumber: 1 }],
  mixedSkipFirst: 1,
  mixedFrontMatterEnd: 3,
  mixedFrontStyle: 'roman',
  mixedMainDigits: 'western',
  sigPageNumber: 1,
  sigPlacement: 'bottom-end',
  sigWidthPt: 140,
  sigIncludeDate: true,
  arabicReverseVisual: false,
  arabicOutputFormat: 'txt',
  ocrLanguage: 'ara+eng',
  ocrDpi: 150,
  scannerFilter: 'whiteboard-clean',
  scannerCropInset: 0.04,
  scannerPaperSize: 'A4',
  blankWhiteRatio: 0.992,
  markdownText: '# Notes\n\n- Point 1\n- Point 2',
  markdownDirection: 'ltr',
  markdownPaperSize: 'A4',
  redactionBoxes: [{ pageIndex: 0, xRatio: 0.1, yRatio: 0.15, widthRatio: 0.35, heightRatio: 0.06 }],
  redactionDpi: 150,
  stripTopMm: 14,
  stripBottomMm: 14,
  stripLeftMm: 0,
  stripRightMm: 0,
  stripWhiteout: true,
  shareWatermarkText: 'Personal Study Notes',
  shareOwnerPassword: '',
  pipelineSteps: ['normalize-a4', 'wipe-metadata', 'compress-target-5mb'],
  pipelineSaveName: '',
};

const INITIAL_EVERYDAY: EverydayOptionsState = {
  idRealCardScale: true,
  idDrawCutGuides: true,
  idFrontName: null,
  idBackName: null,
  fillItems: [{ id: 'fill-1', pageNumber: 1, kind: 'text', text: 'Full Name', xRatio: 0.25, yRatio: 0.25, fontSize: 13 }],
  stampKind: 'true-copy',
  stampCustomLabel: '',
  stampPlacement: 'top-right',
  stampAllPages: true,
  stampTargetPage: 1,
  stampScale: 1,
  receiptsSummaryCover: true,
  qrPayload: 'https://github.com',
  qrCaption: 'Scan QR',
  qrPlacement: 'bottom-right',
  qrSizeMm: 28,
  qrPageNumber: 1,
  replaceTargetPage: 1,
  replaceSourcePage: 1,
  grayscaleDpi: 150,
  bookletRtlBinding: true,
};

function resolveInitialTheme(): 'dark' | 'light' {
  try {
    const saved = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (saved === 'dark' || saved === 'light') return saved;
  } catch { /* ignore */ }
  return window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
}

function makeJobId(): JobId {
  return asJobId(`job-${String(Date.now())}-${Math.random().toString(36).slice(2, 8)}`);
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${String(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function detectSupportedImageMime(file: File): SupportedImageMime | null {
  if (file.type === 'image/jpeg' || file.type === 'image/png' || file.type === 'image/webp') return file.type;
  const lower = file.name.toLowerCase();
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.webp')) return 'image/webp';
  return null;
}

export function App() {
  const { locale, dict, toggleLocale } = useI18n();
  const isAr = locale === 'ar';

  const capabilities = useMemo(() => getDeviceCapabilities(), []);
  const thumbnailCache = useMemo(() => new ThumbnailLruCache(capabilities.thumbnailCacheLimit), [capabilities.thumbnailCacheLimit]);
  const thumbnailRenderer = useMemo(() => new PdfThumbnailRenderer(), []);

  const [theme, setTheme] = useState<'dark' | 'light'>(resolveInitialTheme);
  const [guardState, setGuardState] = useState<OfflineGuardState>(() => offlineGuard.getState());
  const [prefs, setPrefs] = useState<UserPreferences>(loadUserPreferences);
  const [activeTool, setActiveTool] = useState<ActiveWorkspaceTool>('merge');

  const [docs, setDocs] = useState<readonly LoadedDocument[]>([]);
  const [selectedDocId, setSelectedDocId] = useState<DocumentId | null>(null);
  const [recoverableSession, setRecoverableSession] = useState<readonly RecoverableDocMeta[]>(() => loadRecoverableSession());
  const pagesHistory = useUndoRedo<readonly PageReference[]>([]);
  const workspacePages = pagesHistory.value;

  const [selectedPages, setSelectedPages] = useState<ReadonlySet<number>>(() => new Set());
  const [lastSelectedIdx, setLastSelectedIdx] = useState<number | null>(null);
  const [zoomIndex, setZoomIndex] = useState<number | null>(null);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [loadingSample, setLoadingSample] = useState(false);

  const [viewerTarget, setViewerTarget] = useState<{ readonly fileName: string; readonly buffer: ArrayBuffer } | null>(null);
  const [beforeAfterBuffers, setBeforeAfterBuffers] = useState<{ readonly before: ArrayBuffer; readonly after: ArrayBuffer } | null>(null);

  const [images, setImages] = useState<readonly ImageInputItem[]>([]);
  const [scannerFrames, setScannerFrames] = useState<readonly ScannerImageFrame[]>([]);
  const [receipts, setReceipts] = useState<readonly ReceiptEntryInput[]>([]);
  const [idFront, setIdFront] = useState<{ readonly mimeType: SupportedImageMime; readonly buffer: ArrayBuffer } | null>(null);
  const [idBack, setIdBack] = useState<{ readonly mimeType: SupportedImageMime; readonly buffer: ArrayBuffer } | null>(null);

  const [options, setOptions] = useState<ToolOptionsState>(INITIAL_OPTIONS);
  const [campus, setCampus] = useState<CampusOptionsState>(INITIAL_CAMPUS);
  const [everyday, setEveryday] = useState<EverydayOptionsState>(INITIAL_EVERYDAY);
  const [savedPipelines, setSavedPipelines] = useState<readonly SavedPipeline[]>(loadSavedPipelines);

  const [arabicFontBuffer, setArabicFontBuffer] = useState<ArrayBuffer | null>(null);
  const [coverLogo, setCoverLogo] = useState<{ readonly buffer: ArrayBuffer; readonly mimeType: 'image/png' | 'image/jpeg' } | null>(null);
  const [signaturePng, setSignaturePng] = useState<ArrayBuffer | null>(null);

  const [signatureConfirmed, setSignatureConfirmed] = useState(false);
  const [isDraggingFiles, setIsDraggingFiles] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  const [etaSeconds, setEtaSeconds] = useState<number | null>(null);
  const jobStartRef = useRef<number>(0);
  const [activeJobId, setActiveJobId] = useState<JobId | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [result, setResult] = useState<OperationResult | null>(null);
  const [lastComparedDocId, setLastComparedDocId] = useState<DocumentId | null>(null);
  const [desktopBatchProgress, setDesktopBatchProgress] = useState<DesktopBatchProgress | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const docsRef = useRef<readonly LoadedDocument[]>(docs);
  docsRef.current = docs;

  const targetDoc = useMemo(() => docs.find((d) => d.id === selectedDocId) ?? docs[0] ?? null, [docs, selectedDocId]);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try { window.localStorage.setItem(THEME_STORAGE_KEY, theme); } catch { /* ignore */ }
  }, [theme]);

  useEffect(() => { saveUserPreferences(prefs); }, [prefs]);

  useEffect(() => {
    offlineGuard.init();
    const unsub = offlineGuard.subscribe(setGuardState);
    return () => { unsub(); thumbnailCache.clearAll(); void thumbnailRenderer.closeAll(); };
  }, [thumbnailCache, thumbnailRenderer]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent): void => {
      const mod = e.ctrlKey || e.metaKey;
      if (!mod) return;
      const key = e.key.toLowerCase();
      if (key === 'k') { e.preventDefault(); setPaletteOpen((prev) => !prev); return; }
      const target = e.target;
      const isTextInput =
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        target instanceof HTMLSelectElement ||
        (target instanceof HTMLElement && target.isContentEditable);
      if (isTextInput) return;

      if (key === 'z' && !e.shiftKey && (activeTool === 'merge' || activeTool === 'organize')) { e.preventDefault(); pagesHistory.undo(); }
      else if ((key === 'y' || (key === 'z' && e.shiftKey)) && (activeTool === 'merge' || activeTool === 'organize')) { e.preventDefault(); pagesHistory.redo(); }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => { window.removeEventListener('keydown', onKeyDown); };
  }, [activeTool, pagesHistory]);

  const clearSensitivePasswords = useCallback(() => {
    setOptions((prev) =>
      prev.userPassword === '' && prev.ownerPassword === '' && prev.unlockPassword === ''
        ? prev
        : { ...prev, userPassword: '', ownerPassword: '', unlockPassword: '' },
    );
    setCampus((prev) => (prev.shareOwnerPassword === '' ? prev : { ...prev, shareOwnerPassword: '' }));
  }, []);

  const selectTool = useCallback((tool: ActiveWorkspaceTool) => {
    setActiveTool(tool);
    setResult(null);
    setLastComparedDocId(null);
    setErrorMsg(null);
    clearSensitivePasswords();
    setPrefs((prev) => ({ ...prev, recentTools: recordRecentTool(prev.recentTools, tool) }));
  }, [clearSensitivePasswords]);

  const updateOption = useCallback(<K extends keyof ToolOptionsState>(key: K, value: ToolOptionsState[K]) => { setOptions((prev) => ({ ...prev, [key]: value })); }, []);
  const updateCampus = useCallback(<K extends keyof CampusOptionsState>(key: K, value: CampusOptionsState[K]) => { setCampus((prev) => ({ ...prev, [key]: value })); }, []);
  const updateEveryday = useCallback(<K extends keyof EverydayOptionsState>(key: K, value: EverydayOptionsState[K]) => { setEveryday((prev) => ({ ...prev, [key]: value })); }, []);

  const loadDocumentBuffer = useCallback(async (docId: DocumentId): Promise<ArrayBuffer> => {
    const entry = docsRef.current.find((d) => d.id === docId);
    if (entry === undefined) throw new Error(`Document not found: ${docId}`);
    if (entry.storage === 'opfs') return documentStore.readAsArrayBuffer(docId);
    if (entry.memoryBuffer === undefined) throw new Error(`Missing in-memory buffer for ${docId}`);
    return cloneBufferForTransfer(entry.memoryBuffer);
  }, []);

  const loadActivePdfBuffer = useCallback(async (): Promise<ArrayBuffer | null> => {
    if (targetDoc === null) return null;
    return await loadDocumentBuffer(targetDoc.id);
  }, [loadDocumentBuffer, targetDoc]);

  const renderThumbnail = useCallback((page: PageReference, signal: AbortSignal): Promise<ImageBitmap> => thumbnailRenderer.renderPageBitmap(page, loadDocumentBuffer, signal, 170), [loadDocumentBuffer, thumbnailRenderer]);
  const renderHighRes = useCallback((page: PageReference, signal: AbortSignal): Promise<ImageBitmap> => thumbnailRenderer.renderPageBitmap(page, loadDocumentBuffer, signal, 720), [loadDocumentBuffer, thumbnailRenderer]);

  const ingestFiles = useCallback(
    async (files: readonly File[]) => {
      setErrorMsg(null);
      setResult(null);
      const newlyBackedUp: { readonly id: DocumentId; readonly fileName: string; readonly blob: Blob; readonly alreadyInOpfs: boolean }[] = [];

      for (const file of files) {
        if (file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf')) {
          const docId = asDocumentId(`doc-${String(Date.now())}-${Math.random().toString(36).slice(2, 7)}`);
          try {
            const useOpfs = file.size >= capabilities.opfsThresholdBytes;
            let loadedEntry: LoadedDocument;
            let alreadyInOpfs = false;

            if (useOpfs) {
              const written = await documentStore.writeFromBlob(docId, file);
              alreadyInOpfs = written.backend === 'opfs';
              const inspectionBuffer = await documentStore.readAsArrayBuffer(docId);
              const report = await pdfWorkerPool.inspect({ type: 'INSPECT_PDF', jobId: makeJobId(), documentId: docId, fileName: file.name, buffer: inspectionBuffer });
              loadedEntry = { id: docId, report, storage: 'opfs' };
            } else {
              const rawBuffer = await file.arrayBuffer();
              const report = await pdfWorkerPool.inspect({ type: 'INSPECT_PDF', jobId: makeJobId(), documentId: docId, fileName: file.name, buffer: cloneBufferForTransfer(rawBuffer) });
              loadedEntry = { id: docId, report, storage: 'memory', memoryBuffer: rawBuffer };
            }

            newlyBackedUp.push({ id: docId, fileName: file.name, blob: file, alreadyInOpfs });
            setDocs((prev) => [...prev, loadedEntry]);
            setSelectedDocId(docId);
            pagesHistory.set((prev) => {
              const added: PageReference[] = [];
              for (let p = 0; p < loadedEntry.report.pageCount; p += 1) added.push({ documentId: docId, sourcePageIndex: p, rotation: 0 });
              return [...prev, ...added];
            });
            if (loadedEntry.report.metadata.title !== null && options.metaTitle === '') updateOption('metaTitle', loadedEntry.report.metadata.title);
            if (loadedEntry.report.metadata.author !== null && options.metaAuthor === '') updateOption('metaAuthor', loadedEntry.report.metadata.author);
          } catch (err) {
            setErrorMsg(err instanceof Error ? err.message : dict.errors.unknownError);
          }
        } else {
          const imgMime = detectSupportedImageMime(file);
          if (imgMime !== null) {
            const buffer = await file.arrayBuffer();
            setImages((prev) => [...prev, { id: `img-${String(Date.now())}-${Math.random().toString(36).slice(2, 7)}`, fileName: file.name, mimeType: imgMime, buffer }]);
          } else {
            setErrorMsg(isAr ? `صيغة الملف "${file.name}" غير مدعومة. استخدم PDF أو صور JPG / PNG / WebP.` : `Unsupported file format "${file.name}". Please use PDF, JPEG, PNG, or WebP.`);
          }
        }
      }

      if (newlyBackedUp.length > 0) {
        setRecoverableSession([]);
        void persistSessionBackup(newlyBackedUp);
      }
    },
    [capabilities.opfsThresholdBytes, dict.errors.unknownError, isAr, options.metaAuthor, options.metaTitle, pagesHistory, updateOption],
  );

  useEffect(() => { registerPwaFileLaunchConsumer((sharedFiles) => { void ingestFiles(sharedFiles); }); }, [ingestFiles]);

  const handleLoadSamplePdf = useCallback(async () => {
    if (loadingSample) return;
    setLoadingSample(true);
    try {
      const { generateBuiltInSamplePdf } = await import('@core/utils/samplePdfGenerator');
      const sampleFile = await generateBuiltInSamplePdf();
      await ingestFiles([sampleFile]);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : dict.errors.unknownError);
    } finally {
      setLoadingSample(false);
    }
  }, [dict.errors.unknownError, ingestFiles, loadingSample]);

  const handleRestoreSession = useCallback(async () => {
    const restored = await restoreFilesFromSession(recoverableSession);
    setRecoverableSession([]);
    if (restored.length > 0) await ingestFiles(restored);
    else clearRecoverableSessionMeta();
  }, [ingestFiles, recoverableSession]);

  const handleFileInputChange = useCallback((e: ChangeEvent<HTMLInputElement>) => {
    const list = e.target.files;
    if (list !== null && list.length > 0) void ingestFiles(Array.from(list));
    e.target.value = '';
  }, [ingestFiles]);

  const handleDrop = useCallback((e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDraggingFiles(false);
    if (e.dataTransfer.files.length > 0) void ingestFiles(Array.from(e.dataTransfer.files));
  }, [ingestFiles]);

  const handleReorderPages = useCallback((fromIndex: number, toIndex: number) => {
    pagesHistory.set((prev) => {
      if (fromIndex < 0 || toIndex < 0 || fromIndex >= prev.length || toIndex >= prev.length) return prev;
      const next = [...prev];
      const [moved] = next.splice(fromIndex, 1);
      if (moved === undefined) return prev;
      next.splice(toIndex, 0, moved);
      return next;
    });
  }, [pagesHistory]);

  const handleRotatePage = useCallback((index: number) => {
    pagesHistory.set((prev) => prev.map((page, i) => (i === index ? { ...page, rotation: ((page.rotation + 90) % 360) as PageRotation } : page)));
  }, [pagesHistory]);

  const handleDeletePage = useCallback((index: number) => {
    pagesHistory.set((prev) => prev.filter((_, i) => i !== index));
    setSelectedPages(new Set());
  }, [pagesHistory]);

  const handleToggleSelectPage = useCallback((index: number, shiftKey: boolean) => {
    setSelectedPages((prev) => {
      const next = new Set(prev);
      if (shiftKey && lastSelectedIdx !== null) {
        for (let i = Math.min(lastSelectedIdx, index); i <= Math.max(lastSelectedIdx, index); i += 1) next.add(i);
      } else if (next.has(index)) next.delete(index);
      else next.add(index);
      return next;
    });
    setLastSelectedIdx(index);
  }, [lastSelectedIdx]);

  const handleSmartSelect = useCallback((mode: 'all' | 'none' | 'odd' | 'even' | 'invert') => {
    setSelectedPages((prev) => {
      const next = new Set<number>();
      if (mode === 'none') return next;
      for (let i = 0; i < workspacePages.length; i += 1) {
        if (mode === 'all') next.add(i);
        else if (mode === 'odd' && i % 2 === 0) next.add(i);
        else if (mode === 'even' && i % 2 === 1) next.add(i);
        else if (mode === 'invert' && !prev.has(i)) next.add(i);
      }
      return next;
    });
  }, [workspacePages.length]);

  const handleBulkRotateSelected = useCallback(() => {
    if (selectedPages.size === 0) return;
    pagesHistory.set((prev) => prev.map((page, i) => (selectedPages.has(i) ? { ...page, rotation: ((page.rotation + 90) % 360) as PageRotation } : page)));
  }, [pagesHistory, selectedPages]);

  const handleBulkDeleteSelected = useCallback(() => {
    if (selectedPages.size === 0) return;
    pagesHistory.set((prev) => prev.filter((_, i) => !selectedPages.has(i)));
    setSelectedPages(new Set());
  }, [pagesHistory, selectedPages]);

  const removeDocument = useCallback(async (docId: DocumentId) => {
    thumbnailCache.clearDocument(docId);
    await thumbnailRenderer.closeDocument(docId);
    await documentStore.remove(docId);
    removeRecoverableDocMeta(docId);
    setDocs((prev) => {
      const next = prev.filter((d) => d.id !== docId);
      setSelectedDocId((curr) => (curr === docId ? (next[0]?.id ?? null) : curr));
      return next;
    });
    pagesHistory.mapAll((snapshot) => snapshot.filter((p) => p.documentId !== docId));
    setSelectedPages(new Set());
  }, [pagesHistory, thumbnailCache, thumbnailRenderer]);

  const clearWorkspace = useCallback(async () => {
    thumbnailCache.clearAll();
    await thumbnailRenderer.closeAll();
    await documentStore.clearAll();
    clearRecoverableSessionMeta();
    clearSensitivePasswords();
    setRecoverableSession([]);
    setDocs([]);
    setSelectedDocId(null);
    pagesHistory.reset([]);
    setSelectedPages(new Set());
    setImages([]);
    setScannerFrames([]);
    setReceipts([]);
    setIdFront(null);
    setIdBack(null);
    setArabicFontBuffer(null);
    setCoverLogo(null);
    setSignaturePng(null);
    setOptions((prev) => ({ ...prev, arabicFontName: null, metaTitle: '', metaAuthor: '', metaSubject: '', metaKeywords: '' }));
    setCampus((prev) => ({ ...prev, coverLogoName: null }));
    setEveryday((prev) => ({ ...prev, idFrontName: null, idBackName: null }));
    setResult(null);
    setLastComparedDocId(null);
    setErrorMsg(null);
    setSignatureConfirmed(false);
  }, [clearSensitivePasswords, pagesHistory, thumbnailCache, thumbnailRenderer]);

  const toolModifiesSignedPdf = useMemo(() => {
    if (GENERATOR_TOOLS.has(activeTool) || READ_ONLY_TOOLS.has(activeTool) || activeTool === 'desktop-batch') return false;
    if (activeTool === 'merge' || activeTool === 'organize') return docs.some((d) => d.report.hasDigitalSignature);
    if (activeTool === 'replace-page') return (docs[0]?.report.hasDigitalSignature ?? false) || (docs[1]?.report.hasDigitalSignature ?? false);
    return targetDoc?.report.hasDigitalSignature ?? false;
  }, [activeTool, docs, targetDoc]);

  const totalLoadedBytes = useMemo(() => docs.reduce((sum, d) => sum + d.report.fileSizeBytes, 0), [docs]);
  const isHeavyForDevice = capabilities.isMobile && totalLoadedBytes >= 35 * 1024 * 1024;

  const executeTool = useCallback(
    async (wipeMetadata = false) => {
      if (activeTool === 'desktop-batch') return;
      if (toolModifiesSignedPdf && !signatureConfirmed) {
        setErrorMsg(isAr ? 'يرجى تأكيد تنبيه التوقيع الرقمي أولاً.' : 'Please acknowledge the digital signature notice first.');
        return;
      }

      setErrorMsg(null);
      setResult(null);
      setLastComparedDocId(null);

      const primaryDoc = targetDoc;
      const firstDoc = docs[0];
      const secondDoc = docs[1];
      const sourceBuffers = {} as Record<DocumentId, ArrayBuffer>;
      let operation: UnifiedToolOperation;
      let compareCandidateId: DocumentId | null = null;

      const loadNeeded = async (ids: readonly DocumentId[]): Promise<void> => {
        for (const id of new Set(ids)) sourceBuffers[id] = await loadDocumentBuffer(id);
      };

      const baseName = primaryDoc?.report.fileName.replace(/\.pdf$/i, '') ?? 'document';

      switch (activeTool) {
        case 'id-card-merge':
          if (idFront === null || idBack === null) { setErrorMsg(isAr ? 'اختر صورتي الوجه الأمامي والخلفي للبطاقة.' : 'Select both front and back ID card photos.'); return; }
          operation = { tool: 'id-card-merge', frontImage: { mimeType: idFront.mimeType, buffer: cloneBufferForTransfer(idFront.buffer) }, backImage: { mimeType: idBack.mimeType, buffer: cloneBufferForTransfer(idBack.buffer) }, realCardScale: everyday.idRealCardScale, drawCutGuides: everyday.idDrawCutGuides, outputFileName: 'id-card-a4.pdf' };
          break;
        case 'type-and-fill':
          if (primaryDoc === null) return;
          await loadNeeded([primaryDoc.id]); compareCandidateId = primaryDoc.id;
          operation = { tool: 'type-and-fill', documentId: primaryDoc.id, items: everyday.fillItems, ...(arabicFontBuffer !== null ? { arabicFontBytes: cloneBufferForTransfer(arabicFontBuffer) } : {}), outputFileName: `filled-${primaryDoc.report.fileName}` };
          break;
        case 'quick-stamp':
          if (primaryDoc === null) return;
          await loadNeeded([primaryDoc.id]); compareCandidateId = primaryDoc.id;
          operation = { tool: 'quick-stamp', documentId: primaryDoc.id, stampKind: everyday.stampKind, ...(everyday.stampCustomLabel.trim().length > 0 ? { customLabel: everyday.stampCustomLabel } : {}), placement: everyday.stampPlacement, applyToAllPages: everyday.stampAllPages, targetPageNumber: everyday.stampTargetPage, scale: everyday.stampScale, ...(arabicFontBuffer !== null ? { arabicFontBytes: cloneBufferForTransfer(arabicFontBuffer) } : {}), outputFileName: `stamped-${primaryDoc.report.fileName}` };
          break;
        case 'receipts-binder':
          if (receipts.length === 0) return;
          operation = { tool: 'receipts-binder', receipts: receipts.map((r) => ({ ...r, buffer: cloneBufferForTransfer(r.buffer) })), includeSummaryCover: everyday.receiptsSummaryCover, ...(arabicFontBuffer !== null ? { arabicFontBytes: cloneBufferForTransfer(arabicFontBuffer) } : {}), outputFileName: 'receipts-binder.pdf' };
          break;
        case 'qr-stamper':
          if (primaryDoc === null) return;
          await loadNeeded([primaryDoc.id]); compareCandidateId = primaryDoc.id;
          operation = { tool: 'qr-stamper', documentId: primaryDoc.id, payload: everyday.qrPayload, caption: everyday.qrCaption, placement: everyday.qrPlacement, sizeMm: everyday.qrSizeMm, pageNumber: everyday.qrPageNumber, outputFileName: `qr-${primaryDoc.report.fileName}` };
          break;
        case 'replace-page':
          if (firstDoc === undefined || secondDoc === undefined) { setErrorMsg(isAr ? 'ارفع الملف الأساسي ثم الملف البديل لاستبدال الصفحة.' : 'Load both main PDF and replacement PDF.'); return; }
          await loadNeeded([firstDoc.id, secondDoc.id]); compareCandidateId = firstDoc.id;
          operation = { tool: 'replace-page', baseDocumentId: firstDoc.id, replacementDocumentId: secondDoc.id, targetPageNumber: everyday.replaceTargetPage, replacementSourcePage: everyday.replaceSourcePage, outputFileName: `replaced-${firstDoc.report.fileName}` };
          break;
        case 'reverse-pages':
          if (primaryDoc === null) return;
          await loadNeeded([primaryDoc.id]); compareCandidateId = primaryDoc.id;
          operation = { tool: 'reverse-pages', documentId: primaryDoc.id, outputFileName: `reversed-${primaryDoc.report.fileName}` };
          break;
        case 'grayscale-pdf':
          if (primaryDoc === null) return;
          await loadNeeded([primaryDoc.id]); compareCandidateId = primaryDoc.id;
          operation = { tool: 'grayscale-pdf', documentId: primaryDoc.id, dpi: everyday.grayscaleDpi, outputFileName: `grayscale-${primaryDoc.report.fileName}` };
          break;
        case 'booklet-maker':
          if (primaryDoc === null) return;
          await loadNeeded([primaryDoc.id]); compareCandidateId = primaryDoc.id;
          operation = { tool: 'booklet-maker', documentId: primaryDoc.id, rtlBinding: everyday.bookletRtlBinding, outputFileName: `booklet-${primaryDoc.report.fileName}` };
          break;
        case 'strip-hyperlinks':
          if (primaryDoc === null) return;
          await loadNeeded([primaryDoc.id]); compareCandidateId = primaryDoc.id;
          operation = { tool: 'strip-hyperlinks', documentId: primaryDoc.id, outputFileName: `no-links-${primaryDoc.report.fileName}` };
          break;
        case 'images-to-pdf':
          if (images.length === 0) return;
          operation = { tool: 'images-to-pdf', images: images.map((img) => ({ ...img, buffer: cloneBufferForTransfer(img.buffer) })), paperSize: options.paperSize, orientation: options.orientation, marginMm: options.marginMm, outputFileName: 'images-converted.pdf' };
          break;
        case 'camera-scanner':
          if (scannerFrames.length === 0) return;
          operation = { tool: 'camera-scanner', frames: scannerFrames.map((f) => ({ ...f, buffer: cloneBufferForTransfer(f.buffer) })), paperSize: campus.scannerPaperSize, outputFileName: 'scanned-notes.pdf' };
          break;
        case 'markdown-to-pdf':
          operation = { tool: 'markdown-to-pdf', markdown: campus.markdownText, direction: campus.markdownDirection, paperSize: campus.markdownPaperSize, ...(arabicFontBuffer !== null ? { arabicFontBytes: cloneBufferForTransfer(arabicFontBuffer) } : {}), outputFileName: 'study-notes.pdf' };
          break;
        case 'academic-cover':
          if (primaryDoc !== null) { await loadNeeded([primaryDoc.id]); compareCandidateId = primaryDoc.id; }
          operation = {
            tool: 'academic-cover',
            ...(primaryDoc !== null ? { documentId: primaryDoc.id } : {}),
            direction: campus.coverDirection, university: campus.coverUniversity, department: campus.coverDepartment, course: campus.coverCourse,
            title: campus.coverTitle, studentName: campus.coverStudentName, studentId: campus.coverStudentId, instructor: campus.coverInstructor, dateText: campus.coverDate,
            ...(arabicFontBuffer !== null ? { arabicFontBytes: cloneBufferForTransfer(arabicFontBuffer) } : {}),
            ...(coverLogo !== null ? { logoBytes: cloneBufferForTransfer(coverLogo.buffer), logoMimeType: coverLogo.mimeType } : {}),
            outputFileName: primaryDoc !== null ? `covered-${primaryDoc.report.fileName}` : 'academic-cover.pdf',
          };
          break;
        case 'merge': {
          if (workspacePages.length === 0) return;
          await loadNeeded(workspacePages.map((p) => p.documentId));
          const titles = {} as Record<DocumentId, string>;
          for (const d of docs) titles[d.id] = d.report.fileName;
          compareCandidateId = docs[0]?.id ?? null;
          operation = { tool: 'merge', pages: workspacePages, preserveOutline: options.preserveOutline, documentTitles: titles, outputFileName: 'merged.pdf' };
          break;
        }
        case 'organize':
          if (primaryDoc === null || workspacePages.length === 0) return;
          await loadNeeded(workspacePages.map((p) => p.documentId)); compareCandidateId = primaryDoc.id;
          operation = { tool: 'organize', documentId: primaryDoc.id, pages: workspacePages, outputFileName: `organized-${primaryDoc.report.fileName}` };
          break;
        case 'split': {
          if (primaryDoc === null) return;
          await loadNeeded([primaryDoc.id]);
          const mode = options.splitKind === 'ranges' ? ({ kind: 'ranges', expression: options.splitRangeExpr } as const) : options.splitKind === 'every-n' ? ({ kind: 'every-n', interval: options.splitInterval } as const) : ({ kind: 'extract-all' } as const);
          operation = { tool: 'split', documentId: primaryDoc.id, mode, outputAsZip: options.splitAsZip, outputBaseName: baseName };
          break;
        }
        case 'compress':
          if (primaryDoc === null) return;
          await loadNeeded([primaryDoc.id]); compareCandidateId = primaryDoc.id;
          operation = { tool: 'compress', documentId: primaryDoc.id, profile: COMPRESSION_PRESETS[options.compressionPreset], outputFileName: `compressed-${primaryDoc.report.fileName}` };
          break;
        case 'flatten':
          if (primaryDoc === null) return;
          await loadNeeded([primaryDoc.id]); compareCandidateId = primaryDoc.id;
          operation = { tool: 'flatten', documentId: primaryDoc.id, flattenForms: options.flattenForms, flattenAnnotations: options.flattenAnnotations, removeScripts: options.removeScripts, outputFileName: `sanitized-${primaryDoc.report.fileName}` };
          break;
        case 'metadata':
          if (primaryDoc === null) return;
          await loadNeeded([primaryDoc.id]); compareCandidateId = primaryDoc.id;
          operation = wipeMetadata
            ? { tool: 'metadata', documentId: primaryDoc.id, mode: 'wipe-all', outputFileName: `privacy-clean-${primaryDoc.report.fileName}` }
            : { tool: 'metadata', documentId: primaryDoc.id, mode: 'update', metadata: { title: options.metaTitle, author: options.metaAuthor, subject: options.metaSubject, keywords: options.metaKeywords.split(',').map((k) => k.trim()).filter((k) => k.length > 0) }, outputFileName: `metadata-${primaryDoc.report.fileName}` };
          break;
        case 'pdf-to-images':
          if (primaryDoc === null) return;
          await loadNeeded([primaryDoc.id]);
          operation = { tool: 'pdf-to-images', documentId: primaryDoc.id, format: options.exportImageFormat, quality: 0.9, dpi: options.exportImageDpi, outputAsZip: options.exportImagesAsZip, outputBaseName: baseName };
          break;
        case 'encrypt':
          if (primaryDoc === null) return;
          if (options.userPassword.trim() === '') { setErrorMsg(isAr ? 'أدخل كلمة مرور.' : 'Enter a password.'); return; }
          await loadNeeded([primaryDoc.id]);
          operation = { tool: 'encrypt', documentId: primaryDoc.id, userPassword: options.userPassword, ownerPassword: options.ownerPassword, permissions: options.permissions, outputFileName: `encrypted-${primaryDoc.report.fileName}` };
          break;
        case 'unlock':
          if (primaryDoc === null) return;
          await loadNeeded([primaryDoc.id]);
          operation = { tool: 'unlock', documentId: primaryDoc.id, password: options.unlockPassword, outputFileName: `unlocked-${primaryDoc.report.fileName}` };
          break;
        case 'watermark-and-number':
          if (primaryDoc === null) return;
          if (arabicFontBuffer === null) { setErrorMsg(isAr ? 'اختر ملف خط عربي (.ttf).' : 'Choose a local .ttf/.otf font first.'); return; }
          await loadNeeded([primaryDoc.id]); compareCandidateId = primaryDoc.id;
          operation = {
            tool: 'watermark-and-number', documentId: primaryDoc.id, arabicFontBytes: cloneBufferForTransfer(arabicFontBuffer),
            ...(options.watermarkText.trim().length > 0 ? { watermark: { text: options.watermarkText, fontSize: options.watermarkFontSize, opacity: options.watermarkOpacity, position: options.watermarkPosition, colorRgb: [0.35, 0.35, 0.45] as const } } : {}),
            ...(options.enablePageNumbers ? { pageNumbers: { startAt: 1, format: options.pageNumberFormat, template: options.pageNumberTemplate, fontSize: 11, marginBottomPt: 22 } } : {}),
            outputFileName: `watermarked-${primaryDoc.report.fileName}`,
          };
          break;
        case 'nup-handout':
          if (primaryDoc === null) return;
          await loadNeeded([primaryDoc.id]); compareCandidateId = primaryDoc.id;
          operation = { tool: 'nup-handout', documentId: primaryDoc.id, slidesPerPage: campus.nupSlidesPerPage, includeNotesLines: campus.nupIncludeNotes, orientation: campus.nupOrientation, outputFileName: `handout-${String(campus.nupSlidesPerPage)}up-${primaryDoc.report.fileName}` };
          break;
        case 'invert-dark-slides':
          if (primaryDoc === null) return;
          await loadNeeded([primaryDoc.id]); compareCandidateId = primaryDoc.id;
          operation = { tool: 'invert-dark-slides', documentId: primaryDoc.id, autoDetectOnlyDark: campus.invertOnlyDark, dpi: campus.invertDpi, outputFileName: `print-light-${primaryDoc.report.fileName}` };
          break;
        case 'auto-crop':
          if (primaryDoc === null) return;
          await loadNeeded([primaryDoc.id]); compareCandidateId = primaryDoc.id;
          operation = { tool: 'auto-crop', documentId: primaryDoc.id, paddingPt: campus.cropPaddingPt, whiteThreshold: campus.cropWhiteThreshold, outputFileName: `cropped-${primaryDoc.report.fileName}` };
          break;
        case 'insert-note-pages':
          if (primaryDoc === null) return;
          await loadNeeded([primaryDoc.id]); compareCandidateId = primaryDoc.id;
          operation = { tool: 'insert-note-pages', documentId: primaryDoc.id, pattern: campus.notePattern, mode: campus.noteInsertMode, interval: campus.noteInterval, outputFileName: `notes-${primaryDoc.report.fileName}` };
          break;
        case 'extract-annotated':
          if (primaryDoc === null) return;
          await loadNeeded([primaryDoc.id]); compareCandidateId = primaryDoc.id;
          operation = { tool: 'extract-annotated', documentId: primaryDoc.id, outputFileName: `highlighted-${primaryDoc.report.fileName}` };
          break;
        case 'normalize-pages':
          if (primaryDoc === null) return;
          await loadNeeded([primaryDoc.id]); compareCandidateId = primaryDoc.id;
          operation = { tool: 'normalize-pages', documentId: primaryDoc.id, targetSize: campus.normalizeTargetSize, orientation: campus.normalizeOrientation, marginMm: campus.normalizeMarginMm, outputFileName: `normalized-${campus.normalizeTargetSize}-${primaryDoc.report.fileName}` };
          break;
        case 'compress-target-size':
          if (primaryDoc === null) return;
          await loadNeeded([primaryDoc.id]); compareCandidateId = primaryDoc.id;
          operation = { tool: 'compress-target-size', documentId: primaryDoc.id, targetMaxBytes: Math.round(campus.targetSizeMb * 1024 * 1024), stripMetadata: campus.targetStripMetadata, outputFileName: `under-${String(campus.targetSizeMb)}mb-${primaryDoc.report.fileName}` };
          break;
        case 'edit-bookmarks':
          if (primaryDoc === null) return;
          await loadNeeded([primaryDoc.id]);
          operation = { tool: 'edit-bookmarks', documentId: primaryDoc.id, bookmarks: campus.bookmarks, outputFileName: `bookmarked-${primaryDoc.report.fileName}` };
          break;
        case 'mixed-numbering':
          if (primaryDoc === null) return;
          await loadNeeded([primaryDoc.id]); compareCandidateId = primaryDoc.id;
          operation = { tool: 'mixed-numbering', documentId: primaryDoc.id, skipFirstPages: campus.mixedSkipFirst, frontMatterEndPage: campus.mixedFrontMatterEnd, frontMatterStyle: campus.mixedFrontStyle, mainDigitStyle: campus.mixedMainDigits, ...(arabicFontBuffer !== null ? { arabicFontBytes: cloneBufferForTransfer(arabicFontBuffer) } : {}), outputFileName: `numbered-${primaryDoc.report.fileName}` };
          break;
        case 'sign-handwritten':
          if (primaryDoc === null) return;
          if (signaturePng === null) { setErrorMsg(isAr ? 'ارسم توقيعك أو ارفع PNG أولاً.' : 'Draw or upload a signature first.'); return; }
          await loadNeeded([primaryDoc.id]); compareCandidateId = primaryDoc.id;
          operation = { tool: 'sign-handwritten', documentId: primaryDoc.id, signaturePngBytes: cloneBufferForTransfer(signaturePng), pageNumber: campus.sigPageNumber, placement: campus.sigPlacement, widthPt: campus.sigWidthPt, includeDateStamp: campus.sigIncludeDate, outputFileName: `signed-${primaryDoc.report.fileName}` };
          break;
        case 'arabic-text-fixer':
          if (primaryDoc === null) return;
          await loadNeeded([primaryDoc.id]);
          operation = { tool: 'arabic-text-fixer', documentId: primaryDoc.id, reverseVisualRtlRuns: campus.arabicReverseVisual, outputFormat: campus.arabicOutputFormat, outputFileName: `${baseName}-fixed.${campus.arabicOutputFormat}` };
          break;
        case 'offline-ocr':
          if (primaryDoc === null) return;
          await loadNeeded([primaryDoc.id]);
          operation = { tool: 'offline-ocr', documentId: primaryDoc.id, language: campus.ocrLanguage, dpi: campus.ocrDpi, outputFileName: `searchable-${primaryDoc.report.fileName}` };
          break;
        case 'remove-blank-pages':
          if (primaryDoc === null) return;
          await loadNeeded([primaryDoc.id]); compareCandidateId = primaryDoc.id;
          operation = { tool: 'remove-blank-pages', documentId: primaryDoc.id, whiteRatioThreshold: campus.blankWhiteRatio, outputFileName: `no-blanks-${primaryDoc.report.fileName}` };
          break;
        case 'extract-images':
          if (primaryDoc === null) return;
          await loadNeeded([primaryDoc.id]);
          operation = { tool: 'extract-images', documentId: primaryDoc.id, outputBaseName: baseName };
          break;
        case 'extract-tables-csv':
          if (primaryDoc === null) return;
          await loadNeeded([primaryDoc.id]);
          operation = { tool: 'extract-tables-csv', documentId: primaryDoc.id, outputFileName: `${baseName}-tables.csv` };
          break;
        case 'visual-diff':
          if (firstDoc === undefined || secondDoc === undefined) { setErrorMsg(isAr ? 'ارفع ملفي PDF للمقارنة.' : 'Load two PDF files to compare.'); return; }
          await loadNeeded([firstDoc.id, secondDoc.id]);
          operation = { tool: 'visual-diff', documentAId: firstDoc.id, documentBId: secondDoc.id, outputFileName: `visual-diff-${baseName}.pdf` };
          break;
        case 'true-redaction':
          if (primaryDoc === null) return;
          await loadNeeded([primaryDoc.id]); compareCandidateId = primaryDoc.id;
          operation = { tool: 'true-redaction', documentId: primaryDoc.id, boxes: campus.redactionBoxes, dpi: campus.redactionDpi, outputFileName: `redacted-${primaryDoc.report.fileName}` };
          break;
        case 'print-preflight':
          if (primaryDoc === null) return;
          await loadNeeded([primaryDoc.id]);
          operation = { tool: 'print-preflight', documentId: primaryDoc.id };
          break;
        case 'strip-header-footer':
          if (primaryDoc === null) return;
          await loadNeeded([primaryDoc.id]); compareCandidateId = primaryDoc.id;
          operation = { tool: 'strip-header-footer', documentId: primaryDoc.id, topMm: campus.stripTopMm, bottomMm: campus.stripBottomMm, leftMm: campus.stripLeftMm, rightMm: campus.stripRightMm, whiteoutInsteadOfCrop: campus.stripWhiteout, outputFileName: `trimmed-${primaryDoc.report.fileName}` };
          break;
        case 'share-safe-preset':
          if (primaryDoc === null) return;
          await loadNeeded([primaryDoc.id]);
          operation = { tool: 'share-safe-preset', documentId: primaryDoc.id, watermarkText: campus.shareWatermarkText, ownerPassword: campus.shareOwnerPassword, ...(arabicFontBuffer !== null ? { arabicFontBytes: cloneBufferForTransfer(arabicFontBuffer) } : {}), outputFileName: `share-safe-${primaryDoc.report.fileName}` };
          break;
        case 'run-pipeline':
          if (primaryDoc === null) return;
          await loadNeeded([primaryDoc.id]); compareCandidateId = primaryDoc.id;
          operation = { tool: 'run-pipeline', documentId: primaryDoc.id, steps: campus.pipelineSteps, outputFileName: `pipeline-${primaryDoc.report.fileName}` };
          break;
      }

      const jobId = makeJobId();
      setActiveJobId(jobId);
      setProgress(0);
      setEtaSeconds(null);
      jobStartRef.current = performance.now();

      try {
        const opResult = await pdfWorkerPool.execute(
          { type: 'EXECUTE_OPERATION', jobId, operation, sourceBuffers },
          (pct) => {
            setProgress(pct);
            if (pct >= 8 && pct < 100) {
              const elapsedSec = (performance.now() - jobStartRef.current) / 1000;
              setEtaSeconds(Math.max(1, Math.round((elapsedSec / pct) * (100 - pct))));
            } else if (pct >= 100) {
              setEtaSeconds(0);
            }
          },
        );
        setResult(opResult);
        setLastComparedDocId(compareCandidateId);
        if (activeTool === 'encrypt' || activeTool === 'unlock' || activeTool === 'share-safe-preset') {
          clearSensitivePasswords();
        }
      } catch (err) {
        const errObj = err as { readonly message?: string };
        setErrorMsg(errObj.message ?? dict.errors.unknownError);
      } finally {
        setActiveJobId(null);
        setProgress(null);
        setEtaSeconds(null);
      }
    },
    [activeTool, arabicFontBuffer, campus, clearSensitivePasswords, coverLogo, dict.errors.unknownError, docs, everyday, idBack, idFront, images, isAr, loadDocumentBuffer, options, receipts, scannerFrames, signatureConfirmed, signaturePng, targetDoc, toolModifiesSignedPdf, workspacePages],
  );

  const handleRunDesktopBatch = useCallback(async () => {
    setErrorMsg(null);
    setDesktopBatchProgress(null);
    try {
      const summary = await runDesktopBatchFolder(
        { inputDir: options.batchInputDir, outputDir: options.batchOutputDir, recursive: options.batchRecursive, maxConcurrency: capabilities.maxWorkers, operationKind: options.batchOperationKind },
        async (fileName, buffer) => {
          const docId = asDocumentId(`batch-${fileName}-${String(Date.now())}`);
          const operation: UnifiedToolOperation =
            options.batchOperationKind === 'compress'
              ? { tool: 'compress', documentId: docId, profile: COMPRESSION_PRESETS.balanced, outputFileName: fileName }
              : options.batchOperationKind === 'flatten'
                ? { tool: 'flatten', documentId: docId, flattenForms: true, flattenAnnotations: true, removeScripts: true, outputFileName: fileName }
                : { tool: 'metadata', documentId: docId, mode: 'wipe-all', outputFileName: fileName };
          const res = await pdfWorkerPool.execute({ type: 'EXECUTE_OPERATION', jobId: makeJobId(), operation, sourceBuffers: { [docId]: buffer } });
          const first = res.artifacts[0];
          if (first === undefined) throw new Error('Empty batch output.');
          return first.buffer;
        },
        setDesktopBatchProgress,
      );
      setDesktopBatchProgress(summary);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : dict.errors.unknownError);
    }
  }, [capabilities.maxWorkers, dict.errors.unknownError, options]);

  const toolGroups = useMemo(
    (): readonly { readonly titleAr: string; readonly titleEn: string; readonly items: readonly SidebarToolSpec[] }[] => [
      {
        titleAr: 'المعاملات اليومية (جديد)',
        titleEn: 'Everyday Tasks (New)',
        items: [
          { id: 'id-card-merge', ar: 'دمج وجهي البطاقة (A4)', en: 'ID Card Front & Back', keywords: 'id card license هوية بطاقة' },
          { id: 'type-and-fill', ar: 'كتابة وتعبئة النماذج', en: 'Type & Fill Anywhere', keywords: 'fill form checkmark تعبئة نموذج' },
          { id: 'quick-stamp', ar: 'الأختام السريعة الجاهزة', en: 'Quick Stamps', keywords: 'stamp paid approved ختم مدفوع' },
          { id: 'receipts-binder', ar: 'تجميع الفواتير والإيصالات', en: 'Receipts Binder', keywords: 'receipts invoice expenses فواتير' },
          { id: 'qr-stamper', ar: 'إضافة رمز QR محلياً', en: 'Offline QR Stamper', keywords: 'qr barcode link كيو آر' },
          { id: 'replace-page', ar: 'استبدال صفحة واحدة', en: 'Replace Single Page', keywords: 'replace swap page استبدال صفحة' },
          { id: 'reverse-pages', ar: 'عكس ترتيب الصفحات', en: 'Reverse Page Order', keywords: 'reverse flip order عكس ترتيب' },
          { id: 'grayscale-pdf', ar: 'تحويل لأبيض وأسود', en: 'Grayscale Converter', keywords: 'grayscale bw ink أبيض وأسود' },
          { id: 'booklet-maker', ar: 'صانع الكتيّبات المطوية', en: 'Booklet Maker', keywords: 'booklet fold saddle كتيب' },
          { id: 'strip-hyperlinks', ar: 'إزالة الروابط التشعبية', en: 'Strip Hyperlinks', keywords: 'links url strip روابط' },
        ],
      },
      {
        titleAr: 'الأدوات الأساسية (v1.0)',
        titleEn: 'Core Tools (v1.0)',
        items: [
          { id: 'merge', ar: dict.tools.merge, en: dict.tools.merge, keywords: 'merge combine دمج' },
          { id: 'split', ar: dict.tools.split, en: dict.tools.split, keywords: 'split extract تقسيم' },
          { id: 'organize', ar: dict.tools.organize, en: dict.tools.organize, keywords: 'organize rotate تنظيم تدوير' },
          { id: 'compress', ar: dict.tools.compress, en: dict.tools.compress, keywords: 'compress dpi ضغط' },
          { id: 'flatten', ar: dict.tools.flatten, en: dict.tools.flatten, keywords: 'flatten sanitize تعقيم' },
          { id: 'metadata', ar: dict.tools.metadata, en: dict.tools.metadata, keywords: 'metadata wipe بيانات' },
          { id: 'images-to-pdf', ar: dict.tools.imagesToPdf, en: dict.tools.imagesToPdf, keywords: 'images jpg png صور' },
          { id: 'pdf-to-images', ar: dict.tools.pdfToImages, en: dict.tools.pdfToImages, keywords: 'pdf to png صور' },
        ],
      },
      {
        titleAr: 'المحاضرات والمذاكرة (1–6)',
        titleEn: 'Study & Slides (1–6)',
        items: [
          { id: 'nup-handout', ar: 'تجميع الشرائح N-up', en: 'N-up Slides & Notes', keywords: 'nup handout slides شرائح' },
          { id: 'invert-dark-slides', ar: 'عكس الشرائح الداكنة', en: 'Invert Dark Slides', keywords: 'dark invert ink عكس' },
          { id: 'auto-crop', ar: 'قص الهوامش البيضاء', en: 'Smart Auto-Crop', keywords: 'crop trim قص' },
          { id: 'insert-note-pages', ar: 'إدراج صفحات ملاحظات', en: 'Insert Note Pages', keywords: 'ruled grid notes مسطر' },
          { id: 'extract-annotated', ar: 'استخراج المظلّلة فقط', en: 'Extract Highlighted', keywords: 'highlight exam تظليل' },
          { id: 'normalize-pages', ar: 'توحيد مقاسات A4', en: 'Normalize Sizes', keywords: 'normalize a4 توحيد' },
        ],
      },
      {
        titleAr: 'الواجبات والأبحاث (7–12)',
        titleEn: 'LMS & Theses (7–12)',
        items: [
          { id: 'compress-target-size', ar: 'ضغط لحجم محدد (MB)', en: 'Target Size Compress', keywords: 'moodle mb target موودل' },
          { id: 'academic-cover', ar: 'صفحة الغلاف الجامعي', en: 'Academic Cover', keywords: 'cover thesis غلاف' },
          { id: 'edit-bookmarks', ar: 'محرر الفهرس (TOC)', en: 'Bookmarks Editor', keywords: 'toc bookmarks فهرس' },
          { id: 'mixed-numbering', ar: 'ترقيم أكاديمي مختلط', en: 'Mixed Numbering', keywords: 'roman abjad ترقيم' },
          { id: 'sign-handwritten', ar: 'توقيع يدوي + تاريخ', en: 'Handwritten Sign', keywords: 'sign draw توقيع' },
          { id: 'arabic-text-fixer', ar: 'إصلاح النص العربي', en: 'Arabic Text Fixer', keywords: 'arabic rtl text عربي' },
        ],
      },
      {
        titleAr: 'المسح وـ OCR والاستخراج (13–18)',
        titleEn: 'Scan, OCR & Extract (13–18)',
        items: [
          { id: 'offline-ocr', ar: 'تعرّف ضوئي Offline OCR', en: 'Offline OCR', keywords: 'ocr tesseract تعرّف' },
          { id: 'camera-scanner', ar: 'ماسح الكاميرا والسبورة', en: 'Camera Scanner', keywords: 'camera scan كاميرا' },
          { id: 'remove-blank-pages', ar: 'حذف الصفحات الفارغة', en: 'Remove Blanks', keywords: 'blank duplex فارغة' },
          { id: 'extract-images', ar: 'استخراج الصور المضمّنة', en: 'Extract Images', keywords: 'extract images استخراج' },
          { id: 'extract-tables-csv', ar: 'استخراج الجداول CSV', en: 'Tables to CSV', keywords: 'csv excel جدول' },
          { id: 'markdown-to-pdf', ar: 'Markdown إلى PDF', en: 'Markdown to PDF', keywords: 'markdown notes ملخص' },
        ],
      },
      {
        titleAr: 'المراجعة والخصوصية والأتمتة',
        titleEn: 'Review, Privacy & Pro',
        items: [
          { id: 'visual-diff', ar: 'مقارنة بصرية لمسودتين', en: 'Visual PDF Diff', keywords: 'diff compare مقارنة' },
          { id: 'true-redaction', ar: 'طمس حقيقي دائم', en: 'True Redaction', keywords: 'redact blackout طمس' },
          { id: 'print-preflight', ar: 'فحص جاهزية الطباعة', en: 'Print Preflight', keywords: 'preflight print مطبعة' },
          { id: 'strip-header-footer', ar: 'قص الترويسات والتذييلات', en: 'Strip Headers', keywords: 'header footer ترويسة' },
          { id: 'share-safe-preset', ar: 'مشاركة آمنة للملخصات', en: 'Share-Safe Preset', keywords: 'share lock ملخص' },
          { id: 'run-pipeline', ar: 'سلاسل مهام بضغطة', en: 'Custom Pipelines', keywords: 'pipeline macro سلسلة' },
          { id: 'encrypt', ar: 'تشفير AES-256', en: 'Encrypt AES-256', keywords: 'aes password تشفير', tag: 'v1.1' },
          { id: 'unlock', ar: 'فك قفل PDF', en: 'Unlock PDF', keywords: 'unlock password فك قفل', tag: 'v1.1' },
          { id: 'watermark-and-number', ar: 'علامة مائية وترقيم عربي', en: 'Arabic Watermark', keywords: 'watermark علامة', tag: 'v1.1' },
          { id: 'desktop-batch', ar: 'معالجة دفعية (Tauri 2)', en: 'Desktop Batch', keywords: 'tauri folder سطح مكتب', tag: 'v2.0' },
        ],
      },
    ],
    [dict.tools],
  );

  const toolLabelById = useMemo(() => {
    const map = new Map<ActiveWorkspaceTool, string>();
    for (const g of toolGroups) {
      for (const item of g.items) map.set(item.id, isAr ? item.ar : item.en);
    }
    return map;
  }, [isAr, toolGroups]);

  const commandItems = useMemo((): readonly CommandPaletteItem[] => {
    const items: CommandPaletteItem[] = [];
    for (const grp of toolGroups) {
      for (const t of grp.items) {
        items.push({ id: `tool-${t.id}`, label: isAr ? t.ar : t.en, category: isAr ? grp.titleAr : grp.titleEn, keywords: t.keywords, onSelect: () => { selectTool(t.id); } });
      }
    }
    items.push(
      { id: 'action-sample', label: isAr ? 'توليد ملف تجريبي فوري' : 'Load Sample PDF', category: isAr ? 'إجراء' : 'Action', keywords: 'sample demo تجريبي', onSelect: () => { void handleLoadSamplePdf(); } },
      { id: 'action-mode', label: isAr ? 'تبديل الوضع المبسط / المتقدم' : 'Toggle Simple / Advanced Mode', category: isAr ? 'إجراء' : 'Action', keywords: 'simple advanced وضع', onSelect: () => { setPrefs((p) => ({ ...p, uiMode: p.uiMode === 'simple' ? 'advanced' : 'simple' })); } },
    );
    return items;
  }, [handleLoadSamplePdf, isAr, selectTool, toolGroups]);

  const hideDropzone =
    activeTool === 'desktop-batch' || activeTool === 'camera-scanner' || activeTool === 'markdown-to-pdf' || activeTool === 'id-card-merge' || activeTool === 'receipts-binder';

  const canRunPrimaryAction = (() => {
    if (activeJobId !== null || activeTool === 'desktop-batch') return false;
    if (toolModifiesSignedPdf && !signatureConfirmed) return false;
    if (activeTool === 'images-to-pdf') return images.length > 0;
    if (activeTool === 'camera-scanner') return scannerFrames.length > 0;
    if (activeTool === 'id-card-merge') return idFront !== null && idBack !== null;
    if (activeTool === 'receipts-binder') return receipts.length > 0;
    if (activeTool === 'markdown-to-pdf') return campus.markdownText.trim().length > 0;
    if (activeTool === 'academic-cover') return true;
    if (activeTool === 'visual-diff' || activeTool === 'replace-page') return docs.length >= 2;
    return docs.length > 0;
  })();

  const zoomPageObj = zoomIndex !== null ? (workspacePages[zoomIndex] ?? null) : null;
  const showDocSelector = !GENERATOR_TOOLS.has(activeTool) && !MULTI_DOC_TOOLS.has(activeTool);

  return (
    <div className="app-shell">
      <header className="app-header">
        <div>
          <h1 className="brand-title">{dict.app.title}</h1>
          <p className="brand-subtitle">{dict.app.subtitle}</p>
        </div>

        <div className="header-controls">
          <PrivacyBadge guardState={guardState} capabilities={capabilities} />
          <button type="button" className="btn" onClick={() => { setPrefs((p) => ({ ...p, uiMode: p.uiMode === 'simple' ? 'advanced' : 'simple' })); }}>
            {prefs.uiMode === 'simple' ? (isAr ? '⚙️ وضع متقدم' : '⚙️ Advanced') : (isAr ? '✨ وضع مبسّط' : '✨ Simple')}
          </button>
          <button type="button" className="btn" onClick={() => { setPaletteOpen(true); }}>⌘K {isAr ? 'بحث' : 'Search'}</button>
          <button type="button" className="btn" onClick={toggleLocale}>{dict.app.switchLanguage}</button>
          <button type="button" className="btn" onClick={() => { setTheme((prev) => (prev === 'dark' ? 'light' : 'dark')); }}>{theme === 'dark' ? '☀' : '☾'}</button>
          <PanicClearButton onBeforeReload={clearWorkspace} />
        </div>
      </header>

      {recoverableSession.length > 0 && docs.length === 0 && (
        <div className="alert-banner alert-banner--info" style={{ marginBlockStart: '0.85rem' }} role="status">
          <span>
            🔄 {isAr ? `تم العثور على ${String(recoverableSession.length)} ملف محفوظ محلياً من جلستك السابقة (${recoverableSession.map((m) => m.fileName).join(', ')}).` : `Found ${String(recoverableSession.length)} locally backed-up file(s) from your last session.`}
          </span>
          <div className="actions-row" style={{ marginBlockStart: 0 }}>
            <button type="button" className="btn btn--sm btn--primary" onClick={() => { void handleRestoreSession(); }}>{isAr ? 'استعادة آخر ملفاتك' : 'Restore Last Session'}</button>
            <button type="button" className="btn btn--sm" onClick={() => { clearRecoverableSessionMeta(); setRecoverableSession([]); }}>{isAr ? 'تجاهل' : 'Dismiss'}</button>
          </div>
        </div>
      )}

      <div className="pinned-bar" aria-label="Pinned and recent tools">
        <span className="meta-chip">★ {isAr ? 'المفضلة:' : 'Pinned:'}</span>
        {prefs.pinnedTools.map((toolId) => (
          <button key={`pin-${toolId}`} type="button" className={activeTool === toolId ? 'btn btn--sm btn--primary' : 'btn btn--sm'} onClick={() => { selectTool(toolId); }}>
            {toolLabelById.get(toolId) ?? toolId}
          </button>
        ))}
        {prefs.recentTools.length > 0 && (
          <>
            <span className="meta-chip" style={{ marginInlineStart: '0.5rem' }}>🕒 {isAr ? 'الأخيرة:' : 'Recent:'}</span>
            {prefs.recentTools.slice(0, 3).map((toolId) => (
              <button key={`rec-${toolId}`} type="button" className="btn btn--sm" onClick={() => { selectTool(toolId); }}>
                {toolLabelById.get(toolId) ?? toolId}
              </button>
            ))}
          </>
        )}
      </div>

      {prefs.uiMode === 'simple' && (
        <IntentHome activeTool={activeTool} onSelectTool={selectTool} onSwitchToAdvanced={() => { setPrefs((p) => ({ ...p, uiMode: 'advanced' })); }} />
      )}

      <div className={prefs.uiMode === 'simple' ? 'workspace-layout workspace-layout--simple' : 'workspace-layout'}>
        {prefs.uiMode === 'advanced' && (
          <nav className="tool-sidebar" aria-label="PDF Tools">
            {toolGroups.map((group) => (
              <div key={group.titleEn}>
                <div className="tool-group-label">{isAr ? group.titleAr : group.titleEn}</div>
                {group.items.map((t) => (
                  <button key={t.id} type="button" className={activeTool === t.id ? 'tool-tab tool-tab--active' : 'tool-tab'} onClick={() => { selectTool(t.id); }}>
                    <span>{isAr ? t.ar : t.en}</span>
                    {t.tag !== undefined && <span className="badge-pill">{t.tag}</span>}
                  </button>
                ))}
              </div>
            ))}
          </nav>
        )}

        <main>
          <section className="card">
            {!hideDropzone && (
              <div
                className={isDraggingFiles ? 'dropzone dropzone--active' : 'dropzone'}
                role="button"
                tabIndex={0}
                onClick={() => { fileInputRef.current?.click(); }}
                onDragOver={(e) => { e.preventDefault(); setIsDraggingFiles(true); }}
                onDragLeave={() => { setIsDraggingFiles(false); }}
                onDrop={handleDrop}
                onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { fileInputRef.current?.click(); } }}
              >
                <input ref={fileInputRef} type="file" multiple accept={activeTool === 'images-to-pdf' ? 'image/jpeg,image/png,image/webp' : 'application/pdf,.pdf'} onChange={handleFileInputChange} style={{ display: 'none' }} />
                <p style={{ margin: 0, fontWeight: 700 }}>{dict.app.dropHint}</p>
                <div style={{ marginBlockStart: '0.75rem' }}>
                  <button type="button" className="btn btn--sm" disabled={loadingSample} onClick={(e) => { e.stopPropagation(); void handleLoadSamplePdf(); }}>
                    🧪 {loadingSample ? (isAr ? 'جارٍ توليد الملف...' : 'Generating Sample...') : (isAr ? 'جرّب بملف تجريبي جاهز (4 صفحات)' : 'Try Built-in Sample PDF (4 Pages)')}
                  </button>
                </div>
              </div>
            )}

            {isHeavyForDevice && (
              <div className="alert-banner alert-banner--warn" style={{ marginBlockStart: '0.75rem' }} role="alert">
                <span>⚡ {isAr ? `تنبيه ذاكرة الهاتف: حجم الملفات (${formatBytes(totalLoadedBytes)}) كبير. يُنصح بتقسيم الملف أو استخدام ضغط الويب (96 DPI).` : `Mobile RAM Guard: Loaded files (${formatBytes(totalLoadedBytes)}) are heavy. Consider splitting first or using Web 96 DPI compression.`}</span>
              </div>
            )}

            <InspectionAlerts reports={docs.map((d) => d.report)} signatureConfirmed={signatureConfirmed} onSignatureConfirmChange={setSignatureConfirmed} onJumpToFlatten={() => { selectTool('flatten'); }} onJumpToUnlock={() => { selectTool('unlock'); }} />

            {docs.length > 0 && !hideDropzone && activeTool !== 'images-to-pdf' && (
              <ul className="doc-list">
                {docs.map((d) => (
                  <li key={d.id} className="doc-item">
                    <span>
                      <strong>{d.report.fileName}</strong> — {d.report.pageCount} {dict.app.pagesLabel} ({formatBytes(d.report.fileSizeBytes)})
                      {d.storage === 'opfs' && <span className="badge-pill"> OPFS</span>}
                    </span>
                    <div className="thumb-actions">
                      <button type="button" className="btn btn--sm" onClick={() => { void loadDocumentBuffer(d.id).then((buf) => { setViewerTarget({ fileName: d.report.fileName, buffer: buf }); }); }}>👁 {isAr ? 'قراءة وبحث' : 'Read & Find'}</button>
                      <button type="button" className="icon-btn" aria-label={`Remove ${d.report.fileName}`} onClick={() => { void removeDocument(d.id); }}>×</button>
                    </div>
                  </li>
                ))}
              </ul>
            )}

            {images.length > 0 && activeTool === 'images-to-pdf' && (
              <ul className="doc-list">
                {images.map((img) => (
                  <li key={img.id} className="doc-item">
                    <span><strong>{img.fileName}</strong> ({formatBytes(img.buffer.byteLength)})</span>
                    <button type="button" className="icon-btn" onClick={() => { setImages((prev) => prev.filter((item) => item.id !== img.id)); }}>×</button>
                  </li>
                ))}
              </ul>
            )}

            <ToolPanel
              activeTool={activeTool}
              activeToolTitle={toolLabelById.get(activeTool) ?? activeTool}
              availableDocs={docs.map((d) => ({ id: d.id, name: d.report.fileName }))}
              selectedDocId={targetDoc?.id ?? null}
              onSelectDocId={(id) => { setSelectedDocId(asDocumentId(id)); }}
              showDocSelector={showDocSelector}
              loadActivePdfBuffer={loadActivePdfBuffer}
              isPinned={prefs.pinnedTools.includes(activeTool)}
              onTogglePin={() => { setPrefs((p) => ({ ...p, pinnedTools: togglePinnedTool(p.pinnedTools, activeTool) })); }}
              options={options}
              onChange={updateOption}
              campus={campus}
              onCampusChange={updateCampus}
              everyday={everyday}
              onEverydayChange={updateEveryday}
              onSelectIdFront={(file) => {
                const mime = detectSupportedImageMime(file);
                if (mime === null) { setErrorMsg(isAr ? 'اختر صورة بصيغة JPG أو PNG أو WebP فقط (HEIC غير مدعوم مباشرة).' : 'Select a JPG, PNG, or WebP image (HEIC must be converted first).'); return; }
                setErrorMsg(null);
                void file.arrayBuffer().then((buffer) => { setIdFront({ mimeType: mime, buffer }); updateEveryday('idFrontName', file.name); });
              }}
              onSelectIdBack={(file) => {
                const mime = detectSupportedImageMime(file);
                if (mime === null) { setErrorMsg(isAr ? 'اختر صورة بصيغة JPG أو PNG أو WebP فقط.' : 'Select a JPG, PNG, or WebP image.'); return; }
                setErrorMsg(null);
                void file.arrayBuffer().then((buffer) => { setIdBack({ mimeType: mime, buffer }); updateEveryday('idBackName', file.name); });
              }}
              receipts={receipts}
              onAddReceiptFiles={(files) => {
                for (const file of files) {
                  const mime = detectSupportedImageMime(file);
                  if (mime === null) { setErrorMsg(isAr ? `تم تجاهل "${file.name}" — استخدم JPG/PNG/WebP.` : `Skipped "${file.name}" — use JPG/PNG/WebP.`); continue; }
                  void file.arrayBuffer().then((buffer) => {
                    setReceipts((prev) => [...prev, { id: `rcpt-${String(Date.now())}-${Math.random().toString(36).slice(2, 6)}`, fileName: file.name, mimeType: mime, buffer, storeName: file.name.replace(/\.[^.]+$/, ''), purchaseDate: new Date().toISOString().slice(0, 10), amountText: '' }]);
                  });
                }
              }}
              onUpdateReceiptMeta={(id, field, value) => { setReceipts((prev) => prev.map((r) => (r.id === id ? { ...r, [field]: value } : r))); }}
              onRemoveReceipt={(id) => { setReceipts((prev) => prev.filter((r) => r.id !== id)); }}
              onSelectArabicFont={(file) => { void file.arrayBuffer().then((buf) => { setArabicFontBuffer(buf); updateOption('arabicFontName', file.name); }); }}
              onSelectCoverLogo={(file) => {
                const mime = detectSupportedImageMime(file);
                if (mime !== 'image/jpeg' && mime !== 'image/png') { setErrorMsg(isAr ? 'شعار الجامعة يجب أن يكون PNG أو JPG.' : 'Logo must be PNG or JPG.'); return; }
                void file.arrayBuffer().then((buf) => { setCoverLogo({ buffer: buf, mimeType: mime }); updateCampus('coverLogoName', file.name); });
              }}
              hasSignaturePng={signaturePng !== null}
              onCaptureSignature={setSignaturePng}
              onClearSignature={() => { setSignaturePng(null); }}
              scannerFrames={scannerFrames}
              onAddScannerFrame={(frame) => { setScannerFrames((prev) => [...prev, frame]); }}
              onRemoveScannerFrame={(id) => { setScannerFrames((prev) => prev.filter((f) => f.id !== id)); }}
              onUpdateAllScannerFrames={(nextFilter: ScannerFilter, nextInset: number) => {
                setScannerFrames((prev) => prev.map((f) => ({ ...f, filter: nextFilter, cropInsetRatio: nextInset })));
              }}
              savedPipelines={savedPipelines}
              onSavePipeline={() => {
                const next: SavedPipeline = { id: `pl-${String(Date.now())}`, name: campus.pipelineSaveName.trim(), steps: campus.pipelineSteps };
                const updated = [...savedPipelines, next];
                setSavedPipelines(updated); savePipelines(updated); updateCampus('pipelineSaveName', '');
              }}
              onLoadPipeline={(pl) => { updateCampus('pipelineSteps', pl.steps); }}
              onDeletePipeline={(id) => { const updated = savedPipelines.filter((p) => p.id !== id); setSavedPipelines(updated); savePipelines(updated); }}
              onWipeMetadata={() => { void executeTool(true); }}
              onRunDesktopBatch={() => { void handleRunDesktopBatch(); }}
              desktopBatchProgress={desktopBatchProgress}
              pages={workspacePages}
              selectedPages={selectedPages}
              onToggleSelectPage={handleToggleSelectPage}
              onSmartSelect={handleSmartSelect}
              onBulkRotateSelected={handleBulkRotateSelected}
              onBulkDeleteSelected={handleBulkDeleteSelected}
              onZoomPage={(idx) => { setZoomIndex(idx); }}
              canUndo={pagesHistory.canUndo}
              canRedo={pagesHistory.canRedo}
              onUndo={pagesHistory.undo}
              onRedo={pagesHistory.redo}
              thumbnailCache={thumbnailCache}
              renderThumbnail={renderThumbnail}
              onReorderPages={handleReorderPages}
              onRotatePage={handleRotatePage}
              onDeletePage={handleDeletePage}
              busy={activeJobId !== null}
              hasDocs={docs.length > 0}
              totalDocsCount={docs.length}
            />

            {activeTool !== 'desktop-batch' && (
              <div className="actions-row">
                <button type="button" className="btn btn--primary" disabled={!canRunPrimaryAction} onClick={() => { void executeTool(false); }}>{dict.actions.process}</button>
                {activeJobId !== null && <button type="button" className="btn" onClick={() => { pdfWorkerPool.cancel(activeJobId); }}>{dict.actions.cancel}</button>}
                {(docs.length > 0 || images.length > 0 || scannerFrames.length > 0 || receipts.length > 0 || idFront !== null || idBack !== null) && (
                  <button type="button" className="btn" onClick={() => { void clearWorkspace(); }}>{dict.actions.clearAll}</button>
                )}
              </div>
            )}

            {progress !== null && (
              <div>
                <div className="progress-bar-track" role="progressbar" aria-valuenow={progress}>
                  <div className="progress-bar-fill" style={{ inlineSize: `${String(progress)}%` }} />
                </div>
                <p className="field-hint">
                  {progress}%
                  {etaSeconds !== null && etaSeconds > 0 ? ` • ${isAr ? `الوقت المتبقي التقريبي: ~${String(etaSeconds)} ثانية` : `Estimated remaining: ~${String(etaSeconds)}s`}` : ''}
                </p>
              </div>
            )}

            {errorMsg !== null && <div className="alert-banner alert-banner--danger" role="alert">{errorMsg}</div>}
          </section>

          {result !== null && (
            <ResultCard
              result={result}
              canCompareBeforeAfter={lastComparedDocId !== null}
              onOpenBeforeAfter={(afterBuf) => {
                if (lastComparedDocId === null) return;
                void loadDocumentBuffer(lastComparedDocId).then((beforeBuf) => { setBeforeAfterBuffers({ before: beforeBuf, after: afterBuf }); });
              }}
              onOpenQuickViewer={(fileName, buf) => { setViewerTarget({ fileName, buffer: buf }); }}
            />
          )}
        </main>
      </div>

      <CommandPalette open={paletteOpen} items={commandItems} onClose={() => { setPaletteOpen(false); }} />
      <LightboxModal page={zoomPageObj} pageNumber={(zoomIndex ?? 0) + 1} renderHighRes={renderHighRes} onClose={() => { setZoomIndex(null); }} />
      <QuickViewerModal fileName={viewerTarget?.fileName ?? ''} buffer={viewerTarget?.buffer ?? null} onClose={() => { setViewerTarget(null); }} />
      {beforeAfterBuffers !== null && (
        <BeforeAfterSlider beforeBuffer={beforeAfterBuffers.before} afterBuffer={beforeAfterBuffers.after} onClose={() => { setBeforeAfterBuffers(null); }} />
      )}
    </div>
  );
}
