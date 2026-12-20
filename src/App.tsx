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
import type { PortfolioImageItem } from '@core/types.designer';
import type { AttachmentUploadItem, ReceiptEntryInput } from '@core/types.everyday';
import type { DesktopBatchProgress } from '@core/types.securityAndBatch';
import type { ActiveWorkspaceTool, UnifiedToolOperation } from '@core/types.unified';
import { getSourceDocBadge, mapWorkerStageToPhase, truncateFilenamePreserveExt, type SourceDocBadge } from '@core/utils/docIdentity';
import { localizeToolboxError } from '@core/utils/errorLocalizer';
import { formatPageCount, getCommandShortcutHint } from '@core/utils/i18nHelpers';
import { getPrimaryToolFor, getToolEntry, getVisibleSidebarToolCount, TOOL_JOB_GROUPS, TOOL_REGISTRY, type ToolAudienceFilter } from '@core/registry/toolRegistry';
import {
  detectSupportedImageMime,
  formatBytes,
  INITIAL_CAMPUS,
  INITIAL_DESIGNER,
  INITIAL_EVERYDAY,
  INITIAL_OPTIONS,
  INITIAL_STAGE5,
  INITIAL_STAGE6,
} from '@core/state/workspaceDefaults';
import { loadPersonalProfile, savePersonalProfile, type SavedPersonalProfile } from '@core/utils/personalProfileStore';
import { loadSavedPipelines, savePipelines } from '@core/utils/pipelineStorage';
import { buildCleanOutputName, containsArabicScript, getLocalIsoDate, sanitizeFileName } from '@core/utils/securityUtils';
import { CONFIRM_BEFORE_RUN_TOOLS, getFailureRecoveryActions } from '@core/utils/toolLimitsAndRecovery';
import { computeFeedbackApprovalKey, parseFeedbackMappingCsv } from '@core/utils/feedbackMapping';
import { resolveToolFromQueryString } from '@core/utils/toolDeepLink';
import {
  auditScannedBatchHealth,
  createExperimentBranch,
  maskFilenameForPresentationMode,
  parseSettingsOnlyJobTicket,
  predictLostCapabilitiesBeforeRasterizing,
  proposeWorkflowFromConstraint,
  serializeSettingsOnlyJobTicket,
  togglePerPageCropRestore,
  verifyJobTicketAgainstLoadedDocs,
  type ExperimentBranchSnapshot,
  type PortalRejectionConstraint,
  type SettingsOnlyJobTicket,
} from '@core/utils/workspacePowerUserUtils';
import { getDestructiveCostPreview } from '@core/utils/uxIntelligence';
import {
  buildConcreteJobSummary,
  buildErrorRescueCard,
  buildFileHealthChips,
  detectSmartDropSuggestion,
  ERRAND_RECIPES,
  NESTED_DRAWER_DIRECTORY,
  openIndexedDrawerById,
  type ErrandRecipeSpec,
  type SmartDropSuggestion,
} from '@core/utils/uxPolishBatch1Utils';
import {
  detectSidewaysPages,
  FIRST_VISIT_SPOTLIGHT_STEPS,
  loadActiveWorkspaceProfile,
  loadSpotlightDismissed,
  saveActiveWorkspaceProfile,
  saveSpotlightDismissed,
  WORKSPACE_PROFILES,
  type WorkspaceProfileId,
} from '@core/utils/uxPolishBatch2Utils';
import {
  computePerPageProgressCounter,
  computeProportionalBarPercent,
  detectBatchCleanupOpportunity,
  evaluateDigitalSignatureGuard,
  sortItemsByQuickMode,
  type DocQuickSortMode,
} from '@core/utils/uxPolishBatch3Utils';
import {
  estimateHeavyJobDuration,
  evaluateDeviceMemoryWarning,
  formatDisplayDigits,
  getToolIoFlowBadge,
} from '@core/utils/toolHintsUtils';
import { StorageCacheManager } from '@ui/components/StorageCacheManager';
import { useA11yDisplay } from '@ui/hooks/useA11yDisplay';
import { useClipboardIngest } from '@ui/hooks/useClipboardIngest';
import { usePowerShortcuts } from '@ui/hooks/usePowerShortcuts';
import {
  computeBatchSummary,
  createFailureRecoveryContext,
  estimateRemainingProcessing,
  formatDistinctFilenames,
  shouldRecommendOcrBeforeTextTool,
  type FailedJobRecoveryContext,
} from '@core/utils/workspaceUxUtils';
import { buildPrivateProblemReportUrl } from '@core/utils/issueReportUrl';
import {
  ACCENT_PRESETS,
  CURRENT_WHATS_NEW_VERSION,
  loadAccentPreset,
  loadThemePreference,
  loadUserPreferences,
  recordRecentTool,
  resolveEffectiveTheme,
  saveAccentPreset,
  saveThemePreference,
  saveUserPreferences,
  togglePinnedTool,
  type AccentPresetId,
  type DocumentDirectionPref,
  type PreferredDigitStyle,
  type ThemePreference,
  type UserPreferences,
} from '@core/utils/preferencesStore';
import {
  clearPersistedUserArabicFont,
  persistUserArabicFont,
  restorePersistedUserArabicFont,
} from '@core/utils/localArabicFontLoader';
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
import { EmptyStateIllustration } from '@ui/components/EmptyStateIllustration';
import { FileConfirmBanner } from '@ui/components/FileConfirmBanner';
import { PairedDocSlots } from '@ui/components/PairedDocSlots';
import { ShortcutsModal } from '@ui/components/ShortcutsModal';
import { StyleGuideView } from '@ui/components/StyleGuideView';
import { WelcomeRoleCard } from '@ui/components/WelcomeRoleCard';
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

const APP_VERSION = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : CURRENT_WHATS_NEW_VERSION;
const GENERATOR_TOOLS = new Set<ActiveWorkspaceTool>(TOOL_REGISTRY.filter((t) => t.isGenerator === true).map((t) => t.id));
const READ_ONLY_TOOLS = new Set<ActiveWorkspaceTool>(TOOL_REGISTRY.filter((t) => t.isReadOnly === true).map((t) => t.id));
const MULTI_DOC_TOOLS = new Set<ActiveWorkspaceTool>(TOOL_REGISTRY.filter((t) => t.isMultiDoc === true).map((t) => t.id));
const SAME_PAGE_COMPARE_TOOLS = new Set<ActiveWorkspaceTool>(TOOL_REGISTRY.filter((t) => t.supportsBeforeAfter === true).map((t) => t.id));

function makeJobId(): JobId {
  return asJobId(`job-${String(Date.now())}-${Math.random().toString(36).slice(2, 8)}`);
}

export function App() {
  const { locale, dict, toggleLocale } = useI18n();
  const isAr = locale === 'ar';

  const capabilities = useMemo(() => getDeviceCapabilities(), []);
  const isDesktop = useMemo(() => isTauriDesktopRuntime(), []);
  const thumbnailCache = useMemo(() => new ThumbnailLruCache(capabilities.thumbnailCacheLimit), [capabilities.thumbnailCacheLimit]);
  const thumbnailRenderer = useMemo(() => new PdfThumbnailRenderer(), []);

  const [themePref, setThemePref] = useState<ThemePreference>(loadThemePreference);
  const [effectiveTheme, setEffectiveTheme] = useState<'dark' | 'light'>(() => resolveEffectiveTheme(loadThemePreference()));
  const [accentId, setAccentId] = useState<AccentPresetId>(loadAccentPreset);
  const [guardState, setGuardState] = useState<OfflineGuardState>(() => offlineGuard.getState());
  const [prefs, setPrefs] = useState<UserPreferences>(loadUserPreferences);
  const [activeTool, setActiveTool] = useState<ActiveWorkspaceTool>(() => (typeof window !== 'undefined' ? resolveToolFromQueryString(window.location.search, 'merge') : 'merge'));
  const [audienceFilter, setAudienceFilter] = useState<ToolAudienceFilter>('all');

  const [docs, setDocs] = useState<readonly LoadedDocument[]>([]);
  const [selectedDocId, setSelectedDocId] = useState<DocumentId | null>(null);
  const [recoverableSession, setRecoverableSession] = useState<readonly RecoverableDocMeta[]>(() =>
    loadUserPreferences().enableSessionBackup ? loadRecoverableSession() : [],
  );

  useEffect(() => {
    const keepIds = prefs.enableSessionBackup ? new Set(loadRecoverableSession().map((m) => m.id)) : new Set<DocumentId>();
    void migrateLegacySessionBackupOnce(prefs.enableSessionBackup)
      .then(() => documentStore.purgeAbandonedTempSessions(keepIds))
      .then(() => {
        if (!prefs.enableSessionBackup) setRecoverableSession([]);
      });
  }, [prefs.enableSessionBackup]);

  useEffect(() => {
    const onPopState = (): void => {
      const next = resolveToolFromQueryString(window.location.search, 'merge');
      setActiveTool(next);
      setOpeningStudio(!new URLSearchParams(window.location.search).has('tool'));
    };
    window.addEventListener('popstate', onPopState);
    return () => { window.removeEventListener('popstate', onPopState); };
  }, []);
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
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [windowDragActive, setWindowDragActive] = useState(false);
  const [swUpdateReady, setSwUpdateReady] = useState(false);
  const [confirmedFileKey, setConfirmedFileKey] = useState<string | null>(null);
  const [shelfTab, setShelfTab] = useState<'pinned' | 'recent'>('recent');
  const [shelfExpanded, setShelfExpanded] = useState(false);
  const [openingStudio, setOpeningStudio] = useState(() => typeof window === 'undefined' || !new URLSearchParams(window.location.search).has('tool'));
  const [homeGridOpen, setHomeGridOpen] = useState(false);
  const [progressStageKey, setProgressStageKey] = useState<string>('');
  const [sampleOutcomeNote, setSampleOutcomeNote] = useState<string | null>(null);
  const [suggestionsDismissed, setSuggestionsDismissed] = useState(false);
  const [textScalePct, setTextScalePct] = useState(100);
  const [highContrastMode, setHighContrastMode] = useState(false);

  useA11yDisplay({
    easyMode: prefs.easyMode,
    lowVisionMode: prefs.lowVisionMode === true,
    universityLabMode: prefs.universityLabMode === true,
    highContrastMode,
    textScalePct,
  });

  useEffect(() => {
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
    let active = true;
    void navigator.serviceWorker.getRegistration().then((reg) => {
      if (!active || reg === undefined) return;
      if (reg.waiting !== null) setSwUpdateReady(true);
      reg.addEventListener('updatefound', () => {
        const next = reg.installing;
        if (next === null) return;
        next.addEventListener('statechange', () => {
          if (next.state === 'installed' && navigator.serviceWorker.controller !== null) {
            setSwUpdateReady(true);
          }
        });
      });
    });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.key === '?' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        setShortcutsOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => { window.removeEventListener('keydown', onKey); };
  }, []);


  useEffect(() => {
    if (!hasUndownloadedOutput) return;
    const onBeforeUnload = (e: BeforeUnloadEvent): void => {
      e.preventDefault();
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => { window.removeEventListener('beforeunload', onBeforeUnload); };
  }, [hasUndownloadedOutput]);
  const [loadingSample, setLoadingSample] = useState(false);

  const [viewerTarget, setViewerTarget] = useState<{ readonly fileName: string; readonly buffer: ArrayBuffer; readonly initialPage?: number } | null>(null);
  const [dropzoneExpanded, setDropzoneExpanded] = useState(false);
  const [presentationMode, setPresentationMode] = useState(false);
  const [stopProgressMotion, setStopProgressMotion] = useState(false);
  const [portalConstraint, setPortalConstraint] = useState<PortalRejectionConstraint>('file-size-limit');
  const [experimentBranches, setExperimentBranches] = useState<readonly ExperimentBranchSnapshot[]>([]);
  const [importedTicket, setImportedTicket] = useState<SettingsOnlyJobTicket | null>(null);
  const [restoredCropPages1, setRestoredCropPages1] = useState<readonly number[]>([]);
  const [workflowDrawerOpen, setWorkflowDrawerOpen] = useState(false);
  // Batch 1 UX Polish (#6 Plain-Language, #10 Smart Drop Assistant, #11 Guided Errand Recipes)
  const [plainLanguageMode, setPlainLanguageMode] = useState(true);
  const [smartDropHint, setSmartDropHint] = useState<SmartDropSuggestion | null>(null);
  const [activeRecipe, setActiveRecipe] = useState<ErrandRecipeSpec | null>(null);
  // Batch 2 UX Polish (#16 Clipboard Paste, #23 First-Visit Spotlight, #24 Workspace Profiles)
  const [clipboardNotice, setClipboardNotice] = useState<string | null>(null);
  const [spotlightStepIdx, setSpotlightStepIdx] = useState<number>(() => (loadSpotlightDismissed() ? -1 : 0));
  const [activeProfileId, setActiveProfileId] = useState<WorkspaceProfileId>(() => loadActiveWorkspaceProfile());
  const [beforeAfterBuffers, setBeforeAfterBuffers] = useState<{ readonly before: ArrayBuffer; readonly after: ArrayBuffer } | null>(null);

  const [images, setImages] = useState<readonly ImageInputItem[]>([]);
  const [scannerFrames, setScannerFrames] = useState<readonly ScannerImageFrame[]>([]);
  const [receipts, setReceipts] = useState<readonly ReceiptEntryInput[]>([]);
  const [idFront, setIdFront] = useState<{ readonly mimeType: SupportedImageMime; readonly buffer: ArrayBuffer } | null>(null);
  const [idBack, setIdBack] = useState<{ readonly mimeType: SupportedImageMime; readonly buffer: ArrayBuffer } | null>(null);
  const [officeFile, setOfficeFile] = useState<{ readonly fileName: string; readonly buffer: ArrayBuffer } | null>(null);
  const [passportPhoto, setPassportPhoto] = useState<{ readonly mimeType: SupportedImageMime; readonly buffer: ArrayBuffer } | null>(null);
  const [photoForOcr, setPhotoForOcr] = useState<{ readonly mimeType: SupportedImageMime; readonly buffer: ArrayBuffer } | null>(null);
  const [attachmentUploads, setAttachmentUploads] = useState<readonly AttachmentUploadItem[]>([]);
  const [portfolioImages, setPortfolioImages] = useState<readonly PortfolioImageItem[]>([]);
  const [rescuedPhoto, setRescuedPhoto] = useState<{ readonly buffer: ArrayBuffer; readonly fileName: string } | null>(null);
  // Everyday 08: Local Auto-Clear Timer for shared computers (0 = off, else minutes)
  const [autoClearMinutes, setAutoClearMinutes] = useState<0 | 10 | 30>(0);
  const [autoClearRemainingSec, setAutoClearRemainingSec] = useState<number | null>(null);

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
  const [workspaceResetCount, setWorkspaceResetCount] = useState(0);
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

  useEffect(() => {
    let active = true;
    const isActive = (): boolean => active;
    void restorePersistedUserArabicFont().then((restored) => {
      if (isActive() && restored !== null) {
        setArabicFontBuffer(restored.bytes);
        setOptions((prev) => ({ ...prev, arabicFontName: restored.name }));
      }
    });
    return () => { active = false; };
  }, []);
  const [coverLogo, setCoverLogo] = useState<{ readonly buffer: ArrayBuffer; readonly mimeType: 'image/png' | 'image/jpeg' } | null>(null);
  const [signaturePng, setSignaturePng] = useState<ArrayBuffer | null>(null);

  const [acknowledgedSignedDocIds, setAcknowledgedSignedDocIds] = useState<ReadonlySet<DocumentId>>(() => new Set());
  const [metadataDrafts, setMetadataDrafts] = useState<
    Readonly<Record<string, { readonly title: string; readonly author: string; readonly subject: string; readonly keywords: string }>>
  >({});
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
  const [lastRemovedDoc, setLastRemovedDoc] = useState<{
    readonly doc: LoadedDocument;
    readonly buffer: ArrayBuffer | null;
    readonly prevPages: readonly PageReference[];
  } | null>(null);
  const [failedRecovery, setFailedRecovery] = useState<FailedJobRecoveryContext | null>(null);
  const [mobileSettingsDrawerOpen, setMobileSettingsDrawerOpen] = useState(true);
  const jobStartedAtRef = useRef<number>(0);
  const undoToastTimerRef = useRef<number | null>(null);
  const [desktopBatchProgress, setDesktopBatchProgress] = useState<DesktopBatchProgress | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const globalFontInputRef = useRef<HTMLInputElement | null>(null);
  const docsRef = useRef<readonly LoadedDocument[]>(docs);
  docsRef.current = docs;

  const targetDoc = useMemo(() => docs.find((d) => d.id === selectedDocId) ?? docs[0] ?? null, [docs, selectedDocId]);
  const sourceDocBadges = useMemo(() => {
    const map: Record<string, SourceDocBadge> = {};
    docs.forEach((d, idx) => { map[d.id] = getSourceDocBadge(idx); });
    return map;
  }, [docs]);

  const activeGridEntries = useMemo(() => {
    const entries: { readonly page: PageReference; readonly globalIndex: number }[] = [];
    for (let i = 0; i < workspacePages.length; i += 1) {
      const p = workspacePages[i];
      if (p === undefined) continue;
      if (activeTool === 'organize' && targetDoc !== null && p.documentId !== targetDoc.id) continue;
      entries.push({ page: p, globalIndex: i });
    }
    return entries;
  }, [activeTool, targetDoc, workspacePages]);
  const activeGridPages = useMemo(() => activeGridEntries.map((e) => e.page), [activeGridEntries]);

  useEffect(() => {
    setSelectedPages(new Set());
    setLastSelectedIdx(null);
  }, [activeTool, selectedDocId]);

  useEffect(() => {
    if (targetDoc === null) {
      setOptions((prev) => ({ ...prev, metaTitle: '', metaAuthor: '', metaSubject: '', metaKeywords: '' }));
      return;
    }
    const draft = metadataDrafts[targetDoc.id];
    setOptions((prev) => ({
      ...prev,
      metaTitle: draft !== undefined ? draft.title : (targetDoc.report.metadata.title ?? ''),
      metaAuthor: draft !== undefined ? draft.author : (targetDoc.report.metadata.author ?? ''),
      metaSubject: draft !== undefined ? draft.subject : (targetDoc.report.metadata.subject ?? ''),
      metaKeywords: draft !== undefined ? draft.keywords : targetDoc.report.metadata.keywords.join(', '),
    }));
  }, [metadataDrafts, targetDoc]);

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
    const applyAppearance = (): void => {
      const resolved = resolveEffectiveTheme(themePref);
      setEffectiveTheme(resolved);
      document.documentElement.dataset.theme = resolved;
      saveThemePreference(themePref);

      const preset = ACCENT_PRESETS.find((p) => p.id === accentId) ?? ACCENT_PRESETS[0];
      if (preset !== undefined) {
        const root = document.documentElement.style;
        root.setProperty('--accent-primary', resolved === 'dark' ? preset.darkPrimary : preset.lightPrimary);
        root.setProperty('--accent-strong', resolved === 'dark' ? preset.darkStrong : preset.lightStrong);
        root.setProperty('--accent-on-primary', resolved === 'dark' ? (preset.darkOnPrimary ?? '#09201e') : (preset.lightOnPrimary ?? '#ffffff'));
        root.setProperty('--accent-focus', resolved === 'dark' ? preset.darkPrimary : preset.lightStrong);
      }
      saveAccentPreset(accentId);
    };
    applyAppearance();

    if (themePref === 'system' && typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
      const mq = window.matchMedia('(prefers-color-scheme: dark)');
      mq.addEventListener('change', applyAppearance);
      return () => { mq.removeEventListener('change', applyAppearance); };
    }
    return undefined;
  }, [accentId, themePref]);

  const cycleThemePref = useCallback(() => {
    setThemePref((prev) => (prev === 'dark' ? 'light' : prev === 'light' ? 'system' : 'dark'));
  }, []);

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
        : { ...prev, userPassword: '', confirmUserPassword: '', ownerPassword: '', unlockPassword: '' },
    );
    setCampus((prev) => (prev.shareOwnerPassword === '' ? prev : { ...prev, shareOwnerPassword: '' }));
  }, []);

  const selectTool = useCallback((tool: ActiveWorkspaceTool) => {
    setOpeningStudio(false);
    setHomeGridOpen(false);
    setActiveTool(tool);
    setResult(null);
    setHasUndownloadedOutput(false);
    clearAllSessionPasswords();
    setLastComparedDocId(null);
    setErrorMsg(null);
    clearSensitivePasswords();
    setPrefs((prev) => ({ ...prev, recentTools: recordRecentTool(prev.recentTools, tool) }));
  }, [clearSensitivePasswords]);

  const updateOption = useCallback(<K extends keyof ToolOptionsState>(key: K, value: ToolOptionsState[K]) => {
    setOptions((prev) => {
      const next = { ...prev, [key]: value };
      if (
        targetDoc !== null &&
        (key === 'metaTitle' || key === 'metaAuthor' || key === 'metaSubject' || key === 'metaKeywords')
      ) {
        setMetadataDrafts((d) => ({
          ...d,
          [targetDoc.id]: {
            title: next.metaTitle,
            author: next.metaAuthor,
            subject: next.metaSubject,
            keywords: next.metaKeywords,
          },
        }));
      }
      return next;
    });
  }, [targetDoc]);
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
      setFailedRecovery(null);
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

      if (prefs.documentDirection === 'auto') {
        const hasArabicFile = files.some((f) => containsArabicScript(f.name));
        if (hasArabicFile) {
          setCampus((prev) => ({ ...prev, coverDirection: 'rtl', mixedMainDigits: 'arabic-indic' }));
          setStage5((prev) => ({ ...prev, thesisDirection: 'rtl', thesisMainDigits: 'arabic-indic' }));
          setStage6((prev) => ({ ...prev, signInDirection: 'rtl', roomDirection: 'rtl' }));
        }
      }

      if (newlyBackedUp.length > 0 && prefs.enableSessionBackup) {
        setRecoverableSession([]);
        void persistSessionBackup(newlyBackedUp);
      }
    },
    [capabilities.opfsThresholdBytes, dict.errors.unknownError, isAr, pagesHistory, prefs.documentDirection, prefs.enableSessionBackup],
  );

  useEffect(() => { registerPwaFileLaunchConsumer((sharedFiles) => { void ingestFiles(sharedFiles); }); }, [ingestFiles]);

  const handleLoadSamplePdf = useCallback(async () => {
    if (loadingSample) return;
    setLoadingSample(true);
    try {
      const { generateSampleForTool } = await import('@core/utils/samplePdfGenerator');
      const bundle = await generateSampleForTool(activeTool);
      await ingestFiles(bundle.files);
      setSampleOutcomeNote(isAr ? bundle.expectedOutcomeAr : bundle.expectedOutcomeEn);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : dict.errors.unknownError);
    } finally {
      setLoadingSample(false);
    }
  }, [activeTool, dict.errors.unknownError, ingestFiles, isAr, loadingSample]);

  const handleRestoreSession = useCallback(async () => {
    const restored = await restoreFilesFromSession(recoverableSession);
    setRecoverableSession([]);
    if (restored.length > 0) await ingestFiles(restored);
    else clearRecoverableSessionMeta();
  }, [ingestFiles, recoverableSession]);


  const handleFileInputChange = useCallback((e: ChangeEvent<HTMLInputElement>) => {
    const list = e.target.files;
    if (list !== null && list.length > 0) {
      const arr = Array.from(list);
      setSmartDropHint(detectSmartDropSuggestion(activeTool, arr));
      void ingestFiles(arr);
    }
    e.target.value = '';
  }, [activeTool, ingestFiles]);

  const handleClipboardPasteFiles = useCallback((pastedFiles: readonly File[]) => {
    setSmartDropHint(detectSmartDropSuggestion(activeTool, pastedFiles));
    setClipboardNotice(
      isAr
        ? `📋 تم لصق ${String(pastedFiles.length)} ملف من الحافظة مباشرة إلى مساحة العمل.`
        : `📋 Pasted ${String(pastedFiles.length)} file(s) from clipboard directly into workspace.`,
    );
    void ingestFiles(pastedFiles);
  }, [activeTool, ingestFiles, isAr]);
  useClipboardIngest(handleClipboardPasteFiles);

  const handleDrop = useCallback((e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDraggingFiles(false);
    if (e.dataTransfer.files.length > 0) {
      const arr = Array.from(e.dataTransfer.files);
      setSmartDropHint(detectSmartDropSuggestion(activeTool, arr));
      void ingestFiles(arr);
    }
  }, [activeTool, ingestFiles]);

  useEffect(() => {
    let dragDepth = 0;
    const hasFiles = (e: globalThis.DragEvent): boolean =>
      e.dataTransfer !== null && Array.from(e.dataTransfer.types).includes('Files');
    const onDragEnter = (e: globalThis.DragEvent): void => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      dragDepth += 1;
      setWindowDragActive(true);
    };
    const onDragOver = (e: globalThis.DragEvent): void => {
      if (!hasFiles(e)) return;
      e.preventDefault();
    };
    const onDragLeave = (e: globalThis.DragEvent): void => {
      if (!hasFiles(e)) return;
      dragDepth = Math.max(0, dragDepth - 1);
      if (dragDepth === 0) setWindowDragActive(false);
    };
    const onDropWindow = (e: globalThis.DragEvent): void => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      dragDepth = 0;
      setWindowDragActive(false);
      setIsDraggingFiles(false);
      const dropped = e.dataTransfer?.files;
      if (dropped !== undefined && dropped.length > 0) {
        void ingestFiles(Array.from(dropped));
      }
    };
    window.addEventListener('dragenter', onDragEnter);
    window.addEventListener('dragover', onDragOver);
    window.addEventListener('dragleave', onDragLeave);
    window.addEventListener('drop', onDropWindow);
    return () => {
      window.removeEventListener('dragenter', onDragEnter);
      window.removeEventListener('dragover', onDragOver);
      window.removeEventListener('dragleave', onDragLeave);
      window.removeEventListener('drop', onDropWindow);
    };
  }, [ingestFiles]);

  const handleReorderPages = useCallback((fromIndex: number, toIndex: number) => {
    if (fromIndex === toIndex) return;
    const gFrom = activeGridEntries[fromIndex]?.globalIndex;
    const gTo = activeGridEntries[toIndex]?.globalIndex;
    if (gFrom === undefined || gTo === undefined) return;
    pagesHistory.set((prev) => {
      if (gFrom < 0 || gTo < 0 || gFrom >= prev.length || gTo >= prev.length) return prev;
      const next = [...prev];
      const [moved] = next.splice(gFrom, 1);
      if (moved === undefined) return prev;
      next.splice(gTo, 0, moved);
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
  }, [activeGridEntries, pagesHistory]);

  const handleRotatePage = useCallback((index: number) => {
    const gIdx = activeGridEntries[index]?.globalIndex;
    if (gIdx === undefined) return;
    pagesHistory.set((prev) => prev.map((page, i) => (i === gIdx ? { ...page, rotation: ((page.rotation + 90) % 360) as PageRotation } : page)));
  }, [activeGridEntries, pagesHistory]);

  const showUndoToast = useCallback((msg: string) => {
    setUndoToastMsg(msg);
    if (undoToastTimerRef.current !== null) window.clearTimeout(undoToastTimerRef.current);
    undoToastTimerRef.current = window.setTimeout(() => {
      setUndoToastMsg(null);
      undoToastTimerRef.current = null;
    }, 10_000);
  }, []);

  const handleDeletePage = useCallback((index: number) => {
    const gIdx = activeGridEntries[index]?.globalIndex;
    if (gIdx === undefined) return;
    pagesHistory.set((prev) => prev.filter((_, i) => i !== gIdx));
    setSelectedPages(new Set());
    showUndoToast(isAr ? 'تم حذف صفحة واحدة.' : 'Deleted 1 page.');
  }, [activeGridEntries, isAr, pagesHistory, showUndoToast]);

  const handleDuplicatePage = useCallback((index: number) => {
    const gIdx = activeGridEntries[index]?.globalIndex;
    if (gIdx === undefined) return;
    pagesHistory.set((prev) => {
      const target = prev[gIdx];
      if (target === undefined) return prev;
      const copy = [...prev];
      copy.splice(gIdx + 1, 0, { ...target });
      return copy;
    });
    showUndoToast(isAr ? 'تم تكرار الصفحة بنجاح.' : 'Duplicated 1 page.');
  }, [activeGridEntries, isAr, pagesHistory, showUndoToast]);

  const handleQuickSortDocs = useCallback((mode: DocQuickSortMode) => {
    setDocs((prev) => {
      const sorted = sortItemsByQuickMode(
        prev.map((d) => ({ doc: d, fileName: d.report.fileName, pageCount: d.report.pageCount })),
        mode,
      ).map((x) => x.doc);
      if (activeTool === 'merge') {
        const reordered: PageReference[] = [];
        for (const item of sorted) {
          reordered.push(...pagesHistory.value.filter((p) => p.documentId === item.id));
        }
        if (reordered.length === pagesHistory.value.length) pagesHistory.set(reordered);
      }
      return sorted;
    });
  }, [activeTool, pagesHistory]);

  const handleAutoStraightenSideways = useCallback(() => {
    const det = detectSidewaysPages(workspacePages);
    if (det.count === 0) return;
    pagesHistory.set((prev) => prev.map((p) => (p.rotation === 0 ? p : { ...p, rotation: 0 })));
    showUndoToast(isAr ? `تم تعديل استقامة ${String(det.count)} صفحة مائلة.` : `Straightened ${String(det.count)} sideways page(s).`);
  }, [isAr, pagesHistory, showUndoToast, workspacePages]);

  const applyWorkspaceProfile = useCallback((profileId: WorkspaceProfileId) => {
    const spec = WORKSPACE_PROFILES.find((p) => p.id === profileId);
    if (spec === undefined) return;
    setActiveProfileId(profileId);
    saveActiveWorkspaceProfile(profileId);
    setPrefs((p) => ({ ...p, documentDirection: spec.defaults.documentDirection }));
    setCampus((c) => ({
      ...c,
      targetSizeMb: spec.defaults.targetSizeMb,
      nupSlidesPerPage: spec.defaults.nupSlidesPerPage,
      nupRtlOrder: spec.defaults.nupRtlOrder,
    }));
    setEveryday((ev) => ({
      ...ev,
      bookletRtlBinding: spec.defaults.bookletRtlBinding,
    }));
    setDesigner((d) => ({ ...d, bleedMm: spec.defaults.bleedMm }));
  }, []);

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
      for (let i = 0; i < activeGridPages.length; i += 1) {
        if (mode === 'all') next.add(i);
        else if (mode === 'odd' && i % 2 === 0) next.add(i);
        else if (mode === 'even' && i % 2 === 1) next.add(i);
        else if (mode === 'invert' && !prev.has(i)) next.add(i);
      }
      return next;
    });
  }, [activeGridPages.length]);

  const handleBulkRotateSelected = useCallback(() => {
    if (selectedPages.size === 0) return;
    const globalTargets = new Set<number>();
    for (const localIdx of selectedPages) {
      const gIdx = activeGridEntries[localIdx]?.globalIndex;
      if (gIdx !== undefined) globalTargets.add(gIdx);
    }
    pagesHistory.set((prev) => prev.map((page, i) => (globalTargets.has(i) ? { ...page, rotation: ((page.rotation + 90) % 360) as PageRotation } : page)));
  }, [activeGridEntries, pagesHistory, selectedPages]);

  const handleBulkDeleteSelected = useCallback(() => {
    if (selectedPages.size === 0) return;
    const globalTargets = new Set<number>();
    for (const localIdx of selectedPages) {
      const gIdx = activeGridEntries[localIdx]?.globalIndex;
      if (gIdx !== undefined) globalTargets.add(gIdx);
    }
    const removedCount = globalTargets.size;
    pagesHistory.set((prev) => prev.filter((_, i) => !globalTargets.has(i)));
    setSelectedPages(new Set());
    showUndoToast(isAr ? `تم حذف ${String(removedCount)} صفحات.` : `Deleted ${String(removedCount)} page(s).`);
  }, [activeGridEntries, isAr, pagesHistory, selectedPages, showUndoToast]);

  const removeDocument = useCallback(async (docId: DocumentId) => {
    const removedEntry = docs.find((d) => d.id === docId) ?? null;
    const removedBuf = removedEntry !== null ? (await loadDocumentBuffer(docId).catch(() => null)) : null;
    if (removedEntry !== null) {
      setLastRemovedDoc({ doc: removedEntry, buffer: removedBuf, prevPages: pagesHistory.value });
    }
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
  }, [docs, loadDocumentBuffer, pagesHistory, thumbnailCache, thumbnailRenderer]);

  const handleUndoRemoveDocument = useCallback(async () => {
    if (lastRemovedDoc === null) return;
    const { doc, buffer, prevPages } = lastRemovedDoc;
    let restoredDoc: LoadedDocument = doc;
    if (buffer !== null) {
      if (doc.storage === 'opfs') {
        await documentStore.writeFromBlob(doc.id, new Blob([buffer], { type: 'application/pdf' }), 'temp');
      } else {
        restoredDoc = { ...doc, memoryBuffer: buffer };
      }
    }
    setDocs((prev) => (prev.some((d) => d.id === restoredDoc.id) ? prev : [...prev, restoredDoc]));
    setSelectedDocId(restoredDoc.id);
    pagesHistory.set(prevPages);
    setLastRemovedDoc(null);
  }, [lastRemovedDoc, pagesHistory]);

  const clearWorkspace = useCallback(async () => {
    thumbnailCache.clearAll();
    await thumbnailRenderer.closeAll();
    await documentStore.clearAll();
    clearRecoverableSessionMeta();
    clearSensitivePasswords();
    setRecoverableSession([]);
    setLastRemovedDoc(null);
    setFailedRecovery(null);
    setDropzoneExpanded(false);
    setDocs([]);
    setHomeGridOpen(false);
    setOpeningStudio(true);
    setSelectedDocId(null);
    pagesHistory.reset([]);
    setSelectedPages(new Set());
    setImages([]);
    setScannerFrames([]);
    setReceipts([]);
    setIdFront(null);
    setIdBack(null);
    setOfficeFile(null);
    setPassportPhoto(null);
    setPhotoForOcr(null);
    setAttachmentUploads([]);
    setPortfolioImages([]);
    setRescuedPhoto(null);
    setArabicFontBuffer(null);
    void clearPersistedUserArabicFont();
    setCoverLogo(null);
    setSignaturePng(null);
    setOptions((prev) => ({ ...prev, arabicFontName: null, metaTitle: '', metaAuthor: '', metaSubject: '', metaKeywords: '' }));
    setCampus((prev) => ({ ...prev, coverLogoName: null }));
    setEveryday((prev) => ({ ...prev, idFrontName: null, idBackName: null }));
    setResult(null);
    setLastComparedDocId(null);
    setErrorMsg(null);
    setAcknowledgedSignedDocIds(new Set());
    setMetadataDrafts({});
    setSessionOutputs([]);
    setStage6((prev) => ({
      ...prev,
      classRosterCsv: '',
      signInRoster: '',
      roomRosterCsv: '',
      gradeMarks: [],
      gradeStudentLabel: '',
      gradeStudentIdForRoster: '',
      gradeRosterCsv: '',
      gradeRubricRows: [],
      gradeReportCsv: '',
      gradeReportScoreCol: null,
      gradeReportMissingPolicy: 'exclude-missing',
      attendScanRoster: '',
      reportCardCsv: '',
      omrAnswerKeyText: '',
      modMarkerACsv: '',
      modMarkerBCsv: '',
      feedbackMappingCsv: '',
      feedbackNote: '',
      feedbackHandoffConfirmed: false,
      feedbackApprovalKey: '',
      feedbackExcludedCodes: [],
    }));
    setWorkspaceResetCount((c) => c + 1);
    setEveryday((prev) => ({ ...prev, fillItems: [], typoPatches: [] }));
  }, [clearSensitivePasswords, pagesHistory, thumbnailCache, thumbnailRenderer]);

  useEffect(() => {
    if (autoClearMinutes === 0) {
      setAutoClearRemainingSec(null);
      return;
    }
    const deadline = Date.now() + autoClearMinutes * 60_000;
    setAutoClearRemainingSec(autoClearMinutes * 60);
    const id = window.setInterval(() => {
      const left = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
      setAutoClearRemainingSec(left);
      if (left <= 0) {
        window.clearInterval(id);
        setAutoClearMinutes(0);
        void clearWorkspace();
      }
    }, 1000);
    return () => { window.clearInterval(id); };
  }, [autoClearMinutes, clearWorkspace]);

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
        const localized = localizeToolboxError(err, locale);
        setErrorMsg(localized);
        setFailedRecovery(createFailureRecoveryContext('unlock', localized));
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
      if (activeTool === 'desktop-batch' || activeTool === 'bayan-arabic-studio' || activeTool === 'drawing-measure') return;
      if ((activeTool === 'merge' && workspacePages.length === 0 && docs.length > 0) || (activeTool === 'organize' && activeGridPages.length === 0 && docs.length > 0)) {
        setErrorMsg(isAr ? 'لم تتبقَّ صفحات في الشبكة — اضغط "تراجع" لاستعادتها.' : 'No pages left — click Undo to restore deleted pages.');
        return;
      }
      if (activeTool === 'encrypt' && docs.length > 0 && (options.userPassword.trim().length === 0 || options.userPassword !== options.confirmUserPassword)) {
        setErrorMsg(isAr ? 'أدخل كلمة مرور الفتح وطابقها في خانة التأكيد.' : 'Enter and confirm a matching open password to continue.');
        return;
      }
    if (unacknowledgedSignedDocs.length > 0) {
        setErrorMsg(isAr ? 'يرجى تأكيد تنبيه التوقيع الرقمي أولاً.' : 'Please acknowledge the digital signature notice first.');
        return;
      }

      setErrorMsg(null);
      setFailedRecovery(null);
      setResult(null);
      setLastComparedDocId(null);
      jobStartedAtRef.current = Date.now();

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
          operation = { tool: 'receipts-binder', receipts: receipts.map((r) => ({ ...r, buffer: cloneBufferForTransfer(r.buffer) })), includeSummaryCover: everyday.receiptsSummaryCover, exportSummaryCsv: everyday.receiptsExportCsv, vatRatePercent: everyday.receiptsVatPercent, vatMode: everyday.receiptsVatMode, ...(arabicFontBuffer !== null ? { arabicFontBytes: cloneBufferForTransfer(arabicFontBuffer) } : {}), outputFileName: 'receipts-binder.pdf' };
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
          operation = { tool: 'grayscale-pdf', documentId: primaryDoc.id, dpi: everyday.grayscaleDpi, trueKBlackOnly: everyday.grayscaleTrueKOnly, outputFileName: buildCleanOutputName(primaryDoc.report.fileName, 'grayscale') };
          break;
        case 'booklet-maker':
          if (primaryDoc === null) return;
          await loadNeeded([primaryDoc.id]); compareCandidateId = primaryDoc.id;
          operation = { tool: 'booklet-maker', documentId: primaryDoc.id, rtlBinding: everyday.bookletRtlBinding, creepMmPerSheet: everyday.bookletCreepMm, lowInkProof: everyday.bookletLowInkProof, outputFileName: `booklet-${primaryDoc.report.fileName}` };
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
        case 'office-to-pdf':
          if (officeFile === null) return;
          operation = {
            tool: 'office-to-pdf',
            fileName: officeFile.fileName,
            fileBuffer: cloneBufferForTransfer(officeFile.buffer),
            ...(arabicFontBuffer !== null ? { arabicFontBytes: cloneBufferForTransfer(arabicFontBuffer) } : {}),
            outputFileName: `${officeFile.fileName.replace(/\.[^.]+$/, '')}.pdf`,
          };
          break;
        case 'errand-presets':
          if (primaryDoc === null) return;
          await loadNeeded([primaryDoc.id]);
          operation = {
            tool: 'errand-presets',
            documentId: primaryDoc.id,
            preset: everyday.errandPreset,
            outputFileName: buildCleanOutputName(primaryDoc.report.fileName, everyday.errandPreset),
          };
          break;
        case 'passport-photo-sheet':
          if (passportPhoto === null) return;
          operation = {
            tool: 'passport-photo-sheet',
            photoMimeType: passportPhoto.mimeType,
            photoBuffer: cloneBufferForTransfer(passportPhoto.buffer),
            photoSize: everyday.passportPhotoSize,
            copiesCount: everyday.passportCopiesCount,
            drawCutGuides: everyday.passportCutGuides,
            outputFileName: `passport-photos-${everyday.passportPhotoSize}-a4.pdf`,
          };
          break;
        case 'letter-templates':
          operation = {
            tool: 'letter-templates',
            templateKind: everyday.letterKind,
            language: everyday.letterLanguage,
            recipientName: everyday.letterRecipient,
            organizationName: everyday.letterOrganization,
            senderName: everyday.letterSenderName,
            senderIdNumber: everyday.letterSenderId,
            senderJobTitle: everyday.letterSenderTitle,
            detailsText: everyday.letterDetails,
            dateText: getLocalIsoDate(),
            includeOfficialStamp: everyday.letterIncludeStamp,
            ...(signaturePng !== null ? { signaturePngBytes: cloneBufferForTransfer(signaturePng) } : {}),
            ...(arabicFontBuffer !== null ? { arabicFontBytes: cloneBufferForTransfer(arabicFontBuffer) } : {}),
            outputFileName: `${everyday.letterKind}-${everyday.letterLanguage}.pdf`,
          };
          break;
        case 'photo-to-text':
          if (photoForOcr === null) return;
          operation = {
            tool: 'photo-to-text',
            photoMimeType: photoForOcr.mimeType,
            photoBuffer: cloneBufferForTransfer(photoForOcr.buffer),
            language: everyday.photoOcrLanguage,
            allowRemoteModelDownload: everyday.photoOcrAllowDownload,
            outputFileName: 'photo-text.txt',
          };
          break;
        case 'application-packet': {
          const slotDocIds = everyday.packetSlots.map((s) => s.assignedDocId).filter((id): id is DocumentId => id !== null);
          if (slotDocIds.length === 0) return;
          await loadNeeded(slotDocIds);
          operation = {
            tool: 'application-packet',
            packetTitle: everyday.packetTitle,
            slots: everyday.packetSlots,
            addBookmarks: everyday.packetAddBookmarks,
            outputFileName: sanitizeFileName(everyday.packetTitle || 'application-packet', '.pdf'),
          };
          break;
        }
        case 'find-duplicate-pages': {
          if (docs.length === 0) return;
          const ids = docs.map((d) => d.id);
          await loadNeeded(ids);
          const names = {} as Record<DocumentId, string>;
          for (const d of docs) names[d.id] = d.report.fileName;
          operation = {
            tool: 'find-duplicate-pages',
            documentIds: ids,
            fileNamesById: names,
            mode: everyday.dupMode,
            similarityThreshold: everyday.dupThreshold,
            outputFileName: 'deduplicated.pdf',
          };
          break;
        }
        case 'rescue-phone-photo':
          if (rescuedPhoto === null) return;
          operation = {
            tool: 'rescue-phone-photo',
            rectifiedImageBuffer: cloneBufferForTransfer(rescuedPhoto.buffer),
            mimeType: 'image/jpeg',
            enhanceContrast: true,
            outputFileName: rescuedPhoto.fileName,
          };
          break;
        case 'split-by-bookmarks':
          if (primaryDoc === null) return;
          await loadNeeded([primaryDoc.id]);
          operation = {
            tool: 'split-by-bookmarks',
            documentId: primaryDoc.id,
            includeFrontMatter: everyday.bookmarksIncludeFrontMatter,
            outputZipName: `${baseName}-chapters.zip`,
          };
          break;
        case 'fill-acroform':
          if (primaryDoc === null) return;
          await loadNeeded([primaryDoc.id]);
          operation = {
            tool: 'fill-acroform',
            documentId: primaryDoc.id,
            values: everyday.acroFormValues,
            exportMode: everyday.acroFormExportMode,
            outputBaseName: baseName,
          };
          break;
        case 'smart-signature-lines':
          if (primaryDoc === null) return;
          await loadNeeded([primaryDoc.id]);
          operation = {
            tool: 'smart-signature-lines',
            documentId: primaryDoc.id,
            mode: everyday.smartSigMode,
            placements: everyday.smartSigPlacements,
            ...(signaturePng !== null ? { signaturePngBytes: cloneBufferForTransfer(signaturePng) } : {}),
            includeDateStamp: everyday.smartSigIncludeDate,
            widthPt: everyday.smartSigWidthPt,
            outputFileName: buildCleanOutputName(primaryDoc.report.fileName, 'signed-lines'),
          };
          break;
        case 'pdf-attachments':
          if (primaryDoc === null) return;
          await loadNeeded([primaryDoc.id]);
          operation = {
            tool: 'pdf-attachments',
            documentId: primaryDoc.id,
            mode: everyday.attachmentsMode,
            ...(everyday.attachmentsMode === 'attach'
              ? { attachmentsToAdd: attachmentUploads.map((a) => ({ ...a, buffer: cloneBufferForTransfer(a.buffer) })) }
              : {}),
            outputFileName: everyday.attachmentsMode === 'attach'
              ? buildCleanOutputName(primaryDoc.report.fileName, 'with-attachments')
              : `${baseName}-attachments.zip`,
          };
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
          if (options.userPassword.trim() === '' || options.userPassword !== options.confirmUserPassword) {
            setErrorMsg(isAr ? 'أدخل كلمة مرور الفتح وطابقها في حقل التأكيد.' : 'Enter an open password and confirm it identically.');
            return;
          }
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
          await loadNeeded([primaryDoc.id]); compareCandidateId = primaryDoc.id;
          operation = {
            tool: 'watermark-and-number', documentId: primaryDoc.id, arabicFontBytes: arabicFontBuffer !== null ? cloneBufferForTransfer(arabicFontBuffer) : new ArrayBuffer(0),
            ...(options.watermarkText.trim().length > 0 ? { watermark: { text: options.watermarkText, fontSize: options.watermarkFontSize, opacity: options.watermarkOpacity, position: options.watermarkPosition, colorRgb: [0.35, 0.35, 0.45] as const } } : {}),
            ...(options.enablePageNumbers ? { pageNumbers: { startAt: 1, format: options.pageNumberFormat, template: options.pageNumberTemplate, fontSize: 11, marginBottomPt: 22 } } : {}),
            outputFileName: buildCleanOutputName(primaryDoc.report.fileName, 'watermarked'),
          };
          break;
        case 'nup-handout':
          if (primaryDoc === null) return;
          await loadNeeded([primaryDoc.id]); compareCandidateId = primaryDoc.id;
          operation = { tool: 'nup-handout', documentId: primaryDoc.id, slidesPerPage: campus.nupSlidesPerPage, includeNotesLines: campus.nupIncludeNotes, orientation: campus.nupOrientation, rtlOrder: campus.nupRtlOrder, includeSlideNumbers: campus.nupIncludeSlideNumbers, trimHeaderPercent: campus.nupTrimHeaderPercent, deduplicateRevealSlides: campus.nupDeduplicateReveals, outputFileName: `handout-${String(campus.nupSlidesPerPage)}up-${primaryDoc.report.fileName}` };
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
          operation = { tool: 'compress-target-size', documentId: primaryDoc.id, targetMaxBytes: Math.round(campus.targetSizeMb * 1_000_000), stripMetadata: campus.targetStripMetadata, includeArchiveCopy: campus.targetIncludeArchiveCopy, autoSplitOnCapMiss: campus.targetAutoSplitIfOver, outputFileName: `under-${String(campus.targetSizeMb)}mb-${primaryDoc.report.fileName}` };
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
          operation = { tool: 'share-safe-preset', documentId: primaryDoc.id, watermarkText: campus.shareWatermarkText, ownerPassword: campus.shareOwnerPassword, stripAttachments: campus.shareStripAttachments, ...(arabicFontBuffer !== null ? { arabicFontBytes: cloneBufferForTransfer(arabicFontBuffer) } : {}), outputFileName: `share-safe-${primaryDoc.report.fileName}` };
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
            ...(stage6.redactExcludedIndices.length > 0 ? { excludedMatchIndices: stage6.redactExcludedIndices } : {}),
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
            rotatedPageStrategy: stage6.anonRotatedStrategy,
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
        case 'source-linked-citations':
          if (primaryDoc === null) return;
          await loadNeeded([primaryDoc.id]);
          operation = {
            tool: 'source-linked-citations',
            documentId: primaryDoc.id,
            contextChars: stage5.citationContextChars,
            outputBaseName: baseName,
          };
          break;
        case 'image-occlusion-cards':
          if (primaryDoc === null) return;
          await loadNeeded([primaryDoc.id]);
          operation = {
            tool: 'image-occlusion-cards',
            documentId: primaryDoc.id,
            masks: stage5.occlusionMasks,
            deckTitle: stage5.occlusionDeckTitle,
            exportAnkiZip: stage5.occlusionExportAnkiZip,
            outputBaseName: baseName,
          };
          break;
        case 'thesis-consistency-check':
          if (primaryDoc === null) return;
          await loadNeeded([primaryDoc.id]);
          operation = { tool: 'thesis-consistency-check', documentId: primaryDoc.id, outputBaseName: baseName };
          break;
        case 'arabic-tech-glossary':
          if (primaryDoc !== null) await loadNeeded([primaryDoc.id]);
          operation = {
            tool: 'arabic-tech-glossary',
            ...(primaryDoc !== null ? { documentId: primaryDoc.id } : {}),
            title: stage5.glossaryTitle,
            entries: stage5.glossaryEntries,
            autoExtractFromPdf: stage5.glossaryAutoExtract,
            ...(arabicFontBuffer !== null ? { arabicFontBytes: cloneBufferForTransfer(arabicFontBuffer) } : {}),
            outputBaseName: 'technical-glossary',
          };
          break;
        case 'reading-queue-builder':
          if (primaryDoc === null) return;
          await loadNeeded([primaryDoc.id]);
          operation = {
            tool: 'reading-queue-builder',
            documentId: primaryDoc.id,
            wordsPerMinute: stage5.readingWpm,
            targetMinutes: stage5.readingTargetMinutes,
            startPage1: stage5.readingStartPage,
            excludeLastRefPages: stage5.readingExcludeRefPages,
            outputBaseName: baseName,
          };
          break;
        case 'submission-receipt':
          if (primaryDoc === null) return;
          await loadNeeded([primaryDoc.id]);
          operation = {
            tool: 'submission-receipt',
            documentId: primaryDoc.id,
            fileName: primaryDoc.report.fileName,
            courseName: stage5.receiptCourseName,
            maxSizeMb: stage5.lmsMaxSizeMb,
            requireA4: stage5.lmsRequireA4,
            outputBaseName: baseName,
          };
          break;
        case 'citation-crosscheck':
          if (primaryDoc === null) return;
          await loadNeeded([primaryDoc.id]);
          operation = { tool: 'citation-crosscheck', documentId: primaryDoc.id, outputBaseName: baseName };
          break;
        case 'thesis-format-check':
          if (primaryDoc === null) return;
          await loadNeeded([primaryDoc.id]);
          operation = { tool: 'thesis-format-check', documentId: primaryDoc.id, rules: stage5.formatRules, outputBaseName: baseName };
          break;
        case 'cheat-sheet-builder':
          if (primaryDoc === null) return;
          await loadNeeded([primaryDoc.id]);
          operation = {
            tool: 'cheat-sheet-builder',
            documentId: primaryDoc.id,
            boxes: stage5.cheatSheetBoxes,
            columns: stage5.cheatSheetColumns,
            title: stage5.cheatSheetTitle,
            outputFileName: buildCleanOutputName(primaryDoc.report.fileName, 'cheat-sheet'),
          };
          break;
        case 'course-pack-builder': {
          if (docs.length === 0) return;
          const ids = docs.map((d) => d.id);
          await loadNeeded(ids);
          const names = {} as Record<DocumentId, string>;
          for (const d of docs) names[d.id] = d.report.fileName;
          operation = {
            tool: 'course-pack-builder',
            documentIds: ids,
            fileNamesById: names,
            courseTitle: stage5.coursePackTitle,
            semesterLabel: stage5.coursePackSemester,
            ...(arabicFontBuffer !== null ? { arabicFontBytes: cloneBufferForTransfer(arabicFontBuffer) } : {}),
            outputFileName: 'course-pack.pdf',
          };
          break;
        }
        case 'clean-notebook-scans':
          if (primaryDoc === null) return;
          await loadNeeded([primaryDoc.id]); compareCandidateId = primaryDoc.id;
          operation = {
            tool: 'clean-notebook-scans',
            documentId: primaryDoc.id,
            removeColoredGrid: stage5.notebookRemoveGrid,
            darkenInkStrength: stage5.notebookDarkenStrength,
            dpi: stage5.notebookDpi,
            outputFileName: buildCleanOutputName(primaryDoc.report.fileName, 'cleaned-notes'),
          };
          break;
        case 'past-paper-selftest':
          if (primaryDoc === null) return;
          await loadNeeded([primaryDoc.id]);
          operation = {
            tool: 'past-paper-selftest',
            documentId: primaryDoc.id,
            answerBoxes: stage5.pastPaperBoxes,
            bundleAnswerKeyZip: stage5.pastPaperBundleKeyZip,
            outputBaseName: baseName,
          };
          break;
        case 'question-bank-exam':
          operation = {
            tool: 'question-bank-exam',
            questions: stage6.qbSelectedQuestions,
            examTitle: stage6.qbExamTitle,
            courseCode: stage6.qbCourseCode,
            direction: stage6.qbDirection,
            includeVersionB: stage6.qbIncludeVersionB,
            ...(arabicFontBuffer !== null ? { arabicFontBytes: cloneBufferForTransfer(arabicFontBuffer) } : {}),
            outputBaseName: stage6.qbCourseCode.trim() || 'exam',
          };
          break;
        case 'grade-report-pdf':
          operation = {
            tool: 'grade-report-pdf',
            marksCsvText: stage6.gradeReportCsv,
            courseTitle: stage6.gradeReportCourse,
            passThresholdPercent: stage6.gradeReportPassPct,
            maxScore: stage6.gradeReportMaxScore,
            ...(stage6.gradeReportScoreCol !== null ? { scoreColumnIndex: stage6.gradeReportScoreCol } : {}),
            missingPolicy: stage6.gradeReportMissingPolicy,
            outputFileName: 'department-grade-report.pdf',
          };
          break;
        case 'attendance-from-scan':
          if (primaryDoc === null) return;
          await loadNeeded([primaryDoc.id]);
          operation = {
            tool: 'attendance-from-scan',
            documentId: primaryDoc.id,
            rosterCsvText: stage6.attendScanRoster,
            rowsPerPage: stage6.attendScanRowsPerPage,
            direction: stage6.attendScanDirection,
            outputBaseName: baseName,
          };
          break;
        case 'report-card-merge':
          operation = {
            tool: 'report-card-merge',
            studentsCsvText: stage6.reportCardCsv,
            schoolName: stage6.reportCardSchool,
            termLabel: stage6.reportCardTerm,
            language: stage6.reportCardLang,
            introTemplate: stage6.reportCardIntro,
            ...(arabicFontBuffer !== null ? { arabicFontBytes: cloneBufferForTransfer(arabicFontBuffer) } : {}),
            outputZipName: 'student-report-cards.zip',
          };
          break;
        case 'omr-bubble-reader':
          if (primaryDoc === null) return;
          await loadNeeded([primaryDoc.id]);
          operation = {
            tool: 'omr-bubble-reader',
            documentId: primaryDoc.id,
            questionCount: stage6.omrReadQuestionCount,
            choicesPerQuestion: stage6.omrReadChoices,
            answerKeyText: stage6.omrAnswerKeyText,
            outputBaseName: baseName,
          };
          break;
        case 'moderate-rubric-grading':
          operation = {
            tool: 'moderate-rubric-grading',
            markerACsv: stage6.modMarkerACsv,
            markerBCsv: stage6.modMarkerBCsv,
            tolerancePoints: stage6.modTolerancePoints,
            resolutionStrategy: stage6.modStrategy,
            outputBaseName: 'moderation-audit',
          };
          break;
        case 'private-feedback-return': {
          if (docs.length === 0) return;
          const currentKey = computeFeedbackApprovalKey(
            docs.map((d) => ({ id: d.id, fileName: d.report.fileName })),
            stage6.feedbackMappingCsv,
            stage6.feedbackExcludedCodes,
            stage6.feedbackNote,
          );
          if (!stage6.feedbackHandoffConfirmed || stage6.feedbackApprovalKey !== currentKey) {
            setErrorMsg(
              isAr
                ? 'يرجى تأكيد مطابقة المستلمين بعد آخر تعديل قبل تصدير التغذية الراجعة.'
                : 'Please re-confirm recipient matches after your latest edit before exporting feedback.',
            );
            return;
          }
          const ids = docs.map((d) => d.id);
          await loadNeeded(ids);
          const names = {} as Record<DocumentId, string>;
          for (const d of docs) names[d.id] = d.report.fileName;
          operation = {
            tool: 'private-feedback-return',
            documentIds: ids,
            fileNamesById: names,
            mappingCsvText: stage6.feedbackMappingCsv,
            feedbackNote: stage6.feedbackNote,
            excludedCodes: stage6.feedbackExcludedCodes,
            ...(arabicFontBuffer !== null ? { arabicFontBytes: cloneBufferForTransfer(arabicFontBuffer) } : {}),
            outputZipName: 'student-private-feedback.zip',
          };
          break;
        }
        case 'verify-scanned-split':
          if (primaryDoc === null) return;
          await loadNeeded([primaryDoc.id]);
          operation = {
            tool: 'verify-scanned-split',
            documentId: primaryDoc.id,
            expectedSubmissionsCount: stage6.verifySplitExpectedCount,
            expectedPagesPerPaper: stage6.verifySplitExpectedPages,
            codePrefix: stage6.verifySplitCodePrefix,
            outputBaseName: baseName,
          };
          break;
        case 'accessible-exam-variants':
          operation = {
            tool: 'accessible-exam-variants',
            questions: stage6.qbSelectedQuestions,
            examTitle: stage6.qbExamTitle,
            courseCode: stage6.qbCourseCode,
            direction: stage6.qbDirection,
            variants: stage6.accessibleVariants,
            ...(arabicFontBuffer !== null ? { arabicFontBytes: cloneBufferForTransfer(arabicFontBuffer) } : {}),
            outputBaseName: stage6.qbCourseCode.trim() || 'exam',
          };
          break;
        case 'ministry-plan-template':
          operation = {
            tool: 'ministry-plan-template',
            planKind: stage6.ministryPlanKind,
            language: stage6.ministryPlanLang,
            schoolName: stage6.ministrySchool,
            teacherName: stage6.ministryTeacher,
            subjectName: stage6.ministrySubject,
            gradeLevel: stage6.ministryGrade,
            unitOrWeekTitle: stage6.ministryUnitOrWeek,
            rows: stage6.ministryRows,
            homeworkNote: stage6.ministryHomework,
            ...(arabicFontBuffer !== null ? { arabicFontBytes: cloneBufferForTransfer(arabicFontBuffer) } : {}),
            outputFileName: `${stage6.ministryPlanKind}-${stage6.ministryPlanLang}.pdf`,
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
            bleedFillMode: designer.bleedFillMode,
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
        case 'ink-coverage-check':
          if (primaryDoc === null) return;
          await loadNeeded([primaryDoc.id]);
          operation = { tool: 'ink-coverage-check', documentId: primaryDoc.id, maxTacPercent: designer.inkMaxTacPercent, outputFileName: buildCleanOutputName(primaryDoc.report.fileName, 'ink-coverage') };
          break;
        case 'cmyk-soft-proof':
          if (primaryDoc === null) return;
          await loadNeeded([primaryDoc.id]); compareCandidateId = primaryDoc.id;
          operation = { tool: 'cmyk-soft-proof', documentId: primaryDoc.id, profile: designer.softProofProfile, simulatePaperWhite: designer.softProofPaperWhite, dpi: designer.softProofDpi, outputFileName: buildCleanOutputName(primaryDoc.report.fileName, `softproof-${designer.softProofProfile}`) };
          break;
        case 'low-res-map':
          if (primaryDoc === null) return;
          await loadNeeded([primaryDoc.id]);
          operation = { tool: 'low-res-map', documentId: primaryDoc.id, minPpi: designer.lowResMinPpi, outputBaseName: baseName };
          break;
        case 'rich-black-overprint':
          if (primaryDoc === null) return;
          await loadNeeded([primaryDoc.id]);
          operation = { tool: 'rich-black-overprint', documentId: primaryDoc.id, maxSmallTextPt: designer.richBlackMaxTextPt, outputBaseName: baseName };
          break;
        case 'pdfx-preflight':
          if (primaryDoc === null) return;
          await loadNeeded([primaryDoc.id]);
          operation = { tool: 'pdfx-preflight', documentId: primaryDoc.id, targetStandard: designer.pdfXTarget, outputBaseName: baseName };
          break;
        case 'transparency-report':
          if (primaryDoc === null) return;
          await loadNeeded([primaryDoc.id]);
          operation = { tool: 'transparency-report', documentId: primaryDoc.id, outputBaseName: baseName };
          break;
        case 'grid-guides-overlay':
          if (primaryDoc === null) return;
          await loadNeeded([primaryDoc.id]); compareCandidateId = primaryDoc.id;
          operation = { tool: 'grid-guides-overlay', documentId: primaryDoc.id, marginMm: designer.guideMarginMm, columns: designer.guideColumns, gutterMm: designer.guideGutterMm, baselinePt: designer.guideBaselinePt, outputFileName: buildCleanOutputName(primaryDoc.report.fileName, 'guides') };
          break;
        case 'portfolio-builder':
          if (primaryDoc !== null) await loadNeeded([primaryDoc.id]);
          operation = {
            tool: 'portfolio-builder',
            ...(primaryDoc !== null ? { documentId: primaryDoc.id } : {}),
            ...(portfolioImages.length > 0 ? { images: portfolioImages.map((img) => ({ ...img, buffer: cloneBufferForTransfer(img.buffer) })) } : {}),
            title: designer.portfolioTitle,
            subtitle: designer.portfolioSubtitle,
            columns: designer.portfolioColumns,
            orientation: designer.portfolioOrientation,
            outputFileName: 'design-portfolio.pdf',
          };
          break;
        case 'client-proof-sheet':
          if (primaryDoc === null) return;
          await loadNeeded([primaryDoc.id]);
          operation = { tool: 'client-proof-sheet', documentId: primaryDoc.id, clientName: designer.proofClientName, projectTitle: designer.proofProjectTitle, jobCode: designer.proofJobCode, outputFileName: buildCleanOutputName(primaryDoc.report.fileName, 'client-proof') };
          break;
        case 'page-box-inspector':
          if (primaryDoc === null) return;
          await loadNeeded([primaryDoc.id]);
          operation = { tool: 'page-box-inspector', documentId: primaryDoc.id, outputBaseName: baseName };
          break;
        case 'bleed-coverage-check':
          if (primaryDoc === null) return;
          await loadNeeded([primaryDoc.id]);
          operation = { tool: 'bleed-coverage-check', documentId: primaryDoc.id, bleedBandMm: designer.bleedCheckBandMm, outputBaseName: baseName };
          break;
        case 'plate-separations':
          if (primaryDoc === null) return;
          await loadNeeded([primaryDoc.id]);
          operation = { tool: 'plate-separations', documentId: primaryDoc.id, plates: designer.sepPlates, pageNumber: designer.sepPageNumber, outputBaseName: baseName };
          break;
        case 'hairline-finder':
          if (primaryDoc === null) return;
          await loadNeeded([primaryDoc.id]);
          operation = { tool: 'hairline-finder', documentId: primaryDoc.id, minStrokePt: designer.hairlineMinPt, outputBaseName: baseName };
          break;
        case 'translated-layout-check': {
          const docA = docs[0];
          const docB = docs[1];
          if (docA === undefined || docB === undefined) return;
          await loadNeeded([docA.id, docB.id]);
          operation = { tool: 'translated-layout-check', documentAId: docA.id, documentBId: docB.id, outputBaseName: baseName };
          break;
        }
        case 'extract-vector-region':
          if (primaryDoc === null || designer.vectorRegionBox === null) return;
          await loadNeeded([primaryDoc.id]);
          operation = { tool: 'extract-vector-region', documentId: primaryDoc.id, regionBox: designer.vectorRegionBox, outputBaseName: baseName };
          break;
        case 'typography-audit':
          if (primaryDoc === null) return;
          await loadNeeded([primaryDoc.id]);
          operation = { tool: 'typography-audit', documentId: primaryDoc.id, outputBaseName: baseName };
          break;
        case 'print-handoff-package':
          if (primaryDoc === null) return;
          await loadNeeded([primaryDoc.id]);
          operation = {
            tool: 'print-handoff-package',
            documentId: primaryDoc.id,
            fileName: primaryDoc.report.fileName,
            jobName: designer.handoffJobName,
            clientName: designer.handoffClientName,
            pressStock: designer.handoffPressStock,
            outputZipName: `${baseName}-print-handoff.zip`,
          };
          break;
        case 'export-spreads':
          if (primaryDoc === null) return;
          await loadNeeded([primaryDoc.id]);
          operation = { tool: 'export-spreads', documentId: primaryDoc.id, rtlReadingOrder: designer.spreadsRtl, firstPageSoloCover: designer.spreadsSoloCover, outputMode: designer.spreadsOutputMode, dpi: designer.spreadsDpi, outputBaseName: baseName };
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
          (pct, stage) => {
          setProgressStageKey(stage);
            setProgress(pct);
            if (pct >= 8 && pct < 100) {
              const elapsedSec = (performance.now() - jobStartRef.current) / 1000;
              setEtaSeconds(Math.max(1, Math.round((elapsedSec / pct) * (100 - pct))));
            } else if (pct >= 100) {
              setEtaSeconds(0);
            }
          },
        );
        if (opResult.ocrNetworkTelemetry !== undefined && !opResult.ocrNetworkTelemetry.servedFromLocalCache) {
          offlineGuard.recordWorkerOcrDownload(
            opResult.ocrNetworkTelemetry.downloadedAssets.length,
            opResult.ocrNetworkTelemetry.downloadedBytes,
            opResult.ocrNetworkTelemetry.sourceLabel,
          );
        }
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
        const localized = localizeToolboxError(err, locale);
        setErrorMsg(localized);
        setFailedRecovery(createFailureRecoveryContext(activeTool, localized));
      } finally {
        setActiveJobId(null);
        setProgress(null);
        setEtaSeconds(null);
      }
    },
    [activeGridPages.length, activeTool, arabicFontBuffer, attachmentUploads, campus, clearSensitivePasswords, coverLogo, designer, docs, everyday, idBack, idFront, images, isAr, loadDocumentBuffer, locale, officeFile, options, passportPhoto, photoForOcr, portfolioImages, receipts, rescuedPhoto, scannerFrames, signaturePng, stage5, stage6, targetDoc, unacknowledgedSignedDocs, workspacePages],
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
    const items: CommandPaletteItem[] = TOOL_REGISTRY.filter((t) => t.desktopOnly !== true || isDesktop).map((t) => {
      const parent = t.foldedInto !== undefined ? getPrimaryToolFor(t.id) : null;
      const pathHint =
        parent !== null
          ? isAr
            ? `${parent.nameAr} › ${t.nameAr}`
            : `${parent.nameEn} › ${t.nameEn}`
          : undefined;
      return {
        id: `tool-${t.id}`,
        label: isAr ? t.nameAr : t.nameEn,
        ...(pathHint !== undefined ? { pathHint } : {}),
        category: groupTitleById.get(t.group) ?? '',
        keywords: t.keywords,
        onSelect: () => { selectTool(t.id); },
      };
    });
    for (const dr of NESTED_DRAWER_DIRECTORY) {
      const parentName = toolLabelById.get(dr.parentTool) ?? dr.parentTool;
      items.push({
        id: `drawer-${dr.drawerId}`,
        label: isAr ? dr.labelAr : dr.labelEn,
        pathHint: `${parentName} › ${isAr ? dr.labelAr : dr.labelEn}`,
        category: isAr ? dr.categoryAr : dr.categoryEn,
        keywords: dr.keywords,
        onSelect: () => {
          selectTool(dr.parentTool);
          window.setTimeout(() => { openIndexedDrawerById(dr.drawerId); }, 60);
        },
      });
    }
    items.push(
      { id: 'action-sample', label: isAr ? 'توليد ملف تجريبي فوري' : 'Load Sample PDF', category: isAr ? 'إجراء' : 'Action', keywords: 'sample demo تجريبي', onSelect: () => { void handleLoadSamplePdf(); } },
      { id: 'action-mode', label: isAr ? 'تبديل الوضع المبسط / المتقدم' : 'Toggle Simple / Advanced Mode', category: isAr ? 'إجراء' : 'Action', keywords: 'simple advanced وضع', onSelect: () => { setPrefs((p) => ({ ...p, uiMode: p.uiMode === 'simple' ? 'advanced' : 'simple' })); } },
    );
    return items;
  }, [handleLoadSamplePdf, isAr, isDesktop, selectTool, toolLabelById]);

  const studioHome = prefs.uiMode === 'simple' && docs.length === 0 && activeTool === 'merge' &&
    openingStudio && errorMsg === null && result === null && activeJobId === null;
  const hideDropzone = getToolEntry(activeTool).hideDropzone === true;

  const activeConfirmKey = targetDoc !== null ? `${activeTool}:${targetDoc.id}` : null;
  const needsFileConfirm =
    targetDoc !== null &&
    CONFIRM_BEFORE_RUN_TOOLS.has(activeTool) &&
    confirmedFileKey !== activeConfirmKey;

  const canRunPrimaryAction = (() => {
    if (activeJobId !== null || activeTool === 'desktop-batch' || activeTool === 'bayan-arabic-studio' || activeTool === 'drawing-measure') return false;
    if (needsFileConfirm) return false;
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
    if (activeTool === 'cheat-sheet-builder') return docs.length > 0 && stage5.cheatSheetBoxes.length > 0;
    if (activeTool === 'past-paper-selftest') return docs.length > 0 && stage5.pastPaperBoxes.length > 0;
    if (activeTool === 'image-occlusion-cards') return docs.length > 0 && stage5.occlusionMasks.length > 0;
    if (activeTool === 'arabic-tech-glossary') return stage5.glossaryEntries.length > 0 || (stage5.glossaryAutoExtract && docs.length > 0);
    if (activeTool === 'question-bank-exam') return stage6.qbSelectedQuestions.length > 0;
    if (activeTool === 'grade-report-pdf') return stage6.gradeReportCsv.trim().length > 0;
    if (activeTool === 'attendance-from-scan') return docs.length > 0 && stage6.attendScanRoster.trim().length > 0;
    if (activeTool === 'report-card-merge') return stage6.reportCardCsv.trim().length > 0;
    if (activeTool === 'ministry-plan-template') return stage6.ministryRows.length > 0;
    if (activeTool === 'moderate-rubric-grading') return stage6.modMarkerACsv.trim().length > 0 && stage6.modMarkerBCsv.trim().length > 0;
    if (activeTool === 'private-feedback-return') {
      if (docs.length === 0 || !stage6.feedbackHandoffConfirmed) return false;
      const metaList = docs.map((d) => ({ id: d.id, fileName: d.report.fileName }));
      const expectedKey = computeFeedbackApprovalKey(metaList, stage6.feedbackMappingCsv, stage6.feedbackExcludedCodes, stage6.feedbackNote);
      if (expectedKey.length === 0 || stage6.feedbackApprovalKey !== expectedKey) return false;
      const parsed = parseFeedbackMappingCsv(stage6.feedbackMappingCsv);
      if (parsed.duplicateCodes.length > 0) return false;
      const excl = new Set(stage6.feedbackExcludedCodes.map((c) => c.trim().toUpperCase()));
      const hasUnmatched = metaList.some((d) => {
        const code = d.fileName.replace(/\.pdf$/i, '').trim().toUpperCase();
        return !parsed.codeToRecipient.has(code) && !excl.has(code);
      });
      const matchedAny = metaList.some((d) => parsed.codeToRecipient.has(d.fileName.replace(/\.pdf$/i, '').trim().toUpperCase()));
      return !hasUnmatched && matchedAny;
    }
    if (activeTool === 'accessible-exam-variants') return stage6.qbSelectedQuestions.length > 0 && stage6.accessibleVariants.length > 0;
    if (activeTool === 'portfolio-builder') return portfolioImages.length > 0 || docs.length > 0;
    if (activeTool === 'redact-by-search') return docs.length > 0 && stage6.redactSearchPatterns.trim().length > 0;
    if (activeTool === 'per-page-qr') return docs.length > 0 && stage6.perPageQrLinks.trim().length > 0;
    if (activeTool === 'visual-diff' || activeTool === 'replace-page' || activeTool === 'collate-duplex' || activeTool === 'translated-layout-check') return docs.length >= 2;
    if (activeTool === 'extract-vector-region') return docs.length > 0 && designer.vectorRegionBox !== null;
    if (activeTool === 'plate-separations') return docs.length > 0 && designer.sepPlates.length > 0;
    if (activeTool === 'true-redaction') return docs.length > 0 && campus.redactionBoxes.length > 0;
    if (activeTool === 'type-and-fill') return docs.length > 0 && everyday.fillItems.length > 0;
    if (activeTool === 'fix-typo') return docs.length > 0 && everyday.typoPatches.length > 0;
    if (activeTool === 'office-to-pdf') return officeFile !== null;
    if (activeTool === 'passport-photo-sheet') return passportPhoto !== null;
    if (activeTool === 'letter-templates') return true;
    if (activeTool === 'photo-to-text') return photoForOcr !== null;
    if (activeTool === 'pdf-attachments') return docs.length > 0 && (everyday.attachmentsMode === 'extract' || attachmentUploads.length > 0);
    if (activeTool === 'application-packet') return everyday.packetSlots.some((s) => s.assignedDocId !== null);
    if (activeTool === 'rescue-phone-photo') return rescuedPhoto !== null;
    if (activeTool === 'smart-signature-lines') return docs.length > 0 && (everyday.smartSigMode === 'detect-only' || signaturePng !== null);
    if (activeTool === 'encrypt') return docs.length > 0 && options.userPassword.trim().length > 0 && options.userPassword === options.confirmUserPassword;
    if (activeTool === 'unlock') return docs.length > 0 && (targetDoc?.report.isEncrypted === true);
    if (activeTool === 'sign-handwritten') return docs.length > 0 && signaturePng !== null;
    if (activeTool === 'watermark-and-number') {
      const hasWm = options.watermarkText.trim().length > 0;
      const hasNum = options.enablePageNumbers;
      return docs.length > 0 && (hasWm || hasNum);
    }
    if (activeTool === 'merge') return workspacePages.length > 0;
    if (activeTool === 'organize') return activeGridPages.length > 0;
    if (activeTool === 'qr-stamper') return docs.length > 0 && everyday.qrPayload.trim().length > 0;
    return docs.length > 0;
  })();

  const zoomPageObj = zoomIndex !== null ? (activeGridPages[zoomIndex] ?? null) : null;
  const showDocSelector = !GENERATOR_TOOLS.has(activeTool) && !MULTI_DOC_TOOLS.has(activeTool);

  const primaryActionLabel = useMemo(() => {
    if (activeJobId !== null) return isAr ? 'جارٍ التنفيذ...' : 'Processing...';
    const baseName = toolLabelById.get(activeTool) ?? dict.actions.process;
    if (activeTool === 'merge' && docs.length > 0) {
      const pages = workspacePages.length;
      const files = docs.length;
      return isAr
        ? `دمج ملفات PDF · الصفحات ${String(pages)} · الملفات ${String(files)}`
        : `Merge PDFs · ${String(pages)} ${pages === 1 ? 'page' : 'pages'} · ${String(files)} ${files === 1 ? 'file' : 'files'}`;
    }
    if (activeTool === 'browser-batch' && docs.length > 0) {
      return isAr ? `معالجة ${String(docs.length)} ملفات (ZIP)` : `Process ${String(docs.length)} PDFs (ZIP)`;
    }
    if (activeTool === 'images-to-pdf' && images.length > 0) {
      return isAr ? `تحويل ${String(images.length)} صور إلى PDF` : `Convert ${String(images.length)} Image(s) to PDF`;
    }
    if (targetDoc !== null && !GENERATOR_TOOLS.has(activeTool) && !MULTI_DOC_TOOLS.has(activeTool)) {
      const shortFile = truncateFilenamePreserveExt(targetDoc.report.fileName, 24);
      return `${baseName}: ${shortFile}`;
    }
    return baseName;
  }, [activeJobId, activeTool, dict.actions.process, docs.length, images.length, isAr, targetDoc, toolLabelById, workspacePages.length]);

  const disabledReason = useMemo(() => {
    if (canRunPrimaryAction || activeJobId !== null) return null;
    if (needsFileConfirm) {
      return isAr ? 'تأكد من معاينة الصفحة الأولى أعلاه قبل تنفيذ العملية.' : 'Confirm page 1 above before running this operation.';
    }
    if ((activeTool === 'merge' && workspacePages.length === 0 && docs.length > 0) || (activeTool === 'organize' && activeGridPages.length === 0 && docs.length > 0)) {
      return isAr ? 'لم تتبقَّ صفحات في الشبكة — اضغط "تراجع" لاستعادتها.' : 'No pages left — click Undo to restore deleted pages.';
    }
    if (activeTool === 'encrypt' && docs.length > 0 && (options.userPassword.trim().length === 0 || options.userPassword !== options.confirmUserPassword)) {
      return isAr ? 'أدخل كلمة مرور الفتح وطابقها في خانة التأكيد.' : 'Enter and confirm a matching open password to continue.';
    }
    if (activeTool === 'unlock' && docs.length > 0 && targetDoc?.report.isEncrypted === false) {
      return isAr ? 'هذا الملف غير محمي بكلمة مرور ومفتوح بالفعل.' : 'This PDF is already unlocked and unencrypted.';
    }
    if (activeTool === 'sign-handwritten' && docs.length > 0 && signaturePng === null) {
      return isAr ? 'ارسم توقيعك أو ارفع صورة PNG للتوقيع أعلاه أولاً.' : 'Draw or upload a signature PNG above first.';
    }
    if (activeTool === 'watermark-and-number' && docs.length > 0) {
      if (options.watermarkText.trim().length === 0 && !options.enablePageNumbers) {
        return isAr ? 'أدخل نص العلامة المائية أو فعّل ترقيم الصفحات أولاً.' : 'Enter watermark text or enable page numbering first.';
      }
    }
    if (unacknowledgedSignedDocs.length > 0) {
      return isAr ? 'أكّد تنبيه التوقيع الرقمي أعلاه للمتابعة.' : 'Confirm the digital signature notice above to continue.';
    }
    if (activeTool === 'images-to-pdf' && images.length === 0) return isAr ? 'أضف صورة واحدة على الأقل أولاً.' : 'Add at least one image first.';
    if (activeTool === 'camera-scanner' && scannerFrames.length === 0) return isAr ? 'التقط أو أضف صفحة واحدة على الأقل.' : 'Capture or upload at least one page.';
    if (activeTool === 'id-card-merge' && (idFront === null || idBack === null)) return isAr ? 'ارفع صورة الوجه الأمامي والخلفي للبطاقة.' : 'Upload both front and back ID photos.';
    if (activeTool === 'receipts-binder' && receipts.length === 0) return isAr ? 'أضف صورة فاتورة واحدة على الأقل.' : 'Add at least one receipt photo.';
    if ((activeTool === 'visual-diff' || activeTool === 'replace-page' || activeTool === 'collate-duplex' || activeTool === 'translated-layout-check') && docs.length < 2) {
      return isAr ? 'ارفع ملفي PDF للمتابعة.' : 'Add two PDF files to continue.';
    }
    if (docs.length === 0 && !GENERATOR_TOOLS.has(activeTool) && activeTool !== 'academic-cover' && activeTool !== 'bubble-answer-sheet') {
      return isAr ? 'أضف ملف PDF أولاً للبدء.' : 'Add a PDF file first to begin.';
    }
    return isAr ? 'أكمل الحقول المطلوبة أعلاه لتفعيل الإجراء.' : 'Complete the required fields above to continue.';
  }, [activeGridPages.length, activeJobId, activeTool, canRunPrimaryAction, docs.length, idBack, idFront, images.length, isAr, needsFileConfirm, options.confirmUserPassword, options.enablePageNumbers, options.userPassword, options.watermarkText, receipts.length, scannerFrames.length, signaturePng, targetDoc?.report.isEncrypted, unacknowledgedSignedDocs.length, workspacePages.length]);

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

  const handlePowerShortcutAction = useCallback((action: 'rotate-selected' | 'delete-selected' | 'quick-view' | 'run-tool' | 'undo') => {
    if (action === 'run-tool' && canRunPrimaryAction) {
      void executeTool(false);
    } else if (action === 'undo' && pagesHistory.canUndo) {
      pagesHistory.undo();
    } else if (action === 'rotate-selected') {
      const firstSel = Array.from(selectedPages)[0];
      if (firstSel !== undefined) handleRotatePage(firstSel);
    } else if (action === 'delete-selected') {
      const firstSel = Array.from(selectedPages)[0];
      if (firstSel !== undefined) handleDeletePage(firstSel);
    } else if (action === 'quick-view' && targetDoc !== null && viewerTarget === null) {
      void loadDocumentBuffer(targetDoc.id).then((buf) => {
        setViewerTarget({ fileName: targetDoc.report.fileName, buffer: buf });
      });
    }
  }, [canRunPrimaryAction, executeTool, handleDeletePage, handleRotatePage, loadDocumentBuffer, pagesHistory, selectedPages, targetDoc, viewerTarget]);
  usePowerShortcuts({ hasSelectedPages: selectedPages.size > 0, onAction: handlePowerShortcutAction });

  if (styleGuideOpen) {
    return (
      <StyleGuideView
        theme={effectiveTheme}
        onToggleTheme={cycleThemePref}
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
    <div className="app-shell" data-home={studioHome} data-mode={prefs.uiMode}>
      <header className="app-header">
        <div className="brand-lockup">
          <button type="button" className="studio-mark" aria-label={isAr ? 'أدوات سريعة' : 'Quick tools'} onClick={() => {
            setPrefs((p) => ({ ...p, uiMode: 'simple' }));
            if (docs.length === 0 && activeJobId === null && !result && !errorMsg && activeTool === 'merge') {
              setOpeningStudio(true);
              setHomeGridOpen(false);
            } else {
              setHomeGridOpen(true);
            }
            window.scrollTo({ top: 0 });
          }}><BrandLogo size={42} /></button>
          <div>
            <h1 className="brand-title" dir="ltr">PDF<span> Station</span></h1>
            <p className="brand-subtitle">{dict.app.subtitle}</p>
          </div>
        </div>

        <div className="header-controls">
          <input
            ref={globalFontInputRef}
            type="file"
            accept=".ttf,.otf"
            style={{ display: 'none' }}
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f !== undefined) {
                void f.arrayBuffer().then((buf) => {
                  setArabicFontBuffer(buf);
                  updateOption('arabicFontName', f.name);
                  void persistUserArabicFont(f.name, buf);
                });
              }
              e.target.value = '';
            }}
          />
          <button
            type="button"
            className="header-font-chip header-desktop-only"
            title={isAr ? 'لا نغير خطوط ملفك — يُستخدم هذا الخط للنص الذي تضيفه فقط. اضغط لتغييره.' : 'Your PDF fonts stay untouched — click to change the Arabic font used for added text.'}
            onClick={() => { globalFontInputRef.current?.click(); }}
          >
            <Icon name="pen" size={14} />
            <span>
              {options.arabicFontName !== null
                ? (isAr ? `الخط: ${options.arabicFontName.slice(0, 16)}` : `Font: ${options.arabicFontName.slice(0, 16)}`)
                : (isAr ? 'الخط العربي: مدمج' : 'Arabic Font: Built-in')}
            </span>
          </button>
          <span className="header-privacy-wrap">
            <PrivacyBadge guardState={guardState} capabilities={capabilities} />
          </span>
          {autoClearRemainingSec !== null && (
            <span className="badge-pill size-check-fail" title={isAr ? 'مؤقت المسح التلقائي للنسخة المحلية على جهاز مشترك' : 'Local shared-computer auto-clear timer'}>
              ⏱ {String(Math.floor(autoClearRemainingSec / 60))}:{String(autoClearRemainingSec % 60).padStart(2, '0')}
            </span>
          )}
          <button
            type="button"
            className={prefs.uiMode === 'advanced' ? 'btn studio-simple' : 'btn header-desktop-only'}
            onClick={() => { setPrefs((p) => ({ ...p, uiMode: p.uiMode === 'simple' ? 'advanced' : 'simple' })); }}
          >
            <Icon name={prefs.uiMode === 'simple' ? 'sliders' : 'sparkles'} size={16} />
            <span>{prefs.uiMode === 'simple' ? (isAr ? 'كل الأدوات' : 'All Tools') : (isAr ? 'الوضع المبسّط' : 'Simple')}</span>
          </button>
          <button
            type="button"
            className="btn header-search-btn"
            aria-label={isAr ? 'بحث عن أداة أو مهمة' : 'Search for a tool or task'}
            onClick={() => { setPaletteOpen(true); }}
          >
            <Icon name="search" size={16} />
            <span>{isAr ? 'بحث عن أداة أو مهمة' : 'Search tools or tasks'}</span>
            {getCommandShortcutHint() !== '' && <kbd className="kbd-hint">{getCommandShortcutHint()}</kbd>}
          </button>
          <button type="button" className="btn btn--sm" onClick={toggleLocale} aria-label={isAr ? 'تبديل اللغة' : 'Switch language'}>
            {dict.app.switchLanguage}
          </button>
          <button
            type="button"
            className="icon-btn icon-btn--lg header-shortcuts-btn"
            aria-label={isAr ? 'اختصارات لوحة المفاتيح' : 'Keyboard shortcuts'}
            title="?"
            onClick={() => { setShortcutsOpen(true); }}
          >
            <Icon name="help" size={18} />
          </button>
          <button
            type="button"
            className="icon-btn icon-btn--lg"
            aria-label={dict.app.toggleTheme}
            onClick={cycleThemePref}
          >
            <Icon name={effectiveTheme === 'dark' ? 'sun' : 'moon'} size={18} />
          </button>
          <div className="privacy-widget">
            <button
              type="button"
              className="icon-btn icon-btn--lg"
              style={{ position: 'relative' }}
              aria-expanded={headerMenuOpen}
              aria-label={isAr ? 'إعدادات الخصوصية والجلسة' : 'Privacy & Session Menu'}
              onClick={() => { setHeaderMenuOpen((prev) => !prev); }}
            >
              <Icon name="settings" size={18} />
              {prefs.dismissedWhatsNewVersion !== CURRENT_WHATS_NEW_VERSION && (
                <span className="menu-dot" aria-label={isAr ? `تحديث جديد في ${APP_VERSION}` : `New in ${APP_VERSION}`} />
              )}
            </button>
            {headerMenuOpen && (
              <div className="privacy-popover" role="region" aria-label={isAr ? 'خيارات الجلسة' : 'Session Controls'}>
                <h3 className="popover-title">{isAr ? 'إعدادات الخصوصية والجلسة' : 'Privacy & Session'}</h3>
                {prefs.dismissedWhatsNewVersion !== CURRENT_WHATS_NEW_VERSION && (
                  <div className="alert-banner alert-banner--info" style={{ marginBlockEnd: '0.65rem' }} role="status">
                    <span style={{ fontSize: '0.82rem' }}>
                      {isAr ? `الجديد في ${APP_VERSION}: نواة النص العربي الموحّدة، الخط العربي المدمج تلقائياً، كشف فروقات التواريخ في المقارنة البصرية، دعم ملفات LibreOffice، وتحصين حزمة OCR (${String(TOOL_REGISTRY.length)} أداة مسجلة).` : `New in ${APP_VERSION}: Unified Arabic text core, bundled Arabic+Latin default font, cluster Visual Diff, LibreOffice inspector fix, self-hosted OCR integrity & ${String(TOOL_REGISTRY.length)} registered tools.`}
                    </span>
                    <button type="button" className="btn btn--sm" onClick={() => { setPrefs((p) => ({ ...p, dismissedWhatsNewVersion: CURRENT_WHATS_NEW_VERSION })); }}>
                      {isAr ? 'تم' : 'OK'}
                    </button>
                  </div>
                )}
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
                <label className="checkbox-label" style={{ marginBlockEnd: '0.65rem' }}>
                  <input
                    type="checkbox"
                    checked={prefs.easyMode}
                    onChange={(e) => {
                      const nextEasy = e.target.checked;
                      setPrefs((p) => ({ ...p, easyMode: nextEasy, uiMode: nextEasy ? 'simple' : p.uiMode }));
                    }}
                  />
                  <span>{isAr ? 'الوضع السهل (خط 125% وأزرار كبيرة)' : 'Easy mode (125% text & large buttons)'}</span>
                </label>
                <label className="checkbox-label" style={{ marginBlockEnd: '0.5rem' }}>
                  <input
                    type="checkbox"
                    checked={prefs.lowVisionMode === true}
                    onChange={(e) => {
                      const nextLv = e.target.checked;
                      setPrefs((p) => ({ ...p, lowVisionMode: nextLv, easyMode: nextLv ? true : p.easyMode }));
                    }}
                  />
                  <span>{isAr ? 'وضع ضعف البصر (أداة واحدة بالصف وتكبير حتى 200%)' : 'Low-vision mode (1 tool per row, up to 200% scale)'}</span>
                </label>
                <div className="a11y-scale-bar" role="group" aria-label={isAr ? 'حجم النص والتباين العالي' : 'Text scale and high contrast'}>
                  <button type="button" className="btn btn--sm" onClick={() => { setTextScalePct((s) => Math.max(90, s - 10)); }}>A−</button>
                  <button type="button" className="btn btn--sm" onClick={() => { setTextScalePct(100); }}>A ({String(textScalePct)}%)</button>
                  <button type="button" className="btn btn--sm" onClick={() => { setTextScalePct((s) => Math.min(140, s + 10)); }}>A+</button>
                  <button
                    type="button"
                    className={highContrastMode ? 'btn btn--sm btn--primary' : 'btn btn--sm'}
                    aria-pressed={highContrastMode}
                    onClick={() => { setHighContrastMode((v) => !v); }}
                  >
                    ◐ {isAr ? 'تباين عالٍ' : 'High Contrast'}
                  </button>
                </div>
                <div style={{ marginBlockEnd: '0.65rem' }}>
                  <span className="field-hint" style={{ display: 'block', margin: '0 0 0.3rem', fontWeight: 700 }}>
                    {isAr ? 'ملف الإعدادات السريع (Workspace Profile):' : 'Quick Workspace Profile:'}
                  </span>
                  <div className="chips-scroll-row">
                    {WORKSPACE_PROFILES.map((pr) => (
                      <button
                        key={pr.id}
                        type="button"
                        className={activeProfileId === pr.id ? 'chip-pill chip-pill--active' : 'chip-pill'}
                        title={isAr ? pr.summaryAr : pr.summaryEn}
                        onClick={() => { applyWorkspaceProfile(pr.id); }}
                      >
                        {isAr ? pr.labelAr : pr.labelEn}
                      </button>
                    ))}
                  </div>
                </div>
                {prefs.universityLabMode !== true && (
                  <button
                    type="button"
                    className="btn btn--sm"
                    style={{ marginBlockEnd: '0.55rem' }}
                    onClick={() => {
                      saveSpotlightDismissed(false);
                      setSpotlightStepIdx(0);
                      setHeaderMenuOpen(false);
                    }}
                  >
                    ✨ {isAr ? 'إعادة عرض جولة التعريف (3 خطوات)' : 'Replay 3-Step Intro Spotlight'}
                  </button>
                )}
                <label className="field" style={{ marginBlockEnd: '0.55rem' }}>
                  <span style={{ fontSize: '0.78rem', fontWeight: 700 }}>{isAr ? 'شكل الأرقام في الواجهة' : 'Interface Digit Style'}</span>
                  <select
                    className="select-input"
                    value={prefs.defaultDigits}
                    onChange={(e) => {
                      const val = e.target.value === 'arabic-indic' ? 'arabic-indic' : 'western';
                      setPrefs((p) => ({ ...p, defaultDigits: val }));
                    }}
                  >
                    <option value="western">{isAr ? 'أرقام غربية (1, 2, 3)' : 'Western (1, 2, 3)'}</option>
                    <option value="arabic-indic">{isAr ? 'أرقام عربية هندية (١، ٢، ٣)' : 'Arabic-Indic (١, ٢, ٣)'}</option>
                  </select>
                </label>
                <label className="checkbox-label" style={{ marginBlockEnd: '0.5rem' }}>
                  <input
                    type="checkbox"
                    checked={plainLanguageMode}
                    onChange={(e) => { setPlainLanguageMode(e.target.checked); }}
                  />
                  <span>{isAr ? 'لغة مبسّطة بدون مصطلحات تقنية في الوضع السهل' : 'Plain language mode (swap PDF jargon for clear terms)'}</span>
                </label>
                <label className="checkbox-label" style={{ marginBlockEnd: '0.5rem' }}>
                  <input
                    type="checkbox"
                    checked={presentationMode}
                    onChange={(e) => { setPresentationMode(e.target.checked); }}
                  />
                  <span>{isAr ? 'وضع العرض التقديمي (إخفاء أسماء الملفات والمعاينات بأرقام مؤقتة)' : 'Presentation mode (mask filenames & thumbnails as numbered placeholders)'}</span>
                </label>
                <label className="checkbox-label" style={{ marginBlockEnd: '0.5rem' }}>
                  <input
                    type="checkbox"
                    checked={stopProgressMotion}
                    onChange={(e) => { setStopProgressMotion(e.target.checked); }}
                  />
                  <span>{isAr ? 'إيقاف حركات شريط التقدم (مع إبقاء النسبة وزر الإلغاء)' : 'Disable animated progress decoration (keep % & cancel)'}</span>
                </label>
                <StorageCacheManager />
                <label className="checkbox-label" style={{ marginBlockEnd: '0.65rem', marginBlockStart: '0.5rem' }}>
                  <input
                    type="checkbox"
                    checked={prefs.universityLabMode === true}
                    onChange={(e) => {
                      const lab = e.target.checked;
                      setPrefs((p) => ({
                        ...p,
                        universityLabMode: lab,
                        enableSessionBackup: lab ? false : p.enableSessionBackup,
                      }));
                      if (lab) {
                        void deleteRecoverableSessionFiles(loadRecoverableSession());
                        setPersonalProfile((p) => ({ ...p, enabled: false }));
                      }
                    }}
                  />
                  <span>{isAr ? 'وضع مختبر الجامعة / جهاز مشترك (منع الحفظ والتذكير بحذف التنزيلات)' : 'University Lab / Shared PC mode (disable saving + cleanup reminder)'}</span>
                </label>
                <label className="field" style={{ marginBlockEnd: '0.65rem' }}>
                  <span>{isAr ? 'اتجاه المستند (منفصل عن لغة الواجهة)' : 'Document direction (independent of UI language)'}</span>
                  <select
                    className="select-input"
                    value={prefs.documentDirection}
                    onChange={(e) => {
                      const nextDir = e.target.value as DocumentDirectionPref;
                      setPrefs((p) => ({ ...p, documentDirection: nextDir }));
                      if (nextDir === 'rtl' || nextDir === 'ltr') {
                        setCampus((prev) => ({ ...prev, coverDirection: nextDir }));
                        setStage5((prev) => ({ ...prev, thesisDirection: nextDir }));
                        setStage6((prev) => ({ ...prev, signInDirection: nextDir, roomDirection: nextDir }));
                      }
                    }}
                  >
                    <option value="auto">{isAr ? 'تلقائي من الملف' : 'Auto from file'}</option>
                    <option value="rtl">{isAr ? 'عربي (من اليمين لليسار)' : 'Arabic (RTL)'}</option>
                    <option value="ltr">{isAr ? 'إنجليزي (من اليسار لليمين)' : 'English (LTR)'}</option>
                  </select>
                </label>
                <label className="field" style={{ marginBlockEnd: '0.65rem' }}>
                  <span>{isAr ? 'المظهر (داكن / فاتح / النظام)' : 'Theme mode'}</span>
                  <select className="select-input" value={themePref} onChange={(e) => { setThemePref(e.target.value as ThemePreference); }}>
                    <option value="dark">{isAr ? 'داكن' : 'Dark'}</option>
                    <option value="light">{isAr ? 'فاتح' : 'Light'}</option>
                    <option value="system">{isAr ? 'تلقائي حسب النظام' : 'System default'}</option>
                  </select>
                </label>
                <label className="field" style={{ marginBlockEnd: '0.65rem' }}>
                  <span>{isAr ? 'لون التمييز (Accent)' : 'Accent colour'}</span>
                  <select className="select-input" value={accentId} onChange={(e) => { setAccentId(e.target.value as AccentPresetId); }}>
                    {ACCENT_PRESETS.map((p) => (
                      <option key={p.id} value={p.id}>{isAr ? p.labelAr : p.labelEn}</option>
                    ))}
                  </select>
                </label>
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
                <label className="field" style={{ marginBlockEnd: '0.65rem' }}>
                  <span>{isAr ? 'مؤقت المسح التلقائي للنسخة المحلية (للكمبيوتر المشترك)' : 'Shared-PC auto-clear timer (local working copy)'}</span>
                  <select className="select-input" value={autoClearMinutes} onChange={(e) => { setAutoClearMinutes(Number(e.target.value) as 0 | 10 | 30); }}>
                    <option value={0}>{isAr ? 'متوقف' : 'Off'}</option>
                    <option value={10}>{isAr ? 'مسح الجلسة تلقائياً بعد 10 دقائق' : 'Auto-clear workspace after 10 min'}</option>
                    <option value={30}>{isAr ? 'مسح الجلسة تلقائياً بعد 30 دقيقة' : 'Auto-clear workspace after 30 min'}</option>
                  </select>
                  <small className="field-hint" style={{ margin: 0 }}>
                    {isAr
                      ? 'ملاحظة: يمسح المؤقت ملفات العمل داخل هذا التبويب فقط، ولا يمكنه سحب أي ملف قمت بتنزيله مسبقاً.'
                      : 'Note: Clears local working files in this tab only — it cannot revoke a file already downloaded to disk.'}
                  </small>
                </label>
                <div className="storage-explain-box" role="note">
                  <strong>{isAr ? 'ما الذي يُحفظ على جهازك؟' : 'What stays on your device:'}</strong>
                  <ul style={{ margin: '0.25rem 0 0', paddingInlineStart: '1.1rem' }}>
                    <li>{isAr ? 'التفضيلات (اللغة والمظهر والمثبّتة): تبقى بعد التحديث.' : 'Preferences (theme, language, pins): persist across reloads.'}</li>
                    <li>{isAr ? 'القوالب وبنك الأسئلة: تُحفظ محلياً حتى تمسحها.' : 'Templates & Question Bank: stay locally until cleared.'}</li>
                    <li>{isAr ? 'ملفات العمل: تُمسح عند إغلاق التبويب إلا إذا فعّلت النسخ المؤقت.' : 'Working PDFs: cleared on tab close unless temporary backup is on.'}</li>
                  </ul>
                </div>
                <PanicClearButton onBeforeReload={clearWorkspace} />
              </div>
            )}
          </div>
        </div>
      </header>

      {swUpdateReady && (
        <div className="alert-banner alert-banner--info" style={{ marginBlockStart: '0.75rem' }} role="status">
          <span>🔄 {isAr ? 'يتوفر إصدار جديد من محطة PDF.' : 'A new version of PDF Station is ready.'}</span>
          <button type="button" className="btn btn--sm btn--primary" onClick={() => { window.location.reload(); }}>
            {isAr ? 'تحديث الآن' : 'Reload'}
          </button>
        </div>
      )}

      {studioHome && (
        <section
          className="studio-hero"
          aria-label={isAr ? 'فتح ملف' : 'Open a document'}
          data-drag={isDraggingFiles}
          onDragOver={(e) => { e.preventDefault(); setIsDraggingFiles(true); }}
          onDragLeave={() => { setIsDraggingFiles(false); }}
          onDrop={handleDrop}
        >
          <div className="draft-art" aria-hidden="true">
            <svg viewBox="0 0 470 360" fill="none" stroke="currentColor">
              <path strokeDasharray="5 5" d="M50 69V280M420 69V280M24 90H447M24 262H447"/>
              <path d="M30 100V252M24 106l12-12M24 258l12-12M67 75l108-52m-108 47v10m108-62v10M295 334l108-54m-108 49v10m108-64v10"/>
              <g fill="currentColor"><circle cx="50" cy="90" r="3"/><circle cx="420" cy="90" r="3"/><circle cx="50" cy="262" r="3"/><circle cx="420" cy="262" r="3"/></g>
              <path strokeWidth="2" d="M69 210H86m-8.5-8.5v17M390 63h17m-8.5-8.5v17M343 306h17m-8.5-8.5v17"/>
            </svg>
            <img alt="" draggable={false} src={import.meta.env.BASE_URL + 'clip-draft.png'} />
          </div>
          <div className="studio-content">
            <div className="studio-trust"><Icon name="lock" size={15} />{isAr ? 'ملفاتك تبقى على جهازك' : 'Your files stay on your device'}</div>
            <h2>{isAr ? <>كل أدوات <bdi>PDF</bdi><br/><em>في مكان واحد</em></> : <>One place for<br/><em>every PDF.</em></>}</h2>
            <div className="studio-actions">
              <button type="button" className="btn btn--primary" onClick={() => { fileInputRef.current?.click(); }}>
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 16V3m-5 5 5-5 5 5M3 15v4a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-4" /></svg>
                {isAr ? 'فتح ملف' : 'Open a file'}
              </button>
              <button type="button" className="btn studio-browse" onClick={() => { setPaletteOpen(true); }}>
                <Icon name="layout-grid" size={20} />{isAr ? 'تصفّح الأدوات' : 'Browse tools'}
              </button>
            </div>
          </div>
        </section>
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

      {(prefs.pinnedTools.length > 0 || prefs.recentTools.length > 0) && (() => {
        const effectiveTab: 'pinned' | 'recent' =
          shelfTab === 'pinned' && prefs.pinnedTools.length > 0
            ? 'pinned'
            : prefs.recentTools.length > 0
              ? 'recent'
              : 'pinned';
        const list = effectiveTab === 'pinned' ? prefs.pinnedTools : prefs.recentTools;
        const visibleList = shelfExpanded ? list : list.slice(0, 4);
        return (
          <div className="tool-shelf" aria-label={isAr ? 'الأدوات المثبتة والأخيرة' : 'Pinned and recent tools'}>
            <div role="tablist" style={{ display: 'inline-flex', gap: '0.25rem' }}>
              {prefs.pinnedTools.length > 0 && (
                <button type="button" role="tab" aria-selected={effectiveTab === 'pinned'} className={effectiveTab === 'pinned' ? 'chip-pill chip-pill--active' : 'chip-pill'} onClick={() => { setShelfTab('pinned'); setShelfExpanded(false); }}>
                  ★ {dict.workspace.pinnedTools}
                </button>
              )}
              {prefs.recentTools.length > 0 && (
                <button type="button" role="tab" aria-selected={effectiveTab === 'recent'} className={effectiveTab === 'recent' ? 'chip-pill chip-pill--active' : 'chip-pill'} onClick={() => { setShelfTab('recent'); setShelfExpanded(false); }}>
                  {dict.workspace.recentTools}
                </button>
              )}
            </div>
            <div className="tool-shelf-chips">
              {visibleList.map((toolId) => (
                <button key={`${effectiveTab}-${toolId}`} type="button" className={activeTool === toolId ? 'chip-pill chip-pill--active' : 'chip-pill'} onClick={() => { selectTool(toolId); }}>
                  {toolLabelById.get(toolId) ?? toolId}
                </button>
              ))}
            </div>
            {list.length > 4 && (
              <button type="button" className="btn btn--sm" onClick={() => { setShelfExpanded((v) => !v); }}>
                {shelfExpanded ? (isAr ? 'أقل' : 'Less') : (isAr ? 'المزيد' : 'More')}
              </button>
            )}
          </div>
        );
      })()}

      {prefs.uiMode === 'simple' && (studioHome || homeGridOpen) && (
        <>
          <IntentHome
            activeIsRunning={activeJobId !== null}
            activeNeedsInput={!studioHome && !canRunPrimaryAction}
            activeTool={activeTool}
            totalToolsCount={visibleToolsCount}
            pinnedTools={prefs.pinnedTools}
            recentTools={prefs.recentTools}
            onSelectTool={(t) => { selectTool(t); setHomeGridOpen(false); }}
            onSwitchToAdvanced={() => {
              setPrefs((p) => ({ ...p, uiMode: 'advanced' }));
              requestAnimationFrame(() => { document.querySelector('.tool-sidebar')?.scrollIntoView({ block: 'nearest' }); });
            }}
          />
          {studioHome && (
            <section className="errand-recipes-strip" aria-label={isAr ? 'وصفات مهام سريعة متعددة الخطوات' : 'One-click multi-step errand recipes'}>
              <div className="intent-header" style={{ marginBlockEnd: '0.45rem' }}>
                <strong style={{ fontSize: '0.92rem' }}>⚡ {isAr ? 'وصفات المهام السريعة (عدة خطوات بضغطة واحدة)' : 'Guided Errand Recipes (Multi-Step Workflows)'}</strong>
              </div>
              <div className="errand-recipes-grid">
                {ERRAND_RECIPES.map((rec) => (
                  <button
                    key={rec.id}
                    type="button"
                    className="errand-recipe-card"
                    onClick={() => {
                      setActiveRecipe(rec);
                      const first = rec.steps[0];
                      if (first !== undefined) selectTool(first.tool);
                    }}
                  >
                    <strong>{isAr ? rec.titleAr : rec.titleEn}</strong>
                    <small className="field-hint" style={{ margin: 0 }}>{isAr ? rec.summaryAr : rec.summaryEn}</small>
                  </button>
                ))}
              </div>
            </section>
          )}
        </>
      )}
      {studioHome && prefs.onboardedRole === '' && (
        <details className="studio-personal">
          <summary><Icon name="sliders" size={18} />{isAr ? 'تخصيص الأدوات حسب استخدامك' : 'Personalize your tools'}</summary>
          <WelcomeRoleCard
            onChooseRole={(role) => {
              setAudienceFilter(role);
              setPrefs((p) => ({ ...p, onboardedRole: role, uiMode: role === 'everyday' ? 'simple' : 'advanced' }));
            }}
            onSkip={() => { setPrefs((p) => ({ ...p, onboardedRole: 'everyday' })); }}
          />
        </details>
      )}

      {prefs.uiMode === 'simple' && !studioHome && !homeGridOpen && (
        <nav className="active-job-breadcrumb" aria-label={isAr ? 'مسار الأداة الحالية' : 'Active tool breadcrumb'}>
          <span>
            {isAr ? 'المهمة الحالية' : 'Active job'} › <strong>{toolLabelById.get(activeTool) ?? activeTool}</strong>
          </span>
          <div className="actions-row" style={{ marginBlockStart: 0 }}>
            <button type="button" className="btn btn--sm" onClick={() => { if (docs.length === 0 && activeTool === 'merge') setOpeningStudio(true); else setHomeGridOpen(true); }}>
              {isAr ? 'تغيير الأداة' : 'Change tool'}
            </button>
            <button type="button" className="btn btn--sm" onClick={() => { setPrefs((p) => ({ ...p, uiMode: 'advanced' })); }}>
              {dict.workspace.moreToolsLabel} ({String(visibleToolsCount)})
            </button>
          </div>
        </nav>
      )}

      <div hidden={studioHome} className={prefs.uiMode === 'simple' ? 'workspace-layout workspace-layout--simple' : 'workspace-layout'}>
        {prefs.uiMode === 'advanced' && (
          <ToolSidebar
            activeTool={activeTool}
            audienceFilter={audienceFilter}
            onAudienceFilterChange={setAudienceFilter}
            pinnedTools={prefs.pinnedTools}
            onSelectTool={selectTool}
            onTogglePin={(toolId) => { setPrefs((p) => ({ ...p, pinnedTools: togglePinnedTool(p.pinnedTools, toolId) })); }}
            isDesktopRuntime={isDesktop}
            density={prefs.sidebarDensity}
            digitStyle={prefs.defaultDigits}
            onToggleDensity={() => { setPrefs((p) => ({ ...p, sidebarDensity: p.sidebarDensity === 'compact' ? 'comfortable' : 'compact' })); }}
          />
        )}

        <main>
          {(() => {
            const activeEntry = getToolEntry(activeTool);
            if (activeEntry.foldedInto === undefined) return null;
            const parentEntry = getPrimaryToolFor(activeTool);
            return (
              <nav className="subtool-breadcrumb-bar" aria-label={isAr ? 'مسار الأداة الفرعية' : 'Sub-tool breadcrumb'}>
                <span>
                  {isAr ? parentEntry.nameAr : parentEntry.nameEn} › <strong>{isAr ? activeEntry.nameAr : activeEntry.nameEn}</strong>
                </span>
                <button type="button" className="btn btn--sm" onClick={() => { selectTool(parentEntry.id); }}>
                  {isAr ? `← العودة إلى ${parentEntry.nameAr}` : `← Back to ${parentEntry.nameEn}`}
                </button>
              </nav>
            );
          })()}
          <section className="card">
            {(() => {
              const activePrimary = getPrimaryToolFor(activeTool);
              const activeCur = getToolEntry(activeTool);
              return (
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '0.5rem', marginBlockEnd: '0.65rem' }}>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '0.15rem' }}>
                    <div style={{ display: 'inline-flex', alignItems: 'center', gap: '0.45rem', flexWrap: 'wrap' }}>
                      <strong style={{ fontSize: '1.08rem' }}>{isAr ? activePrimary.nameAr : activePrimary.nameEn}</strong>
                      <span className="tool-io-badge">{getToolIoFlowBadge(activeTool, isAr)}</span>
                    </div>
                    <span className="field-hint" style={{ margin: 0 }}>{isAr ? activeCur.purposeAr : activeCur.purposeEn}</span>
                  </div>
                </div>
              );
            })()}
            {!hideDropzone && (() => {
              const hasUploadedItems = activeTool === 'images-to-pdf' ? images.length > 0 : docs.length > 0;
              const isCompactStrip = hasUploadedItems && !dropzoneExpanded;
              const uploadedCount = activeTool === 'images-to-pdf' ? images.length : docs.length;
              return (
                <div className="dropzone-wrap">
                  <input ref={fileInputRef} type="file" multiple accept={activeTool === 'images-to-pdf' ? 'image/jpeg,image/png,image/webp' : 'application/pdf,.pdf'} onChange={handleFileInputChange} style={{ display: 'none' }} />
                  {isCompactStrip ? (
                    <div
                      className={isDraggingFiles ? 'compact-upload-strip dropzone--active' : 'compact-upload-strip'}
                      onDragOver={(e) => { e.preventDefault(); setIsDraggingFiles(true); }}
                      onDragLeave={() => { setIsDraggingFiles(false); }}
                      onDrop={handleDrop}
                    >
                      <span className="meta-chip">
                        📄 {isAr ? `${String(uploadedCount)} ملف محمّل` : `${String(uploadedCount)} file(s) loaded`}
                      </span>
                      <div className="actions-row" style={{ marginBlockStart: 0 }}>
                        <button type="button" className="btn btn--sm btn--primary" onClick={() => { fileInputRef.current?.click(); }}>
                          + {isAr ? 'إضافة ملفات أخرى' : 'Add more files'}
                        </button>
                        <button type="button" className="btn btn--sm" onClick={() => { setDropzoneExpanded(true); }}>
                          {isAr ? 'توسيع منطقة السحب' : 'Expand dropzone'}
                        </button>
                      </div>
                    </div>
                  ) : (
                    <>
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
                        <EmptyStateIllustration activeTool={activeTool} />
                        <p style={{ margin: 0, fontWeight: 600 }}>
                          {activeTool === 'images-to-pdf'
                            ? (isAr ? 'اسحب الصور (JPG · PNG · WebP) هنا، أو اضغط للاختيار من جهازك' : 'Drag & drop image files (JPG, PNG, WebP) here, or click to select')
                            : (isAr ? 'اسحب ملفات PDF هنا، أو اضغط للاختيار من جهازك' : 'Drag & drop PDF files here, or click to select')}
                        </p>
                        <span className="badge-pill" style={{ fontSize: '0.76rem' }}>
                          {activeTool === 'images-to-pdf'
                            ? isAr ? 'الصيغ المقبولة: JPG · PNG · WebP' : 'Accepted: JPG · PNG · WebP'
                            : isAr ? 'الصيغ المقبولة: PDF (.pdf)' : 'Accepted: PDF (.pdf)'}
                        </span>
                      </div>
                      <div className="dropzone-sample-row">
                        <button type="button" className="btn btn--sm" disabled={loadingSample} onClick={() => { void handleLoadSamplePdf(); }}>
                          <Icon name="file" size={15} />
                          <span>{loadingSample ? (isAr ? 'جارٍ توليد الملف...' : 'Generating Sample...') : (isAr ? 'جرّب ملفاً تجريبياً مناسباً لهذه الأداة' : 'Try Tool-Matched Sample PDF')}</span>
                        </button>
                        {hasUploadedItems && (
                          <button type="button" className="btn btn--sm" onClick={() => { setDropzoneExpanded(false); }}>
                            {isAr ? 'طي منطقة السحب' : 'Collapse strip'}
                          </button>
                        )}
                      </div>
                    </>
                  )}
                  {sampleOutcomeNote !== null && (
                    <p className="field-hint text-safe" style={{ margin: '0.35rem 0 0', textAlign: 'center' }}>
                      ✓ {sampleOutcomeNote}
                    </p>
                  )}
                </div>
              );
            })()}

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

            {(activeTool === 'visual-diff' || activeTool === 'replace-page' || activeTool === 'collate-duplex' || activeTool === 'translated-layout-check') && (
              <PairedDocSlots
                activeTool={activeTool}
                docA={docs[0] !== undefined ? { id: docs[0].id, fileName: docs[0].report.fileName, pageCount: docs[0].report.pageCount, fileSizeLabel: formatBytes(docs[0].report.fileSizeBytes) } : null}
                docB={docs[1] !== undefined ? { id: docs[1].id, fileName: docs[1].report.fileName, pageCount: docs[1].report.pageCount, fileSizeLabel: formatBytes(docs[1].report.fileSizeBytes) } : null}
                onSwap={() => {
                  setDocs((prev) => {
                    if (prev.length < 2) return prev;
                    const first = prev[0];
                    const second = prev[1];
                    if (first === undefined || second === undefined) return prev;
                    return [second, first, ...prev.slice(2)];
                  });
                }}
                onAddFiles={() => { fileInputRef.current?.click(); }}
              />
            )}

            {prefs.universityLabMode === true && (
              <div className="alert-banner alert-banner--warn" role="status" style={{ marginBlockEnd: '0.5rem' }}>
                <span>🏫 {isAr ? 'وضع مختبر الجامعة نشط: لن تُحفظ أسماء الملفات أو التفضيلات على هذا الجهاز — تذكّر حذف ملفاتك من مجلد التنزيلات عند الانتهاء.' : 'University Lab Mode active: filenames, preferences, and drafts are not persisted — remember to delete downloaded files before leaving.'}</span>
              </div>
            )}
            {spotlightStepIdx >= 0 && spotlightStepIdx < FIRST_VISIT_SPOTLIGHT_STEPS.length && prefs.universityLabMode !== true && (() => {
              const step = FIRST_VISIT_SPOTLIGHT_STEPS[spotlightStepIdx];
              if (step === undefined) return null;
              return (
                <div className="spotlight-bar" role="region" aria-label={isAr ? 'جولة سريعة' : 'Quick intro spotlight'}>
                  <div>
                    <strong>✨ {isAr ? step.titleAr : step.titleEn}</strong>
                    <p className="field-hint" style={{ margin: '0.15rem 0 0' }}>{isAr ? step.bodyAr : step.bodyEn}</p>
                  </div>
                  <div className="actions-row" style={{ marginBlockStart: 0 }}>
                    {spotlightStepIdx < FIRST_VISIT_SPOTLIGHT_STEPS.length - 1 ? (
                      <button type="button" className="btn btn--sm btn--primary" onClick={() => { setSpotlightStepIdx((i) => i + 1); }}>
                        {isAr ? 'التالي' : 'Next'} ({String(spotlightStepIdx + 1)}/3)
                      </button>
                    ) : (
                      <button type="button" className="btn btn--sm btn--primary" onClick={() => { saveSpotlightDismissed(true); setSpotlightStepIdx(-1); }}>
                        ✓ {isAr ? 'فهمت' : 'Got it'}
                      </button>
                    )}
                    <button type="button" className="icon-btn" aria-label={isAr ? 'تخطي' : 'Dismiss'} onClick={() => { saveSpotlightDismissed(true); setSpotlightStepIdx(-1); }}>×</button>
                  </div>
                </div>
              );
            })()}
            {clipboardNotice !== null && (
              <div className="alert-banner alert-banner--safe" role="status" style={{ marginBlockEnd: '0.5rem' }}>
                <span>{clipboardNotice}</span>
                <button type="button" className="icon-btn" aria-label={isAr ? 'إغلاق' : 'Dismiss'} onClick={() => { setClipboardNotice(null); }}>×</button>
              </div>
            )}
            {(() => {
              const sideways = detectSidewaysPages(workspacePages);
              if (sideways.count === 0) return null;
              return (
                <div className="alert-banner alert-banner--notice" role="status" style={{ marginBlockEnd: '0.5rem' }}>
                  <span>↻ {isAr ? sideways.labelAr : sideways.labelEn}</span>
                  <button type="button" className="btn btn--sm btn--primary" onClick={handleAutoStraightenSideways}>
                    {isAr ? `تعديل استقامة ${String(sideways.count)} صفحة تلقائياً` : `Auto-straighten ${String(sideways.count)} sideways page(s)`}
                  </button>
                </div>
              );
            })()}
            {activeRecipe !== null && (
              <div className="alert-banner alert-banner--info" role="region" aria-label={isAr ? 'خطوات الوصفة النشطة' : 'Active errand recipe'} style={{ marginBlockEnd: '0.5rem', flexWrap: 'wrap', gap: '0.45rem' }}>
                <strong>⚡ {isAr ? activeRecipe.titleAr : activeRecipe.titleEn}:</strong>
                <div className="actions-row" style={{ marginBlockStart: 0 }}>
                  {activeRecipe.steps.map((st) => (
                    <button
                      key={`rec-${st.tool}`}
                      type="button"
                      className={activeTool === st.tool ? 'chip-pill chip-pill--active' : 'chip-pill'}
                      onClick={() => { selectTool(st.tool); }}
                    >
                      {isAr ? st.labelAr : st.labelEn}
                    </button>
                  ))}
                  <button type="button" className="icon-btn" aria-label={isAr ? 'إغلاق الوصفة' : 'Close recipe'} onClick={() => { setActiveRecipe(null); }}>×</button>
                </div>
              </div>
            )}
            {smartDropHint !== null && (
              <div className="alert-banner alert-banner--notice" role="status" style={{ marginBlockEnd: '0.5rem', flexWrap: 'wrap', gap: '0.45rem' }}>
                <span>💡 {isAr ? smartDropHint.messageAr : smartDropHint.messageEn}</span>
                <div className="actions-row" style={{ marginBlockStart: 0 }}>
                  {smartDropHint.actions.map((act) => (
                    <button
                      key={`sd-${act.tool}`}
                      type="button"
                      className="btn btn--sm btn--primary"
                      onClick={() => { selectTool(act.tool); setSmartDropHint(null); }}
                    >
                      ➜ {isAr ? act.labelAr : act.labelEn}
                    </button>
                  ))}
                  <button type="button" className="icon-btn" aria-label={isAr ? 'إغلاق' : 'Dismiss'} onClick={() => { setSmartDropHint(null); }}>×</button>
                </div>
              </div>
            )}
            {lastRemovedDoc !== null && (
              <div className="alert-banner alert-banner--info" role="status" style={{ marginBlockEnd: '0.5rem' }}>
                <span>{isAr ? `تمت إزالة «${lastRemovedDoc.doc.report.fileName}»` : `Removed "${lastRemovedDoc.doc.report.fileName}"`}</span>
                <button type="button" className="btn btn--sm btn--primary" onClick={() => { void handleUndoRemoveDocument(); }}>
                  ↩ {isAr ? 'تراجع واستعادة الترتيب' : 'Undo & Restore Pages'}
                </button>
              </div>
            )}
            {docs.length > 0 && (() => {
              const sigGuard = evaluateDigitalSignatureGuard(docs.map((d) => d.report));
              if (!sigGuard.hasSignedDocs) return null;
              return (
                <div className="alert-banner alert-banner--warn" role="alert" style={{ marginBlockEnd: '0.5rem' }}>
                  <span>🔏 {isAr ? sigGuard.warningAr : sigGuard.warningEn}</span>
                </div>
              );
            })()}
            {docs.length > 0 && (() => {
              const cleanup = detectBatchCleanupOpportunity(
                docs.map((d) => ({
                  fileName: d.report.fileName,
                  pageCount: d.report.pageCount,
                  fileSizeBytes: d.report.fileSizeBytes,
                  ...(d.report.estimatedHasTextLayer !== undefined ? { estimatedHasTextLayer: d.report.estimatedHasTextLayer } : {}),
                })),
              );
              if (cleanup === null) return null;
              return (
                <div className="alert-banner alert-banner--notice" role="status" style={{ marginBlockEnd: '0.5rem', flexWrap: 'wrap', gap: '0.45rem' }}>
                  <span>🧹 {isAr ? cleanup.messageAr : cleanup.messageEn}</span>
                  <div className="actions-row" style={{ marginBlockStart: 0 }}>
                    {cleanup.duplicateFileCount > 0 && (
                      <button type="button" className="btn btn--sm" onClick={() => { selectTool('find-duplicate-pages'); }}>
                        {isAr ? 'فحص المكررات' : 'Review duplicates'}
                      </button>
                    )}
                    {cleanup.suspectedScannedBatch && (
                      <button type="button" className="btn btn--sm" onClick={() => { selectTool('remove-blank-pages'); }}>
                        {isAr ? 'حذف الصفحات الفارغة' : 'Remove blank backs'}
                      </button>
                    )}
                  </div>
                </div>
              );
            })()}
            {docs.length >= 2 && !hideDropzone && activeTool !== 'images-to-pdf' && (
              <div className="actions-row" style={{ marginBlockStart: 0, marginBlockEnd: '0.4rem' }}>
                <span className="field-hint" style={{ margin: 0 }}>{isAr ? 'فرز سريع:' : 'Quick sort:'}</span>
                <button type="button" className="btn btn--sm" onClick={() => { handleQuickSortDocs('name-asc'); }}>{isAr ? 'الاسم أ→ي' : 'Sort A→Z'}</button>
                <button type="button" className="btn btn--sm" onClick={() => { handleQuickSortDocs('pages-desc'); }}>{isAr ? 'الأكثر صفحات' : 'Most Pages'}</button>
                <button type="button" className="btn btn--sm" onClick={() => { handleQuickSortDocs('reverse'); }}>{isAr ? 'عكس الترتيب' : 'Reverse'}</button>
              </div>
            )}
            {docs.length > 0 && !hideDropzone && activeTool !== 'images-to-pdf' && (() => {
              const distinctNames = formatDistinctFilenames(docs.map((x) => x.report.fileName));
              const maxPages = Math.max(1, ...docs.map((x) => x.report.pageCount));
              return (
              <ul className="doc-list">
                {docs.map((d, dIdx) => {
                  const badge = sourceDocBadges[d.id];
                  const distinct = distinctNames[dIdx];
                  const rawDisplay = distinct !== undefined && distinct.hasHiddenPrefix ? distinct.shortLabel : truncateFilenamePreserveExt(d.report.fileName);
                  const displayName = maskFilenameForPresentationMode(rawDisplay, dIdx, presentationMode, isAr);
                  return (
                    <li key={d.id} className="doc-item doc-item--aligned">
                      {badge !== undefined && (
                        <span className="source-doc-tab" style={{ background: badge.colorHex }} aria-label={`Document ${badge.letter}`}>
                          {badge.letter}
                        </span>
                      )}
                      <strong
                        title={presentationMode ? displayName : d.report.fileName}
                        style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', cursor: 'help' }}
                        onContextMenu={(e) => { e.preventDefault(); setUndoToastMsg(d.report.fileName); }}
                      >
                        <bdi>{displayName}</bdi>
                      </strong>
                      <span className="doc-meta-col">
                        {formatPageCount(d.report.pageCount, locale)}
                        <span className="doc-prop-bar" aria-hidden="true">
                          <span className="doc-prop-fill" style={{ inlineSize: `${String(computeProportionalBarPercent(d.report.pageCount, maxPages))}%` }} />
                        </span>
                      </span>
                      <span className="doc-meta-col">{formatBytes(d.report.fileSizeBytes)}</span>
                      <span className="file-health-chips" aria-label={isAr ? 'حالة الملف السريعة' : 'Quick file health'}>
                        {buildFileHealthChips(d.report).map((chip) => (
                          <span key={`${d.id}-${chip.id}`} className={chip.tone === 'ok' ? 'badge-pill send-badge--ok' : 'badge-pill send-badge--over'}>
                            {isAr ? chip.labelAr : chip.labelEn}
                          </span>
                        ))}
                      </span>
                      <div className="thumb-actions">
                        <button type="button" className="btn btn--sm" onClick={() => { void loadDocumentBuffer(d.id).then((buf) => { setViewerTarget({ fileName: d.report.fileName, buffer: buf }); }); }}>👁 {isAr ? 'قراءة وبحث' : 'Read & Find'}</button>
                        <button type="button" className="icon-btn" aria-label={isAr ? `إزالة ${d.report.fileName}` : `Remove ${d.report.fileName}`} onClick={() => { void removeDocument(d.id); }}>×</button>
                      </div>
                    </li>
                  );
                })}
              </ul>
              );
            })()}

            {targetDoc !== null && shouldRecommendOcrBeforeTextTool(activeTool, targetDoc.report.estimatedHasTextLayer) && (
              <div className="alert-banner alert-banner--warn" role="status" style={{ marginBlockEnd: '0.5rem' }}>
                <span>
                  🔍 {isAr
                    ? 'هذا الملف يبدو مصوّراً بدون طبقة نص قابلة للتحرير. يُنصح بتشغيل التعرّف الضوئي (OCR) أولاً للتحقق من جاهزية حزمة اللغة وتحويل الصفحات إلى نص.'
                    : 'This PDF appears to be scanned/image-only without a text layer. Run Offline OCR first (and check language-pack readiness) before text editing.'}
                </span>
                <button type="button" className="btn btn--sm btn--primary" onClick={() => { selectTool('offline-ocr'); }}>
                  {isAr ? 'فتح OCR الآن' : 'Open Offline OCR'}
                </button>
              </div>
            )}
            {targetDoc !== null && !hideDropzone && !suggestionsDismissed && (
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
                <button type="button" className="icon-btn" aria-label={isAr ? 'إخفاء الاقتراحات' : 'Dismiss suggestions'} onClick={() => { setSuggestionsDismissed(true); }}>×</button>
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

            <div className="tool-panel-drawer-wrap" data-drawer-open={mobileSettingsDrawerOpen ? 'true' : 'false'}>
            <ToolPanel
              activeTool={activeTool}
              activeToolTitle={toolLabelById.get(activeTool) ?? activeTool}
              availableDocs={docs.map((d) => ({ id: d.id, name: d.report.fileName }))}
              selectedDocId={targetDoc?.id ?? null}
              onSelectDocId={(id) => { setSelectedDocId(asDocumentId(id)); }}
              showDocSelector={showDocSelector}
              loadActivePdfBuffer={loadActivePdfBuffer}
              loadDocBufferById={loadDocumentBuffer}
              presentationMode={presentationMode}
              canRunPrimaryAction={canRunPrimaryAction}
              hasResult={result !== null}
              plainLanguageMode={prefs.uiMode === 'simple' && plainLanguageMode}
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
              onSelectOfficeFile={(file) => {
                void file.arrayBuffer().then((buffer) => {
                  setOfficeFile({ fileName: file.name, buffer });
                  updateEveryday('officeFileName', file.name);
                });
              }}
              onSelectPassportPhoto={(file) => {
                const mime = detectSupportedImageMime(file);
                if (mime === null) { setErrorMsg(isAr ? 'اختر صورة JPG أو PNG أو WebP.' : 'Please select a JPG, PNG, or WebP photo.'); return; }
                setErrorMsg(null);
                void file.arrayBuffer().then((buffer) => {
                  setPassportPhoto({ mimeType: mime, buffer });
                  updateEveryday('passportPhotoName', file.name);
                });
              }}
              onSelectPhotoForOcr={(file) => {
                const mime = detectSupportedImageMime(file);
                if (mime === null) { setErrorMsg(isAr ? 'اختر صورة JPG أو PNG أو WebP.' : 'Please select a JPG, PNG, or WebP photo.'); return; }
                setErrorMsg(null);
                void file.arrayBuffer().then((buffer) => {
                  setPhotoForOcr({ mimeType: mime, buffer });
                  updateEveryday('photoOcrFileName', file.name);
                });
              }}
              attachmentUploads={attachmentUploads}
              onAddAttachments={(files) => {
                for (const file of files) {
                  void file.arrayBuffer().then((buffer) => {
                    setAttachmentUploads((prev) => [
                      ...prev.filter((a) => a.fileName !== file.name),
                      { fileName: file.name, mimeType: file.type || 'application/octet-stream', buffer },
                    ]);
                  });
                }
              }}
              onRemoveAttachment={(name) => { setAttachmentUploads((prev) => prev.filter((a) => a.fileName !== name)); }}
              portfolioImages={portfolioImages}
              onAddPortfolioImages={(files) => {
                for (const file of files) {
                  const mime = detectSupportedImageMime(file);
                  if (mime === null) continue;
                  void file.arrayBuffer().then((buffer) => {
                    setPortfolioImages((prev) => [
                      ...prev,
                      { id: `pf-${String(Date.now())}-${Math.random().toString(36).slice(2, 6)}`, fileName: file.name, mimeType: mime, buffer, caption: file.name.replace(/\.[^.]+$/, '') },
                    ]);
                  });
                }
              }}
              onUpdatePortfolioCaption={(id, caption) => { setPortfolioImages((prev) => prev.map((img) => (img.id === id ? { ...img, caption } : img))); }}
              onRemovePortfolioImage={(id) => { setPortfolioImages((prev) => prev.filter((img) => img.id !== id)); }}
              onSelectArabicFont={(file) => { void file.arrayBuffer().then((buf) => { setArabicFontBuffer(buf); updateOption('arabicFontName', file.name); void persistUserArabicFont(file.name, buf); }); }}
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
              pages={activeGridPages}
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
              onDuplicatePage={handleDuplicatePage}
              onApplyComposedPages={(next) => { pagesHistory.set([...next]); showUndoToast(isAr ? 'تم إدراج الصفحة في التسلسل.' : 'Inserted page into sequence.'); }}
              onDeletePage={handleDeletePage}
              sourceDocBadges={sourceDocBadges}
              defaultDigits={prefs.defaultDigits}
              hasRescuedPhoto={rescuedPhoto !== null}
              onRectifiedPhotoReady={(buffer, fileName) => { setRescuedPhoto({ buffer, fileName }); }}
              workspaceResetCount={workspaceResetCount}
              activePageGeometryMm={targetDoc?.report.firstPageGeometryMm ?? null}
              activeDocEncrypted={targetDoc?.report.isEncrypted ?? false}
              activeDocAttachmentCount={targetDoc?.report.attachmentCount ?? 0}
              activeDocAttachmentNames={targetDoc?.report.attachmentNames ?? []}
              onExtractSinglePage={(pageNum1) => {
                updateOption('splitKind', 'ranges');
                updateOption('splitRangeExpr', String(pageNum1));
                selectTool('split');
              }}
              onQuickShareSinglePage={(pageRef, _displayPage1, format) => {
                void (async () => {
                  try {
                    const docMeta = docs.find((d) => d.id === pageRef.documentId);
                    const fileName = docMeta?.report.fileName ?? 'document.pdf';
                    const buf = await loadDocumentBuffer(pageRef.documentId);
                    const { exportSinglePageQuickShare } = await import('@core/engines/everyday/familyPacketsAndQuickShareEngine');
                    const exported = await exportSinglePageQuickShare(buf, pageRef.sourcePageIndex, format, fileName);
                    triggerArtifactDownload(exported.artifact);
                    setUndoToastMsg(isAr ? `✓ جاهز للمشاركة: ${exported.confirmLabelAr}` : `✓ Ready to share: ${exported.confirmLabelEn}`);
                    window.setTimeout(() => { setUndoToastMsg(null); }, 4500);
                  } catch (err) {
                    setErrorMsg(localizeToolboxError(err, locale));
                  }
                })();
              }}
              busy={activeJobId !== null}
              hasDocs={docs.length > 0}
              totalDocsCount={docs.length}
              loadedDocsMeta={docs.map((d) => ({ id: d.id, fileName: d.report.fileName }))}
              onSwitchToolMode={selectTool}
              isDesktopRuntime={isDesktop}
              activeDocSizeBytes={targetDoc?.report.fileSizeBytes ?? 0}
              activeDocPageCount={targetDoc?.report.pageCount ?? 0}
            />
            </div>

            {targetDoc !== null && (() => {
              const loss = predictLostCapabilitiesBeforeRasterizing(activeTool, {
                pageCount: targetDoc.report.pageCount,
                ...(targetDoc.report.estimatedHasTextLayer !== undefined ? { estimatedHasTextLayer: targetDoc.report.estimatedHasTextLayer } : {}),
                hasFormFields: targetDoc.report.hasFormFields,
              });
              if (loss === null) return null;
              return (
                <div className="alert-banner alert-banner--warn" role="note" style={{ flexDirection: 'column', alignItems: 'stretch', marginBlockEnd: '0.5rem' }}>
                  <strong>⚠ {isAr ? 'تنبؤ بالقدرات التي ستتغير بعد التحويل لصورة:' : 'Capabilities that will change after rasterizing:'}</strong>
                  <ul style={{ margin: '0.25rem 0 0', paddingInlineStart: '1.1rem', fontSize: '0.82rem' }}>
                    {(isAr ? loss.bulletsAr : loss.bulletsEn).map((b, bi) => <li key={`loss-${String(bi)}`}>{b}</li>)}
                  </ul>
                </div>
              );
            })()}
            {activeTool === 'auto-crop' && targetDoc !== null && targetDoc.report.pageCount > 0 && (
              <details className="result-more-menu" style={{ marginBlockEnd: '0.5rem' }}>
                <summary>{isAr ? `↩ استعادة القص التلقائي لصفحات محددة دون إعادة العمل (${String(restoredCropPages1.length)} مستعادة)` : `↩ Per-Page Auto-Crop Restore Without Re-Running (${String(restoredCropPages1.length)} restored)`}</summary>
                <div className="chips-scroll-row" style={{ marginBlockStart: '0.4rem' }}>
                  {Array.from({ length: Math.min(20, targetDoc.report.pageCount) }, (_, i) => i + 1).map((pg1) => {
                    const restored = restoredCropPages1.includes(pg1);
                    return (
                      <button
                        key={`crop-rst-${String(pg1)}`}
                        type="button"
                        className={restored ? 'chip-pill chip-pill--active' : 'chip-pill'}
                        onClick={() => { setRestoredCropPages1(togglePerPageCropRestore(restoredCropPages1, pg1)); }}
                      >
                        {restored ? (isAr ? `✓ ص ${String(pg1)} أصلية` : `✓ p.${String(pg1)} restored`) : (isAr ? `استعادة ص ${String(pg1)}` : `Restore p.${String(pg1)}`)}
                      </button>
                    );
                  })}
                </div>
              </details>
            )}
            {activeTool === 'collate-duplex' && targetDoc !== null && targetDoc.report.pageCount > 1 && (() => {
              const scanHealth = auditScannedBatchHealth(
                Array.from({ length: targetDoc.report.pageCount }, (_, idx) => ({ pageNumber1: idx + 1, inkCoveragePercent: 12 })),
                true,
              );
              if (!scanHealth.possibleMissingReverse) return null;
              return (
                <div className="alert-banner alert-banner--warn" role="status" style={{ marginBlockEnd: '0.5rem' }}>
                  <span>⚠ {isAr ? scanHealth.guidanceAr : scanHealth.guidanceEn}</span>
                </div>
              );
            })()}
            <details
              className="result-more-menu"
              style={{ marginBlockEnd: '0.5rem' }}
              onToggle={(e) => { setWorkflowDrawerOpen(e.currentTarget.open); }}
            >
              <summary>{isAr ? 'الموقع رفض ملفك؟ احصل على حل فوري (والفروع المؤقتة وتذكرة النقل)' : 'Website rejected your file? Get a quick fix (plus branches & job ticket)'}</summary>
              <div className="tool-panel" style={{ marginBlockStart: '0.5rem' }}>
                <div className="form-grid">
                  <label className="field">
                    <span>{isAr ? 'ما سبب رفض البوابة لملفك؟' : 'What did the portal reject?'}</span>
                    <select className="select-input" value={portalConstraint} onChange={(e) => { setPortalConstraint(e.target.value as PortalRejectionConstraint); }}>
                      <option value="file-size-limit">{isAr ? 'حجم الملف أكبر من الحد المسموح' : 'File size over limit'}</option>
                      <option value="page-dimensions-a4">{isAr ? 'مقاسات الصفحات غير موحدة (A4)' : 'Page dimensions not A4'}</option>
                      <option value="password-or-signed">{isAr ? 'الملف محمي بكلمة مرور أو توقيع' : 'Password-protected or locked'}</option>
                      <option value="missing-text-layer">{isAr ? 'الملف مصوّر ولا يقبل البحث النصي' : 'Image-only / missing text layer'}</option>
                      <option value="too-many-files">{isAr ? 'يجب رفع ملف واحد مدمج فقط' : 'Multiple files — portal wants one PDF'}</option>
                    </select>
                  </label>
                  <div className="actions-row" style={{ alignSelf: 'end', marginBlockStart: 0 }}>
                    {proposeWorkflowFromConstraint(portalConstraint, campus.targetSizeMb).steps.map((st, si) => (
                      <button key={`cst-${String(si)}`} type="button" className="btn btn--sm" onClick={() => { selectTool(st.tool); }}>
                        {isAr ? st.stepAr : st.stepEn}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="actions-row" style={{ marginBlockStart: 0 }}>
                  <button
                    type="button"
                    className="btn btn--sm"
                    onClick={() => {
                      const snap = createExperimentBranch(
                        `Branch ${String(experimentBranches.length + 1)}`,
                        activeTool,
                        `${activeTool} (${String(docs.length)} file(s))`,
                        experimentBranches.length,
                      );
                      setExperimentBranches([...experimentBranches, snap]);
                    }}
                  >
                    🌿 {isAr ? `إنشاء فرع تجريبي بالذاكرة (${String(experimentBranches.length)})` : `Fork In-Memory Branch (${String(experimentBranches.length)})`}
                  </button>
                  <button
                    type="button"
                    className="btn btn--sm"
                    onClick={() => {
                      const jsonText = serializeSettingsOnlyJobTicket(
                        activeTool,
                        docs.map((d) => d.report.pageCount),
                        { splitInterval: options.splitInterval, targetSizeMb: campus.targetSizeMb, bleedMm: designer.bleedMm },
                      );
                      const blob = new Blob([jsonText], { type: 'application/json' });
                      const url = URL.createObjectURL(blob);
                      const a = document.createElement('a');
                      a.href = url;
                      a.download = `job-ticket-${activeTool}.json`;
                      a.click();
                      window.setTimeout(() => { URL.revokeObjectURL(url); }, 10_000);
                    }}
                  >
                    🎟 {isAr ? 'حفظ تذكرة الإعدادات فقط (JSON)' : 'Save Settings-Only Job Ticket'}
                  </button>
                  {workflowDrawerOpen && (
                    <label className="btn btn--sm">
                      <span>⬆ {isAr ? 'استئناف تذكرة عمل' : 'Resume Job Ticket'}</span>
                      <input
                        type="file"
                        accept="application/json,.json"
                        style={{ display: 'none' }}
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (f !== undefined) {
                            void f.text().then((txt) => {
                              const parsed = parseSettingsOnlyJobTicket(txt);
                              setImportedTicket(parsed);
                              if (parsed !== null) selectTool(parsed.tool);
                            });
                          }
                          e.target.value = '';
                        }}
                      />
                    </label>
                  )}
                </div>
                {importedTicket !== null && (() => {
                  const check = verifyJobTicketAgainstLoadedDocs(importedTicket, docs.map((d) => d.report.pageCount));
                  return (
                    <p className={check.matches ? 'field-hint text-safe' : 'field-hint text-warn'} style={{ margin: 0 }}>
                      {check.matches
                        ? (isAr ? `✓ التذكرة مطابقة للملفات المحمّلة (${String(importedTicket.expectedFileCount)} ملف).` : `✓ Job ticket matches loaded source files (${String(importedTicket.expectedFileCount)} file(s)).`)
                        : (isAr ? `⚠ ${check.mismatchesAr.join(' · ')}` : `⚠ ${check.mismatchesEn.join(' · ')}`)}
                    </p>
                  );
                })()}
              </div>
            </details>
            {targetDoc !== null && (() => {
              const cost = getDestructiveCostPreview(activeTool);
              if (cost === null) return null;
              return (
                <div className="cost-preview-banner" role="note">
                  <strong>⚖ {isAr ? 'تأثير العملية على الملف:' : 'Impact preview before running:'}</strong>{' '}
                  <span>{isAr ? cost.summaryAr : cost.summaryEn}</span>
                  <div className="field-hint" style={{ margin: '0.2rem 0 0' }}>
                    {isAr ? cost.preserveTipAr : cost.preserveTipEn}
                  </div>
                </div>
              );
            })()}

                        {targetDoc !== null && CONFIRM_BEFORE_RUN_TOOLS.has(activeTool) && (
              <FileConfirmBanner
                fileName={targetDoc.report.fileName}
                pageCount={targetDoc.report.pageCount}
                firstPage={workspacePages.find((p) => p.documentId === targetDoc.id) ?? null}
                renderThumbnail={renderThumbnail}
                confirmed={confirmedFileKey === activeConfirmKey}
                onConfirmChange={(checked) => { setConfirmedFileKey(checked ? activeConfirmKey : null); }}
              />
            )}

            {(activeTool === 'merge' || activeTool === 'application-packet' || MULTI_DOC_TOOLS.has(activeTool)) && docs.length >= 2 && (
              <div className="multi-file-order-strip" role="region" aria-label={isAr ? 'ترتيب الملفات قبل التنفيذ' : 'File sequence before running'}>
                <span className="field-hint" style={{ margin: 0, fontWeight: 700 }}>{isAr ? 'ترتيب التنفيذ:' : 'Order:'}</span>
                {docs.map((d, dIdx) => {
                  const badge = sourceDocBadges[d.id];
                  const swapDocs = (otherIdx: number): void => {
                    setDocs((prev) => {
                      const next = [...prev];
                      const a = next[dIdx];
                      const b = next[otherIdx];
                      if (a === undefined || b === undefined) return prev;
                      next[dIdx] = b;
                      next[otherIdx] = a;
                      if (activeTool === 'merge') {
                        const reorderedPages: PageReference[] = [];
                        for (const item of next) {
                          reorderedPages.push(...pagesHistory.value.filter((p) => p.documentId === item.id));
                        }
                        if (reorderedPages.length === pagesHistory.value.length) {
                          pagesHistory.set(reorderedPages);
                        }
                      }
                      return next;
                    });
                  };
                  return (
                    <span key={`ord-${d.id}`} className="order-strip-pill">
                      {dIdx > 0 && (
                        <button type="button" className="icon-btn" aria-label={isAr ? 'تقديم الملف' : 'Move file earlier'} onClick={() => { swapDocs(dIdx - 1); }}>
                          {isAr ? '→' : '←'}
                        </button>
                      )}
                      <span className="source-doc-tab" style={{ background: badge?.colorHex ?? '#0369a1' }}>{badge?.letter ?? String(dIdx + 1)}</span>
                      <span>({String(d.report.pageCount)}p)</span>
                      {dIdx < docs.length - 1 && (
                        <button type="button" className="icon-btn" aria-label={isAr ? 'تأخير الملف' : 'Move file later'} onClick={() => { swapDocs(dIdx + 1); }}>
                          {isAr ? '←' : '→'}
                        </button>
                      )}
                      {dIdx < docs.length - 1 && <span aria-hidden="true" style={{ opacity: 0.55 }}>→</span>}
                    </span>
                  );
                })}
              </div>
            )}

            {docs.length > 0 && (() => {
              const totalPg = activeTool === 'merge' ? workspacePages.length : (targetDoc?.report.pageCount ?? docs.reduce((s, d) => s + d.report.pageCount, 0));
              const totalB = docs.reduce((s, d) => s + d.report.fileSizeBytes, 0);
              const etaNote = estimateHeavyJobDuration(activeTool, totalPg, prefs.defaultDigits, isAr);
              const memWarn = evaluateDeviceMemoryWarning({
                totalBytes: totalB,
                totalPages: totalPg,
                isMobileOrConstrained: capabilities.isIOSSafari || capabilities.maxWorkers <= 1,
                digitStyle: prefs.defaultDigits,
                isAr,
              });
              return (
                <>
                  {etaNote !== null && (
                    <div className="alert-banner alert-banner--info" role="status" style={{ marginBlockEnd: '0.45rem' }}>
                      <Icon name="sliders" size={15} />
                      <span>{etaNote}</span>
                    </div>
                  )}
                  {memWarn !== null && (
                    <div className="alert-banner alert-banner--warn" role="alert" style={{ marginBlockEnd: '0.45rem' }}>
                      <Icon name="alert" size={15} />
                      <span>{memWarn}</span>
                    </div>
                  )}
                </>
              );
            })()}
            {activeTool !== 'desktop-batch' && activeTool !== 'bayan-arabic-studio' && activeTool !== 'drawing-measure' && (
              <>
                <p className="job-plan-summary" role="status">
                  ▸ {buildConcreteJobSummary({
                    activeTool,
                    toolLabel: toolLabelById.get(activeTool) ?? activeTool,
                    docCount: docs.length,
                    totalPages: activeTool === 'merge' ? workspacePages.length : docs.reduce((s, d) => s + d.report.pageCount, 0),
                    totalBytes: docs.reduce((s, d) => s + d.report.fileSizeBytes, 0),
                    targetSizeMb: campus.targetSizeMb,
                    splitKind: options.splitKind,
                    splitRangeExpr: options.splitRangeExpr,
                    splitInterval: options.splitInterval,
                    isAr,
                  })}
                </p>
                <div className="actions-row sticky-action-bar">
                <button type="button" className="btn btn--primary" disabled={!canRunPrimaryAction} onClick={() => { void executeTool(false); }}>{primaryActionLabel}</button>
                {docs.length > 0 && (() => {
                  const batchInfo = computeBatchSummary(
                    docs.map((d) => ({ pageCount: d.report.pageCount, fileSizeBytes: d.report.fileSizeBytes })),
                    activeTool === 'merge' ? workspacePages.length : undefined,
                  );
                  return (
                    <span className="meta-chip batch-summary-chip" aria-label={isAr ? 'ملخص الدفعة' : 'Batch summary'}>
                      {isAr ? batchInfo.labelAr : batchInfo.labelEn}
                    </span>
                  );
                })()}
                <button
                  type="button"
                  className="btn btn--sm mobile-drawer-toggle"
                  aria-expanded={mobileSettingsDrawerOpen}
                  onClick={() => { setMobileSettingsDrawerOpen((v) => !v); }}
                >
                  {mobileSettingsDrawerOpen ? (isAr ? 'إخفاء الإعدادات' : 'Hide settings') : (isAr ? 'درج الإعدادات' : 'Settings drawer')}
                </button>
                {activeJobId !== null && <button type="button" className="btn" onClick={() => { pdfWorkerPool.cancel(activeJobId); }}>{dict.actions.cancel}</button>}
                {(docs.length > 0 || images.length > 0 || scannerFrames.length > 0 || receipts.length > 0 || idFront !== null || idBack !== null) && (
                  <button type="button" className="btn" onClick={() => { void clearWorkspace(); }}>{dict.actions.clearAll}</button>
                )}
              </div>
              </>
            )}

            <div className="unified-status-area" aria-live="assertive" role="status">
              {disabledReason !== null && !(docs.length === 0 && !hideDropzone && activeTool !== 'images-to-pdf') && activeTool !== 'desktop-batch' && activeTool !== 'bayan-arabic-studio' && activeTool !== 'drawing-measure' && (
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }} role="status">
                  <p className="field-hint" style={{ margin: 0 }}>ℹ {disabledReason}</p>
                  {!hideDropzone && (docs.length === 0 || ((activeTool === 'visual-diff' || activeTool === 'replace-page' || activeTool === 'collate-duplex' || activeTool === 'translated-layout-check') && docs.length < 2)) ? (
                    <button type="button" className="btn btn--sm" onClick={() => { fileInputRef.current?.click(); }}>
                      + {isAr ? 'افتح ملفاً الآن' : 'Open file now'}
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="btn btn--sm"
                      onClick={() => {
                        const target = document.querySelector<HTMLElement>('.tool-panel input:not([disabled]), .tool-panel textarea:not([disabled]), .tool-panel select:not([disabled])');
                        target?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                        target?.focus();
                      }}
                    >
                      {isAr ? 'الانتقال للحقل المطلوب' : 'Jump to required input'}
                    </button>
                  )}
                </div>
              )}
              {multiFileZipNotice !== null && canRunPrimaryAction && (
                <div className="alert-banner alert-banner--info" role="status">
                  <Icon name="file" size={16} />
                  <span>{multiFileZipNotice}</span>
                </div>
              )}
              {progress !== null && (() => {
                const phaseInfo = mapWorkerStageToPhase(progressStageKey, progress);
                return (
                  <div>
                    <div className={stopProgressMotion ? 'progress-bar-track progress-bar-track--static' : 'progress-bar-track'} role="progressbar" aria-label={isAr ? 'تقدم المعالجة المحلية' : 'Local processing progress'} aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress}>
                      <div className="progress-bar-fill" style={{ inlineSize: `${String(progress)}%`, transition: stopProgressMotion ? 'none' : undefined }} />
                    </div>
                    <p className="field-hint tabular-num">
                      <strong>{isAr ? phaseInfo.labelAr : phaseInfo.labelEn}</strong> · {formatDisplayDigits(progress, prefs.defaultDigits)}%
                      {(() => {
                        const pgCounter = computePerPageProgressCounter(progress, targetDoc?.report.pageCount ?? workspacePages.length);
                        return pgCounter !== null ? ` · ${isAr ? pgCounter.labelAr : pgCounter.labelEn}` : '';
                      })()}
                      {(() => {
                        const liveEta = estimateRemainingProcessing(
                          Date.now() - jobStartedAtRef.current,
                          progress,
                          targetDoc?.report.pageCount ?? workspacePages.length,
                        );
                        if (liveEta !== null) return ` • ${isAr ? liveEta.labelAr : liveEta.labelEn}`;
                        if (etaSeconds !== null && etaSeconds > 0) {
                          return ` • ${isAr ? `الوقت المتبقي التقريبي: ~${String(etaSeconds)} ثانية` : `Estimated remaining: ~${String(etaSeconds)}s`}`;
                        }
                        return '';
                      })()}
                    </p>
                  </div>
                );
              })()}
              {errorMsg !== null && (() => {
                const rescue = buildErrorRescueCard(errorMsg);
                const recoveryActions = getFailureRecoveryActions(activeTool, errorMsg);
                return (
                  <div className="alert-banner alert-banner--danger" role="alert" style={{ flexDirection: 'column', alignItems: 'stretch' }}>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.5rem', flexWrap: 'wrap' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem' }}>
                        <Icon name="alert" size={18} />
                        <span>{isAr ? rescue.causeAr : rescue.causeEn}</span>
                      </div>
                      {rescue.fixTool !== null && (
                        <button
                          type="button"
                          className="btn btn--sm btn--primary"
                          onClick={() => { const t = rescue.fixTool; if (t !== null) { setErrorMsg(null); selectTool(t); } }}
                        >
                          🔧 {isAr ? rescue.fixLabelAr : rescue.fixLabelEn}
                        </button>
                      )}
                      <a
                        href={buildPrivateProblemReportUrl({ appVersion: APP_VERSION, toolId: activeTool, locale, errorSummary: errorMsg })}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="btn btn--sm"
                      >
                        {isAr ? 'الإبلاغ عن المشكلة' : 'Report Problem'}
                      </a>
                    </div>
                    {recoveryActions.length > 0 && (
                      <div className="actions-row" style={{ marginBlockStart: '0.45rem' }}>
                        {recoveryActions.map((act) => (
                          <button
                            key={act.targetTool}
                            type="button"
                            className="btn btn--sm btn--primary"
                            onClick={() => { setErrorMsg(null); selectTool(act.targetTool); }}
                          >
                            ➜ {isAr ? act.labelAr : act.labelEn}
                          </button>
                        ))}
                      </div>
                    )}
                    {failedRecovery !== null && targetDoc !== null && (
                      <div className="actions-row" style={{ marginBlockStart: '0.45rem' }}>
                        <span className="field-hint" style={{ margin: 0 }}>
                          {isAr ? '✓ تم الاحتفاظ بخياراتك في الذاكرة.' : '✓ Your tool options were preserved in memory.'}
                        </span>
                        <button
                          type="button"
                          className="btn btn--sm"
                          onClick={() => {
                            const pg = failedRecovery.failingPage1 ?? 1;
                            updateOption('splitKind', 'ranges');
                            updateOption('splitRangeExpr', String(pg));
                            setErrorMsg(null);
                            selectTool('split');
                          }}
                        >
                          🔁 {isAr ? `تجربة الصفحة ${String(failedRecovery.failingPage1 ?? 1)} وحدها` : `Retry page ${String(failedRecovery.failingPage1 ?? 1)} alone`}
                        </button>
                      </div>
                    )}
                  </div>
                );
              })()}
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
              onOpenQuickViewer={(fileName, buf, initialPage) => { setViewerTarget({ fileName, buffer: buf, ...(initialPage !== undefined ? { initialPage } : {}) }); }}
              onJumpToFixTool={(targetTool) => {
                if (targetTool === 'split-by-size') {
                  updateEveryday('splitMaxSizeMb', campus.targetSizeMb);
                }
                selectTool(targetTool);
              }}
              onContinueWithArtifact={(fileName, buf, mode, nextTool) => { void handleContinueWithArtifact(fileName, buf, mode).then(() => { if (nextTool !== undefined) selectTool(nextTool); }); }}
              onArtifactDownloaded={() => { setHasUndownloadedOutput(false); }}
              onRepeatOnAnotherFile={() => { void handleRepeatOnAnotherFile(); }}
              onStartOver={() => { void clearWorkspace(); }}
            />
          )}
          {sessionOutputs.length > 0 && (
            <details className="card session-tray" open={result === null}>
              <summary className="popover-title" style={{ cursor: 'pointer', marginBlockEnd: '0.45rem' }}>
                🗂 {isAr ? `المخرجات السابقة في الجلسة (${String(sessionOutputs.length)})` : `Prior session outputs (${String(sessionOutputs.length)})`}
              </summary>
              <ul className="doc-list">
                {sessionOutputs.map((item, idx) => (
                  <li key={item.id} className="doc-item">
                    <span>
                      <span className="badge-pill" style={{ marginInlineEnd: '0.4rem' }}>v{String(sessionOutputs.length - idx)}</span>
                      <strong><bdi>{item.fileName}</bdi></strong> ({formatBytes(item.byteLength)})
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
            </details>
          )}
        </main>
      </div>

      <AppFooter
        appVersion={APP_VERSION}
        activeTool={activeTool}
        lastError={errorMsg}
        lastStage={progressStageKey || null}
        approxFileBytes={targetDoc?.report.fileSizeBytes ?? 0}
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

      {windowDragActive && (
        <div className="window-drop-overlay" aria-live="polite">
          <div className="window-drop-card">
            <Icon name="file" size={36} />
            <h2 style={{ margin: '0.5rem 0 0.25rem' }}>{isAr ? 'أفلت ملفاتك في أي مكان' : 'Drop your files anywhere'}</h2>
            <p className="field-hint" style={{ margin: 0 }}>{isAr ? 'تُفتح وتُعالج محلياً 100% دون رفعها للإنترنت' : 'Opened and processed 100% locally — zero uploads'}</p>
          </div>
        </div>
      )}

      <ShortcutsModal open={shortcutsOpen} onClose={() => { setShortcutsOpen(false); }} />

      <CommandPalette open={paletteOpen} items={commandItems} onSelectToolById={selectTool} onClose={() => { setPaletteOpen(false); }} />
      <LightboxModal page={zoomPageObj} pageNumber={(zoomIndex ?? 0) + 1} renderHighRes={renderHighRes} onClose={() => { setZoomIndex(null); }} />
      <QuickViewerModal fileName={viewerTarget?.fileName ?? ''} buffer={viewerTarget?.buffer ?? null} {...(viewerTarget?.initialPage !== undefined ? { initialPage: viewerTarget.initialPage } : {})} onClose={() => { setViewerTarget(null); }} />
      {beforeAfterBuffers !== null && (
        <BeforeAfterSlider beforeBuffer={beforeAfterBuffers.before} afterBuffer={beforeAfterBuffers.after} onClose={() => { setBeforeAfterBuffers(null); }} />
      )}
    </div>
  );
}
