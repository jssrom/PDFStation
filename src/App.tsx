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
import { isTauriDesktopRuntime, runDesktopBatchFolder } from '@core/desktop/tauriBatchBridge';
import { COMPRESSION_PRESETS } from '@core/engines/wasm/compressionProfiles';
import { documentStore } from '@core/memory/opfsStorage';
import {
  clearRecoverableSessionMeta,
  deleteRecoverableSessionFiles,
  loadRecoverableSession,
  migrateLegacySessionBackupOnce,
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
import { localizeToolboxError } from '@core/utils/errorLocalizer';
import { formatPageCount, getCommandShortcutHint } from '@core/utils/i18nHelpers';
import { getToolEntry, getVisibleSidebarToolCount, TOOL_JOB_GROUPS, TOOL_REGISTRY, type ToolAudienceFilter } from '@core/registry/toolRegistry';
import { loadPersonalProfile, savePersonalProfile, type SavedPersonalProfile } from '@core/utils/personalProfileStore';
import { loadSavedPipelines, savePipelines } from '@core/utils/pipelineStorage';
import { buildCleanOutputName, getLocalIsoDate } from '@core/utils/securityUtils';
import { buildPrivateProblemReportUrl } from '@core/utils/issueReportUrl';
import {
  CURRENT_WHATS_NEW_VERSION,
  loadUserPreferences,
  recordRecentTool,
  saveUserPreferences,
  togglePinnedTool,
  type PreferredDigitStyle,
  type UserPreferences,
} from '@core/utils/preferencesStore';
import { clearAllSessionPasswords, rememberSessionPassword } from '@core/utils/sessionPasswordStore';
import {
  clearPersistedToolSettings,
  loadPersistedToolSettings,
  savePersistedToolSettings,
} from '@core/utils/toolSettingsStore';
import { pdfWorkerPool } from '@core/workers/workerPool';
import { useI18n } from '@i18n/I18nProvider';
import { offlineGuard, type OfflineGuardState } from '@pwa/offlineGuard';
import { registerPwaFileLaunchConsumer } from '@pwa/shareTarget';
import { BeforeAfterSlider } from '@ui/components/BeforeAfterSlider';
import type { CampusOptionsState } from '@ui/components/CampusToolPanels';
import { CommandPalette, type CommandPaletteItem } from '@ui/components/CommandPalette';
import type { EverydayOptionsState } from '@ui/components/EverydayToolPanels';
import type { Stage5OptionsState } from '@ui/components/StudentToolPanels';
import { ToolSidebar } from '@ui/components/ToolSidebar';
import type { DesignerOptionsState } from '@ui/components/DesignerToolPanels';
import type { Stage6OptionsState } from '@ui/components/TeacherToolPanels';
import { InspectionAlerts } from '@ui/components/InspectionAlerts';
import { AppFooter } from '@ui/components/AppFooter';
import { BrandLogo } from '@ui/components/BrandLogo';
import { Icon } from '@ui/components/Icon';
import { StyleGuideView } from '@ui/components/StyleGuideView';
import { IntentHome } from '@ui/components/IntentHome';
import { LightboxModal } from '@ui/components/LightboxModal';
import { PanicClearButton } from '@ui/components/PanicClearButton';
import { PrivacyBadge } from '@ui/components/PrivacyBadge';
import { QuickViewerModal } from '@ui/components/QuickViewerModal';
import { ResultCard } from '@ui/components/ResultCard';
import { triggerArtifactDownload } from '@ui/utils/safeDownload';
import { ToolPanel, type ToolOptionsState } from '@ui/components/ToolPanel';
import { useUndoRedo } from '@ui/hooks/useUndoRedo';

interface LoadedDocument {
  readonly id: DocumentId;
  readonly report: PdfInspectionReport;
  readonly storage: 'memory' | 'opfs';
  readonly memoryBuffer?: ArrayBuffer;
}

const THEME_STORAGE_KEY = 'pdftoolbox.theme';
const APP_VERSION = '3.0.0';
const GENERATOR_TOOLS = new Set<ActiveWorkspaceTool>(TOOL_REGISTRY.filter((t) => t.isGenerator === true).map((t) => t.id));
const READ_ONLY_TOOLS = new Set<ActiveWorkspaceTool>(TOOL_REGISTRY.filter((t) => t.isReadOnly === true).map((t) => t.id));
const MULTI_DOC_TOOLS = new Set<ActiveWorkspaceTool>(TOOL_REGISTRY.filter((t) => t.isMultiDoc === true).map((t) => t.id));
const SAME_PAGE_COMPARE_TOOLS = new Set<ActiveWorkspaceTool>(TOOL_REGISTRY.filter((t) => t.supportsBeforeAfter === true).map((t) => t.id));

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
  nupRtlOrder: false,
  nupIncludeSlideNumbers: true,
  nupTrimHeaderPercent: 0,
  invertOnlyDark: true,
  invertDpi: 150,
  cropPaddingPt: 12,
  cropWhiteThreshold: 242,
  cropUniformAllPages: true,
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
  coverDate: getLocalIsoDate(),
  coverTemplate: 'classic',
  coverAccentColor: '#143d75',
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
  ocrAllowDownload: false,
  scannerFilter: 'whiteboard-clean',
  scannerCropInset: 0.04,
  scannerPaperSize: 'A4',
  blankWhiteRatio: 0.992,
  markdownText: '',
  markdownDirection: 'ltr',
  markdownPaperSize: 'A4',
  redactionBoxes: [],
  redactionDpi: 150,
  stripTopMm: 14,
  stripBottomMm: 14,
  stripLeftMm: 0,
  stripRightMm: 0,
  stripWhiteout: true,
  shareWatermarkText: '',
  shareOwnerPassword: '',
  pipelineSteps: ['normalize-a4', 'wipe-metadata', 'compress-target-5mb'],
  pipelineSaveName: '',
};

const INITIAL_EVERYDAY: EverydayOptionsState = {
  idRealCardScale: true,
  idDrawCutGuides: true,
  idFrontName: null,
  idBackName: null,
  fillItems: [],
  stampKind: 'true-copy',
  stampCustomLabel: '',
  stampPlacement: 'top-right',
  stampAllPages: true,
  stampTargetPage: 1,
  stampScale: 1,
  stampSealStyle: 'gulf-round-seal',
  stampCustomXRatio: null,
  stampCustomYRatio: null,
  receiptsSummaryCover: true,
  receiptsExportCsv: true,
  qrPayload: '',
  qrCaption: 'Scan QR',
  qrPlacement: 'bottom-right',
  qrSizeMm: 28,
  qrPageNumber: 1,
  replaceTargetPage: 1,
  replaceSourcePage: 1,
  grayscaleDpi: 150,
  bookletRtlBinding: true,
  splitMaxSizeMb: 10,
  typoPatches: [],
  typoDefaultFontFamily: 'sans',
  typoDefaultFontSize: 12,
};

const INITIAL_STAGE5: Stage5OptionsState = {
  batchAction: 'compress-balanced',
  batchNamePattern: '{name}-processed',
  collateReverseBacks: true,
  groupProjectTitle: 'Group Project Report',
  groupContinuousNumbers: true,
  groupMemberNames: {},
  lmsMaxSizeMb: 5,
  lmsRequireA4: true,
  thesisDirection: 'ltr',
  thesisTemplate: 'classic',
  thesisAccentColor: '#143d75',
  thesisUniversity: '',
  thesisDepartment: '',
  thesisTitle: '',
  thesisStudentName: '',
  thesisStudentId: '',
  thesisSupervisor: '',
  thesisDate: getLocalIsoDate(),
  thesisIncludeDeclaration: true,
  thesisDeclarationText: '',
  thesisIncludeBilingualAbstract: false,
  thesisAbstractArabic: '',
  thesisAbstractEnglish: '',
  thesisIncludeToc: true,
  bibText: '',
  bibStyle: 'apa',
  bibLanguage: 'en',
  wcLimitPerChapter: 5000,
  wcExcludeCover: 1,
  wcExcludeLast: 1,
  quizTitle: '',
  thesisChapters: [{ id: 'ch-1', title: 'Chapter 1: Introduction', pageNumber: 1 }],
  thesisFrontStyle: 'roman',
  thesisMainDigits: 'western',
};

const INITIAL_STAGE6: Stage6OptionsState = {
  examTitle: 'Midterm Exam',
  examCourseCode: '',
  examIncludeVersionB: true,
  examStudentHeaderBox: true,
  classRosterCsv: '',
  classIncludeQr: true,
  gradeMarks: [],
  gradeAddSummaryPage: true,
  gradeStudentLabel: '',
  gradeStudentIdForRoster: '',
  gradeRosterCsv: '',
  gradeRosterColumn: 'Grade',
  gradeRubricRows: [],
  bubbleExamTitle: 'OMR Bubble Answer Sheet',
  bubbleQuestionCount: 40,
  bubbleChoices: 4,
  bubbleQrPayload: '',
  accessibleMode: 'a3-large-print',
  redactSearchPatterns: '',
  redactCaseSensitive: false,
  redactSearchDpi: 150,
  perPageQrLinks: '',
  perPageQrPlacement: 'bottom-right',
  perPageQrSizeMm: 24,
  signInTitle: 'Class Attendance Sheet',
  signInDate: getLocalIsoDate(),
  signInDirection: 'ltr',
  signInRoster: '',
  splitDropSeparators: true,
  anonCodePrefix: 'ANON',
  anonMaskTopRatio: 0.02,
  anonMaskHeightRatio: 0.08,
  practiceKind: 'arabic-handwriting',
  practicePaperSize: 'A4',
  practicePageCount: 2,
  practiceTitle: '',
  roomRosterCsv: '',
  roomName: 'Hall A-101',
  roomExamTitle: 'Final Exam',
  roomDirection: 'ltr',
  roomIncludePlan: true,
  roomSeatsPerRow: 4,
};

const INITIAL_DESIGNER: DesignerOptionsState = {
  bleedMm: 3,
  markLengthMm: 5,
  includeRegMarks: true,
  exportFormat: 'svg',
  exportDpi: 300,
  exportPageRange: '',
  stepSourcePage: 1,
  stepSheetSize: 'A4',
  stepGapMm: 4,
  stepCropMarks: true,
  palettePageNumber: 1,
  paletteMaxColors: 8,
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
  const isDesktop = useMemo(() => isTauriDesktopRuntime(), []);
  const thumbnailCache = useMemo(() => new ThumbnailLruCache(capabilities.thumbnailCacheLimit), [capabilities.thumbnailCacheLimit]);
  const thumbnailRenderer = useMemo(() => new PdfThumbnailRenderer(), []);

  const [theme, setTheme] = useState<'dark' | 'light'>(resolveInitialTheme);
  const [guardState, setGuardState] = useState<OfflineGuardState>(() => offlineGuard.getState());
  const [prefs, setPrefs] = useState<UserPreferences>(loadUserPreferences);
  const [activeTool, setActiveTool] = useState<ActiveWorkspaceTool>('merge');
  const [audienceFilter, setAudienceFilter] = useState<ToolAudienceFilter>('all');

  const [docs, setDocs] = useState<readonly LoadedDocument[]>([]);
  const [selectedDocId, setSelectedDocId] = useState<DocumentId | null>(null);
  const [recoverableSession, setRecoverableSession] = useState<readonly RecoverableDocMeta[]>(() =>
    loadUserPreferences().enableSessionBackup ? loadRecoverableSession() : [],
  );

  useEffect(() => {
    void migrateLegacySessionBackupOnce(prefs.enableSessionBackup).then(() => {
      if (!prefs.enableSessionBackup) setRecoverableSession([]);
    });
  }, [prefs.enableSessionBackup]);
  const pagesHistory = useUndoRedo<readonly PageReference[]>([]);
  const workspacePages = pagesHistory.value;

  const [selectedPages, setSelectedPages] = useState<ReadonlySet<number>>(() => new Set());
  const [lastSelectedIdx, setLastSelectedIdx] = useState<number | null>(null);
  const [zoomIndex, setZoomIndex] = useState<number | null>(null);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [headerMenuOpen, setHeaderMenuOpen] = useState(false);
  const [hasUndownloadedOutput, setHasUndownloadedOutput] = useState(false);
  const [styleGuideOpen, setStyleGuideOpen] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return window.location.hash === '#styleguide' || window.location.search.includes('styleguide=1');
  });


  useEffect(() => {
    if (!hasUndownloadedOutput) return;
    const onBeforeUnload = (e: BeforeUnloadEvent): void => {
      e.preventDefault();
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => { window.removeEventListener('beforeunload', onBeforeUnload); };
  }, [hasUndownloadedOutput]);
  const [loadingSample, setLoadingSample] = useState(false);

  const [viewerTarget, setViewerTarget] = useState<{ readonly fileName: string; readonly buffer: ArrayBuffer } | null>(null);
  const [beforeAfterBuffers, setBeforeAfterBuffers] = useState<{ readonly before: ArrayBuffer; readonly after: ArrayBuffer } | null>(null);

  const [images, setImages] = useState<readonly ImageInputItem[]>([]);
  const [scannerFrames, setScannerFrames] = useState<readonly ScannerImageFrame[]>([]);
  const [receipts, setReceipts] = useState<readonly ReceiptEntryInput[]>([]);
  const [idFront, setIdFront] = useState<{ readonly mimeType: SupportedImageMime; readonly buffer: ArrayBuffer } | null>(null);
  const [idBack, setIdBack] = useState<{ readonly mimeType: SupportedImageMime; readonly buffer: ArrayBuffer } | null>(null);

  const [options, setOptions] = useState<ToolOptionsState>(() => {
    const saved = loadPersistedToolSettings();
    return {
      ...INITIAL_OPTIONS,
      ...(saved.compressionPreset !== undefined ? { compressionPreset: saved.compressionPreset } : {}),
      ...(saved.imageDpi !== undefined ? { exportImageDpi: saved.imageDpi } : {}),
    };
  });
  const [campus, setCampus] = useState<CampusOptionsState>(() => {
    const saved = loadPersistedToolSettings();
    const userPrefs = loadUserPreferences();
    return {
      ...INITIAL_CAMPUS,
      mixedMainDigits: userPrefs.defaultDigits,
      ...(saved.ocrDpi !== undefined ? { ocrDpi: saved.ocrDpi } : {}),
      ...(saved.targetSizeMb !== undefined ? { targetSizeMb: saved.targetSizeMb } : {}),
      ...(saved.cropPaddingPt !== undefined ? { cropPaddingPt: saved.cropPaddingPt } : {}),
      ...(saved.cropUniformAllPages !== undefined ? { cropUniformAllPages: saved.cropUniformAllPages } : {}),
    };
  });
  const [everyday, setEveryday] = useState<EverydayOptionsState>(() => {
    const saved = loadPersistedToolSettings();
    return {
      ...INITIAL_EVERYDAY,
      ...(saved.grayscaleDpi !== undefined ? { grayscaleDpi: saved.grayscaleDpi } : {}),
      ...(saved.stampSealStyle !== undefined ? { stampSealStyle: saved.stampSealStyle } : {}),
    };
  });
  const [stage5, setStage5] = useState<Stage5OptionsState>(INITIAL_STAGE5);
  const [stage6, setStage6] = useState<Stage6OptionsState>(INITIAL_STAGE6);
  const [designer, setDesigner] = useState<DesignerOptionsState>(INITIAL_DESIGNER);

  useEffect(() => {
    savePersistedToolSettings({
      compressionPreset: options.compressionPreset,
      imageDpi: options.exportImageDpi,
      grayscaleDpi: everyday.grayscaleDpi,
      ocrDpi: campus.ocrDpi,
      targetSizeMb: campus.targetSizeMb,
      cropPaddingPt: campus.cropPaddingPt,
      cropUniformAllPages: campus.cropUniformAllPages,
      stampSealStyle: everyday.stampSealStyle,
    });
  }, [campus.cropPaddingPt, campus.cropUniformAllPages, campus.ocrDpi, campus.targetSizeMb, everyday.grayscaleDpi, everyday.stampSealStyle, options.compressionPreset, options.exportImageDpi]);
  const [personalProfile, setPersonalProfile] = useState<SavedPersonalProfile>(loadPersonalProfile);
  const [savedPipelines, setSavedPipelines] = useState<readonly SavedPipeline[]>(loadSavedPipelines);

  const [arabicFontBuffer, setArabicFontBuffer] = useState<ArrayBuffer | null>(null);
  const [coverLogo, setCoverLogo] = useState<{ readonly buffer: ArrayBuffer; readonly mimeType: 'image/png' | 'image/jpeg' } | null>(null);
  const [signaturePng, setSignaturePng] = useState<ArrayBuffer | null>(null);

  const [acknowledgedSignedDocIds, setAcknowledgedSignedDocIds] = useState<ReadonlySet<DocumentId>>(() => new Set());
  const [isDraggingFiles, setIsDraggingFiles] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  const [etaSeconds, setEtaSeconds] = useState<number | null>(null);
  const jobStartRef = useRef<number>(0);
  const [activeJobId, setActiveJobId] = useState<JobId | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [result, setResult] = useState<OperationResult | null>(null);
  const [lastComparedDocId, setLastComparedDocId] = useState<DocumentId | null>(null);
  const [sessionOutputs, setSessionOutputs] = useState<
    readonly { readonly id: string; readonly fileName: string; readonly byteLength: number; readonly mimeType: OperationResult['artifacts'][number]['mimeType']; readonly buffer: ArrayBuffer }[]
  >([]);
  const [undoToastMsg, setUndoToastMsg] = useState<string | null>(null);
  const undoToastTimerRef = useRef<number | null>(null);
  const [desktopBatchProgress, setDesktopBatchProgress] = useState<DesktopBatchProgress | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const docsRef = useRef<readonly LoadedDocument[]>(docs);
  docsRef.current = docs;

  const targetDoc = useMemo(() => docs.find((d) => d.id === selectedDocId) ?? docs[0] ?? null, [docs, selectedDocId]);

  useEffect(() => {
    const existing = targetDoc?.report.existingBookmarks;
    if (existing !== undefined && existing.length > 0) {
      setCampus((prev) => ({
        ...prev,
        bookmarks: existing.map((b, idx) => ({
          id: `bm-existing-${String(idx)}`,
          title: b.title,
          pageNumber: b.pageNumber,
        })),
      }));
    }
  }, [targetDoc]);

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
    setHasUndownloadedOutput(false);
    clearAllSessionPasswords();
    setLastComparedDocId(null);
    setErrorMsg(null);
    clearSensitivePasswords();
    setPrefs((prev) => ({ ...prev, recentTools: recordRecentTool(prev.recentTools, tool) }));
  }, [clearSensitivePasswords]);

  const updateOption = useCallback(<K extends keyof ToolOptionsState>(key: K, value: ToolOptionsState[K]) => { setOptions((prev) => ({ ...prev, [key]: value })); }, []);
  const updateCampus = useCallback(<K extends keyof CampusOptionsState>(key: K, value: CampusOptionsState[K]) => { setCampus((prev) => ({ ...prev, [key]: value })); }, []);
  const updateEveryday = useCallback(<K extends keyof EverydayOptionsState>(key: K, value: EverydayOptionsState[K]) => { setEveryday((prev) => ({ ...prev, [key]: value })); }, []);
  const updateStage5 = useCallback(<K extends keyof Stage5OptionsState>(key: K, value: Stage5OptionsState[K]) => { setStage5((prev) => ({ ...prev, [key]: value })); }, []);
  const updateStage6 = useCallback(<K extends keyof Stage6OptionsState>(key: K, value: Stage6OptionsState[K]) => { setStage6((prev) => ({ ...prev, [key]: value })); }, []);
  const updateDesigner = useCallback(<K extends keyof DesignerOptionsState>(key: K, value: DesignerOptionsState[K]) => { setDesigner((prev) => ({ ...prev, [key]: value })); }, []);

  useEffect(() => {
    savePersonalProfile(personalProfile);
    if (personalProfile.enabled) {
      setCampus((prev) => ({
        ...prev,
        coverUniversity: prev.coverUniversity === '' && personalProfile.university ? personalProfile.university : prev.coverUniversity,
        coverDepartment: prev.coverDepartment === '' && personalProfile.department ? personalProfile.department : prev.coverDepartment,
        coverStudentName: prev.coverStudentName === '' ? personalProfile.fullName : prev.coverStudentName,
        coverStudentId: prev.coverStudentId === '' ? personalProfile.idNumber : prev.coverStudentId,
        coverInstructor: prev.coverInstructor === '' ? personalProfile.instructor : prev.coverInstructor,
      }));
      setStage5((prev) => ({
        ...prev,
        thesisUniversity: prev.thesisUniversity === '' && personalProfile.university ? personalProfile.university : prev.thesisUniversity,
        thesisDepartment: prev.thesisDepartment === '' && personalProfile.department ? personalProfile.department : prev.thesisDepartment,
        thesisStudentName: prev.thesisStudentName === '' ? personalProfile.fullName : prev.thesisStudentName,
        thesisStudentId: prev.thesisStudentId === '' ? personalProfile.idNumber : prev.thesisStudentId,
        thesisSupervisor: prev.thesisSupervisor === '' ? personalProfile.instructor : prev.thesisSupervisor,
      }));
    }
  }, [personalProfile]);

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

      if (newlyBackedUp.length > 0 && prefs.enableSessionBackup) {
        setRecoverableSession([]);
        void persistSessionBackup(newlyBackedUp);
      }
    },
    [capabilities.opfsThresholdBytes, dict.errors.unknownError, isAr, options.metaAuthor, options.metaTitle, pagesHistory, prefs.enableSessionBackup, updateOption],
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
    if (fromIndex === toIndex) return;
    pagesHistory.set((prev) => {
      if (fromIndex < 0 || toIndex < 0 || fromIndex >= prev.length || toIndex >= prev.length) return prev;
      const next = [...prev];
      const [moved] = next.splice(fromIndex, 1);
      if (moved === undefined) return prev;
      next.splice(toIndex, 0, moved);
      return next;
    });
    setSelectedPages((prevSel) => {
      if (prevSel.size === 0) return prevSel;
      const nextSel = new Set<number>();
      for (const idx of prevSel) {
        if (idx === fromIndex) nextSel.add(toIndex);
        else if (fromIndex < toIndex && idx > fromIndex && idx <= toIndex) nextSel.add(idx - 1);
        else if (fromIndex > toIndex && idx >= toIndex && idx < fromIndex) nextSel.add(idx + 1);
        else nextSel.add(idx);
      }
      return nextSel;
    });
  }, [pagesHistory]);

  const handleRotatePage = useCallback((index: number) => {
    pagesHistory.set((prev) => prev.map((page, i) => (i === index ? { ...page, rotation: ((page.rotation + 90) % 360) as PageRotation } : page)));
  }, [pagesHistory]);

  const showUndoToast = useCallback((msg: string) => {
    setUndoToastMsg(msg);
    if (undoToastTimerRef.current !== null) window.clearTimeout(undoToastTimerRef.current);
    undoToastTimerRef.current = window.setTimeout(() => {
      setUndoToastMsg(null);
      undoToastTimerRef.current = null;
    }, 10_000);
  }, []);

  const handleDeletePage = useCallback((index: number) => {
    pagesHistory.set((prev) => prev.filter((_, i) => i !== index));
    setSelectedPages(new Set());
    showUndoToast(isAr ? 'تم حذف صفحة واحدة.' : 'Deleted 1 page.');
  }, [isAr, pagesHistory, showUndoToast]);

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
    const removedCount = selectedPages.size;
    pagesHistory.set((prev) => prev.filter((_, i) => !selectedPages.has(i)));
    setSelectedPages(new Set());
    showUndoToast(isAr ? `تم حذف ${String(removedCount)} صفحات.` : `Deleted ${String(removedCount)} page(s).`);
  }, [isAr, pagesHistory, selectedPages, showUndoToast]);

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
    setAcknowledgedSignedDocIds(new Set());
  }, [clearSensitivePasswords, pagesHistory, thumbnailCache, thumbnailRenderer]);

  const handleContinueWithArtifact = useCallback(
    async (fileName: string, buffer: ArrayBuffer, mode: 'replace' | 'keep-both' = 'replace') => {
      if (mode === 'replace') {
        await clearWorkspace();
      }
      const chainedFile = new File([buffer.slice(0)], fileName, { type: 'application/pdf' });
      await ingestFiles([chainedFile]);
      setResult(null);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    },
    [clearWorkspace, ingestFiles],
  );

  const handleSessionUnlock = useCallback(
    async (docId: DocumentId, password: string) => {
      const docEntry = docs.find((d) => d.id === docId);
      if (docEntry === undefined) return;
      setErrorMsg(null);
      try {
        const rawBuf = await loadDocumentBuffer(docId);
        const res = await pdfWorkerPool.execute({
          type: 'EXECUTE_OPERATION',
          jobId: asJobId(`unlock-${String(Date.now())}`),
          operation: {
            tool: 'unlock',
            documentId: docId,
            password,
            outputFileName: docEntry.report.fileName,
          },
          sourceBuffers: { [docId]: rawBuf },
        });
        const unlockedArtifact = res.artifacts[0];
        if (unlockedArtifact !== undefined) {
          rememberSessionPassword(docEntry.report.fileName, password);
          setDocs((prev) => prev.filter((d) => d.id !== docId));
          pagesHistory.mapAll((list) => list.filter((p) => p.documentId !== docId));
          const unlockedFile = new File([unlockedArtifact.buffer.slice(0)], docEntry.report.fileName, { type: 'application/pdf' });
          await ingestFiles([unlockedFile]);
        }
      } catch (err) {
        setErrorMsg(localizeToolboxError(err, locale));
      }
    },
    [docs, ingestFiles, loadDocumentBuffer, locale, pagesHistory],
  );

  const handleRepeatOnAnotherFile = useCallback(async () => {
    await clearWorkspace();
    window.setTimeout(() => {
      fileInputRef.current?.click();
    }, 60);
  }, [clearWorkspace]);

  const unacknowledgedSignedDocs = useMemo(() => {
    if (GENERATOR_TOOLS.has(activeTool) || READ_ONLY_TOOLS.has(activeTool) || activeTool === 'desktop-batch') {
      return [];
    }
    const affected =
      activeTool === 'merge' || activeTool === 'organize'
        ? docs
        : activeTool === 'replace-page'
          ? [docs[0], docs[1]].filter((d): d is LoadedDocument => d !== undefined)
          : targetDoc !== null
            ? [targetDoc]
            : [];
    return affected.filter((d) => d.report.hasDigitalSignature && !acknowledgedSignedDocIds.has(d.id));
  }, [acknowledgedSignedDocIds, activeTool, docs, targetDoc]);

  const totalLoadedBytes = useMemo(() => docs.reduce((sum, d) => sum + d.report.fileSizeBytes, 0), [docs]);
  const isHeavyForDevice = capabilities.isMobile && totalLoadedBytes >= 35 * 1024 * 1024;

  const executeTool = useCallback(
    async (wipeMetadata = false) => {
      if (activeTool === 'desktop-batch' || activeTool === 'bayan-arabic-studio') return;
      if (unacknowledgedSignedDocs.length > 0) {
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
          operation = { tool: 'type-and-fill', documentId: primaryDoc.id, items: everyday.fillItems, ...(arabicFontBuffer !== null ? { arabicFontBytes: cloneBufferForTransfer(arabicFontBuffer) } : {}), outputFileName: buildCleanOutputName(primaryDoc.report.fileName, 'filled') };
          break;
        case 'quick-stamp':
          if (primaryDoc === null) return;
          await loadNeeded([primaryDoc.id]); compareCandidateId = primaryDoc.id;
          operation = { tool: 'quick-stamp', documentId: primaryDoc.id, stampKind: everyday.stampKind, ...(everyday.stampCustomLabel.trim().length > 0 ? { customLabel: everyday.stampCustomLabel } : {}), placement: everyday.stampPlacement, ...(everyday.stampCustomXRatio !== null && everyday.stampCustomYRatio !== null ? { customXRatio: everyday.stampCustomXRatio, customYRatio: everyday.stampCustomYRatio } : {}), applyToAllPages: everyday.stampAllPages, targetPageNumber: everyday.stampTargetPage, scale: everyday.stampScale, sealStyle: everyday.stampSealStyle, ...(arabicFontBuffer !== null ? { arabicFontBytes: cloneBufferForTransfer(arabicFontBuffer) } : {}), outputFileName: buildCleanOutputName(primaryDoc.report.fileName, 'stamped') };
          break;
        case 'receipts-binder':
          if (receipts.length === 0) return;
          operation = { tool: 'receipts-binder', receipts: receipts.map((r) => ({ ...r, buffer: cloneBufferForTransfer(r.buffer) })), includeSummaryCover: everyday.receiptsSummaryCover, exportSummaryCsv: everyday.receiptsExportCsv, ...(arabicFontBuffer !== null ? { arabicFontBytes: cloneBufferForTransfer(arabicFontBuffer) } : {}), outputFileName: 'receipts-binder.pdf' };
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
          operation = { tool: 'reverse-pages', documentId: primaryDoc.id, outputFileName: buildCleanOutputName(primaryDoc.report.fileName, 'reversed') };
          break;
        case 'grayscale-pdf':
          if (primaryDoc === null) return;
          await loadNeeded([primaryDoc.id]); compareCandidateId = primaryDoc.id;
          operation = { tool: 'grayscale-pdf', documentId: primaryDoc.id, dpi: everyday.grayscaleDpi, outputFileName: buildCleanOutputName(primaryDoc.report.fileName, 'grayscale') };
          break;
        case 'booklet-maker':
          if (primaryDoc === null) return;
          await loadNeeded([primaryDoc.id]); compareCandidateId = primaryDoc.id;
          operation = { tool: 'booklet-maker', documentId: primaryDoc.id, rtlBinding: everyday.bookletRtlBinding, outputFileName: `booklet-${primaryDoc.report.fileName}` };
          break;
        case 'split-by-size':
          if (primaryDoc === null) return;
          await loadNeeded([primaryDoc.id]);
          operation = { tool: 'split-by-size', documentId: primaryDoc.id, maxPartSizeMb: everyday.splitMaxSizeMb, outputBaseName: baseName };
          break;
        case 'repair-pdf':
          if (primaryDoc === null) return;
          await loadNeeded([primaryDoc.id]);
          operation = { tool: 'repair-pdf', documentId: primaryDoc.id, outputFileName: buildCleanOutputName(primaryDoc.report.fileName, 'repaired') };
          break;
        case 'auto-straighten':
          if (primaryDoc === null) return;
          await loadNeeded([primaryDoc.id]);
          operation = { tool: 'auto-straighten', documentId: primaryDoc.id, outputFileName: buildCleanOutputName(primaryDoc.report.fileName, 'straightened') };
          break;
        case 'fix-typo':
          if (primaryDoc === null) return;
          await loadNeeded([primaryDoc.id]); compareCandidateId = primaryDoc.id;
          operation = {
            tool: 'fix-typo',
            documentId: primaryDoc.id,
            patches: everyday.typoPatches,
            ...(arabicFontBuffer !== null ? { arabicFontBytes: cloneBufferForTransfer(arabicFontBuffer) } : {}),
            outputFileName: buildCleanOutputName(primaryDoc.report.fileName, 'fixed'),
          };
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
            title: campus.coverTitle, studentName: campus.coverStudentName, studentId: campus.coverStudentId, instructor: campus.coverInstructor, dateText: campus.coverDate, template: campus.coverTemplate, accentColorHex: campus.coverAccentColor,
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
        case 'organize': {
          if (primaryDoc === null) return;
          const docOnlyPages = workspacePages.filter((p) => p.documentId === primaryDoc.id);
          if (docOnlyPages.length === 0) return;
          await loadNeeded([primaryDoc.id]); compareCandidateId = primaryDoc.id;
          operation = { tool: 'organize', documentId: primaryDoc.id, pages: docOnlyPages, outputFileName: `organized-${primaryDoc.report.fileName}` };
          break;
        }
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
          operation = { tool: 'compress', documentId: primaryDoc.id, profile: COMPRESSION_PRESETS[options.compressionPreset], outputFileName: buildCleanOutputName(primaryDoc.report.fileName, 'compressed') };
          break;
        case 'flatten':
          if (primaryDoc === null) return;
          await loadNeeded([primaryDoc.id]); compareCandidateId = primaryDoc.id;
          operation = { tool: 'flatten', documentId: primaryDoc.id, flattenForms: options.flattenForms, flattenAnnotations: options.flattenAnnotations, removeScripts: options.removeScripts, outputFileName: buildCleanOutputName(primaryDoc.report.fileName, 'locked') };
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
            outputFileName: buildCleanOutputName(primaryDoc.report.fileName, 'watermarked'),
          };
          break;
        case 'nup-handout':
          if (primaryDoc === null) return;
          await loadNeeded([primaryDoc.id]); compareCandidateId = primaryDoc.id;
          operation = { tool: 'nup-handout', documentId: primaryDoc.id, slidesPerPage: campus.nupSlidesPerPage, includeNotesLines: campus.nupIncludeNotes, orientation: campus.nupOrientation, rtlOrder: campus.nupRtlOrder, includeSlideNumbers: campus.nupIncludeSlideNumbers, trimHeaderPercent: campus.nupTrimHeaderPercent, outputFileName: `handout-${String(campus.nupSlidesPerPage)}up-${primaryDoc.report.fileName}` };
          break;
        case 'invert-dark-slides':
          if (primaryDoc === null) return;
          await loadNeeded([primaryDoc.id]); compareCandidateId = primaryDoc.id;
          operation = { tool: 'invert-dark-slides', documentId: primaryDoc.id, autoDetectOnlyDark: campus.invertOnlyDark, dpi: campus.invertDpi, outputFileName: `print-light-${primaryDoc.report.fileName}` };
          break;
        case 'auto-crop':
          if (primaryDoc === null) return;
          await loadNeeded([primaryDoc.id]); compareCandidateId = primaryDoc.id;
          operation = { tool: 'auto-crop', documentId: primaryDoc.id, paddingPt: campus.cropPaddingPt, whiteThreshold: campus.cropWhiteThreshold, uniformCropAllPages: campus.cropUniformAllPages, outputFileName: buildCleanOutputName(primaryDoc.report.fileName, 'cropped') };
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
          operation = { tool: 'compress-target-size', documentId: primaryDoc.id, targetMaxBytes: Math.round(campus.targetSizeMb * 1_000_000 * 0.97), stripMetadata: campus.targetStripMetadata, outputFileName: `under-${String(campus.targetSizeMb)}mb-${primaryDoc.report.fileName}` };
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
          operation = { tool: 'sign-handwritten', documentId: primaryDoc.id, signaturePngBytes: cloneBufferForTransfer(signaturePng), pageNumber: campus.sigPageNumber, placement: campus.sigPlacement, widthPt: campus.sigWidthPt, includeDateStamp: campus.sigIncludeDate, isRtl: isAr, outputFileName: buildCleanOutputName(primaryDoc.report.fileName, 'signed') };
          break;
        case 'arabic-text-fixer':
          if (primaryDoc === null) return;
          await loadNeeded([primaryDoc.id]);
          operation = { tool: 'arabic-text-fixer', documentId: primaryDoc.id, reverseVisualRtlRuns: campus.arabicReverseVisual, outputFormat: campus.arabicOutputFormat, outputFileName: `${baseName}-fixed.${campus.arabicOutputFormat}` };
          break;
        case 'offline-ocr':
          if (primaryDoc === null) return;
          await loadNeeded([primaryDoc.id]);
          operation = { tool: 'offline-ocr', documentId: primaryDoc.id, language: campus.ocrLanguage, dpi: campus.ocrDpi, allowRemoteModelDownload: campus.ocrAllowDownload, ...(arabicFontBuffer !== null ? { arabicFontBytes: cloneBufferForTransfer(arabicFontBuffer) } : {}), outputFileName: `searchable-${primaryDoc.report.fileName}` };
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
          operation = { tool: 'true-redaction', documentId: primaryDoc.id, boxes: campus.redactionBoxes, dpi: campus.redactionDpi, outputFileName: buildCleanOutputName(primaryDoc.report.fileName, 'redacted') };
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
        case 'browser-batch': {
          if (docs.length === 0) return;
          const ids = docs.map((d) => d.id);
          await loadNeeded(ids);
          const names = {} as Record<DocumentId, string>;
          for (const d of docs) names[d.id] = d.report.fileName;
          operation = {
            tool: 'browser-batch',
            documentIds: ids,
            fileNamesById: names,
            action: stage5.batchAction,
            namePattern: stage5.batchNamePattern,
            outputZipName: `batch-${stage5.batchAction}.zip`,
          };
          break;
        }
        case 'collate-duplex':
          if (firstDoc === undefined || secondDoc === undefined) { setErrorMsg(isAr ? 'ارفع ملفي الأمام والخلف أولاً.' : 'Load both Fronts and Backs PDFs first.'); return; }
          await loadNeeded([firstDoc.id, secondDoc.id]);
          operation = { tool: 'collate-duplex', frontsDocumentId: firstDoc.id, backsDocumentId: secondDoc.id, reverseBacks: stage5.collateReverseBacks, outputFileName: buildCleanOutputName(firstDoc.report.fileName, 'collated') };
          break;
        case 'group-project-merge':
          if (docs.length === 0) return;
          await loadNeeded(docs.map((d) => d.id));
          operation = {
            tool: 'group-project-merge',
            members: docs.map((d, idx) => {
              const customName = stage5.groupMemberNames[d.id]?.trim() ?? '';
              const fallbackName = d.report.fileName.replace(/\.pdf$/i, '');
              return {
                documentId: d.id,
                memberName: customName.length > 0 ? customName : fallbackName,
                sectionTitle: customName.length > 0 ? customName : `Part ${String(idx + 1)} — ${fallbackName}`,
              };
            }),
            projectTitle: stage5.groupProjectTitle,
            addContinuousNumbers: stage5.groupContinuousNumbers,
            ...(arabicFontBuffer !== null ? { arabicFontBytes: cloneBufferForTransfer(arabicFontBuffer) } : {}),
            outputFileName: 'group-project-merged.pdf',
          };
          break;
        case 'highlights-to-notes':
          if (primaryDoc === null) return;
          await loadNeeded([primaryDoc.id]);
          operation = { tool: 'highlights-to-notes', documentId: primaryDoc.id, outputBaseName: baseName };
          break;
        case 'lms-submission-check':
          if (primaryDoc === null) return;
          await loadNeeded([primaryDoc.id]);
          operation = { tool: 'lms-submission-check', documentId: primaryDoc.id, fileName: primaryDoc.report.fileName, maxSizeMb: stage5.lmsMaxSizeMb, requireA4: stage5.lmsRequireA4 };
          break;
        case 'thesis-wizard':
          if (primaryDoc === null) return;
          await loadNeeded([primaryDoc.id]);
          operation = {
            tool: 'thesis-wizard',
            documentId: primaryDoc.id,
            direction: stage5.thesisDirection,
            template: stage5.thesisTemplate,
            accentColorHex: stage5.thesisAccentColor,
            university: stage5.thesisUniversity,
            department: stage5.thesisDepartment,
            title: stage5.thesisTitle,
            studentName: stage5.thesisStudentName,
            studentId: stage5.thesisStudentId,
            supervisor: stage5.thesisSupervisor,
            dateText: stage5.thesisDate,
            includeDeclarationPage: stage5.thesisIncludeDeclaration,
            declarationText: stage5.thesisDeclarationText,
            includeBilingualAbstract: stage5.thesisIncludeBilingualAbstract, abstractArabic: stage5.thesisAbstractArabic, abstractEnglish: stage5.thesisAbstractEnglish, includeTocPage: stage5.thesisIncludeToc,
            chapters: stage5.thesisChapters,
            frontMatterStyle: stage5.thesisFrontStyle,
            mainDigitStyle: stage5.thesisMainDigits,
            ...(arabicFontBuffer !== null ? { arabicFontBytes: cloneBufferForTransfer(arabicFontBuffer) } : {}),
            outputFileName: buildCleanOutputName(primaryDoc.report.fileName, 'thesis-ready'),
          };
          break;
        case 'exam-builder': {
          if (docs.length === 0) return;
          const ids = docs.map((d) => d.id);
          await loadNeeded(ids);
          operation = {
            tool: 'exam-builder',
            documentIds: ids,
            examTitle: stage6.examTitle,
            courseCode: stage6.examCourseCode,
            includeVersionB: stage6.examIncludeVersionB,
            addStudentHeaderBox: stage6.examStudentHeaderBox,
            ...(arabicFontBuffer !== null ? { arabicFontBytes: cloneBufferForTransfer(arabicFontBuffer) } : {}),
            outputBaseName: stage6.examTitle.trim() || baseName,
          };
          break;
        }
        case 'class-list-personalize':
          if (primaryDoc === null) return;
          await loadNeeded([primaryDoc.id]);
          operation = {
            tool: 'class-list-personalize',
            documentId: primaryDoc.id,
            csvText: stage6.classRosterCsv,
            includeQrCode: stage6.classIncludeQr,
            ...(arabicFontBuffer !== null ? { arabicFontBytes: cloneBufferForTransfer(arabicFontBuffer) } : {}),
            outputZipName: `${baseName}-class-copies.zip`,
          };
          break;
        case 'tap-to-grade':
          if (primaryDoc === null) return;
          await loadNeeded([primaryDoc.id]);
          compareCandidateId = primaryDoc.id;
          operation = {
            tool: 'tap-to-grade',
            documentId: primaryDoc.id,
            marks: stage6.gradeMarks,
            addSummaryPage: stage6.gradeAddSummaryPage,
            studentLabel: stage6.gradeStudentLabel, studentIdForRoster: stage6.gradeStudentIdForRoster, rosterCsvText: stage6.gradeRosterCsv, rosterColumnName: stage6.gradeRosterColumn, rubricRows: stage6.gradeRubricRows,
            ...(arabicFontBuffer !== null ? { arabicFontBytes: cloneBufferForTransfer(arabicFontBuffer) } : {}),
            outputFileName: buildCleanOutputName(primaryDoc.report.fileName, 'graded'),
          };
          break;
        case 'bubble-answer-sheet':
          operation = {
            tool: 'bubble-answer-sheet',
            examTitle: stage6.bubbleExamTitle,
            questionCount: stage6.bubbleQuestionCount,
            choicesPerQuestion: stage6.bubbleChoices,
            qrPayload: stage6.bubbleQrPayload,
            ...(arabicFontBuffer !== null ? { arabicFontBytes: cloneBufferForTransfer(arabicFontBuffer) } : {}),
            outputFileName: 'omr-bubble-sheet.pdf',
          };
          break;
        case 'accessible-handout':
          if (primaryDoc === null) return;
          await loadNeeded([primaryDoc.id]);
          operation = {
            tool: 'accessible-handout',
            documentId: primaryDoc.id,
            mode: stage6.accessibleMode,
            outputFileName: buildCleanOutputName(primaryDoc.report.fileName, 'large-print'),
          };
          break;
        case 'redact-by-search':
          if (primaryDoc === null) return;
          await loadNeeded([primaryDoc.id]);
          compareCandidateId = primaryDoc.id;
          operation = {
            tool: 'redact-by-search',
            documentId: primaryDoc.id,
            patternsText: stage6.redactSearchPatterns,
            caseSensitive: stage6.redactCaseSensitive,
            dpi: stage6.redactSearchDpi,
            outputFileName: buildCleanOutputName(primaryDoc.report.fileName, 'redacted'),
          };
          break;
        case 'per-page-qr':
          if (primaryDoc === null) return;
          await loadNeeded([primaryDoc.id]);
          operation = {
            tool: 'per-page-qr',
            documentId: primaryDoc.id,
            linksText: stage6.perPageQrLinks,
            placement: stage6.perPageQrPlacement,
            sizeMm: stage6.perPageQrSizeMm,
            outputFileName: buildCleanOutputName(primaryDoc.report.fileName, 'qr-handout'),
          };
          break;
        case 'signin-sheet-generator':
          operation = {
            tool: 'signin-sheet-generator',
            title: stage6.signInTitle,
            dateText: stage6.signInDate,
            direction: stage6.signInDirection,
            rosterText: stage6.signInRoster,
            ...(arabicFontBuffer !== null ? { arabicFontBytes: cloneBufferForTransfer(arabicFontBuffer) } : {}),
            outputFileName: 'attendance-signin-sheet.pdf',
          };
          break;
        case 'split-submissions':
          if (primaryDoc === null) return;
          await loadNeeded([primaryDoc.id]);
          operation = {
            tool: 'split-submissions',
            documentId: primaryDoc.id,
            dropSeparatorSheets: stage6.splitDropSeparators,
            outputBaseName: baseName,
          };
          break;
        case 'bibtex-references':
          if (primaryDoc !== null) await loadNeeded([primaryDoc.id]);
          operation = {
            tool: 'bibtex-references',
            ...(primaryDoc !== null ? { documentId: primaryDoc.id } : {}),
            bibOrRisText: stage5.bibText,
            style: stage5.bibStyle,
            language: stage5.bibLanguage,
            ...(arabicFontBuffer !== null ? { arabicFontBytes: cloneBufferForTransfer(arabicFontBuffer) } : {}),
            outputFileName: primaryDoc !== null ? buildCleanOutputName(primaryDoc.report.fileName, 'with-references') : `references-${stage5.bibStyle}.pdf`,
          };
          break;
        case 'chapter-word-count':
          if (primaryDoc === null) return;
          await loadNeeded([primaryDoc.id]);
          operation = {
            tool: 'chapter-word-count',
            documentId: primaryDoc.id,
            wordLimitPerChapter: stage5.wcLimitPerChapter,
            excludeCoverPages: stage5.wcExcludeCover,
            excludeLastPages: stage5.wcExcludeLast,
            outputBaseName: baseName,
          };
          break;
        case 'highlights-to-quiz':
          if (primaryDoc === null) return;
          await loadNeeded([primaryDoc.id]);
          operation = {
            tool: 'highlights-to-quiz',
            documentId: primaryDoc.id,
            title: stage5.quizTitle,
            ...(arabicFontBuffer !== null ? { arabicFontBytes: cloneBufferForTransfer(arabicFontBuffer) } : {}),
            outputFileName: buildCleanOutputName(primaryDoc.report.fileName, 'quiz'),
          };
          break;
        case 'anonymous-marking': {
          if (docs.length === 0) return;
          const ids = docs.map((d) => d.id);
          await loadNeeded(ids);
          const names = {} as Record<DocumentId, string>;
          for (const d of docs) names[d.id] = d.report.fileName;
          operation = {
            tool: 'anonymous-marking',
            documentIds: ids,
            fileNamesById: names,
            codePrefix: stage6.anonCodePrefix,
            maskTopRatio: stage6.anonMaskTopRatio,
            maskHeightRatio: stage6.anonMaskHeightRatio,
            outputZipName: 'anonymous-marking-pack.zip',
          };
          break;
        }
        case 'practice-paper':
          operation = {
            tool: 'practice-paper',
            kind: stage6.practiceKind,
            paperSize: stage6.practicePaperSize,
            pageCount: stage6.practicePageCount,
            title: stage6.practiceTitle,
            ...(arabicFontBuffer !== null ? { arabicFontBytes: cloneBufferForTransfer(arabicFontBuffer) } : {}),
            outputFileName: `${stage6.practiceKind}-${stage6.practicePaperSize.toLowerCase()}.pdf`,
          };
          break;
        case 'exam-room-labels':
          operation = {
            tool: 'exam-room-labels',
            rosterCsvText: stage6.roomRosterCsv,
            roomName: stage6.roomName,
            examTitle: stage6.roomExamTitle,
            direction: stage6.roomDirection,
            includeSeatingPlan: stage6.roomIncludePlan,
            seatsPerRow: stage6.roomSeatsPerRow,
            ...(arabicFontBuffer !== null ? { arabicFontBytes: cloneBufferForTransfer(arabicFontBuffer) } : {}),
            outputFileName: 'exam-room-labels-and-plan.pdf',
          };
          break;
        case 'bleed-crop-marks':
          if (primaryDoc === null) return;
          await loadNeeded([primaryDoc.id]);
          operation = {
            tool: 'bleed-crop-marks',
            documentId: primaryDoc.id,
            bleedMm: designer.bleedMm,
            markLengthMm: designer.markLengthMm,
            includeRegistrationMarks: designer.includeRegMarks,
            outputFileName: buildCleanOutputName(primaryDoc.report.fileName, 'bleed-marks'),
          };
          break;
        case 'color-preflight':
          if (primaryDoc === null) return;
          await loadNeeded([primaryDoc.id]);
          operation = { tool: 'color-preflight', documentId: primaryDoc.id, outputBaseName: baseName };
          break;
        case 'font-inspector':
          if (primaryDoc === null) return;
          await loadNeeded([primaryDoc.id]);
          operation = { tool: 'font-inspector', documentId: primaryDoc.id, outputBaseName: baseName };
          break;
        case 'export-svg-png':
          if (primaryDoc === null) return;
          await loadNeeded([primaryDoc.id]);
          operation = {
            tool: 'export-svg-png',
            documentId: primaryDoc.id,
            format: designer.exportFormat,
            dpi: designer.exportDpi,
            pageRangeExpr: designer.exportPageRange,
            outputBaseName: baseName,
          };
          break;
        case 'step-and-repeat':
          if (primaryDoc === null) return;
          await loadNeeded([primaryDoc.id]);
          operation = {
            tool: 'step-and-repeat',
            documentId: primaryDoc.id,
            sourcePageNumber: designer.stepSourcePage,
            sheetSize: designer.stepSheetSize,
            gapMm: designer.stepGapMm,
            drawCropMarks: designer.stepCropMarks,
            outputFileName: buildCleanOutputName(primaryDoc.report.fileName, `step-repeat-${designer.stepSheetSize.toLowerCase()}`),
          };
          break;
        case 'extract-palette':
          if (primaryDoc === null) return;
          await loadNeeded([primaryDoc.id]);
          operation = {
            tool: 'extract-palette',
            documentId: primaryDoc.id,
            pageNumber: designer.palettePageNumber,
            maxColors: designer.paletteMaxColors,
            outputBaseName: baseName,
          };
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
        setLastComparedDocId(SAME_PAGE_COMPARE_TOOLS.has(activeTool) ? compareCandidateId : null);
        if (opResult.artifacts.length > 0) {
          setHasUndownloadedOutput(true);
          setSessionOutputs((prev) => {
            const added = opResult.artifacts.map((a, idx) => ({
              id: `${opResult.jobId}-${String(idx)}`,
              fileName: a.fileName,
              byteLength: a.byteLength,
              mimeType: a.mimeType,
              buffer: a.buffer,
            }));
            return [...added, ...prev].slice(0, 6);
          });
        }
        if (activeTool === 'encrypt' || activeTool === 'unlock' || activeTool === 'share-safe-preset') {
          clearSensitivePasswords();
        }
      } catch (err) {
        setErrorMsg(localizeToolboxError(err, locale));
      } finally {
        setActiveJobId(null);
        setProgress(null);
        setEtaSeconds(null);
      }
    },
    [activeTool, arabicFontBuffer, campus, clearSensitivePasswords, coverLogo, docs, everyday, idBack, idFront, images, isAr, loadDocumentBuffer, locale, options, receipts, scannerFrames, designer, signaturePng, stage5, stage6, targetDoc, unacknowledgedSignedDocs, workspacePages],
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

  const toolLabelById = useMemo(() => {
    const map = new Map<ActiveWorkspaceTool, string>();
    for (const entry of TOOL_REGISTRY) map.set(entry.id, isAr ? entry.nameAr : entry.nameEn);
    return map;
  }, [isAr]);

  const visibleToolsCount = useMemo(() => getVisibleSidebarToolCount(isDesktop), [isDesktop]);

  const commandItems = useMemo((): readonly CommandPaletteItem[] => {
    const groupTitleById = new Map(TOOL_JOB_GROUPS.map((g) => [g.id, isAr ? g.titleAr : g.titleEn]));
    const items: CommandPaletteItem[] = TOOL_REGISTRY.filter((t) => t.desktopOnly !== true || isDesktop).map((t) => ({
      id: `tool-${t.id}`,
      label: isAr ? t.nameAr : t.nameEn,
      category: groupTitleById.get(t.group) ?? '',
      keywords: t.keywords,
      onSelect: () => { selectTool(t.id); },
    }));
    items.push(
      { id: 'action-sample', label: isAr ? 'توليد ملف تجريبي فوري' : 'Load Sample PDF', category: isAr ? 'إجراء' : 'Action', keywords: 'sample demo تجريبي', onSelect: () => { void handleLoadSamplePdf(); } },
      { id: 'action-mode', label: isAr ? 'تبديل الوضع المبسط / المتقدم' : 'Toggle Simple / Advanced Mode', category: isAr ? 'إجراء' : 'Action', keywords: 'simple advanced وضع', onSelect: () => { setPrefs((p) => ({ ...p, uiMode: p.uiMode === 'simple' ? 'advanced' : 'simple' })); } },
    );
    return items;
  }, [handleLoadSamplePdf, isAr, isDesktop, selectTool]);

  const hideDropzone = getToolEntry(activeTool).hideDropzone === true;

  const canRunPrimaryAction = (() => {
    if (activeJobId !== null || activeTool === 'desktop-batch' || activeTool === 'bayan-arabic-studio') return false;
    if (unacknowledgedSignedDocs.length > 0) return false;
    if (activeTool === 'images-to-pdf') return images.length > 0;
    if (activeTool === 'camera-scanner') return scannerFrames.length > 0;
    if (activeTool === 'id-card-merge') return idFront !== null && idBack !== null;
    if (activeTool === 'receipts-binder') return receipts.length > 0;
    if (activeTool === 'markdown-to-pdf') return campus.markdownText.trim().length > 0;
    if (activeTool === 'academic-cover' || activeTool === 'bubble-answer-sheet') return true;
    if (activeTool === 'signin-sheet-generator') return stage6.signInRoster.trim().length > 0;
    if (activeTool === 'class-list-personalize') return docs.length > 0 && stage6.classRosterCsv.trim().length > 0;
    if (activeTool === 'tap-to-grade') return docs.length > 0 && (stage6.gradeMarks.length > 0 || stage6.gradeRubricRows.length > 0);
    if (activeTool === 'bibtex-references') return stage5.bibText.trim().length > 0;
    if (activeTool === 'practice-paper') return true;
    if (activeTool === 'exam-room-labels') return stage6.roomRosterCsv.trim().length > 0;
    if (activeTool === 'redact-by-search') return docs.length > 0 && stage6.redactSearchPatterns.trim().length > 0;
    if (activeTool === 'per-page-qr') return docs.length > 0 && stage6.perPageQrLinks.trim().length > 0;
    if (activeTool === 'visual-diff' || activeTool === 'replace-page' || activeTool === 'collate-duplex') return docs.length >= 2;
    if (activeTool === 'true-redaction') return docs.length > 0 && campus.redactionBoxes.length > 0;
    if (activeTool === 'type-and-fill') return docs.length > 0 && everyday.fillItems.length > 0;
    if (activeTool === 'fix-typo') return docs.length > 0 && everyday.typoPatches.length > 0;
    if (activeTool === 'qr-stamper') return docs.length > 0 && everyday.qrPayload.trim().length > 0;
    if (activeTool === 'encrypt') return docs.length > 0 && options.userPassword.trim().length > 0;
    return docs.length > 0;
  })();

  const zoomPageObj = zoomIndex !== null ? (workspacePages[zoomIndex] ?? null) : null;
  const showDocSelector = !GENERATOR_TOOLS.has(activeTool) && !MULTI_DOC_TOOLS.has(activeTool);

  const primaryActionLabel = useMemo(() => {
    if (activeJobId !== null) return isAr ? 'جارٍ التنفيذ...' : 'Processing...';
    const baseName = toolLabelById.get(activeTool) ?? dict.actions.process;
    if (activeTool === 'merge' && docs.length > 1) {
      return isAr ? `دمج ${String(docs.length)} ملفات` : `Merge ${String(docs.length)} PDFs`;
    }
    if (activeTool === 'browser-batch' && docs.length > 0) {
      return isAr ? `معالجة ${String(docs.length)} ملفات (ZIP)` : `Process ${String(docs.length)} PDFs (ZIP)`;
    }
    if (activeTool === 'images-to-pdf' && images.length > 0) {
      return isAr ? `تحويل ${String(images.length)} صور إلى PDF` : `Convert ${String(images.length)} Image(s) to PDF`;
    }
    return baseName;
  }, [activeJobId, activeTool, dict.actions.process, docs.length, images.length, isAr, toolLabelById]);

  const disabledReason = useMemo(() => {
    if (canRunPrimaryAction || activeJobId !== null) return null;
    if (unacknowledgedSignedDocs.length > 0) {
      return isAr ? 'أكّد تنبيه التوقيع الرقمي أعلاه للمتابعة.' : 'Confirm the digital signature notice above to continue.';
    }
    if (activeTool === 'images-to-pdf' && images.length === 0) return isAr ? 'أضف صورة واحدة على الأقل أولاً.' : 'Add at least one image first.';
    if (activeTool === 'camera-scanner' && scannerFrames.length === 0) return isAr ? 'التقط أو أضف صفحة واحدة على الأقل.' : 'Capture or upload at least one page.';
    if (activeTool === 'id-card-merge' && (idFront === null || idBack === null)) return isAr ? 'ارفع صورة الوجه الأمامي والخلفي للبطاقة.' : 'Upload both front and back ID photos.';
    if (activeTool === 'receipts-binder' && receipts.length === 0) return isAr ? 'أضف صورة فاتورة واحدة على الأقل.' : 'Add at least one receipt photo.';
    if ((activeTool === 'visual-diff' || activeTool === 'replace-page' || activeTool === 'collate-duplex') && docs.length < 2) {
      return isAr ? 'ارفع ملفي PDF للمتابعة.' : 'Add two PDF files to continue.';
    }
    if (docs.length === 0 && !GENERATOR_TOOLS.has(activeTool) && activeTool !== 'academic-cover' && activeTool !== 'bubble-answer-sheet') {
      return isAr ? 'أضف ملف PDF أولاً للبدء.' : 'Add a PDF file first to begin.';
    }
    return isAr ? 'أكمل الحقول المطلوبة أعلاه لتفعيل الإجراء.' : 'Complete the required fields above to continue.';
  }, [activeJobId, activeTool, canRunPrimaryAction, docs.length, idBack, idFront, images.length, isAr, receipts.length, scannerFrames.length, unacknowledgedSignedDocs.length]);

  const multiFileZipNotice = useMemo(() => {
    if (activeTool === 'class-list-personalize') {
      const count = stage6.classRosterCsv.split('\n').filter((l) => l.trim().length > 0).length;
      if (count >= 5) {
        return isAr
          ? `سيتم توليد نحو ${String(count)} ملف PDF مخصص داخل ملف ZIP واحد.`
          : `This will generate about ${String(count)} personalized PDFs inside one ZIP archive.`;
      }
    }
    if (activeTool === 'browser-batch' && docs.length >= 3) {
      return isAr
        ? `ستتم معالجة ${String(docs.length)} ملفات وتجميعها في ملف ZIP واحد.`
        : `This will process ${String(docs.length)} PDFs and bundle them into one ZIP archive.`;
    }
    return null;
  }, [activeTool, docs.length, isAr, stage6.classRosterCsv]);

  if (styleGuideOpen) {
    return (
      <StyleGuideView
        theme={theme}
        onToggleTheme={() => { setTheme((prev) => (prev === 'dark' ? 'light' : 'dark')); }}
        onExit={() => {
          setStyleGuideOpen(false);
          if (window.location.hash === '#styleguide') {
            window.history.replaceState(null, '', window.location.pathname + window.location.search);
          }
        }}
      />
    );
  }

  return (
    <div className="app-shell">
      <header className="app-header">
        <div className="brand-lockup">
          <BrandLogo size={38} />
          <div>
            <h1 className="brand-title">{dict.app.title}</h1>
            <p className="brand-subtitle">{dict.app.subtitle}</p>
          </div>
        </div>

        <div className="header-controls">
          <PrivacyBadge guardState={guardState} capabilities={capabilities} />
          <button
            type="button"
            className="btn"
            onClick={() => { setPrefs((p) => ({ ...p, uiMode: p.uiMode === 'simple' ? 'advanced' : 'simple' })); }}
          >
            <Icon name={prefs.uiMode === 'simple' ? 'sliders' : 'sparkles'} size={16} />
            <span>{prefs.uiMode === 'simple' ? (isAr ? 'كل الأدوات' : 'All Tools') : (isAr ? 'الوضع المبسّط' : 'Simple')}</span>
          </button>
          <button
            type="button"
            className="btn"
            aria-label={isAr ? 'بحث سريع' : 'Quick Search'}
            onClick={() => { setPaletteOpen(true); }}
          >
            <Icon name="search" size={16} />
            <span>{isAr ? 'بحث' : 'Search'}</span>
            {getCommandShortcutHint() !== '' && <kbd className="kbd-hint">{getCommandShortcutHint()}</kbd>}
          </button>
          <button type="button" className="btn" onClick={toggleLocale} aria-label={isAr ? 'تبديل اللغة' : 'Switch language'}>
            {dict.app.switchLanguage}
          </button>
          <button
            type="button"
            className="icon-btn icon-btn--lg"
            aria-label={dict.app.toggleTheme}
            onClick={() => { setTheme((prev) => (prev === 'dark' ? 'light' : 'dark')); }}
          >
            <Icon name={theme === 'dark' ? 'sun' : 'moon'} size={18} />
          </button>
          <div className="privacy-widget">
            <button
              type="button"
              className="icon-btn icon-btn--lg"
              aria-expanded={headerMenuOpen}
              aria-label={isAr ? 'إعدادات الخصوصية والجلسة' : 'Privacy & Session Menu'}
              onClick={() => { setHeaderMenuOpen((prev) => !prev); }}
            >
              <Icon name="settings" size={18} />
            </button>
            {headerMenuOpen && (
              <div className="privacy-popover" role="region" aria-label={isAr ? 'خيارات الجلسة' : 'Session Controls'}>
                <h3 className="popover-title">{isAr ? 'إعدادات الخصوصية والجلسة' : 'Privacy & Session'}</h3>
                <label className="checkbox-label" style={{ marginBlockEnd: '0.85rem' }}>
                  <input
                    type="checkbox"
                    checked={prefs.enableSessionBackup}
                    onChange={(e) => {
                      const enabled = e.target.checked;
                      setPrefs((p) => ({ ...p, enableSessionBackup: enabled }));
                      if (!enabled) {
                        void deleteRecoverableSessionFiles(loadRecoverableSession());
                      }
                    }}
                  />
                  <span>{isAr ? 'الاحتفاظ بملفاتي على هذا الجهاز مؤقتاً' : 'Keep my files on this device temporarily'}</span>
                </label>
                <label className="checkbox-label" style={{ marginBlockEnd: '0.5rem' }}>
                  <input
                    type="checkbox"
                    checked={personalProfile.enabled}
                    onChange={(e) => { setPersonalProfile((p) => ({ ...p, enabled: e.target.checked })); }}
                  />
                  <span>{isAr ? 'حفظ بياناتي الشخصية محلياً للملء التلقائي' : 'Save my personal details locally for auto-fill'}</span>
                </label>
                {personalProfile.enabled && (
                  <div className="form-grid" style={{ marginBlockEnd: '0.75rem' }}>
                    <input type="text" className="text-input" placeholder={isAr ? 'الاسم الكامل' : 'Full Name'} value={personalProfile.fullName} onChange={(e) => { setPersonalProfile((p) => ({ ...p, fullName: e.target.value })); }} />
                    <input type="text" className="text-input" placeholder={isAr ? 'الرقم الجامعي / الهوية' : 'Student / ID Number'} value={personalProfile.idNumber} onChange={(e) => { setPersonalProfile((p) => ({ ...p, idNumber: e.target.value })); }} />
                    <input type="text" className="text-input" placeholder={isAr ? 'الجامعة / المؤسسة' : 'University / Org'} value={personalProfile.university} onChange={(e) => { setPersonalProfile((p) => ({ ...p, university: e.target.value })); }} />
                  </div>
                )}
                <label className="field" style={{ marginBlockEnd: '0.65rem' }}>
                  <span>{isAr ? 'الأرقام الافتراضية للترقيم والتواريخ' : 'Default Numbering Digits'}</span>
                  <select
                    className="select-input"
                    value={prefs.defaultDigits}
                    onChange={(e) => {
                      const nextDigits = e.target.value as PreferredDigitStyle;
                      setPrefs((p) => ({ ...p, defaultDigits: nextDigits }));
                      updateCampus('mixedMainDigits', nextDigits);
                      updateStage5('thesisMainDigits', nextDigits);
                      updateOption('pageNumberFormat', nextDigits);
                    }}
                  >
                    <option value="western">123 (Western)</option>
                    <option value="arabic-indic">١٢٣ (العربية المشرقية)</option>
                  </select>
                </label>
                <div className="actions-row" style={{ marginBlockStart: 0, marginBlockEnd: '0.75rem' }}>
                  <button
                    type="button"
                    className="btn btn--sm"
                    onClick={() => {
                      clearPersistedToolSettings();
                      setOptions(INITIAL_OPTIONS);
                      setCampus(INITIAL_CAMPUS);
                      setEveryday(INITIAL_EVERYDAY);
                    }}
                  >
                    {isAr ? 'إعادة إعدادات الأدوات للافتراضي' : 'Reset Tool Settings'}
                  </button>
                </div>
                <PanicClearButton onBeforeReload={clearWorkspace} />
              </div>
            )}
          </div>
        </div>
      </header>

      {prefs.dismissedWhatsNewVersion !== CURRENT_WHATS_NEW_VERSION && (
        <div className="alert-banner alert-banner--notice" style={{ marginBlockStart: '0.75rem' }} role="status">
          <span>
            ✨ {isAr
              ? 'جديد الإصدار 3.0: تنظيم الأدوات حسب المهمة، إصلاح كامل للعمل دون اتصال والأرقام داخل العربية، وتباين ألوان WCAG مُحسّن.'
              : 'What’s New in v3.0: Tools organized by job with role filters, full offline WASM mode, fixed mixed Arabic/number rendering, and WCAG AA contrast.'}
          </span>
          <button
            type="button"
            className="btn btn--sm"
            onClick={() => { setPrefs((p) => ({ ...p, dismissedWhatsNewVersion: CURRENT_WHATS_NEW_VERSION })); }}
          >
            {isAr ? 'حسناً' : 'Got it'}
          </button>
        </div>
      )}

      {recoverableSession.length > 0 && docs.length === 0 && (
        <div className="alert-banner alert-banner--info" style={{ marginBlockStart: '0.85rem' }} role="status">
          <span>
            🔄 {isAr ? `تم العثور على ${String(recoverableSession.length)} ملف محفوظ محلياً من جلستك السابقة (` : `Found ${String(recoverableSession.length)} locally backed-up file(s) from your last session (`}{recoverableSession.map((m, idx) => (<span key={m.id}>{idx > 0 ? (isAr ? '، ' : ', ') : ''}<bdi>{m.fileName}</bdi></span>))}).
          </span>
          <div className="actions-row" style={{ marginBlockStart: 0 }}>
            <button type="button" className="btn btn--sm btn--primary" onClick={() => { void handleRestoreSession(); }}>{isAr ? 'استعادة آخر ملفاتك' : 'Restore Last Session'}</button>
            <button type="button" className="btn btn--sm" onClick={() => { void deleteRecoverableSessionFiles(recoverableSession).then(() => { setRecoverableSession([]); }); }}>{isAr ? 'تجاهل' : 'Dismiss'}</button>
          </div>
        </div>
      )}

      <div className="pinned-bar chips-scroll-row" aria-label="Pinned and recent tools">
        <span className="meta-chip">★ {dict.workspace.pinnedTools}</span>
        {prefs.pinnedTools.map((toolId) => (
          <button key={`pin-${toolId}`} type="button" className={activeTool === toolId ? 'chip-pill chip-pill--active' : 'chip-pill'} onClick={() => { selectTool(toolId); }}>
            {toolLabelById.get(toolId) ?? toolId}
          </button>
        ))}
        {prefs.recentTools.length > 0 && (
          <>
            <span className="meta-chip" style={{ marginInlineStart: '0.4rem' }}>{dict.workspace.recentTools}</span>
            {prefs.recentTools.slice(0, 3).map((toolId) => (
              <button key={`rec-${toolId}`} type="button" className={activeTool === toolId ? 'chip-pill chip-pill--active' : 'chip-pill'} onClick={() => { selectTool(toolId); }}>
                {toolLabelById.get(toolId) ?? toolId}
              </button>
            ))}
          </>
        )}
      </div>

      {prefs.uiMode === 'simple' && (
        <IntentHome activeTool={activeTool} totalToolsCount={visibleToolsCount} onSelectTool={selectTool} onSwitchToAdvanced={() => { setPrefs((p) => ({ ...p, uiMode: 'advanced' })); }} />
      )}

      <div className={prefs.uiMode === 'simple' ? 'workspace-layout workspace-layout--simple' : 'workspace-layout'}>
        {prefs.uiMode === 'advanced' && (
          <ToolSidebar
            activeTool={activeTool}
            audienceFilter={audienceFilter}
            onAudienceFilterChange={setAudienceFilter}
            pinnedTools={prefs.pinnedTools}
            onSelectTool={selectTool}
            onTogglePin={(toolId) => { setPrefs((p) => ({ ...p, pinnedTools: togglePinnedTool(p.pinnedTools, toolId) })); }}
            isDesktopRuntime={isDesktop}
          />
        )}

        <main>
          <section className="card">
            {!hideDropzone && (
              <div className="dropzone-wrap">
                <div
                  className={isDraggingFiles ? 'dropzone dropzone--active' : 'dropzone'}
                  role="button"
                  tabIndex={0}
                  onClick={() => { fileInputRef.current?.click(); }}
                  onDragOver={(e) => { e.preventDefault(); setIsDraggingFiles(true); }}
                  onDragLeave={() => { setIsDraggingFiles(false); }}
                  onDrop={handleDrop}
                  onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fileInputRef.current?.click(); } }}
                >
                  <input ref={fileInputRef} type="file" multiple accept={activeTool === 'images-to-pdf' ? 'image/jpeg,image/png,image/webp' : 'application/pdf,.pdf'} onChange={handleFileInputChange} style={{ display: 'none' }} />
                  <p style={{ margin: 0, fontWeight: 700 }}>{dict.app.dropHint}</p>
                </div>
                <div className="dropzone-sample-row">
                  <button type="button" className="btn btn--sm" disabled={loadingSample} onClick={() => { void handleLoadSamplePdf(); }}>
                    <Icon name="file" size={15} />
                    <span>{loadingSample ? (isAr ? 'جارٍ توليد الملف...' : 'Generating Sample...') : (isAr ? 'جرّب بملف تجريبي جاهز (4 صفحات)' : 'Try Built-in Sample PDF (4 Pages)')}</span>
                  </button>
                </div>
              </div>
            )}

            {isHeavyForDevice && (
              <div className="alert-banner alert-banner--warn" style={{ marginBlockStart: '0.75rem' }} role="alert">
                <span>⚡ {isAr ? `تنبيه ذاكرة الهاتف: حجم الملفات (${formatBytes(totalLoadedBytes)}) كبير. يُنصح بتقسيم الملف أو استخدام ضغط الويب (96 DPI).` : `Mobile RAM Guard: Loaded files (${formatBytes(totalLoadedBytes)}) are heavy. Consider splitting first or using Web 96 DPI compression.`}</span>
              </div>
            )}

            <InspectionAlerts
              reports={docs.map((d) => d.report)}
              acknowledgedSignedDocIds={acknowledgedSignedDocIds}
              onToggleAcknowledgeSigned={(docId, confirmed) => {
                setAcknowledgedSignedDocIds((prev) => {
                  const next = new Set(prev);
                  if (confirmed) next.add(docId);
                  else next.delete(docId);
                  return next;
                });
              }}
              onJumpToFlatten={() => { selectTool('flatten'); }}
              onJumpToUnlock={() => { selectTool('unlock'); }}
              onQuickRepairDamaged={(docId) => { setSelectedDocId(docId); selectTool('repair-pdf'); }}
              onSessionUnlock={handleSessionUnlock}
            />

            {docs.length > 0 && !hideDropzone && activeTool !== 'images-to-pdf' && (
              <ul className="doc-list">
                {docs.map((d) => (
                  <li key={d.id} className="doc-item">
                    <span>
                      <strong><bdi>{d.report.fileName}</bdi></strong> — {formatPageCount(d.report.pageCount, locale)} ({formatBytes(d.report.fileSizeBytes)})
                    </span>
                    <div className="thumb-actions">
                      <button type="button" className="btn btn--sm" onClick={() => { void loadDocumentBuffer(d.id).then((buf) => { setViewerTarget({ fileName: d.report.fileName, buffer: buf }); }); }}>👁 {isAr ? 'قراءة وبحث' : 'Read & Find'}</button>
                      <button type="button" className="icon-btn" aria-label={`Remove ${d.report.fileName}`} onClick={() => { void removeDocument(d.id); }}>×</button>
                    </div>
                  </li>
                ))}
              </ul>
            )}

            {targetDoc !== null && !hideDropzone && (
              <div className="smart-suggestions" aria-label={isAr ? 'اقتراحات ذكية لملفك' : 'Smart suggestions'}>
                {targetDoc.report.fileSizeBytes > 5_000_000 && activeTool !== 'compress-target-size' && (
                  <button type="button" className="btn btn--sm" onClick={() => { selectTool('compress-target-size'); }}>
                    💡 {isAr ? 'ملف كبير (> 5MB) — صغّره لبوابات التسليم' : 'Large PDF (> 5MB) — Shrink for Portals'}
                  </button>
                )}
                {targetDoc.report.isEncrypted && activeTool !== 'unlock' && (
                  <button type="button" className="btn btn--sm" onClick={() => { selectTool('unlock'); }}>
                    💡 {isAr ? 'ملف مشفّر — فك القفل أولاً' : 'Encrypted PDF — Unlock First'}
                  </button>
                )}
                {targetDoc.report.hasEmbeddedScripts && activeTool !== 'flatten' && (
                  <button type="button" className="btn btn--sm" onClick={() => { selectTool('flatten'); }}>
                    💡 {isAr ? 'أكواد مضمّنة — قفل التعديل وحذف الأكواد' : 'Embedded Code — Lock & Sanitize'}
                  </button>
                )}
                {docs.length >= 2 && activeTool !== 'merge' && activeTool !== 'visual-diff' && activeTool !== 'replace-page' && (
                  <button type="button" className="btn btn--sm" onClick={() => { selectTool('merge'); }}>
                    💡 {isAr ? `لديك ${String(docs.length)} ملفات — دمجها في ملف واحد` : `${String(docs.length)} PDFs loaded — Merge into One`}
                  </button>
                )}
              </div>
            )}

            {images.length > 0 && activeTool === 'images-to-pdf' && (
              <ul className="doc-list">
                {images.map((img, idx) => (
                  <li key={img.id} className="doc-item">
                    <span>
                      <strong>#{idx + 1} {img.fileName}</strong> ({formatBytes(img.buffer.byteLength)})
                      {(img.rotation ?? 0) !== 0 && <span className="badge-pill"> {img.rotation}°</span>}
                    </span>
                    <div className="thumb-actions">
                      <button type="button" className="icon-btn" disabled={idx === 0} aria-label="Move up" onClick={() => {
                        setImages((prev) => {
                          if (idx <= 0) return prev;
                          const next = [...prev];
                          const a = next[idx - 1]; const b = next[idx];
                          if (a !== undefined && b !== undefined) { next[idx - 1] = b; next[idx] = a; }
                          return next;
                        });
                      }}>↑</button>
                      <button type="button" className="icon-btn" disabled={idx === images.length - 1} aria-label="Move down" onClick={() => {
                        setImages((prev) => {
                          if (idx >= prev.length - 1) return prev;
                          const next = [...prev];
                          const a = next[idx]; const b = next[idx + 1];
                          if (a !== undefined && b !== undefined) { next[idx] = b; next[idx + 1] = a; }
                          return next;
                        });
                      }}>↓</button>
                      <button type="button" className="icon-btn" aria-label="Rotate 90 degrees" onClick={() => {
                        setImages((prev) => prev.map((it, i) => (i === idx ? { ...it, rotation: (((it.rotation ?? 0) + 90) % 360) as PageRotation } : it)));
                      }}>↻</button>
                      <button type="button" className="icon-btn" aria-label="Remove image" onClick={() => { setImages((prev) => prev.filter((item) => item.id !== img.id)); }}>×</button>
                    </div>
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
              activeDocName={targetDoc?.report.fileName ?? null}
              isPinned={prefs.pinnedTools.includes(activeTool)}
              onTogglePin={() => { setPrefs((p) => ({ ...p, pinnedTools: togglePinnedTool(p.pinnedTools, activeTool) })); }}
              options={options}
              onChange={updateOption}
              campus={campus}
              onCampusChange={updateCampus}
              everyday={everyday}
              onEverydayChange={updateEveryday}
              stage5={stage5}
              onStage5Change={updateStage5}
              stage6={stage6}
              onStage6Change={updateStage6}
              designer={designer}
              onDesignerChange={updateDesigner}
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
                    setReceipts((prev) => [...prev, { id: `rcpt-${String(Date.now())}-${Math.random().toString(36).slice(2, 6)}`, fileName: file.name, mimeType: mime, buffer, storeName: file.name.replace(/\.[^.]+$/, ''), purchaseDate: getLocalIsoDate(), amountText: '' }]);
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
              loadedDocsMeta={docs.map((d) => ({ id: d.id, fileName: d.report.fileName }))}
              onSwitchToolMode={selectTool}
              isDesktopRuntime={isDesktop}
              activeDocSizeBytes={targetDoc?.report.fileSizeBytes ?? 0}
              activeDocPageCount={targetDoc?.report.pageCount ?? 0}
            />

            {activeTool !== 'desktop-batch' && activeTool !== 'bayan-arabic-studio' && (
              <div className="actions-row sticky-action-bar">
                <button type="button" className="btn btn--primary" disabled={!canRunPrimaryAction} onClick={() => { void executeTool(false); }}>{primaryActionLabel}</button>
                {activeJobId !== null && <button type="button" className="btn" onClick={() => { pdfWorkerPool.cancel(activeJobId); }}>{dict.actions.cancel}</button>}
                {(docs.length > 0 || images.length > 0 || scannerFrames.length > 0 || receipts.length > 0 || idFront !== null || idBack !== null) && (
                  <button type="button" className="btn" onClick={() => { void clearWorkspace(); }}>{dict.actions.clearAll}</button>
                )}
              </div>
            )}

            <div className="unified-status-area" aria-live="polite">
              {disabledReason !== null && activeTool !== 'desktop-batch' && activeTool !== 'bayan-arabic-studio' && (
                <p className="field-hint" style={{ margin: 0 }}>ℹ {disabledReason}</p>
              )}
              {multiFileZipNotice !== null && canRunPrimaryAction && (
                <div className="alert-banner alert-banner--info" role="status">
                  <Icon name="file" size={16} />
                  <span>{multiFileZipNotice}</span>
                </div>
              )}
              {progress !== null && (
                <div>
                  <div className="progress-bar-track" role="progressbar" aria-label={isAr ? 'تقدم المعالجة المحلية' : 'Local processing progress'} aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress}>
                    <div className="progress-bar-fill" style={{ inlineSize: `${String(progress)}%` }} />
                  </div>
                  <p className="field-hint">
                    {progress}%
                    {etaSeconds !== null && etaSeconds > 0 ? ` • ${isAr ? `الوقت المتبقي التقريبي: ~${String(etaSeconds)} ثانية` : `Estimated remaining: ~${String(etaSeconds)}s`}` : ''}
                  </p>
                </div>
              )}
              {errorMsg !== null && (
                <div className="alert-banner alert-banner--danger" role="alert">
                  <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem' }}>
                    <Icon name="alert" size={16} />
                    <span>{errorMsg}</span>
                  </div>
                  <a
                    href={buildPrivateProblemReportUrl({ appVersion: APP_VERSION, toolId: activeTool, locale, errorSummary: errorMsg })}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="btn btn--sm"
                  >
                    {isAr ? 'الإبلاغ عن المشكلة' : 'Report Problem'}
                  </a>
                </div>
              )}
            </div>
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
              onContinueWithArtifact={(fileName, buf, mode) => { void handleContinueWithArtifact(fileName, buf, mode); }}
              onArtifactDownloaded={() => { setHasUndownloadedOutput(false); }}
              onRepeatOnAnotherFile={() => { void handleRepeatOnAnotherFile(); }}
              onStartOver={() => { void clearWorkspace(); }}
            />
          )}
          {sessionOutputs.length > 0 && (
            <section className="card session-tray" aria-label={isAr ? 'نتائج الجلسة الأخيرة' : 'Recent Session Outputs'}>
              <h3 className="popover-title">{isAr ? 'مخرجات جلستك الحالية' : 'Session Output Tray'}</h3>
              <ul className="doc-list">
                {sessionOutputs.map((item) => (
                  <li key={item.id} className="doc-item">
                    <span>
                      <strong>{item.fileName}</strong> ({formatBytes(item.byteLength)})
                    </span>
                    <div className="thumb-actions">
                      <button
                        type="button"
                        className="btn btn--sm"
                        onClick={() => {
                          triggerArtifactDownload({
                            fileName: item.fileName,
                            mimeType: item.mimeType,
                            byteLength: item.byteLength,
                            buffer: item.buffer,
                          });
                          setHasUndownloadedOutput(false);
                        }}
                      >
                        ⬇ {isAr ? 'تنزيل' : 'Download'}
                      </button>
                      {item.mimeType === 'application/pdf' && (
                        <button
                          type="button"
                          className="btn btn--sm"
                          onClick={() => { void handleContinueWithArtifact(item.fileName, item.buffer, 'replace'); }}
                        >
                          ➜ {isAr ? 'متابعة' : 'Chain'}
                        </button>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </main>
      </div>

      <AppFooter
        appVersion={APP_VERSION}
        activeTool={activeTool}
        lastError={errorMsg}
        onOpenStyleGuide={() => { setStyleGuideOpen(true); }}
      />

      {undoToastMsg !== null && (
        <div className="undo-toast" role="status" aria-live="polite">
          <span>{undoToastMsg}</span>
          <button
            type="button"
            className="btn btn--sm btn--primary"
            onClick={() => {
              pagesHistory.undo();
              setUndoToastMsg(null);
            }}
          >
            ↶ {isAr ? 'تراجع' : 'Undo'}
          </button>
          <button type="button" className="icon-btn" aria-label="Dismiss" onClick={() => { setUndoToastMsg(null); }}>×</button>
        </div>
      )}

      <CommandPalette open={paletteOpen} items={commandItems} onClose={() => { setPaletteOpen(false); }} />
      <LightboxModal page={zoomPageObj} pageNumber={(zoomIndex ?? 0) + 1} renderHighRes={renderHighRes} onClose={() => { setZoomIndex(null); }} />
      <QuickViewerModal fileName={viewerTarget?.fileName ?? ''} buffer={viewerTarget?.buffer ?? null} onClose={() => { setViewerTarget(null); }} />
      {beforeAfterBuffers !== null && (
        <BeforeAfterSlider beforeBuffer={beforeAfterBuffers.before} afterBuffer={beforeAfterBuffers.after} onClose={() => { setBeforeAfterBuffers(null); }} />
      )}
    </div>
  );
}
