import {
  Suspense,
  lazy,
  useCallback,
  useEffect,
  useLayoutEffect,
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
  forgetRestoredFiles,
  loadSessionLayout,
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
  type PdfToolboxErrorCode,
  type SupportedImageMime,
} from '@core/types';
import type { SavedPipeline, ScannerFilter, ScannerImageFrame } from '@core/types.campus';
import type { PortfolioImageItem } from '@core/types.designer';
import type { AttachmentUploadItem, ReceiptEntryInput } from '@core/types.everyday';
import type { DesktopBatchProgress } from '@core/types.securityAndBatch';

import { isPanelOnlyTool, type ActiveWorkspaceTool, type PanelOperation, type UnifiedToolOperation } from '@core/types.unified';
import { buildSettingsLink, decodeSettingsFromLink, encodeSettingsForLink, readSettingsParam, type SettingsGroups } from '@core/utils/settingsLink';
import { getSourceDocBadge, mapWorkerStageToPhase, truncateFilenamePreserveExt, type SourceDocBadge } from '@core/utils/docIdentity';
import { localizeToolboxError, toolboxErrorCodeOf } from '@core/utils/errorLocalizer';
import { getErrorFixActions } from '@core/utils/errorFixActions';
import { getCommandShortcutHint } from '@core/utils/i18nHelpers';
import { getPrimaryToolFor, getToolEntry, getVisibleSidebarToolCount, TOOL_JOB_GROUPS, TOOL_REGISTRY, type ToolAudienceFilter } from '@core/registry/toolRegistry';
import {
  detectSupportedImageMime,
  INITIAL_CAMPUS,
  INITIAL_DESIGNER,
  INITIAL_EVERYDAY,
  INITIAL_OPTIONS,
  INITIAL_STAGE5,
  INITIAL_STAGE6,
} from '@core/state/workspaceDefaults';
import { hasPersonalSettings, resetPersonalSettings } from '@core/state/linkRules';
import { formatBytes } from '@core/utils/formatBytes';
import { PdfToolboxDomainError } from '@core/errors';
import { EMPTY_PERSONAL_PROFILE, fillFromProfile, loadPersonalProfile, savePersonalProfile, type SavedPersonalProfile } from '@core/utils/personalProfileStore';
import { loadSavedPipelines, savePipelines } from '@core/utils/pipelineStorage';
import { containsArabicScript, getLocalIsoDate } from '@core/utils/securityUtils';
import { CONFIRM_BEFORE_RUN_TOOLS } from '@core/utils/toolLimitsAndRecovery';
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
  applyPlainLanguageText,
  buildConcreteJobSummary,
  buildErrorRescueCard,
  detectSmartDropSuggestion,
  ERRAND_RECIPES,
  NESTED_DRAWER_DIRECTORY,
  openIndexedDrawerById,
  type ErrandRecipeSpec,
  type SmartDropSuggestion,
} from '@core/utils/uxPolishBatch1Utils';
import {
  detectSidewaysPages,
  tourStep,
  loadActiveWorkspaceProfile,
  loadSpotlightDismissed,
  saveActiveWorkspaceProfile,
  saveSpotlightDismissed,
  WORKSPACE_PROFILES,
  type WorkspaceProfileId,
} from '@core/utils/uxPolishBatch2Utils';
import {
  computePerPageProgressCounter,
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
import { canPasteFiles, readClipboardFiles, useClipboardIngest } from '@ui/hooks/useClipboardIngest';
import type { SearchSetup } from '@core/utils/searchSetup';
import { TOOLS_WITHOUT_SAMPLE } from '@core/utils/sampleTools';
import { usePowerShortcuts } from '@ui/hooks/usePowerShortcuts';
import {
  createFailureRecoveryContext,
  estimateRemainingProcessing,
  formatDistinctFilenames,
  type FailedJobRecoveryContext,
} from '@core/utils/workspaceUxUtils';
import { buildPrivateProblemReportUrl } from '@core/utils/issueReportUrl';
import {
  ACCENT_PRESETS,
  CURRENT_WHATS_NEW_VERSION,
  loadAccentPreset,
  loadThemePreference,
  isValidTool,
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
  keepOwnSettings,
  loadPersistedToolSettings,
  savePersistedToolSettings,
  type PersistedToolSettings,
} from '@core/utils/toolSettingsStore';
import { pdfWorkerPool } from '@core/workers/workerPool';
import { useI18n } from '@i18n/I18nProvider';
import { offlineGuard, type OfflineGuardState } from '@pwa/offlineGuard';
import { PUBLIC_ADDRESS, inAndroidApp, receiveAndroidFiles } from '@pwa/androidApp';
import { registerPwaFileLaunchConsumer } from '@pwa/shareTarget';
import { BeforeAfterSlider } from '@ui/components/BeforeAfterSlider';
import type { CampusOptionsState } from '@ui/components/CampusToolPanels';
import { CommandPalette, type CommandPaletteItem } from '@ui/components/CommandPalette';
import type { EverydayOptionsState } from '@ui/components/EverydayToolPanels';
import type { Stage5OptionsState } from '@ui/components/StudentToolPanels';
import { ToolSidebar } from '@ui/components/ToolSidebar';
import { ReadToolAloudButton, canReadAloud, readToolAloud } from '@ui/components/UnifiedToolFrame';
import { ToolMoreMenu } from '@ui/components/ToolMoreMenu';
import { TourBar } from '@ui/components/TourBar';
import type { DesignerOptionsState } from '@ui/components/DesignerToolPanels';
import type { Stage6OptionsState } from '@ui/components/TeacherToolPanels';
import { FileList } from '@ui/components/FileList';
import { InspectionAlerts } from '@ui/components/InspectionAlerts';
import { AppFooter } from '@ui/components/AppFooter';
import { BrandLogo } from '@ui/components/BrandLogo';
import { Icon } from '@ui/components/Icon';
import { EmptyStateIllustration, ErrorIllustration } from '@ui/components/EmptyStateIllustration';
import { FileConfirmBanner } from '@ui/components/FileConfirmBanner';
import { PairedDocSlots } from '@ui/components/PairedDocSlots';
import { ShortcutsModal } from '@ui/components/ShortcutsModal';
import { StyleGuideView } from '@ui/components/StyleGuideView';
import { WelcomeRoleCard } from '@ui/components/WelcomeRoleCard';
import { IntentHome } from '@ui/components/IntentHome';
import { FileStartPanel, PictureStartPanel, type PictureTool } from '@ui/components/FileStartPanel';
import { MenuTabs, type MenuTab } from '@ui/components/MenuTabs';
import { MoreSettings } from '@ui/components/MoreSettings';
import { LightboxModal } from '@ui/components/LightboxModal';
import { PanicClearButton } from '@ui/components/PanicClearButton';
import { PrivacyBadge } from '@ui/components/PrivacyBadge';
import { QuickViewerModal } from '@ui/components/QuickViewerModal';
import { forgetCheckedFile } from '@ui/utils/directionCheck';
import { downloadBlob, triggerArtifactDownload } from '@ui/utils/safeDownload';
import { ToolPanel, type ToolOptionsState } from '@ui/components/ToolPanel';
import { useFileKeeping } from '@ui/hooks/useFileKeeping';
import { useUndoRedo } from '@ui/hooks/useUndoRedo';
import { buildToolOperation, type LoadedDocument } from '@ui/workspace/buildToolOperation';


const APP_VERSION = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : CURRENT_WHATS_NEW_VERSION;
const GENERATOR_TOOLS = new Set<ActiveWorkspaceTool>(TOOL_REGISTRY.filter((t) => t.isGenerator === true).map((t) => t.id));
const READ_ONLY_TOOLS = new Set<ActiveWorkspaceTool>(TOOL_REGISTRY.filter((t) => t.isReadOnly === true).map((t) => t.id));
const MULTI_DOC_TOOLS = new Set<ActiveWorkspaceTool>(TOOL_REGISTRY.filter((t) => t.isMultiDoc === true).map((t) => t.id));
const SAME_PAGE_COMPARE_TOOLS = new Set<ActiveWorkspaceTool>(TOOL_REGISTRY.filter((t) => t.supportsBeforeAfter === true).map((t) => t.id));

/** Fingers, not a mouse: phones and tablets hear "tap", not "drag" or "press Ctrl". */
const IS_TOUCH_DEVICE = typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;

function makeJobId(): JobId {
  return asJobId(`job-${String(Date.now())}-${Math.random().toString(36).slice(2, 8)}`);
}

/** The few settings that are remembered on this device between visits. */
function persistedPart(from: {
  readonly options: Partial<ToolOptionsState> | undefined;
  readonly campus: Partial<CampusOptionsState> | undefined;
  readonly everyday: Partial<EverydayOptionsState> | undefined;
}): PersistedToolSettings {
  const all = {
    compressionPreset: from.options?.compressionPreset,
    imageDpi: from.options?.exportImageDpi,
    grayscaleDpi: from.everyday?.grayscaleDpi,
    ocrDpi: from.campus?.ocrDpi,
    targetSizeMb: from.campus?.targetSizeMb,
    cropPaddingPt: from.campus?.cropPaddingPt,
    cropUniformAllPages: from.campus?.cropUniformAllPages,
    stampSealStyle: from.everyday?.stampSealStyle,
  };
  return Object.fromEntries(Object.entries(all).filter(([, value]) => value !== undefined));
}

interface ContinueSnapshot {
  readonly files: readonly File[];
  /** The page list as it was: which file each page came from, its order and its rotation. */
  readonly pages: readonly { readonly fileIndex: number; readonly page: PageReference }[];
  readonly selectedFileIndex: number;
  readonly result: OperationResult | null;
  readonly tool: ActiveWorkspaceTool;
}

const SETTINGS_LINK_DEFAULTS: SettingsGroups = {
  o: INITIAL_OPTIONS,
  c: INITIAL_CAMPUS,
  e: INITIAL_EVERYDAY,
  s5: INITIAL_STAGE5,
  s6: INITIAL_STAGE6,
  d: INITIAL_DESIGNER,
};

/** Runs once the parts beside it, which are loaded on their own, are really on the page. */
function WhenThere({ run }: { readonly run: () => void }) {
  useEffect(run, [run]);
  return null;
}

const loadResultCard = () => import('@ui/components/ResultCard');
const PICTURES = 'image/jpeg,image/png,image/webp';
const isOfficeFile = (name: string): boolean => /\.(?:docx|xlsx|pptx)$/i.test(name);
const ResultCard = lazy(() => loadResultCard().then((m) => ({ default: m.ResultCard })));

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

  const [openingStudio, setOpeningStudio] = useState(() => typeof window === 'undefined' || !new URLSearchParams(window.location.search).has('tool'));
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
  const [reportRequests, setReportRequests] = useState(0);
  const [headerMenuOpen, setHeaderMenuOpen] = useState(false);
  // A tap beside the menu or Escape closes it.
  useEffect(() => {
    if (!headerMenuOpen) return;
    const onPointer = (e: globalThis.PointerEvent): void => {
      if (e.target instanceof Element && e.target.closest('.privacy-widget, .phone-bottom-bar') === null) setHeaderMenuOpen(false);
    };
    const onKey = (e: KeyboardEvent): void => { if (e.key === 'Escape') setHeaderMenuOpen(false); };
    window.addEventListener('pointerdown', onPointer);
    window.addEventListener('keydown', onKey);
    return () => { window.removeEventListener('pointerdown', onPointer); window.removeEventListener('keydown', onKey); };
  }, [headerMenuOpen]);
  const resultRef = useRef<HTMLDivElement | null>(null);
  // Set only by Run: opening an earlier result again (Undo) must not move the page.
  const [jumpToResult, setJumpToResult] = useState(false);
  const showResult = useCallback(() => {
    if (!jumpToResult) return;
    setJumpToResult(false);
    const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    resultRef.current?.scrollIntoView({ block: 'start', behavior: calm ? 'auto' : 'smooth' });
  }, [jumpToResult]);
  const [menuTab, setMenuTab] = useState<MenuTab>('look');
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
  const [homeGridOpen, setHomeGridOpen] = useState(false);
  const [fileStart, setFileStart] = useState(false);
  const wasStudioHomeRef = useRef(false);
  const prevDocCountRef = useRef(0);
  const [recentSheetOpen, setRecentSheetOpen] = useState(false);
  const [toolsSheetOpen, setToolsSheetOpen] = useState(false);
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
  const [tourOpen, setTourOpen] = useState(() => !loadSpotlightDismissed());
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
  const [startPhoto, setStartPhoto] = useState<File | null>(null);
  const [rescuedPhoto, setRescuedPhoto] = useState<{ readonly buffer: ArrayBuffer; readonly fileName: string } | null>(null);
  // Everyday 08: Local Auto-Clear Timer for shared computers (0 = off, else minutes)
  const [autoClearMinutes, setAutoClearMinutes] = useState<0 | 10 | 30>(0);
  const [autoClearRemainingSec, setAutoClearRemainingSec] = useState<number | null>(null);

  // Suggestion 6 (v5.9): settings shared in a link (?tool=…&s=…), checked against the defaults.
  const [linkSettings] = useState(() =>
    typeof window === 'undefined' ? {} : decodeSettingsFromLink(readSettingsParam(window.location.search), SETTINGS_LINK_DEFAULTS),
  );
  const [linkCopied, setLinkCopied] = useState(false);
  const [options, setOptions] = useState<ToolOptionsState>(() => {
    const saved = loadPersistedToolSettings();
    return {
      ...INITIAL_OPTIONS,
      ...(saved.compressionPreset !== undefined ? { compressionPreset: saved.compressionPreset } : {}),
      ...(saved.imageDpi !== undefined ? { exportImageDpi: saved.imageDpi } : {}),
      ...(linkSettings.o as Partial<ToolOptionsState> | undefined),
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
      ...(linkSettings.c as Partial<CampusOptionsState> | undefined),
    };
  });
  const [everyday, setEveryday] = useState<EverydayOptionsState>(() => {
    const saved = loadPersistedToolSettings();
    return {
      ...INITIAL_EVERYDAY,
      ...(saved.grayscaleDpi !== undefined ? { grayscaleDpi: saved.grayscaleDpi } : {}),
      ...(saved.stampSealStyle !== undefined ? { stampSealStyle: saved.stampSealStyle } : {}),
      ...(linkSettings.e as Partial<EverydayOptionsState> | undefined),
    };
  });
  const [stage5, setStage5] = useState<Stage5OptionsState>(() => ({ ...INITIAL_STAGE5, ...(linkSettings.s5 as Partial<Stage5OptionsState> | undefined) }));
  const [stage6, setStage6] = useState<Stage6OptionsState>(() => ({ ...INITIAL_STAGE6, ...(linkSettings.s6 as Partial<Stage6OptionsState> | undefined) }));
  const [workspaceResetCount, setWorkspaceResetCount] = useState(0);
  const [typedTextResetCount, setTypedTextResetCount] = useState(0);
  const [designer, setDesigner] = useState<DesignerOptionsState>(() => ({ ...INITIAL_DESIGNER, ...(linkSettings.d as Partial<DesignerOptionsState> | undefined) }));

  const copySettingsLink = useCallback(() => {
    const encoded = encodeSettingsForLink({ o: options, c: campus, e: everyday, s5: stage5, s6: stage6, d: designer }, SETTINGS_LINK_DEFAULTS);
    const link = buildSettingsLink(inAndroidApp() ? PUBLIC_ADDRESS : window.location.href, activeTool, encoded);
    void navigator.clipboard
      .writeText(link)
      .then(() => {
        setLinkCopied(true);
        window.setTimeout(() => { setLinkCopied(false); }, 2500);
      })
      .catch(() => { window.prompt(isAr ? 'انسخ الرابط:' : 'Copy the link:', link); });
  }, [options, campus, everyday, stage5, stage6, designer, activeTool, isAr]);

  const [ownToolSettings] = useState(loadPersistedToolSettings);
  useEffect(() => {
    const current = persistedPart({ options, campus, everyday });
    const fromLink = persistedPart({
      options: linkSettings.o,
      campus: linkSettings.c,
      everyday: linkSettings.e,
    });
    savePersistedToolSettings(keepOwnSettings(current, ownToolSettings, fromLink));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only the eight saved settings matter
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
  // Suggestion 13: after "Continue with another tool" replaces your file with the result, one tap
  // brings back the file you had and the result you were looking at.
  const [undoContinue, setUndoContinue] = useState<ContinueSnapshot | null>(null);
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
  // The type of the last error, used to offer the right fix button (suggestion 14).
  const [errorCode, setErrorCode] = useState<PdfToolboxErrorCode | null>(null);
  useEffect(() => { if (errorMsg === null) setErrorCode(null); }, [errorMsg]);
  const jobStartedAtRef = useRef<number>(0);
  /** How long the job had been running at the last step of its progress. */
  const [jobElapsedMs, setJobElapsedMs] = useState(0);
  const undoToastTimerRef = useRef<number | null>(null);
  const [desktopBatchProgress, setDesktopBatchProgress] = useState<DesktopBatchProgress | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const globalFontInputRef = useRef<HTMLInputElement | null>(null);
  const docsRef = useRef<readonly LoadedDocument[]>(docs);
  // Before any other effect of the same update, so that they all see the new list.
  useLayoutEffect(() => { docsRef.current = docs; }, [docs]);

  const targetDoc = useMemo(() => docs.find((d) => d.id === selectedDocId) ?? docs[0] ?? null, [docs, selectedDocId]);
  const sourceDocBadges = useMemo(() => {
    const map: Record<string, SourceDocBadge> = {};
    // One file needs no letter to tell it apart.
    if (docs.length > 1) docs.forEach((d, idx) => { map[d.id] = getSourceDocBadge(idx); });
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
      window.PdfStationApp?.theme(resolved === 'dark');

      const preset = ACCENT_PRESETS.find((p) => p.id === accentId) ?? ACCENT_PRESETS[0];
      if (preset !== undefined) {
        const root = document.documentElement.style;
        root.setProperty('--accent-primary', resolved === 'dark' ? preset.darkPrimary : preset.lightPrimary);
        root.setProperty('--accent-strong', resolved === 'dark' ? preset.darkStrong : preset.lightStrong);
        root.setProperty('--accent-on-primary', resolved === 'dark' ? (preset.darkOnPrimary ?? '#09201e') : (preset.lightOnPrimary ?? '#ffffff'));
        root.setProperty('--accent-focus', resolved === 'dark' ? preset.darkPrimary : preset.lightStrong);
      }
    };
    applyAppearance();

    if (themePref === 'system' && typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
      const mq = window.matchMedia('(prefers-color-scheme: dark)');
      mq.addEventListener('change', applyAppearance);
      return () => { mq.removeEventListener('change', applyAppearance); };
    }
    return undefined;
  }, [accentId, themePref]);

  // Only a choice is remembered. Until then the page follows the phone or computer.
  const chooseTheme = useCallback((mode: ThemePreference) => { saveThemePreference(mode); setThemePref(mode); }, []);
  const cycleThemePref = useCallback(() => {
    chooseTheme(themePref === 'dark' ? 'light' : themePref === 'light' ? 'system' : 'dark');
  }, [chooseTheme, themePref]);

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
    setFileStart(false);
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

  const lastFilledProfileRef = useRef<SavedPersonalProfile>(EMPTY_PERSONAL_PROFILE);
  const fillFormsFromProfile = useCallback((profile: SavedPersonalProfile) => {
    if (!profile.enabled) return;
    const before = lastFilledProfileRef.current;
    lastFilledProfileRef.current = profile;
    setCampus((prev) => ({
      ...prev,
      coverUniversity: fillFromProfile(prev.coverUniversity, INITIAL_CAMPUS.coverUniversity, before.university, profile.university),
      coverDepartment: fillFromProfile(prev.coverDepartment, INITIAL_CAMPUS.coverDepartment, before.department, profile.department),
      coverStudentName: fillFromProfile(prev.coverStudentName, '', before.fullName, profile.fullName),
      coverStudentId: fillFromProfile(prev.coverStudentId, '', before.idNumber, profile.idNumber),
      coverInstructor: fillFromProfile(prev.coverInstructor, '', before.instructor, profile.instructor),
    }));
    setStage5((prev) => ({
      ...prev,
      thesisUniversity: fillFromProfile(prev.thesisUniversity, '', before.university, profile.university),
      thesisDepartment: fillFromProfile(prev.thesisDepartment, '', before.department, profile.department),
      thesisStudentName: fillFromProfile(prev.thesisStudentName, '', before.fullName, profile.fullName),
      thesisStudentId: fillFromProfile(prev.thesisStudentId, '', before.idNumber, profile.idNumber),
      thesisSupervisor: fillFromProfile(prev.thesisSupervisor, '', before.instructor, profile.instructor),
    }));
  }, []);

  useEffect(() => {
    savePersonalProfile(personalProfile);
    fillFormsFromProfile(personalProfile);
  }, [fillFormsFromProfile, personalProfile]);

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
    /** Returns the new document id of each file, or null for one that did not load. */
    async (files: readonly File[]): Promise<readonly (DocumentId | null)[]> => {
      setErrorMsg(null);
      setFailedRecovery(null);
      setResult(null);
      const loadedIds: (DocumentId | null)[] = [];
      const newlyBackedUp: { readonly id: DocumentId; readonly fileName: string; readonly blob: Blob; readonly alreadyInOpfs: boolean }[] = [];

      for (const file of files) {
        loadedIds.push(null);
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
            loadedIds[loadedIds.length - 1] = docId;
            pagesHistory.set((prev) => {
              const added: PageReference[] = [];
              for (let p = 0; p < loadedEntry.report.pageCount; p += 1) added.push({ documentId: docId, sourcePageIndex: p, rotation: 0 });
              return [...prev, ...added];
            });
          } catch (err) {
            // Say why in the user's language, and keep the type so the right fix button shows.
            setErrorMsg(`${file.name}: ${localizeToolboxError(err, locale)}`);
            setErrorCode(toolboxErrorCodeOf(err));
          }
        } else {
          const imgMime = detectSupportedImageMime(file);
          if (imgMime !== null) {
            const buffer = await file.arrayBuffer();
            const id = `img-${String(Date.now())}-${Math.random().toString(36).slice(2, 7)}`;
            newlyBackedUp.push({ id: asDocumentId(id), fileName: file.name, blob: new Blob([buffer], { type: imgMime }), alreadyInOpfs: false });
            setImages((prev) => [...prev, { id, fileName: file.name, mimeType: imgMime, buffer }]);
          } else {
            setErrorMsg(/\.(?:doc|xls|ppt)$/i.test(file.name)
              ? (isAr ? `الملف "${file.name}" بصيغة Office القديمة. افتحه واحفظه بصيغة docx أو xlsx أو pptx ثم أعد المحاولة.` : `“${file.name}” is in the old Office format. Open it, save it as docx, xlsx or pptx, and try again.`)
              : (isAr ? `لا يمكن فتح "${file.name}". افتح ملف PDF، أو صورة JPG أو PNG أو WebP، أو ملف Word أو Excel أو PowerPoint.` : `“${file.name}” cannot be opened. Open a PDF, a JPG, PNG or WebP picture, or a Word, Excel or PowerPoint file.`));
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
      return loadedIds;
    },
    [capabilities.opfsThresholdBytes, isAr, locale, pagesHistory, prefs.documentDirection, prefs.enableSessionBackup],
  );

  /** True while the start page is open and nothing has been chosen yet. */
  const atStartRef = useRef(false);
  /** Files from the picker, a drop, the clipboard or another app. Word, Excel and PowerPoint files go to the tool that turns them into a PDF. */
  const takeFiles = useCallback((files: readonly File[]): void => {
    const [office] = files.filter((f) => isOfficeFile(f.name));
    if (office !== undefined && files.every((f) => isOfficeFile(f.name))) {
      setErrorMsg(null);
      void office.arrayBuffer().then((buffer) => {
        selectTool('office-to-pdf');
        setOfficeFile({ fileName: office.name, buffer });
        updateEveryday('officeFileName', office.name);
        if (files.length > 1) setClipboardNotice(isAr ? `تُحوَّل ملفات Word وExcel وPowerPoint واحداً واحداً. نبدأ بالملف: ${office.name}` : `Word, Excel and PowerPoint files are turned into PDFs one at a time. Starting with ${office.name}`);
      });
      return;
    }
    const pictures = files.length > 1 && files.every((f) => detectSupportedImageMime(f) !== null);
    if (pictures && atStartRef.current) { selectTool('images-to-pdf'); void ingestFiles(files); return; }
    setSmartDropHint(atStartRef.current ? null : detectSmartDropSuggestion(activeTool, files));
    void ingestFiles(files);
  }, [activeTool, ingestFiles, isAr, selectTool, updateEveryday]);

  useEffect(() => {
    registerPwaFileLaunchConsumer(takeFiles);
    return receiveAndroidFiles(takeFiles);
  }, [takeFiles]);

  const fileKeeping = useFileKeeping({ enabled: prefs.enableSessionBackup, docs, pages: workspacePages, tool: activeTool, loadBuffer: loadDocumentBuffer });
  // Not needed for the first screen, but fetched as soon as that is done: the internet may be gone by the time there is a result.
  useEffect(() => {
    const fetchIt = (): void => { void loadResultCard().catch(() => { /* asked for again with the first result */ }); };
    // Safari has no requestIdleCallback.
    if ('requestIdleCallback' in window) window.requestIdleCallback(fetchIt, { timeout: 2000 });
    else setTimeout(fetchIt, 600);
  }, []);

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
    const layout = loadSessionLayout();
    const restored = await restoreFilesFromSession(recoverableSession);
    setRecoverableSession([]);
    if (restored.length === 0) { clearRecoverableSessionMeta(); return; }
    const newIds = await ingestFiles(restored.map((r) => r.file));
    await forgetRestoredFiles(recoverableSession);
    if (layout === null) return;
    // The pages as they were left: their order, their turns, and without the ones that were taken out.
    const idNow = new Map(restored.map((r, i) => [String(r.id), newIds[i] ?? null]));
    const pages = layout.pages.flatMap((p): PageReference[] => {
      const documentId = idNow.get(p.file) ?? null;
      const known = documentId === null ? undefined : docsRef.current.find((d) => d.id === documentId);
      return documentId === null || (known !== undefined && p.page >= known.report.pageCount) ? [] : [{ documentId, sourcePageIndex: p.page, rotation: (((p.turn % 360) + 360) % 360) as PageRotation }];
    });
    if (pages.length > 0) pagesHistory.set(pages);
    if (isValidTool(layout.tool)) selectTool(layout.tool);
  }, [ingestFiles, pagesHistory, recoverableSession, selectTool]);


  const handleFileInputChange = useCallback((e: ChangeEvent<HTMLInputElement>) => {
    const list = e.target.files;
    if (list !== null && list.length > 0) takeFiles(Array.from(list));
    e.target.value = '';
  }, [takeFiles]);

  const handleClipboardPasteFiles = useCallback((pastedFiles: readonly File[]) => {
    setClipboardNotice(
      isAr
        ? `📋 تم لصق ${String(pastedFiles.length)} ملف من الحافظة مباشرة إلى مساحة العمل.`
        : `📋 Pasted ${String(pastedFiles.length)} file(s) from clipboard directly into workspace.`,
    );
    takeFiles(pastedFiles);
  }, [isAr, takeFiles]);
  useClipboardIngest(handleClipboardPasteFiles);
  // Phones have no Ctrl+V, so a button asks for what was copied.
  const pasteFromClipboard = async (): Promise<void> => {
    try {
      const files = await readClipboardFiles();
      if (files.length > 0) handleClipboardPasteFiles(files);
      else setClipboardNotice(isAr ? 'لا توجد صورة منسوخة. انسخ صورة أولاً ثم اضغط «لصق صورة».' : 'No picture has been copied. Copy one first, then tap “Paste a picture”.');
    } catch {
      setClipboardNotice(isAr ? 'لم يسمح المتصفح بقراءة ما نسخته. اختر الملف بدلاً من ذلك.' : 'The browser did not allow reading what you copied. Choose the file instead.');
    }
  };

  // The drop areas only show the highlight: the window listener below loads the files, once,
  // wherever they are dropped. Loading them here too would add every file twice.
  const handleDrop = useCallback((e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDraggingFiles(false);
  }, []);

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
        takeFiles(Array.from(dropped));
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
  }, [takeFiles]);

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

  /** `keepTypedText` is for going on with another file: only what was marked on the old pages goes. */
  const clearWorkspace = useCallback(async (keepTypedText = false) => {
    thumbnailCache.clearAll();
    await thumbnailRenderer.closeAll();
    await documentStore.clearAll();
    clearRecoverableSessionMeta();
    clearSensitivePasswords();
    setRecoverableSession([]);
    setLastRemovedDoc(null);
    setFailedRecovery(null);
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
    setStartPhoto(null);
    forgetCheckedFile();
    setArabicFontBuffer(null);
    void clearPersistedUserArabicFont();
    setCoverLogo(null);
    setSignaturePng(null);
    if (keepTypedText) {
      setOptions((prev) => ({ ...prev, arabicFontName: null, metaTitle: '', metaAuthor: '', metaSubject: '', metaKeywords: '' }));
      setCampus((prev) => ({ ...prev, coverLogoName: null, redactionBoxes: [] }));
      setEveryday((prev) => ({ ...prev, idFrontName: null, idBackName: null, officeFileName: null, passportPhotoName: null, photoOcrFileName: null, fillItems: [], typoPatches: [], smartSigPlacements: [], acroFormValues: [] }));
      setStage5((prev) => ({ ...prev, cheatSheetBoxes: [], pastPaperBoxes: [], occlusionMasks: [] }));
      setStage6((prev) => ({ ...prev, gradeMarks: [], redactExcludedIndices: [] }));
      setDesigner((prev) => ({ ...prev, vectorRegionBox: null }));
    } else {
      setOptions((prev) => resetPersonalSettings(prev, INITIAL_OPTIONS));
      setCampus((prev) => resetPersonalSettings(prev, INITIAL_CAMPUS));
      setEveryday((prev) => resetPersonalSettings(prev, INITIAL_EVERYDAY));
      setStage5((prev) => resetPersonalSettings(prev, INITIAL_STAGE5));
      setStage6((prev) => resetPersonalSettings(prev, INITIAL_STAGE6));
      setDesigner((prev) => resetPersonalSettings(prev, INITIAL_DESIGNER));
      // Text typed inside the tool panels themselves goes by starting those panels afresh.
      setTypedTextResetCount((c) => c + 1);
      lastFilledProfileRef.current = EMPTY_PERSONAL_PROFILE;
      fillFormsFromProfile(personalProfile);
    }
    setResult(null);
    setUndoContinue(null);
    setLastComparedDocId(null);
    setErrorMsg(null);
    setAcknowledgedSignedDocIds(new Set());
    setMetadataDrafts({});
    setSessionOutputs([]);
    setSmartDropHint(null);
    setSampleOutcomeNote(null);
    setWorkspaceResetCount((c) => c + 1);
  }, [clearSensitivePasswords, fillFormsFromProfile, pagesHistory, personalProfile, thumbnailCache, thumbnailRenderer]);

  const openToolPicker = (): void => {
    if (docs.length === 0 && activeTool === 'merge') setOpeningStudio(true);
    else setHomeGridOpen(true);
  };
  const jobPlan = buildConcreteJobSummary({
    activeTool,
    docCount: docs.length,
    totalPages: activeTool === 'merge' ? workspacePages.length : docs.reduce((n, d) => n + d.report.pageCount, 0),
    targetSizeMb: campus.targetSizeMb,
    splitKind: options.splitKind,
    splitRangeExpr: options.splitRangeExpr,
    splitInterval: options.splitInterval,
    isAr,
  });
  const distinctFileNames = useMemo(() => formatDistinctFilenames(docs.map((d) => d.report.fileName)), [docs]);

  /** Tools without a file (letters, mark sheets) also need "Clear all" once something is typed. */
  const hasTypedText = useMemo(
    () =>
      hasPersonalSettings(options, INITIAL_OPTIONS) ||
      hasPersonalSettings(campus, INITIAL_CAMPUS) ||
      hasPersonalSettings(everyday, INITIAL_EVERYDAY) ||
      hasPersonalSettings(stage5, INITIAL_STAGE5) ||
      hasPersonalSettings(stage6, INITIAL_STAGE6) ||
      hasPersonalSettings(designer, INITIAL_DESIGNER),
    [campus, designer, everyday, options, stage5, stage6],
  );

  const canClearAll = hasTypedText || docs.length > 0 || images.length > 0 || scannerFrames.length > 0 || receipts.length > 0 || idFront !== null || idBack !== null;

  // The countdown redraws the page every second. Reading the latest function from a ref keeps those
  // redraws from starting the countdown again, which would mean it never reaches zero.
  const clearWorkspaceRef = useRef(clearWorkspace);
  useEffect(() => { clearWorkspaceRef.current = clearWorkspace; }, [clearWorkspace]);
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
        void clearWorkspaceRef.current();
      }
    }, 1000);
    return () => { window.clearInterval(id); };
  }, [autoClearMinutes]);

  const handleContinueWithArtifact = useCallback(
    async (fileName: string, buffer: ArrayBuffer, mode: 'replace' | 'keep-both' = 'replace') => {
      let snapshot: ContinueSnapshot | null = null;
      if (mode === 'replace') {
        const files = await Promise.all(
          docs.map(async (d) => new File([await loadDocumentBuffer(d.id)], d.report.fileName, { type: 'application/pdf' })),
        );
        // Deleted, turned and moved pages live in the page list, not in the files.
        const pages = workspacePages.map((p) => ({ fileIndex: docs.findIndex((d) => d.id === p.documentId), page: p }));
        if (files.length > 0) snapshot = { files, pages, selectedFileIndex: docs.findIndex((d) => d.id === selectedDocId), result, tool: activeTool };
        await clearWorkspace(true);
      }
      const chainedFile = new File([buffer.slice(0)], fileName, { type: 'application/pdf' });
      await ingestFiles([chainedFile]);
      setResult(null);
      if (snapshot !== null) setUndoContinue(snapshot);
      // Going on with another tool means choosing one: show those that fit, instead of the same tool again.
      if (mode === 'replace') setFileStart(true);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    },
    [activeTool, clearWorkspace, docs, ingestFiles, loadDocumentBuffer, result, selectedDocId, workspacePages],
  );

  const handleUndoContinue = useCallback(async () => {
    const snap = undoContinue;
    if (snap === null) return;
    setUndoContinue(null);
    // Swap the files without going back to the start page.
    selectTool(snap.tool);
    thumbnailCache.clearAll();
    await thumbnailRenderer.closeAll();
    await documentStore.clearAll();
    setDocs([]);
    setSelectedDocId(null);
    pagesHistory.reset([]);
    setSelectedPages(new Set());
    wasStudioHomeRef.current = false;
    const newIds = await ingestFiles([...snap.files]);
    pagesHistory.reset(
      snap.pages.flatMap(({ fileIndex, page }) => {
        const documentId = newIds[fileIndex];
        return documentId === undefined || documentId === null ? [] : [{ ...page, documentId }];
      }),
    );
    setSelectedDocId(newIds[snap.selectedFileIndex] ?? newIds[0] ?? null);
    setFileStart(false);
    setResult(snap.result);
  }, [ingestFiles, pagesHistory, selectTool, thumbnailCache, thumbnailRenderer, undoContinue]);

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
        setErrorCode(toolboxErrorCodeOf(err));
        setFailedRecovery(createFailureRecoveryContext('unlock', localized));
      }
    },
    [docs, ingestFiles, loadDocumentBuffer, locale, pagesHistory],
  );

  const handleRepeatOnAnotherFile = useCallback(async () => {
    await clearWorkspace(true);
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

  /** Runs one job in the worker and shows its result. */
  const runOperation = useCallback(
    async (operation: UnifiedToolOperation, sourceBuffers: Record<DocumentId, ArrayBuffer>, compareCandidateId: DocumentId | null) => {
      const jobId = makeJobId();
      setActiveJobId(jobId);
      setProgress(0);
      setJobElapsedMs(0);
      setEtaSeconds(null);
      jobStartRef.current = performance.now();

      try {
        const opResult = await pdfWorkerPool.execute(
          { type: 'EXECUTE_OPERATION', jobId, operation, sourceBuffers },
          (pct, stage) => {
          setProgressStageKey(stage);
            setProgress(pct);
            setJobElapsedMs(Date.now() - jobStartedAtRef.current);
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
        setJumpToResult(true);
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
        const code = toolboxErrorCodeOf(err);
        setErrorCode(code);
        // Trying one page, or another tool, does not bring the internet back.
        setFailedRecovery(code === 'NETWORK_UNAVAILABLE' ? null : createFailureRecoveryContext(activeTool, localized));
      } finally {
        setActiveJobId(null);
        setProgress(null);
        setEtaSeconds(null);
      }
    },
    [activeTool, clearSensitivePasswords, locale],
  );

  /** For panels that prepare their own job: the redaction check's "Remove for good". */
  const runPanelOperation = useCallback(
    async (operation: PanelOperation) => {
      setErrorMsg(null);
      setFailedRecovery(null);
      setResult(null);
      setUndoContinue(null);
      jobStartedAtRef.current = Date.now();
      const { documentId } = operation;
      await runOperation(operation, { [documentId]: await loadDocumentBuffer(documentId) }, documentId);
    },
    [loadDocumentBuffer, runOperation],
  );

  const executeTool = useCallback(
    async (wipeMetadata = false) => {
      if (isPanelOnlyTool(activeTool)) return;
      if ((activeTool === 'merge' && workspacePages.length === 0 && docs.length > 0) || (activeTool === 'organize' && activeGridPages.length === 0 && docs.length > 0)) {
        setErrorMsg(isAr ? 'لم تتبقَّ صفحات في الشبكة — اضغط "تراجع" لاستعادتها.' : 'No pages left — click Undo to restore deleted pages.');
        return;
      }
      if (activeTool === 'encrypt' && docs.length > 0 && (options.userPassword.trim().length === 0 || options.userPassword !== options.confirmUserPassword)) {
        setErrorMsg(isAr ? 'أدخل كلمة مرور الفتح وطابقها في خانة التأكيد.' : 'Enter and confirm a matching open password to continue.');
        return;
      }
      const unreadable = GENERATOR_TOOLS.has(activeTool) || activeTool === 'repair-pdf' ? undefined : docs.find((d) => d.report.pageCount === 0 && !d.report.isEncrypted);
      if (unreadable !== undefined) {
        const damaged = new PdfToolboxDomainError('CORRUPTED_PDF_STRUCTURE', 'No readable pages.');
        setErrorMsg(`${unreadable.report.fileName}: ${localizeToolboxError(damaged, locale)}`);
        setErrorCode('CORRUPTED_PDF_STRUCTURE');
        return;
      }
    if (unacknowledgedSignedDocs.length > 0) {
        setErrorMsg(isAr ? 'يرجى تأكيد تنبيه التوقيع الرقمي أولاً.' : 'Please acknowledge the digital signature notice first.');
        return;
      }

      setErrorMsg(null);
      setFailedRecovery(null);
      setResult(null);
      setUndoContinue(null);
      setLastComparedDocId(null);
      jobStartedAtRef.current = Date.now();

      const primaryDoc = targetDoc;
      const firstDoc = docs[0];
      const secondDoc = docs[1];
      const sourceBuffers = {} as Record<DocumentId, ArrayBuffer>;

      const loadNeeded = async (ids: readonly DocumentId[]): Promise<void> => {
        for (const id of new Set(ids)) sourceBuffers[id] = await loadDocumentBuffer(id);
      };

      const baseName = primaryDoc?.report.fileName.replace(/\.pdf$/i, '') ?? 'document';

      const built = await buildToolOperation({ activeTool, wipeMetadata, isAr, docs, primaryDoc, firstDoc, secondDoc, baseName, workspacePages, loadNeeded, setErrorMsg, options, campus, everyday, stage5, stage6, designer, arabicFontBuffer, signaturePng, coverLogo, images, scannerFrames, receipts, idFront, idBack, officeFile, passportPhoto, photoForOcr, attachmentUploads, portfolioImages, rescuedPhoto });
      if (built === undefined) return;
      const { operation, compareCandidateId } = built;

      await runOperation(operation, sourceBuffers, compareCandidateId);
    },
    [activeGridPages.length, activeTool, arabicFontBuffer, attachmentUploads, campus, coverLogo, designer, docs, everyday, idBack, idFront, images, isAr, loadDocumentBuffer, locale, officeFile, options, passportPhoto, photoForOcr, portfolioImages, receipts, rescuedPhoto, runOperation, scannerFrames, signaturePng, stage5, stage6, targetDoc, unacknowledgedSignedDocs, workspacePages],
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

  const openWithSetup = useCallback((setup: SearchSetup) => {
    selectTool(setup.tool);
    if (setup.settings.kind === 'size') updateCampus('targetSizeMb', setup.settings.megabytes);
    else if (setup.settings.kind === 'per-sheet') updateCampus('nupSlidesPerPage', setup.settings.count);
    else { updateOption('splitKind', 'ranges'); updateOption('splitRangeExpr', setup.settings.range); }
  }, [selectTool, updateCampus, updateOption]);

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

  const onStartPage = prefs.uiMode === 'simple' && docs.length === 0 && activeTool === 'merge' &&
    openingStudio && errorMsg === null && result === null && activeJobId === null;
  // A photo opened on the start page: ask what to do with it. Several photos go straight to "Images to PDF".
  const firstPicture = onStartPage ? images[0] : undefined;
  const studioHome = onStartPage && firstPicture === undefined;
  useEffect(() => { atStartRef.current = prefs.uiMode === 'simple' && activeTool === 'merge' && openingStudio && docs.length === 0 && images.length === 0; });

  // Design 1 (v5.9): files added from the home screen open "What do you want to do with this
  // file?" (facts + fitting tools) instead of dropping straight into Merge.
  useEffect(() => {
    if (prevDocCountRef.current === 0 && docs.length > 0 && wasStudioHomeRef.current) setFileStart(true);
    if (docs.length === 0) setFileStart(false);
    if (docs.length > 0) wasStudioHomeRef.current = false;
    prevDocCountRef.current = docs.length;
    if (studioHome) wasStudioHomeRef.current = true;
  }, [docs.length, studioHome]);
  const showFileStart = fileStart && docs.length > 0 && result === null && activeJobId === null;
  // Asked once, on the page that was open first, and gone as soon as the person moves on. After that it is a setting under Privacy.
  const [firstTool] = useState(activeTool);
  const askToKeepFiles = fileKeeping.offer && docs.length === 0 && images.length === 0 && recoverableSession.length === 0 && activeTool === firstTool;
  const { asked: keepFilesAsked } = fileKeeping;
  useEffect(() => { if (askToKeepFiles) keepFilesAsked(); }, [askToKeepFiles, keepFilesAsked]);
  const pickPictureTool = (tool: PictureTool): void => {
    if (firstPicture === undefined) return;
    const { fileName, mimeType, buffer } = firstPicture;
    if (tool !== 'images-to-pdf') setImages([]);
    selectTool(tool);
    if (tool === 'photo-to-text') { setPhotoForOcr({ mimeType, buffer }); updateEveryday('photoOcrFileName', fileName); }
    if (tool === 'passport-photo-sheet') { setPassportPhoto({ mimeType, buffer }); updateEveryday('passportPhotoName', fileName); }
    if (tool === 'rescue-phone-photo') setStartPhoto(new File([buffer], fileName, { type: mimeType }));
  };
  const hideDropzone = getToolEntry(activeTool).hideDropzone === true;

  const activeConfirmKey = targetDoc !== null ? `${activeTool}:${targetDoc.id}` : null;
  const needsFileConfirm =
    targetDoc !== null &&
    CONFIRM_BEFORE_RUN_TOOLS.has(activeTool) &&
    confirmedFileKey !== activeConfirmKey;

  const canRunPrimaryAction = (() => {
    if (activeJobId !== null || isPanelOnlyTool(activeTool)) return false;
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

  const tour = tourOpen && prefs.universityLabMode !== true && (
    <TourBar
      step={tourStep({ needsFile: !hideDropzone, hasFile: docs.some((d) => d.report.pageCount > 0) || images.length > 0, hasResult: result !== null, touch: IS_TOUCH_DEVICE })}
      onClose={() => { saveSpotlightDismissed(true); setTourOpen(false); }}
    />
  );

  const zoomPageObj = zoomIndex !== null ? (activeGridPages[zoomIndex] ?? null) : null;
  const showDocSelector = !GENERATOR_TOOLS.has(activeTool) && !MULTI_DOC_TOOLS.has(activeTool);

  const primaryActionLabel = useMemo(() => {
    if (activeJobId !== null) return isAr ? 'جارٍ التنفيذ...' : 'Processing...';
    const baseName = toolLabelById.get(activeTool) ?? dict.actions.process;
    return baseName;
  }, [activeJobId, activeTool, dict.actions.process, isAr, toolLabelById]);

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
          {autoClearRemainingSec !== null && (
            <span className="badge-pill size-check-fail" title={isAr ? 'مؤقت المسح التلقائي للنسخة المحلية على جهاز مشترك' : 'Local shared-computer auto-clear timer'}>
              ⏱ {String(Math.floor(autoClearRemainingSec / 60))}:{String(autoClearRemainingSec % 60).padStart(2, '0')}
            </span>
          )}
          <button
            type="button"
            className="btn header-search-btn"
            aria-keyshortcuts="Control+K Meta+K"
            onClick={() => { setPaletteOpen(true); }}
          >
            <Icon name="search" size={16} />
            <span>{isAr ? 'بحث عن أداة أو مهمة' : 'Search tools or tasks'}</span>
            {getCommandShortcutHint() !== '' && <kbd className="kbd-hint">{getCommandShortcutHint()}</kbd>}
          </button>
          <div className="privacy-widget">
            <button
              type="button"
              className="icon-btn icon-btn--lg"
              style={{ position: 'relative' }}
              aria-expanded={headerMenuOpen}
              data-testid="header-menu-button"
              aria-label={isAr ? 'القائمة: اللغة والمظهر والخصوصية' : 'Menu: language, theme and privacy'}
              onClick={() => { setHeaderMenuOpen((prev) => !prev); }}
            >
              <Icon name="menu" size={20} />
              {prefs.dismissedWhatsNewVersion !== CURRENT_WHATS_NEW_VERSION && (
                <span className="menu-dot" aria-label={isAr ? `تحديث جديد في ${APP_VERSION}` : `New in ${APP_VERSION}`} />
              )}
            </button>
            {headerMenuOpen && (
              <div className="privacy-popover" role="region" aria-label={isAr ? 'خيارات الجلسة' : 'Session Controls'}>
                <MenuTabs tab={menuTab} onChange={setMenuTab} hasNews={prefs.dismissedWhatsNewVersion !== CURRENT_WHATS_NEW_VERSION} />
                <div role="tabpanel" id="menu-panel" aria-labelledby={`menu-tab-${menuTab}`}>
                {menuTab === 'look' && (
                  <>
                <label className="field" style={{ marginBlockEnd: '0.65rem' }}>
                  <span>{isAr ? 'اللغة' : 'Language'}</span>
                  <select className="select-input" value={locale} onChange={toggleLocale}>
                    <option value="ar">العربية</option>
                    <option value="en">English</option>
                  </select>
                </label>
                <label className="field" style={{ marginBlockEnd: '0.65rem' }}>
                  <span>{isAr ? 'المظهر (داكن / فاتح / النظام)' : 'Theme mode'}</span>
                  <select className="select-input" value={themePref} onChange={(e) => { chooseTheme(e.target.value as ThemePreference); }}>
                    <option value="dark">{isAr ? 'داكن' : 'Dark'}</option>
                    <option value="light">{isAr ? 'فاتح' : 'Light'}</option>
                    <option value="system">{isAr ? 'تلقائي حسب النظام' : 'System default'}</option>
                  </select>
                </label>
                <label className="field" style={{ marginBlockEnd: '0.65rem' }}>
                  <span>{isAr ? 'لون التطبيق' : 'Accent colour'}</span>
                  <select className="select-input" value={accentId} onChange={(e) => { const id = e.target.value as AccentPresetId; saveAccentPreset(id); setAccentId(id); }}>
                    {ACCENT_PRESETS.map((p) => (
                      <option key={p.id} value={p.id}>{isAr ? p.labelAr : p.labelEn}</option>
                    ))}
                  </select>
                </label>
                <label className="field" style={{ marginBlockEnd: '0.65rem' }}>
                  <span>{isAr ? 'الأدوات الظاهرة' : 'Tools shown'}</span>
                  <select className="select-input" value={prefs.uiMode} onChange={(e) => { const uiMode = e.target.value === 'advanced' ? 'advanced' : 'simple'; setPrefs((p) => ({ ...p, uiMode })); }}>
                    <option value="simple">{isAr ? 'المبسّط: الأكثر استخداماً' : 'Simple: the most used'}</option>
                    <option value="advanced">{isAr ? 'كل الأدوات في قائمة جانبية' : 'All tools in a side list'}</option>
                  </select>
                </label>
                <label className="field" style={{ marginBlockEnd: '0.65rem' }}>
                  <span>{isAr ? 'شكل الأرقام' : 'Digits'}</span>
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
                    <option value="western">123</option>
                    <option value="arabic-indic">١٢٣ (العربية المشرقية)</option>
                  </select>
                </label>
                <label className="checkbox-label" style={{ marginBlockEnd: '0.65rem' }}>
                  <input
                    type="checkbox"
                    checked={prefs.easyMode}
                    onChange={(e) => {
                      const nextEasy = e.target.checked;
                      setPrefs((p) => ({ ...p, easyMode: nextEasy, uiMode: nextEasy ? 'simple' : p.uiMode }));
                    }}
                  />
                  <span>{isAr ? 'الوضع السهل: خط وأزرار أكبر، والخيارات الأساسية فقط' : 'Easy mode: larger text and buttons, only the main choices'}</span>
                </label>
                <label className="checkbox-label" style={{ marginBlockEnd: '0.65rem' }}>
                  <input
                    type="checkbox"
                    checked={prefs.sidebarDensity === 'compact'}
                    onChange={(e) => {
                      const compact = e.target.checked;
                      setPrefs((p) => ({ ...p, sidebarDensity: compact ? 'compact' : 'comfortable' }));
                    }}
                  />
                  <span>{isAr ? 'قائمة أدوات مضغوطة (صفوف أقصر)' : 'Compact tool list (shorter rows)'}</span>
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
                <MoreSettings>
                <label className="checkbox-label" style={{ marginBlockEnd: '0.5rem' }}>
                  <input
                    type="checkbox"
                    checked={stopProgressMotion}
                    onChange={(e) => { setStopProgressMotion(e.target.checked); }}
                  />
                  <span>{isAr ? 'إيقاف حركات شريط التقدم (مع إبقاء النسبة وزر الإلغاء)' : 'Disable animated progress decoration (keep % & cancel)'}</span>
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
                <label className="checkbox-label" style={{ marginBlockEnd: '0.5rem' }}>
                  <input
                    type="checkbox"
                    checked={plainLanguageMode}
                    onChange={(e) => { setPlainLanguageMode(e.target.checked); }}
                  />
                  <span>{isAr ? 'لغة مبسّطة بدون مصطلحات تقنية في الوضع السهل' : 'Plain language mode (swap PDF jargon for clear terms)'}</span>
                </label>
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
                <button type="button" className="btn btn--sm" style={{ marginBlockEnd: '0.65rem' }} onClick={() => { globalFontInputRef.current?.click(); }}>
                  {options.arabicFontName !== null ? options.arabicFontName : isAr ? 'تغيير الخط العربي للنص المضاف' : 'Change the Arabic font for added text'}
                </button>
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
                </MoreSettings>
                  </>
                )}
                {menuTab === 'privacy' && (
                  <>
                <div className="menu-privacy-line"><PrivacyBadge guardState={guardState} capabilities={capabilities} /></div>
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
                  <span>{isAr ? 'الاحتفاظ بملفاتي على هذا الجهاز مؤقتاً (تُحذف تلقائياً بعد 24 ساعة)' : 'Keep my files on this device temporarily (deleted automatically after 24 hours)'}</span>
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
                    <input type="text" className="text-input" placeholder={isAr ? 'القسم / الكلية' : 'Department / College'} value={personalProfile.department} onChange={(e) => { setPersonalProfile((p) => ({ ...p, department: e.target.value })); }} />
                    <input type="text" className="text-input" placeholder={isAr ? 'المشرف / المدرّس' : 'Instructor / Supervisor'} value={personalProfile.instructor} onChange={(e) => { setPersonalProfile((p) => ({ ...p, instructor: e.target.value })); }} />
                  </div>
                )}
                <label className="checkbox-label" style={{ marginBlockEnd: '0.5rem' }}>
                  <input
                    type="checkbox"
                    checked={presentationMode}
                    onChange={(e) => { setPresentationMode(e.target.checked); }}
                  />
                  <span>{isAr ? 'وضع العرض التقديمي (إخفاء أسماء الملفات والمعاينات بأرقام مؤقتة)' : 'Presentation mode (mask filenames & thumbnails as numbered placeholders)'}</span>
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
                <PanicClearButton onBeforeReload={() => clearWorkspace()} />
                  </>
                )}
                {menuTab === 'about' && (
                  <>
                {prefs.dismissedWhatsNewVersion !== CURRENT_WHATS_NEW_VERSION && (
                  <div className="alert-banner alert-banner--info" style={{ marginBlockEnd: '0.65rem' }} role="status">
                    <span style={{ fontSize: 'var(--text-xs)' }}>
                      {isAr
                        ? `الجديد في ${APP_VERSION}: زر واحد يصلح العربية كلها، والاتجاه والخط والأرقام والهمزة، وفتح الصور وملفات Word من الصفحة الأولى، وصفحة أولى أقصر.`
                        : `New in ${APP_VERSION}: one button that fixes the Arabic in a PDF, photos and Word files open from the start page, and a shorter start page.`}
                    </span>
                    <button type="button" className="btn btn--sm" onClick={() => { setPrefs((p) => ({ ...p, dismissedWhatsNewVersion: CURRENT_WHATS_NEW_VERSION })); }}>
                      {isAr ? 'تم' : 'OK'}
                    </button>
                  </div>
                )}
                <p className="field-hint">PDF Station {APP_VERSION}</p>
                <button type="button" className="btn btn--sm" style={{ marginBlockEnd: '0.55rem' }} onClick={() => { setShortcutsOpen(true); setHeaderMenuOpen(false); }}>
                  <Icon name="help" size={15} /> {isAr ? 'اختصارات لوحة المفاتيح' : 'Keyboard shortcuts'}
                </button>
                {prefs.universityLabMode !== true && (
                  <button
                    type="button"
                    className="btn btn--sm"
                    style={{ marginBlockEnd: '0.55rem' }}
                    onClick={() => {
                      saveSpotlightDismissed(false);
                      setTourOpen(true);
                      setHeaderMenuOpen(false);
                    }}
                  >
                    ✨ {isAr ? 'إعادة عرض جولة التعريف (3 خطوات)' : 'Replay 3-Step Intro Spotlight'}
                  </button>
                )}
                  </>
                )}
                </div>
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
            <p className="studio-promise">{isAr ? 'بلا رفع ولا تسجيل ولا حدود ولا علامة مائية' : 'No upload, no sign-up, no limits, no watermark'}</p>
          </div>
        </section>
      )}
      {studioHome && (
        <button type="button" className="studio-lead" onClick={() => { selectTool(isAr ? 'fix-arabic-direction' : 'check-redaction'); }}>
          <Icon name={isAr ? 'from-right' : 'shield'} size={24} />
          <span>
            <strong>{isAr ? 'العربية في ملفك مقلوبة أو مقطّعة؟ أصلحها' : 'Covered names with black boxes? Check the file before you send it'}</strong>
            <small>{isAr ? 'الاتجاه والحروف والخط والأرقام والهمزة. ترى كل صفحة قبل وبعد.' : 'The text is often still there and can be copied. We find it and remove it for good.'}</small>
          </span>
        </button>
      )}

      {askToKeepFiles && (
        <div className="alert-banner alert-banner--info" style={{ marginBlockStart: '0.85rem' }} role="status" data-testid="keep-files-offer">
          <span>{isAr ? 'أُغلقت الصفحة في المرة الماضية وملفاتك مفتوحة. هل نحتفظ بملفاتك على جهازك 24 ساعة في المرات القادمة، لتعيدها إن حدث ذلك؟' : 'Last time the page closed while your files were open. Keep your files on this device for 24 hours from now on, so you can bring them back if it happens again?'}</span>
          <div className="actions-row" style={{ marginBlockStart: 0 }}>
            <button type="button" className="btn btn--sm btn--primary" onClick={() => { fileKeeping.answer(true); setPrefs((p) => ({ ...p, enableSessionBackup: true })); }}>{isAr ? 'نعم، احتفظ بها' : 'Yes, keep them'}</button>
            <button type="button" className="btn btn--sm" onClick={() => { fileKeeping.answer(false); }}>{isAr ? 'لا، شكراً' : 'No, thanks'}</button>
          </div>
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

      {/* On tool pages the favourites and recent tools live at the top of the sidebar (suggestion 11). */}
      {(studioHome || homeGridOpen) && (prefs.pinnedTools.length > 0 || prefs.recentTools.length > 0) && (() => {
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
              // Phones show the full list as a sheet, and the start page stays as it is. Larger screens get the sidebar.
              if (window.matchMedia('(max-width: 700px)').matches) { setToolsSheetOpen(true); return; }
              setPrefs((p) => ({ ...p, uiMode: 'advanced' }));
              requestAnimationFrame(() => { document.querySelector('.tool-sidebar')?.scrollIntoView({ block: 'nearest' }); });
            }}
          />
          {studioHome && (
            <section className="errand-recipes-strip" aria-label={isAr ? 'مهام جاهزة خطوة بعد خطوة' : 'Whole jobs, step by step'}>
              <div className="intent-header" style={{ marginBlockEnd: '0.45rem' }}>
                <strong style={{ fontSize: 'var(--text-sm)' }}>{isAr ? 'مهام جاهزة، خطوة بعد خطوة' : 'Whole jobs, step by step'}</strong>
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

      {undoContinue !== null && !onStartPage && (
        <div className="undo-continue-bar" role="status">
          <Icon name="undo" size={16} />
          <span>
            {isAr
              ? `تابعت بنتيجة «${toolLabelById.get(undoContinue.tool) ?? undoContinue.tool}» بدلاً من ملفك.`
              : `You continued with the result of “${toolLabelById.get(undoContinue.tool) ?? undoContinue.tool}” instead of your file.`}
          </span>
          <button type="button" className="btn btn--sm btn--primary" onClick={() => { void handleUndoContinue(); }}>
            {isAr ? 'تراجع' : 'Undo'}
          </button>
          <button type="button" className="icon-btn" aria-label={isAr ? 'إخفاء' : 'Dismiss'} onClick={() => { setUndoContinue(null); }}>
            <Icon name="close" size={16} />
          </button>
        </div>
      )}
      {firstPicture !== undefined && <PictureStartPanel fileName={firstPicture.fileName} onPickTool={pickPictureTool} />}
      {showFileStart && (
        <FileStartPanel
          reports={docs.map((d) => d.report)}
          done={undoContinue?.tool ?? null}
          loadPdfBuffer={loadActivePdfBuffer}
          onPickTool={(tool) => { setFileStart(false); selectTool(tool); }}
          onShowAllTools={() => { setFileStart(false); if (prefs.uiMode === 'simple') setHomeGridOpen(true); }}
        />
      )}

      {prefs.uiMode === 'simple' && !onStartPage && !homeGridOpen && !showFileStart && (
        <nav className="active-job-breadcrumb" aria-label={isAr ? 'مسار الأداة الحالية' : 'Active tool breadcrumb'}>
          <span>
            {isAr ? 'المهمة الحالية' : 'Active job'} › <strong>{toolLabelById.get(activeTool) ?? activeTool}</strong>
          </span>
          <div className="actions-row" style={{ marginBlockStart: 0 }}>
            <button type="button" className="btn btn--sm" onClick={openToolPicker}>
              {isAr ? 'تغيير الأداة' : 'Change tool'}
            </button>
            <button type="button" className="btn btn--sm" onClick={() => { setPrefs((p) => ({ ...p, uiMode: 'advanced' })); }}>
              {dict.workspace.moreToolsLabel} ({String(visibleToolsCount)})
            </button>
          </div>
        </nav>
      )}

      <div hidden={onStartPage || showFileStart} className={prefs.uiMode === 'simple' ? 'workspace-layout workspace-layout--simple' : 'workspace-layout'}>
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
            recentTools={prefs.recentTools}
            toolLabel={(t) => toolLabelById.get(t) ?? t}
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
              const ioBadge = getToolIoFlowBadge(activeTool, isAr);
              const purpose = applyPlainLanguageText(isAr ? activeCur.purposeAr : activeCur.purposeEn, prefs.uiMode === 'simple' && plainLanguageMode, isAr);
              return (
                <div className="tool-intro" data-has-file={docs.length > 0}>
                  <div className="tool-intro-title-row">
                    <h2 className="tool-intro-title">{isAr ? activePrimary.nameAr : activePrimary.nameEn}</h2>
                    {/* Nearly every tool is PDF → PDF, so the badge only appears when the result is something else. */}
                    {ioBadge !== 'PDF → PDF' && <span className="tool-io-badge">{ioBadge}</span>}
                    <ToolMoreMenu
                      items={[
                        ...(prefs.uiMode === 'simple' ? [{ id: 'change', icon: 'layout-grid' as const, label: isAr ? 'تغيير الأداة' : 'Change tool', onSelect: openToolPicker }] : []),
                        { id: 'pin', icon: prefs.pinnedTools.includes(activeTool) ? 'star-filled' : 'star', label: prefs.pinnedTools.includes(activeTool) ? (isAr ? 'إزالة من أدواتي' : 'Remove from My Tools') : (isAr ? 'إضافة إلى أدواتي' : 'Add to My Tools'), onSelect: () => { setPrefs((p) => ({ ...p, pinnedTools: togglePinnedTool(p.pinnedTools, activeTool) })); } },
                        { id: 'link', icon: 'share', label: linkCopied ? (isAr ? 'نُسخ الرابط ✓' : 'Link copied ✓') : (isAr ? 'نسخ رابط بالإعدادات' : 'Copy a link with these settings'), onSelect: copySettingsLink },
                        ...(canReadAloud() ? [{ id: 'aloud', icon: 'help' as const, label: isAr ? 'اقرأ الشرح بصوت عالٍ' : 'Read the help aloud', onSelect: () => { readToolAloud(activeTool, isAr); } }] : []),
                        ...(canClearAll ? [{ id: 'clear', icon: 'trash' as const, label: dict.actions.clearAll, danger: true, onSelect: () => { void clearWorkspace(); } }] : []),
                      ]}
                    />
                    <span className="tool-intro-aloud"><ReadToolAloudButton activeTool={activeTool} /></span>
                    <span className="tool-intro-actions">
                      {prefs.uiMode === 'simple' && (
                        <button type="button" className="btn btn--sm tool-intro-change" onClick={openToolPicker}>
                          {isAr ? 'تغيير الأداة' : 'Change tool'}
                        </button>
                      )}
                      {canClearAll && (
                        <button type="button" className="btn btn--sm tool-intro-clear" onClick={() => { void clearWorkspace(); }}>
                          {dict.actions.clearAll}
                        </button>
                      )}
                    </span>
                  </div>
                  <p className="field-hint" style={{ margin: 0 }}>{purpose}</p>
                </div>
              );
            })()}
            {!hideDropzone && (() => {
              const hasUploadedItems = activeTool === 'images-to-pdf' ? images.length > 0 : docs.length > 0;
              return (
                <div className="dropzone-wrap">
                  <input ref={fileInputRef} type="file" multiple accept={activeTool === 'images-to-pdf' ? PICTURES : studioHome ? `application/pdf,.pdf,${PICTURES},.docx,.xlsx,.pptx` : 'application/pdf,.pdf'} onChange={handleFileInputChange} style={{ display: 'none' }} />
                  {!hasUploadedItems && (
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
                            ? IS_TOUCH_DEVICE
                              ? (isAr ? 'اضغط لاختيار الصور' : 'Tap to choose photos')
                              : (isAr ? 'اسحب الصور هنا، أو اضغط للاختيار من جهازك' : 'Drop photos here, or click to choose')
                            : IS_TOUCH_DEVICE
                              ? (isAr ? 'اضغط لاختيار ملف PDF' : 'Tap to choose a PDF')
                              : (isAr ? 'اسحب ملفات PDF هنا، أو اضغط للاختيار من جهازك' : 'Drop PDF files here, or click to choose')}
                        </p>
                        {activeTool === 'images-to-pdf' && <small className="field-hint" style={{ margin: 0 }}>JPG · PNG · WebP</small>}
                      </div>
                      <div className="dropzone-sample-row">
                        {IS_TOUCH_DEVICE && canPasteFiles() && (
                          <button type="button" className="btn btn--sm" onClick={() => { void pasteFromClipboard(); }}>
                            <Icon name="photo" size={15} />
                            <span>{isAr ? 'لصق صورة' : 'Paste a picture'}</span>
                          </button>
                        )}
                        {!TOOLS_WITHOUT_SAMPLE.has(activeTool) && (
                          <button type="button" className="btn btn--sm" disabled={loadingSample} onClick={() => { void handleLoadSamplePdf(); }}>
                            <Icon name="file" size={15} />
                            <span>{loadingSample ? (isAr ? 'جارٍ تجهيز الملف…' : 'Making the sample…') : (isAr ? 'جرّب بملف تجريبي' : 'Try it with a sample file')}</span>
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
                <span>⚡ {isAr ? `تنبيه ذاكرة الهاتف: حجم الملفات (${formatBytes(totalLoadedBytes)}) كبير. قسّم الملف أولاً، أو اضغطه بخيار «لواتساب والبريد».` : `Mobile RAM Guard: Loaded files (${formatBytes(totalLoadedBytes)}) are heavy. Split the file first, or compress it with “For WhatsApp and email”.`}</span>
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
            {result === null && tour}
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
              <div className="alert-banner alert-banner--info" role="region" aria-label={isAr ? 'خطوات المهمة' : 'Steps of this job'} style={{ marginBlockEnd: '0.5rem', flexWrap: 'wrap', gap: '0.45rem' }}>
                <strong>{isAr ? activeRecipe.titleAr : activeRecipe.titleEn}:</strong>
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
                  <button type="button" className="icon-btn" aria-label={isAr ? 'إنهاء المهمة' : 'Leave this job'} onClick={() => { setActiveRecipe(null); }}>×</button>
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
              if (cleanup === null || (activeTool === 'fix-scan' && cleanup.duplicateFileCount === 0)) return null;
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
            {docs.length > 0 && !hideDropzone && activeTool !== 'images-to-pdf' && (
              <FileList
                files={docs.map((d, i) => {
                  const distinct = distinctFileNames[i];
                  const shown = distinct !== undefined && distinct.hasHiddenPrefix ? distinct.shortLabel : truncateFilenamePreserveExt(d.report.fileName);
                  const badge = sourceDocBadges[d.id];
                  return { report: d.report, displayName: maskFilenameForPresentationMode(shown, i, presentationMode, isAr), ...(badge !== undefined ? { badge } : {}) };
                })}
                activeTool={activeTool}
                selectable={showDocSelector}
                selectedId={targetDoc?.id ?? null}
                hideNames={presentationMode}
                renderPage={renderThumbnail}
                onSelect={setSelectedDocId}
                onRead={(id) => {
                  const entry = docs.find((d) => d.id === id);
                  if (entry !== undefined) void loadDocumentBuffer(id).then((buffer) => { setViewerTarget({ fileName: entry.report.fileName, buffer }); });
                }}
                onRemove={(id) => { void removeDocument(id); }}
                onAdd={() => { fileInputRef.current?.click(); }}
                onFix={(tool, id) => { setSelectedDocId(id); selectTool(tool); }}
                onUnlock={handleSessionUnlock}
                onSort={handleQuickSortDocs}
              />
            )}

            {targetDoc !== null && !hideDropzone && !suggestionsDismissed && (
              (targetDoc.report.fileSizeBytes > 5_000_000 && activeTool !== 'compress-target-size') ||
              (targetDoc.report.hasEmbeddedScripts && activeTool !== 'flatten') ||
              (smartDropHint === null && docs.length >= 2 && activeTool !== 'merge' && activeTool !== 'visual-diff' && activeTool !== 'replace-page')
            ) && (
              <div className="smart-suggestions" aria-label={isAr ? 'اقتراحات ذكية لملفك' : 'Smart suggestions'}>
                {targetDoc.report.fileSizeBytes > 5_000_000 && activeTool !== 'compress-target-size' && (
                  <button type="button" className="btn btn--sm" onClick={() => { selectTool('compress-target-size'); }}>
                    💡 {isAr ? 'ملف كبير (> 5MB) — صغّره لبوابات التسليم' : 'Large PDF (> 5MB) — Shrink for Portals'}
                  </button>
                )}
                {targetDoc.report.hasEmbeddedScripts && activeTool !== 'flatten' && (
                  <button type="button" className="btn btn--sm" onClick={() => { selectTool('flatten'); }}>
                    💡 {isAr ? 'أكواد مضمّنة — قفل التعديل وحذف الأكواد' : 'Embedded Code — Lock & Sanitize'}
                  </button>
                )}
                {smartDropHint === null && docs.length >= 2 && activeTool !== 'merge' && activeTool !== 'visual-diff' && activeTool !== 'replace-page' && (
                  <button type="button" className="btn btn--sm" onClick={() => { selectTool('merge'); }}>
                    💡 {isAr ? `لديك ${String(docs.length)} ملفات — دمجها في ملف واحد` : `${String(docs.length)} PDFs loaded — Merge into One`}
                  </button>
                )}
                <button type="button" className="icon-btn" aria-label={isAr ? 'إخفاء الاقتراحات' : 'Dismiss suggestions'} onClick={() => { setSuggestionsDismissed(true); }}>×</button>
              </div>
            )}

            {images.length > 0 && activeTool === 'images-to-pdf' && (
              <>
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
                      <button type="button" className="icon-btn" aria-label="Remove image" onClick={() => { setImages((prev) => prev.filter((item) => item.id !== img.id)); removeRecoverableDocMeta(asDocumentId(img.id)); void documentStore.remove(asDocumentId(img.id)); }}>×</button>
                    </div>
                  </li>
                ))}
              </ul>
              <div className="file-list-foot">
                <button type="button" className="btn btn--sm" onClick={() => { fileInputRef.current?.click(); }}>+ {isAr ? 'إضافة صور' : 'Add images'}</button>
              </div>
              </>
            )}

            <div className="tool-panel-drawer-wrap">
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
              plainLanguageMode={prefs.uiMode === 'simple' && plainLanguageMode}
              activeDocName={targetDoc?.report.fileName ?? null}
              isPinned={prefs.pinnedTools.includes(activeTool)}
              onTogglePin={() => { setPrefs((p) => ({ ...p, pinnedTools: togglePinnedTool(p.pinnedTools, activeTool) })); }}
              onCopySettingsLink={copySettingsLink}
              settingsLinkCopied={linkCopied}
              settingsFromLink={Object.keys(linkSettings).length > 0}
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
              startPhoto={startPhoto}
              readyToRun={canRunPrimaryAction}
              onRectifiedPhotoReady={(buffer, fileName) => { setRescuedPhoto({ buffer, fileName }); }}
              workspaceResetCount={workspaceResetCount}
              typedTextResetCount={typedTextResetCount}
              previewPage={targetDoc !== null ? (workspacePages.find((p) => p.documentId === targetDoc.id) ?? null) : null}
              renderPagePreview={renderHighRes}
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
              onRunOperation={(operation) => { void runPanelOperation(operation); }}
              hasDocs={docs.length > 0}
              totalDocsCount={docs.length}
              loadedDocsMeta={docs.map((d) => ({ id: d.id, fileName: d.report.fileName }))}
              onSwitchToolMode={selectTool}
              isDesktopRuntime={isDesktop}
              activeDocSizeBytes={targetDoc?.report.fileSizeBytes ?? 0}
              activeDocPictures={targetDoc?.report.pictures ?? []}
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
                  <ul style={{ margin: '0.25rem 0 0', paddingInlineStart: '1.1rem', fontSize: 'var(--text-xs)' }}>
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
            {!isPanelOnlyTool(activeTool) && (
              <>
                {jobPlan !== '' && <p className="job-plan-summary" role="status">{jobPlan}</p>}
                <div className="actions-row sticky-action-bar">
                <button type="button" className="btn btn--primary" disabled={!canRunPrimaryAction} onClick={() => { void executeTool(false); }}>{primaryActionLabel}</button>
                {activeJobId !== null && <button type="button" className="btn" onClick={() => { pdfWorkerPool.cancel(activeJobId); }}>{dict.actions.cancel}</button>}
              </div>
              </>
            )}

            <div className="unified-status-area" aria-live="assertive" role="status">
              {disabledReason !== null && !(docs.length === 0 && !hideDropzone && activeTool !== 'images-to-pdf') && !isPanelOnlyTool(activeTool) && (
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
                          jobElapsedMs,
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
                const fixes = getErrorFixActions(activeTool, errorMsg, errorCode);
                return (
                  <div className="alert-banner alert-banner--danger" role="alert" style={{ flexDirection: 'column', alignItems: 'stretch' }}>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.5rem', flexWrap: 'wrap' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem' }}>
                        <ErrorIllustration />
                        <span>{errorCode !== null && errorCode !== 'UNKNOWN_PROCESSING_ERROR' ? errorMsg : (isAr ? rescue.causeAr : rescue.causeEn)}</span>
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
                    {/* One-tap fixes, chosen from the error's type (suggestion 14). Your file stays loaded. */}
                    {fixes.length > 0 && (
                      <div className="actions-row" style={{ marginBlockStart: '0.45rem' }}>
                        {fixes.map((fix, i) => (
                          <button
                            key={fix.targetTool}
                            type="button"
                            className={i === 0 ? 'btn btn--sm btn--primary' : 'btn btn--sm'}
                            onClick={() => { setErrorMsg(null); selectTool(fix.targetTool); }}
                          >
                            🔧 {isAr ? fix.labelAr : fix.labelEn}
                          </button>
                        ))}
                      </div>
                    )}
                    {/* Retrying one page only helps when one page may be the problem, not a password or a scan. */}
                    {failedRecovery !== null && targetDoc !== null && (errorCode === null || errorCode === 'UNKNOWN_PROCESSING_ERROR' || errorCode === 'CORRUPTED_PDF_STRUCTURE' || errorCode === 'MEMORY_LIMIT_EXCEEDED') && (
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

          {result !== null && <div ref={resultRef} className="result-anchor">{tour}</div>}
          {result !== null && (
            <Suspense fallback={null}>
            <ResultCard
              onReportProblem={() => { setReportRequests((n) => n + 1); }}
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
              {...(lastComparedDocId !== null ? { sourceBytes: docs.find((d) => d.id === lastComparedDocId)?.report.fileSizeBytes ?? 0 } : {})}
            />
              <WhenThere run={showResult} />
            </Suspense>
          )}
          {/* "The website rejected my file" is a question about the result, so it sits under it (suggestion 6). */}
          {result !== null && (
            <div className="result-followup">
              <details className="result-more-menu">
                <summary>{isAr ? 'الموقع رفض ملفك؟' : 'Did a website refuse your file?'}</summary>
                <div className="tool-panel" style={{ marginBlockStart: '0.5rem' }}>
                  <div className="form-grid">
                    <label className="field">
                      <span>{isAr ? 'لماذا رفضه الموقع؟' : 'Why did it refuse the file?'}</span>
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
                </div>
              </details>
              <details className="result-more-menu" onToggle={(e) => { setWorkflowDrawerOpen(e.currentTarget.open); }}>
                <summary>{isAr ? 'احفظ إعدادات هذه المهمة' : 'Save the settings of this job'}</summary>
                <div className="tool-panel" style={{ marginBlockStart: '0.5rem' }}>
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
                      {isAr ? `احتفظ بها مؤقتاً (${String(experimentBranches.length)})` : `Keep them for now (${String(experimentBranches.length)})`}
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
                        downloadBlob(blob, `job-ticket-${activeTool}.json`);
                      }}
                    >
                      {isAr ? 'احفظ الإعدادات في ملف' : 'Save the settings to a file'}
                    </button>
                    {workflowDrawerOpen && (
                      <label className="btn btn--sm">
                        <span>{isAr ? 'افتح ملف إعدادات' : 'Open a settings file'}</span>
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
                          ? (isAr ? `✓ الإعدادات تناسب ملفاتك المفتوحة (${String(importedTicket.expectedFileCount)}).` : `✓ The settings fit the files you opened (${String(importedTicket.expectedFileCount)}).`)
                          : (isAr ? `⚠ ${check.mismatchesAr.join(' · ')}` : `⚠ ${check.mismatchesEn.join(' · ')}`)}
                      </p>
                    );
                  })()}
                </div>
              </details>
            </div>
          )}
          {sessionOutputs.length > (result?.artifacts.length ?? 0) && (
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

      {/* Phones: one bar for Tools, Search, Recent and Settings, on the start pages and tool pages (suggestion 12). */}
      <nav className="phone-bottom-bar" aria-label={isAr ? 'التنقل' : 'Navigation'}>
        <button
          type="button"
          aria-expanded={toolsSheetOpen}
          onClick={() => {
            setRecentSheetOpen(false);
            setHeaderMenuOpen(false);
            if (toolsSheetOpen || prefs.uiMode === 'advanced') { setToolsSheetOpen((o) => !o); return; }
            setHomeGridOpen(true);
            window.scrollTo({ top: 0 });
          }}
        >
          <Icon name="layout-grid" size={22} /><span>{isAr ? 'الأدوات' : 'Tools'}</span>
        </button>
        <button type="button" onClick={() => { setToolsSheetOpen(false); setRecentSheetOpen(false); setPaletteOpen(true); }}><Icon name="search" size={22} /><span>{isAr ? 'بحث' : 'Search'}</span></button>
        <button type="button" onClick={() => { setHeaderMenuOpen(false); setToolsSheetOpen(false); setRecentSheetOpen((o) => !o); }} aria-expanded={recentSheetOpen}><Icon name="undo" size={22} /><span>{isAr ? 'الأخيرة' : 'Recent'}</span></button>
        <button type="button" data-testid="phone-settings-button" aria-expanded={headerMenuOpen} onClick={() => { setRecentSheetOpen(false); setToolsSheetOpen(false); setHeaderMenuOpen((open) => !open); }}>
          <Icon name="settings" size={22} /><span>{isAr ? 'الإعدادات' : 'Settings'}</span>
          {prefs.dismissedWhatsNewVersion !== CURRENT_WHATS_NEW_VERSION && <span className="menu-dot" role="img" aria-label={isAr ? `تحديث جديد في ${APP_VERSION}` : `New in ${APP_VERSION}`} />}
        </button>
      </nav>
      {recentSheetOpen && (
        <div className="phone-recent-sheet" role="dialog" aria-label={isAr ? 'الأدوات الأخيرة' : 'Recent tools'}>
          {prefs.recentTools.length === 0 ? <p className="field-hint">{isAr ? 'لا أدوات بعد.' : 'No tools yet.'}</p> : prefs.recentTools.slice(0, 6).map((t) => (
            <button key={t} type="button" className="btn" onClick={() => { setRecentSheetOpen(false); selectTool(t); }}>{toolLabelById.get(t) ?? t}</button>
          ))}
        </div>
      )}
      {toolsSheetOpen && (
        <div
          className="phone-tools-sheet"
          role="dialog"
          aria-label={isAr ? 'كل الأدوات' : 'All tools'}
          onKeyDown={(e) => { if (e.key === 'Escape') setToolsSheetOpen(false); }}
        >
          <ToolSidebar
            activeTool={activeTool}
            audienceFilter={audienceFilter}
            onAudienceFilterChange={setAudienceFilter}
            pinnedTools={prefs.pinnedTools}
            recentTools={prefs.recentTools}
            toolLabel={(t) => toolLabelById.get(t) ?? t}
            onSelectTool={(t) => { setToolsSheetOpen(false); selectTool(t); window.scrollTo({ top: 0 }); }}
            onTogglePin={(toolId) => { setPrefs((p) => ({ ...p, pinnedTools: togglePinnedTool(p.pinnedTools, toolId) })); }}
            onClose={() => { setToolsSheetOpen(false); }}
            isDesktopRuntime={isDesktop}
            density={prefs.sidebarDensity}
            digitStyle={prefs.defaultDigits}
          />
        </div>
      )}
      <AppFooter
        reportRequests={reportRequests}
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

      <CommandPalette open={paletteOpen} items={commandItems} onSelectToolById={selectTool} onSetup={openWithSetup} onClose={() => { setPaletteOpen(false); }} />
      <LightboxModal page={zoomPageObj} pageNumber={(zoomIndex ?? 0) + 1} renderHighRes={renderHighRes} onClose={() => { setZoomIndex(null); }} />
      <QuickViewerModal fileName={viewerTarget?.fileName ?? ''} buffer={viewerTarget?.buffer ?? null} {...(viewerTarget?.initialPage !== undefined ? { initialPage: viewerTarget.initialPage } : {})} onClose={() => { setViewerTarget(null); }} />
      {beforeAfterBuffers !== null && (
        <BeforeAfterSlider beforeBuffer={beforeAfterBuffers.before} afterBuffer={beforeAfterBuffers.after} onClose={() => { setBeforeAfterBuffers(null); }} />
      )}
    </div>
  );
}
