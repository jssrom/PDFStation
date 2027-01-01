import { lazy, Suspense, useEffect, useState, type ChangeEvent } from 'react';

import type { ThumbnailLruCache } from '@core/memory/thumbnailLruCache';
import { asDocumentId, type CompressionPreset, type DocumentId, type PageOrientation, type PageReference, type PaperSize, type PictureInFile, type SplitMode } from '@core/types';
import type { SavedPipeline, ScannerFilter, ScannerImageFrame } from '@core/types.campus';
import type { PortfolioImageItem } from '@core/types.designer';
import type { AttachmentUploadItem, ReceiptEntryInput } from '@core/types.everyday';
import type { SourceDocBadge } from '@core/utils/docIdentity';
import type { DesktopBatchProgress, PageNumberFormat, PdfPermissions, WatermarkPosition } from '@core/types.securityAndBatch';
import { isPanelOnlyTool, type ActiveWorkspaceTool, type PanelOperation } from '@core/types.unified';
import { isTauriDesktopRuntime } from '@core/desktop/tauriBatchBridge';
import { TOOL_MICRO_GUIDES } from '@core/utils/toolMicroGuides';
import { expectedSize, hardlyShrinks } from '@core/utils/expectedSize';
import { formatBytes } from '@core/utils/formatBytes';
import { formatDisplayDigits } from '@core/utils/toolHintsUtils';
import { useI18n } from '@i18n/I18nProvider';
import type { CampusOptionsState } from './CampusToolPanels';
import type { EverydayOptionsState } from './EverydayToolPanels';
import type { Stage5OptionsState } from './StudentToolPanels';
import { formatSelectedIndicesToRange } from '@core/utils/pageSelectionFormatter';
import type { PreferredDigitStyle } from '@core/utils/preferencesStore';
import { describePageRangeSentence } from '@core/utils/uxIntelligence';
import { classifyPaperSizeBadge } from '@core/utils/catalogAndQualityBadgesUtils';
import { buildArabicRangeThumbnailPreview } from '@core/utils/workspaceUxUtils';
import { FilePick } from './FilePick';
import { CompressionProofModal } from './CompressionProofModal';
import { GlossaryTerm } from './GlossaryTerm';
import {
  buildExplainedPageLabels,
  classifySettingOverrideSource,
  parseSpokenPageRangePhrase,
  resolvePhysicalPageByPrintedLabel,
} from '@core/utils/workspacePowerUserUtils';
import { GuidedHelpClip } from './GuidedHelpClip';
import { NumericUnitField } from './NumericUnitField';
import {
  buildVisualRangePreset,
  SECURITY_INTENT_PRESETS,
  type VisualRangePresetKind,
} from '@core/utils/uxPolishBatch2Utils';
import {
  suggestDocumentTitleFromPageText,
  type SuggestedTitleResult,
} from '@core/utils/uxPolishBatch3Utils';
import { Icon } from './Icon';
import { TwoDocPageComposer } from './TwoDocPageComposer';
import { UnifiedToolFrame } from './UnifiedToolFrame';
import type { DesignerOptionsState } from './DesignerToolPanels';
import { MoreSettings } from './MoreSettings';
import type { Stage6OptionsState } from './TeacherToolPanels';

const BayanArabicStudio = lazy(() => import('./BayanArabicStudio').then((m) => ({ default: m.BayanArabicStudio })));
const DrawingMeasurePanel = lazy(() => import('./DrawingMeasurePanel').then((m) => ({ default: m.DrawingMeasurePanel })));
const MultiPdfSearchPanel = lazy(() => import('./MultiPdfSearchPanel').then((m) => ({ default: m.MultiPdfSearchPanel })));
const PageMarksPanel = lazy(() => import('./PageMarksPanel').then((m) => ({ default: m.PageMarksPanel })));
const MakeFormPanel = lazy(() => import('./MakeFormPanel').then((m) => ({ default: m.MakeFormPanel })));
const FixScanPanel = lazy(() => import('./FixScanPanel').then((m) => ({ default: m.FixScanPanel })));
const DirectionBatch = lazy(() => import('./DirectionBatch').then((m) => ({ default: m.DirectionBatch })));
const EditTextPanel = lazy(() => import('./EditTextPanel').then((m) => ({ default: m.EditTextPanel })));
const DirectionPanel = lazy(() => import('./DirectionPanel').then((m) => ({ default: m.DirectionPanel })));
const RedactionCheckPanel = lazy(() => import('./RedactionCheckPanel').then((m) => ({ default: m.RedactionCheckPanel })));
const SignatureCheckPanel = lazy(() => import('./SignatureCheckPanel').then((m) => ({ default: m.SignatureCheckPanel })));
const CampusToolPanels = lazy(() => import('./CampusToolPanels').then((m) => ({ default: m.CampusToolPanels })));
const EverydayToolPanels = lazy(() => import('./EverydayToolPanels').then((m) => ({ default: m.EverydayToolPanels })));
const StudentToolPanels = lazy(() => import('./StudentToolPanels').then((m) => ({ default: m.StudentToolPanels })));
const TeacherToolPanels = lazy(() => import('./TeacherToolPanels').then((m) => ({ default: m.TeacherToolPanels })));
const DesignerToolPanels = lazy(() => import('./DesignerToolPanels').then((m) => ({ default: m.DesignerToolPanels })));
import { VirtualizedThumbnailGrid } from './VirtualizedThumbnailGrid';
import { WatermarkPreview } from './WatermarkPreview';
import { NumberInput } from './NumberInput';

export interface ToolOptionsState {
  readonly preserveOutline: boolean;
  readonly splitKind: SplitMode['kind'];
  readonly splitRangeExpr: string;
  readonly splitInterval: number;
  readonly splitAsZip: boolean;
  readonly compressionPreset: CompressionPreset;
  readonly flattenForms: boolean;
  readonly flattenAnnotations: boolean;
  readonly removeScripts: boolean;
  readonly metaTitle: string;
  readonly metaAuthor: string;
  readonly metaSubject: string;
  readonly metaKeywords: string;
  readonly paperSize: PaperSize;
  readonly orientation: PageOrientation;
  readonly marginMm: number;
  readonly exportImageFormat: 'image/png' | 'image/jpeg';
  readonly exportImageDpi: 72 | 150 | 300;
  readonly exportImagesAsZip: boolean;
  readonly userPassword: string;
  readonly confirmUserPassword: string;
  readonly ownerPassword: string;
  readonly unlockPassword: string;
  readonly permissions: PdfPermissions;
  readonly watermarkText: string;
  readonly watermarkPosition: WatermarkPosition;
  readonly watermarkOpacity: number;
  readonly watermarkFontSize: number;
  readonly enablePageNumbers: boolean;
  readonly pageNumberFormat: PageNumberFormat;
  readonly pageNumberTemplate: string;
  readonly arabicFontName: string | null;
  readonly batchInputDir: string;
  readonly batchOutputDir: string;
  readonly batchRecursive: boolean;
  readonly batchOperationKind: 'compress' | 'flatten' | 'wipe-metadata';
}

export interface ToolPanelProps {
  readonly activeTool: ActiveWorkspaceTool;
  readonly activeToolTitle: string;
  readonly availableDocs: readonly { readonly id: string; readonly name: string }[];
  readonly selectedDocId: string | null;
  readonly onSelectDocId: (id: string) => void;
  readonly showDocSelector: boolean;
  readonly loadActivePdfBuffer: () => Promise<ArrayBuffer | null>;
  readonly loadDocBufferById: (docId: DocumentId) => Promise<ArrayBuffer>;
  readonly activeDocName: string | null;
  readonly isPinned: boolean;
  readonly onTogglePin: () => void;
  readonly onCopySettingsLink?: () => void;
  readonly settingsLinkCopied?: boolean;
  readonly settingsFromLink?: boolean;
  readonly options: ToolOptionsState;
  readonly onChange: <K extends keyof ToolOptionsState>(key: K, value: ToolOptionsState[K]) => void;
  readonly campus: CampusOptionsState;
  readonly onCampusChange: <K extends keyof CampusOptionsState>(key: K, value: CampusOptionsState[K]) => void;
  readonly everyday: EverydayOptionsState;
  readonly onEverydayChange: <K extends keyof EverydayOptionsState>(key: K, value: EverydayOptionsState[K]) => void;
  readonly stage5: Stage5OptionsState;
  readonly onStage5Change: <K extends keyof Stage5OptionsState>(key: K, value: Stage5OptionsState[K]) => void;
  readonly stage6: Stage6OptionsState;
  readonly onStage6Change: <K extends keyof Stage6OptionsState>(key: K, value: Stage6OptionsState[K]) => void;
  readonly designer: DesignerOptionsState;
  readonly onDesignerChange: <K extends keyof DesignerOptionsState>(key: K, value: DesignerOptionsState[K]) => void;
  readonly onSelectIdFront: (file: File) => void;
  readonly onSelectIdBack: (file: File) => void;
  readonly receipts: readonly ReceiptEntryInput[];
  readonly onAddReceiptFiles: (files: readonly File[]) => void;
  readonly onUpdateReceiptMeta: (id: string, field: 'storeName' | 'purchaseDate' | 'amountText' | 'taxText', value: string) => void;
  readonly onRemoveReceipt: (id: string) => void;
  readonly onSelectArabicFont: (file: File) => void;
  readonly onSelectCoverLogo: (file: File) => void;
  readonly hasSignaturePng: boolean;
  readonly onCaptureSignature: (pngBuf: ArrayBuffer) => void;
  readonly onClearSignature: () => void;
  readonly scannerFrames: readonly ScannerImageFrame[];
  readonly onAddScannerFrame: (frame: ScannerImageFrame) => void;
  readonly onRemoveScannerFrame: (id: string) => void;
  readonly onUpdateAllScannerFrames: (filter: ScannerFilter, cropInsetRatio: number) => void;
  readonly savedPipelines: readonly SavedPipeline[];
  readonly onSavePipeline: () => void;
  readonly onLoadPipeline: (pipeline: SavedPipeline) => void;
  readonly onDeletePipeline: (id: string) => void;
  readonly onWipeMetadata: () => void;
  readonly onRunDesktopBatch: () => void;
  readonly desktopBatchProgress: DesktopBatchProgress | null;
  readonly pages: readonly PageReference[];
  readonly selectedPages: ReadonlySet<number>;
  readonly onToggleSelectPage: (index: number, shiftKey: boolean) => void;
  readonly onSmartSelect: (mode: 'all' | 'none' | 'odd' | 'even' | 'invert') => void;
  readonly onBulkRotateSelected: () => void;
  readonly onBulkDeleteSelected: () => void;
  readonly onZoomPage: (index: number) => void;
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  readonly onUndo: () => void;
  readonly onRedo: () => void;
  readonly thumbnailCache: ThumbnailLruCache;
  readonly renderThumbnail: (page: PageReference, signal: AbortSignal) => Promise<ImageBitmap>;
  readonly onReorderPages: (from: number, to: number) => void;
  readonly onRotatePage: (index: number) => void;
  readonly onDuplicatePage?: (index: number) => void;
  readonly onApplyComposedPages?: (nextPages: readonly PageReference[]) => void;
  readonly onDeletePage: (index: number) => void;
  readonly onExtractSinglePage?: (pageNumber1Based: number) => void;
  readonly onQuickShareSinglePage?: (pageRef: PageReference, pageNumber1Based: number, format: 'pdf' | 'png') => void;
  readonly sourceDocBadges?: Readonly<Record<string, SourceDocBadge>>;
  readonly defaultDigits?: PreferredDigitStyle;
  readonly hasRescuedPhoto?: boolean;
  /** A photo from the start page, for the tool that straightens it. */
  readonly startPhoto?: File | null;
  /** The file is there and nothing else has to be filled in or marked first. */
  readonly readyToRun?: boolean;
  readonly onRectifiedPhotoReady?: (buf: ArrayBuffer, fileName: string) => void;
  readonly onSelectOfficeFile?: (file: File) => void;
  readonly onSelectPassportPhoto?: (file: File) => void;
  readonly onSelectPhotoForOcr?: (file: File) => void;
  readonly attachmentUploads?: readonly AttachmentUploadItem[];
  readonly onAddAttachments?: (files: readonly File[]) => void;
  readonly onRemoveAttachment?: (fileName: string) => void;
  readonly portfolioImages?: readonly PortfolioImageItem[];
  readonly onAddPortfolioImages?: (files: readonly File[]) => void;
  readonly onUpdatePortfolioCaption?: (id: string, caption: string) => void;
  readonly onRemovePortfolioImage?: (id: string) => void;
  readonly busy: boolean;
  /** For panels that prepare their own job (the redaction check). */
  readonly onRunOperation: (operation: PanelOperation) => void;
  readonly hasDocs: boolean;
  readonly totalDocsCount: number;
  readonly loadedDocsMeta: readonly { readonly id: string; readonly fileName: string }[];
  readonly onSwitchToolMode: (tool: ActiveWorkspaceTool) => void;
  readonly isDesktopRuntime: boolean;
  readonly activeDocSizeBytes: number;
  readonly activeDocPictures?: readonly PictureInFile[];
  readonly activeDocPageCount: number;
  readonly workspaceResetCount?: number;
  readonly typedTextResetCount?: number;
  /** First page of the selected file, for previews on the user's own page. */
  readonly previewPage: PageReference | null;
  readonly renderPagePreview: (page: PageReference, signal: AbortSignal) => Promise<ImageBitmap>;
  readonly activePageGeometryMm?: { readonly widthMm: number; readonly heightMm: number; readonly rotation: 0 | 90 | 180 | 270; readonly mixedSizes: boolean } | null;
  readonly activeDocEncrypted?: boolean;
  readonly activeDocAttachmentCount?: number;
  readonly activeDocAttachmentNames?: readonly string[];
  readonly presentationMode?: boolean;
  readonly plainLanguageMode?: boolean;
}

const DESIGNER_TOOLS = new Set<ActiveWorkspaceTool>([
  'bleed-crop-marks',
  'color-preflight',
  'font-inspector',
  'export-svg-png',
  'step-and-repeat',
  'extract-palette',
  'ink-coverage-check',
  'cmyk-soft-proof',
  'low-res-map',
  'rich-black-overprint',
  'pdfx-preflight',
  'transparency-report',
  'grid-guides-overlay',
  'portfolio-builder',
  'client-proof-sheet',
  'export-spreads',
  'page-box-inspector',
  'bleed-coverage-check',
  'plate-separations',
  'hairline-finder',
  'translated-layout-check',
  'extract-vector-region',
  'typography-audit',
  'print-handoff-package',
]);

const STAGE6_TOOLS = new Set<ActiveWorkspaceTool>([
  'exam-builder',
  'class-list-personalize',
  'tap-to-grade',
  'bubble-answer-sheet',
  'accessible-handout',
  'redact-by-search',
  'per-page-qr',
  'signin-sheet-generator',
  'split-submissions',
  'anonymous-marking',
  'practice-paper',
  'exam-room-labels',
  'question-bank-exam',
  'grade-report-pdf',
  'attendance-from-scan',
  'report-card-merge',
  'ministry-plan-template',
  'omr-bubble-reader',
  'moderate-rubric-grading',
  'private-feedback-return',
  'verify-scanned-split',
  'accessible-exam-variants',
]);

const STAGE5_TOOLS = new Set<ActiveWorkspaceTool>([
  'browser-batch',
  'collate-duplex',
  'group-project-merge',
  'highlights-to-notes',
  'lms-submission-check',
  'thesis-wizard',
  'bibtex-references',
  'chapter-word-count',
  'highlights-to-quiz',
  'citation-crosscheck',
  'thesis-format-check',
  'cheat-sheet-builder',
  'course-pack-builder',
  'clean-notebook-scans',
  'past-paper-selftest',
  'source-linked-citations',
  'image-occlusion-cards',
  'thesis-consistency-check',
  'arabic-tech-glossary',
  'reading-queue-builder',
  'submission-receipt',
]);

const EVERYDAY_TOOLS = new Set<ActiveWorkspaceTool>([
  'id-card-merge',
  'type-and-fill',
  'quick-stamp',
  'receipts-binder',
  'qr-stamper',
  'replace-page',
  'reverse-pages',
  'grayscale-pdf',
  'booklet-maker',
  'strip-hyperlinks',
  'split-by-size',
  'repair-pdf',
  'auto-straighten',
  'fix-typo',
  'office-to-pdf',
  'errand-presets',
  'passport-photo-sheet',
  'letter-templates',
  'photo-to-text',
  'pdf-attachments',
  'application-packet',
  'find-duplicate-pages',
  'rescue-phone-photo',
  'split-by-bookmarks',
  'fill-acroform',
  'smart-signature-lines',
]);

const CORE_AND_PRO_TOOLS = new Set<ActiveWorkspaceTool>([
  'merge',
  'split',
  'organize',
  'compress',
  'flatten',
  'metadata',
  'images-to-pdf',
  'pdf-to-images',
  'encrypt',
  'unlock',
  'watermark-and-number',
  'desktop-batch',
]);

export function ToolPanel(props: ToolPanelProps) {
  const { activeTool, isPinned, onTogglePin, options, onChange } = props;
  const { locale, dict } = useI18n();
  const isAr = locale === 'ar';
  // The help is there until the file is there. Tools that still need something marked or typed keep it.
  const helped = props.hasDocs && (props.readyToRun === true || isPanelOnlyTool(activeTool));
  const [guideChoice, setGuideChoice] = useState<boolean | null>(null);
  useEffect(() => { setGuideChoice(null); }, [activeTool, helped]);
  const showGuide = guideChoice ?? !helped;
  const [splitChipPageWindow, setSplitChipPageWindow] = useState(0);
  const [showPasswords, setShowPasswords] = useState(false);
  const [compProofOpen, setCompProofOpen] = useState(false);
  const [spokenRangeText, setSpokenRangeText] = useState('');
  const [spokenConfirmPending, setSpokenConfirmPending] = useState<string | null>(null);
  const [romanIntroCount, setRomanIntroCount] = useState(0);
  const [printedPageLookup, setPrintedPageLookup] = useState('');
  const [suggestedTitle, setSuggestedTitle] = useState<SuggestedTitleResult | null>(null);
  const guide = TOOL_MICRO_GUIDES[activeTool];
  const isDesktop = isTauriDesktopRuntime();

  const handleFontFile = (e: ChangeEvent<HTMLInputElement>): void => {
    const file = e.target.files?.[0];
    if (file !== undefined) props.onSelectArabicFont(file);
    e.target.value = '';
  };

  const renderBody = () => {
    if (activeTool === 'multi-pdf-search') {
      return <MultiPdfSearchPanel />;
    }

    if (activeTool === 'verify-signature') {
      return <SignatureCheckPanel docKey={props.selectedDocId} loadPdfBuffer={props.loadActivePdfBuffer} />;
    }

    if (activeTool === 'check-redaction') {
      return (
        <RedactionCheckPanel
          files={props.availableDocs}
          selectedId={props.selectedDocId}
          onSelect={props.onSelectDocId}
          busy={props.busy}
          loadPdfBuffer={(id) => props.loadDocBufferById(asDocumentId(id))}
          renderPage={props.renderPagePreview}
          onRunOperation={props.onRunOperation}
          onSwitchTool={props.onSwitchToolMode}
          onBlackOutWords={(words) => {
            props.onStage6Change('redactSearchPatterns', words.join('\n'));
            props.onSwitchToolMode('redact-by-search');
          }}
        />
      );
    }

    if (activeTool === 'fix-arabic-direction') {
      return (
        <>
        {props.availableDocs.length > 1 && <DirectionBatch key={props.availableDocs.map((d) => d.id).join('|')} files={props.availableDocs.map((d) => ({ id: d.id, fileName: d.name }))} loadPdfBuffer={(id) => props.loadDocBufferById(asDocumentId(id))} />}
        <DirectionPanel
          key={props.selectedDocId}
          docKey={props.selectedDocId}
          fileName={props.activeDocName ?? 'document.pdf'}
          busy={props.busy}
          loadPdfBuffer={props.loadActivePdfBuffer}
          onRunOperation={props.onRunOperation}
          onSwitchTool={props.onSwitchToolMode}
        />
        </>
      );
    }

    if (activeTool === 'edit-text') {
      return <EditTextPanel docKey={props.selectedDocId} fileName={props.activeDocName ?? 'document.pdf'} busy={props.busy} loadPdfBuffer={props.loadActivePdfBuffer} onRunOperation={props.onRunOperation} onSwitchTool={props.onSwitchToolMode} />;
    }

    if (activeTool === 'mark-pdf' || activeTool === 'make-form' || activeTool === 'fix-scan') {
      const shared = { docKey: props.selectedDocId, fileName: props.activeDocName ?? 'document.pdf', busy: props.busy, loadPdfBuffer: props.loadActivePdfBuffer, onRunOperation: props.onRunOperation };
      return activeTool === 'mark-pdf' ? <PageMarksPanel {...shared} /> : activeTool === 'make-form' ? <MakeFormPanel {...shared} /> : <FixScanPanel {...shared} />;
    }

    if (activeTool === 'drawing-measure') {
      return (
        <DrawingMeasurePanel
          docKey={props.selectedDocId}
          loadPdfBuffer={props.loadActivePdfBuffer}
        />
      );
    }

    if (activeTool === 'bayan-arabic-studio') {
      return (
        <BayanArabicStudio
          hasActivePdf={props.hasDocs}
          activePdfName={props.activeDocName}
          loadActivePdfBuffer={props.loadActivePdfBuffer}
        />
      );
    }

    if (DESIGNER_TOOLS.has(activeTool)) {
      return (
        <DesignerToolPanels
          key={`designer-${String(props.typedTextResetCount ?? 0)}`}
          activeTool={activeTool}
          designer={props.designer}
          onChange={props.onDesignerChange}
          {...(props.portfolioImages !== undefined ? { portfolioImages: props.portfolioImages } : {})}
          {...(props.onAddPortfolioImages !== undefined ? { onAddPortfolioImages: props.onAddPortfolioImages } : {})}
          {...(props.onUpdatePortfolioCaption !== undefined ? { onUpdatePortfolioCaption: props.onUpdatePortfolioCaption } : {})}
          {...(props.onRemovePortfolioImage !== undefined ? { onRemovePortfolioImage: props.onRemovePortfolioImage } : {})}
          activeDocKey={props.selectedDocId}
          loadActivePdfBuffer={props.loadActivePdfBuffer}
          activePageGeometryMm={props.activePageGeometryMm ?? null}
        />
      );
    }

    if (STAGE6_TOOLS.has(activeTool)) {
      return (
        <TeacherToolPanels
          key={`teacher-${String(props.workspaceResetCount ?? 0)}`}
          activeTool={activeTool}
          stage6={props.stage6}
          onChange={props.onStage6Change}
          arabicFontName={options.arabicFontName}
          onSelectArabicFont={props.onSelectArabicFont}
          activeDocKey={props.selectedDocId}
          loadActivePdfBuffer={props.loadActivePdfBuffer}
          loadedDocsMeta={props.loadedDocsMeta}
        />
      );
    }

    if (STAGE5_TOOLS.has(activeTool)) {
      return (
        <StudentToolPanels
          key={`student-${String(props.typedTextResetCount ?? 0)}`}
          activeTool={activeTool}
          stage5={props.stage5}
          onChange={props.onStage5Change}
          arabicFontName={options.arabicFontName}
          onSelectArabicFont={props.onSelectArabicFont}
          totalDocsCount={props.totalDocsCount}
          loadedDocsMeta={props.loadedDocsMeta}
          activeDocKey={props.selectedDocId}
          loadActivePdfBuffer={props.loadActivePdfBuffer}
          loadDocBufferById={props.loadDocBufferById}
        />
      );
    }

    if (EVERYDAY_TOOLS.has(activeTool)) {
      return (
        <EverydayToolPanels
          key={`everyday-${String(props.typedTextResetCount ?? 0)}`}
          activeTool={activeTool}
          everyday={props.everyday}
          onChange={props.onEverydayChange}
          onSelectIdFront={props.onSelectIdFront}
          onSelectIdBack={props.onSelectIdBack}
          receipts={props.receipts}
          onAddReceiptFiles={props.onAddReceiptFiles}
          onUpdateReceiptMeta={props.onUpdateReceiptMeta}
          onRemoveReceipt={props.onRemoveReceipt}
          arabicFontName={options.arabicFontName}
          onSelectArabicFont={props.onSelectArabicFont}
          totalDocsCount={props.totalDocsCount}
          activeDocKey={props.selectedDocId}
          loadActivePdfBuffer={props.loadActivePdfBuffer}
          loadDocBufferById={props.loadDocBufferById}
          {...(props.onSelectOfficeFile !== undefined ? { onSelectOfficeFile: props.onSelectOfficeFile } : {})}
          {...(props.onSelectPassportPhoto !== undefined ? { onSelectPassportPhoto: props.onSelectPassportPhoto } : {})}
          {...(props.onSelectPhotoForOcr !== undefined ? { onSelectPhotoForOcr: props.onSelectPhotoForOcr } : {})}
          {...(props.attachmentUploads !== undefined ? { attachmentUploads: props.attachmentUploads } : {})}
          {...(props.onAddAttachments !== undefined ? { onAddAttachments: props.onAddAttachments } : {})}
          {...(props.onRemoveAttachment !== undefined ? { onRemoveAttachment: props.onRemoveAttachment } : {})}
          hasSavedSignature={props.hasSignaturePng}
          loadedDocsMeta={props.loadedDocsMeta}
          {...(props.hasRescuedPhoto !== undefined ? { hasRescuedPhoto: props.hasRescuedPhoto } : {})}
          startPhoto={props.startPhoto ?? null}
          {...(props.onRectifiedPhotoReady !== undefined ? { onRectifiedPhotoReady: props.onRectifiedPhotoReady } : {})}
        />
      );
    }

    if (!CORE_AND_PRO_TOOLS.has(activeTool)) {
      return (
        <CampusToolPanels
          key={`campus-${String(props.typedTextResetCount ?? 0)}`}
          activeTool={activeTool}
          campus={props.campus}
          onChange={props.onCampusChange}
          arabicFontName={options.arabicFontName}
          onSelectArabicFont={props.onSelectArabicFont}
          onSelectCoverLogo={props.onSelectCoverLogo}
          hasSignaturePng={props.hasSignaturePng}
          onCaptureSignature={props.onCaptureSignature}
          onClearSignature={props.onClearSignature}
          scannerFrames={props.scannerFrames}
          onAddScannerFrame={props.onAddScannerFrame}
          onRemoveScannerFrame={props.onRemoveScannerFrame}
          onUpdateAllScannerFrames={props.onUpdateAllScannerFrames}
          activeDocKey={props.selectedDocId}
          loadActivePdfBuffer={props.loadActivePdfBuffer}
          savedPipelines={props.savedPipelines}
          onSavePipeline={props.onSavePipeline}
          onLoadPipeline={props.onLoadPipeline}
          onDeletePipeline={props.onDeletePipeline}
          totalDocsCount={props.totalDocsCount}
          activeDocAttachmentCount={props.activeDocAttachmentCount ?? 0}
          activeDocAttachmentNames={props.activeDocAttachmentNames ?? []}
          activeDocPageCount={props.activeDocPageCount}
        />
      );
    }

    if (activeTool === 'merge' || activeTool === 'organize') {
      return (
        <div className="tool-panel">
          {activeTool === 'merge' && (
            <label className="checkbox-label">
              <input type="checkbox" checked={options.preserveOutline} onChange={(e) => { onChange('preserveOutline', e.target.checked); }} />
              <span>{isAr ? 'بناء فهرس تنقل تلقائياً لكل ملف مدمج' : 'Generate bookmark outline for each merged file'}</span>
            </label>
          )}
          {props.pages.length > 0 && (
            <div className="grid-section">
              <div className="smart-toolbar">
                <div className="actions-row" style={{ marginBlockStart: 0 }}>
                  <button type="button" className="btn btn--sm" disabled={!props.canUndo} onClick={props.onUndo}>↶ {isAr ? 'تراجع' : 'Undo'}</button>
                  <button type="button" className="btn btn--sm" disabled={!props.canRedo} onClick={props.onRedo}>↷ {isAr ? 'إعادة' : 'Redo'}</button>
                  <button type="button" className="btn btn--sm" onClick={() => { props.onSmartSelect('all'); }}>{isAr ? 'الكل' : 'All'}</button>
                  <button type="button" className="btn btn--sm" onClick={() => { props.onSmartSelect('odd'); }}>{isAr ? 'الفردية' : 'Odd'}</button>
                  <button type="button" className="btn btn--sm" onClick={() => { props.onSmartSelect('even'); }}>{isAr ? 'الزوجية' : 'Even'}</button>
                  <button type="button" className="btn btn--sm" onClick={() => { props.onSmartSelect('invert'); }}>{isAr ? 'عكس' : 'Invert'}</button>
                  {props.selectedPages.size > 0 && (
                    <>
                      <button type="button" className="btn btn--sm" onClick={props.onBulkRotateSelected}>↻ ({props.selectedPages.size})</button>
                      <button type="button" className="btn btn--sm btn--danger-outline" onClick={props.onBulkDeleteSelected}>× ({props.selectedPages.size})</button>
                    </>
                  )}
                </div>
              </div>
              {props.loadedDocsMeta.length >= 2 && props.onApplyComposedPages !== undefined && (
                <TwoDocPageComposer
                  pages={props.pages}
                  loadedDocsMeta={props.loadedDocsMeta}
                  onApplyComposedPages={props.onApplyComposedPages}
                />
              )}
              <VirtualizedThumbnailGrid
                pages={props.pages}
                cache={props.thumbnailCache}
                renderThumbnail={props.renderThumbnail}
                selectedIndices={props.selectedPages}
                onToggleSelect={props.onToggleSelectPage}
                onZoomPage={props.onZoomPage}
                onReorderPages={props.onReorderPages}
                onRotatePage={props.onRotatePage}
                {...(props.onDuplicatePage !== undefined ? { onDuplicatePage: props.onDuplicatePage } : {})}
                onDeletePage={props.onDeletePage}
            {...(props.sourceDocBadges !== undefined ? { sourceDocBadges: props.sourceDocBadges } : {})}
            {...(props.activePageGeometryMm !== undefined && props.activePageGeometryMm !== null ? { pageSizeBadgeText: isAr ? classifyPaperSizeBadge(props.activePageGeometryMm.widthMm, props.activePageGeometryMm.heightMm).badgeAr : classifyPaperSizeBadge(props.activePageGeometryMm.widthMm, props.activePageGeometryMm.heightMm).badgeEn } : {})}
            {...(props.onExtractSinglePage !== undefined ? { onExtractSinglePage: props.onExtractSinglePage } : {})}
          {...(props.onQuickShareSinglePage !== undefined ? { onQuickShareSinglePage: props.onQuickShareSinglePage } : {})}
                presentationMode={props.presentationMode === true}
              />
            </div>
          )}
        </div>
      );
    }

    if (activeTool === 'split') {
      return (
        <div className="tool-panel">
          <div className="form-grid">
            <label className="field"><span>{isAr ? 'نمط التقسيم' : 'Split Mode'}</span><select className="select-input" value={options.splitKind} onChange={(e) => { onChange('splitKind', e.target.value as SplitMode['kind']); }}><option value="ranges">{isAr ? 'نطاقات (1-3, 7, 10-end)' : 'Custom Ranges'}</option><option value="every-n">{isAr ? 'كل N صفحة' : 'Every N Pages'}</option><option value="extract-all">{isAr ? 'فصل كل صفحة' : 'Extract All'}</option></select></label>
            {options.splitKind === 'ranges' && (
              <label className="field">
                <span>{isAr ? 'النطاقات (مثال: 1-3، 5، 8-آخر)' : 'Ranges (e.g. 1-3, 5, 8-end)'}</span>
                <input type="text" dir="ltr" className="text-input" value={options.splitRangeExpr} onChange={(e) => { onChange('splitRangeExpr', e.target.value); }} />
                {props.activeDocPageCount > 0 && (() => {
                  const info = describePageRangeSentence(
                    options.splitRangeExpr,
                    props.activeDocPageCount,
                    props.activeDocName ?? 'document.pdf',
                    props.defaultDigits ?? 'western',
                  );
                  return (
                    <div style={{ marginBlockStart: '0.25rem' }}>
                      <small className={info.valid ? 'text-safe' : 'text-warn'}>
                        {info.valid ? '✓ ' : '⚠ '}{isAr ? info.sentenceAr : info.sentenceEn}
                      </small>
                      {info.valid && info.previewFileNames.length > 0 && (
                        <div className="field-hint" style={{ margin: '0.15rem 0 0', fontSize: 'var(--text-xs)' }}>
                          <bdi>{info.previewFileNames.join(' · ')}</bdi>
                        </div>
                      )}
                      {(() => {
                        const rangeThumbs = buildArabicRangeThumbnailPreview(options.splitRangeExpr, props.activeDocPageCount, 4);
                        if (!rangeThumbs.valid || rangeThumbs.previewPages1.length === 0) return null;
                        return (
                          <div className="range-mini-strip" aria-label={isAr ? 'معاينة الصفحات المختارة' : 'Matched page previews'} style={{ display: 'flex', gap: '0.35rem', flexWrap: 'wrap', marginBlockStart: '0.35rem' }}>
                            {rangeThumbs.previewPages1.map((pg1) => (
                              <span key={`rt-${String(pg1)}`} className="badge-pill send-badge--ok">
                                📄 {isAr ? `ص ${String(pg1)}` : `p.${String(pg1)}`}
                              </span>
                            ))}
                            {rangeThumbs.hasMore && (
                              <span className="badge-pill">+{String(rangeThumbs.totalMatchedPages - rangeThumbs.previewPages1.length)}</span>
                            )}
                          </div>
                        );
                      })()}
                    </div>
                  );
                })()}
              </label>
            )}
            {options.splitKind === 'every-n' && (() => {
              const srcBadge = classifySettingOverrideSource(options.splitInterval, 1);
              return (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.25rem' }}>
                  <NumericUnitField label={isAr ? 'عدد الصفحات في كل جزء' : 'Pages per part'} value={options.splitInterval} min={1} max={props.activeDocPageCount > 0 ? props.activeDocPageCount : 100} integerOnly unit={isAr ? 'صفحة' : 'pages'} onCommit={(v) => { onChange('splitInterval', Math.round(v)); }} />
                  <div className="actions-row" style={{ marginBlockStart: 0 }}>
                    <span className="badge-pill">{isAr ? srcBadge.labelAr : srcBadge.labelEn}</span>
                    {srcBadge.canResetSingle && (
                      <button type="button" className="btn btn--sm" onClick={() => { onChange('splitInterval', 1); }}>
                        ↺ {isAr ? 'إعادة هذا الإعداد فقط' : 'Reset this setting'}
                      </button>
                    )}
                  </div>
                </div>
              );
            })()}
          </div>
          {options.splitKind === 'ranges' && props.activeDocPageCount > 0 && (
            <div className="storage-explain-box" style={{ display: 'flex', flexDirection: 'column', gap: '0.45rem' }}>
              <div className="actions-row" style={{ marginBlockStart: 0 }}>
                <input
                  type="text"
                  className="text-input"
                  style={{ flex: 1, minInlineSize: '180px' }}
                  value={spokenRangeText}
                  onChange={(e) => { setSpokenRangeText(e.target.value); setSpokenConfirmPending(null); }}
                  placeholder={isAr ? 'عبارة طبيعية: أول ثلاث صفحات، آخر صفحتين، الصفحات الفردية...' : 'Spoken phrase: first three pages, last 2 pages, odd pages...'}
                />
                <button
                  type="button"
                  className="btn btn--sm"
                  disabled={spokenRangeText.trim().length === 0}
                  onClick={() => {
                    const res = parseSpokenPageRangePhrase(spokenRangeText, props.activeDocPageCount);
                    if (res === null) return;
                    if (res.isDestructiveRemoval) {
                      setSpokenConfirmPending(res.rangeExpression);
                    } else {
                      onChange('splitRangeExpr', res.rangeExpression);
                    }
                  }}
                >
                  🎙 {isAr ? 'تطبيق العبارة' : 'Apply phrase'}
                </button>
              </div>
              {spokenConfirmPending !== null && (
                <div className="alert-banner alert-banner--warn" role="alert">
                  <span>⚠ {isAr ? `تأكيد قبل الحذف/الاستبعاد للصفحات (${spokenConfirmPending})؟` : `Confirm destructive range (${spokenConfirmPending})?`}</span>
                  <button type="button" className="btn btn--sm btn--primary" onClick={() => { onChange('splitRangeExpr', spokenConfirmPending); setSpokenConfirmPending(null); }}>
                    ✓ {isAr ? 'تأكيد' : 'Confirm'}
                  </button>
                </div>
              )}
              <div className="actions-row" style={{ marginBlockStart: 0 }}>
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem', fontSize: 'var(--text-xs)' }}>
                  <span>{isAr ? 'صفحات المقدمة الرومانية (i, ii...):' : 'Roman intro pages (i, ii...):'}</span>
                  <NumberInput min={0} max={Math.max(0, props.activeDocPageCount - 1)} className="text-input" style={{ maxInlineSize: '70px', padding: '0.2rem 0.4rem' }} value={romanIntroCount} onChange={(e) => { setRomanIntroCount(Math.max(0, Number(e.target.value) || 0)); }} />
                </label>
                <input type="text" className="text-input" style={{ maxInlineSize: '150px', padding: '0.25rem 0.5rem' }} value={printedPageLookup} onChange={(e) => { setPrintedPageLookup(e.target.value); }} placeholder={isAr ? 'اختر الصفحة المطبوعة (مثال: 1)' : 'Jump to printed label (e.g. 1)'} />
                {printedPageLookup.trim().length > 0 && (() => {
                  const labels = buildExplainedPageLabels(props.activeDocPageCount, romanIntroCount);
                  const phys = resolvePhysicalPageByPrintedLabel(labels, printedPageLookup);
                  return phys !== null ? (
                    <button type="button" className="btn btn--sm btn--primary" onClick={() => { onChange('splitRangeExpr', String(phys)); }}>
                      {isAr ? `المطبوعة "${printedPageLookup}" = الموضع الفعلي ${String(phys)}` : `Printed "${printedPageLookup}" = Physical p.${String(phys)}`}
                    </button>
                  ) : null;
                })()}
              </div>
            </div>
          )}
          {options.splitKind === 'ranges' && props.pages.length > 0 && (
            <div className="tool-panel" style={{ gap: '0.45rem' }}>
              <div className="chips-scroll-row" role="group" aria-label={isAr ? 'نطاقات سريعة بضغطة واحدة' : 'One-tap visual range presets'}>
                {(
                  [
                    ['first', isAr ? 'الصفحة الأولى' : 'First page'],
                    ['last', isAr ? 'الصفحة الأخيرة' : 'Last page'],
                    ['odd', isAr ? 'الفردية (1,3,5)' : 'Odd pages'],
                    ['even', isAr ? 'الزوجية (2,4,6)' : 'Even pages'],
                    ['invert', isAr ? 'عكس التحديد' : 'Invert selection'],
                  ] as readonly (readonly [VisualRangePresetKind, string])[]
                ).map(([kind, label]) => (
                  <button
                    key={`vr-${kind}`}
                    type="button"
                    className="chip-pill"
                    onClick={() => {
                      const res = buildVisualRangePreset(kind, props.pages.length, props.selectedPages);
                      if (res.rangeExpr.length > 0) onChange('splitRangeExpr', res.rangeExpr);
                    }}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <div className="actions-row" style={{ marginBlockStart: 0 }}>
                <button
                  type="button"
                  className="btn btn--sm"
                  disabled={props.selectedPages.size === 0}
                  onClick={() => { onChange('splitRangeExpr', formatSelectedIndicesToRange(props.selectedPages)); }}
                >
                  👆 {isAr ? `استخدام الصفحات المحددة (${String(props.selectedPages.size)})` : `Use tapped pages (${String(props.selectedPages.size)})`}
                </button>
                <span className="field-hint" style={{ margin: 0 }}>
                  {isAr ? 'اضغط على أرقام الصفحات أدناه للتحديد دون كتابة نطاقات:' : 'Tap page numbers below instead of typing ranges:'}
                </span>
              </div>
              {props.pages.length > 60 && (() => {
                const winSize = 60;
                const winCount = Math.ceil(props.pages.length / winSize);
                const safeWin = Math.min(splitChipPageWindow, winCount - 1);
                return (
                  <div className="chips-scroll-row" role="tablist" aria-label={isAr ? 'نطاق أرقام الصفحات' : 'Page number ranges'}>
                    {Array.from({ length: winCount }, (_, wIdx) => {
                      const s1 = wIdx * winSize + 1;
                      const e1 = Math.min(props.pages.length, (wIdx + 1) * winSize);
                      return (
                        <button
                          key={`swin-${String(wIdx)}`}
                          type="button"
                          role="tab"
                          aria-selected={safeWin === wIdx}
                          className={safeWin === wIdx ? 'chip-pill chip-pill--active' : 'chip-pill'}
                          onClick={() => { setSplitChipPageWindow(wIdx); }}
                        >
                          {String(s1)}–{String(e1)}
                        </button>
                      );
                    })}
                  </div>
                );
              })()}
              <div className="chips-scroll-row" role="group" aria-label={isAr ? 'اختيار الصفحات باللمس' : 'Pick pages by tapping'}>
                {(() => {
                  const winSize = 60;
                  const winCount = Math.max(1, Math.ceil(props.pages.length / winSize));
                  const safeWin = Math.min(splitChipPageWindow, winCount - 1);
                  const offset = safeWin * winSize;
                  return props.pages.slice(offset, offset + winSize).map((_, localIdx) => {
                    const idx = offset + localIdx;
                    const picked = props.selectedPages.has(idx);
                    return (
                      <button
                        key={`pick-${String(idx)}`}
                        type="button"
                        className={picked ? 'chip-pill chip-pill--active' : 'chip-pill'}
                        onClick={(e) => {
                          const next = new Set(props.selectedPages);
                          if (next.has(idx)) next.delete(idx);
                          else next.add(idx);
                          props.onToggleSelectPage(idx, e.shiftKey);
                          const formatted = formatSelectedIndicesToRange(next);
                          if (formatted.length > 0) onChange('splitRangeExpr', formatted);
                        }}
                      >
                        {picked ? '✓ ' : ''}{String(idx + 1)}
                      </button>
                    );
                  });
                })()}
              </div>
            </div>
          )}
          <label className="checkbox-label"><input type="checkbox" checked={options.splitAsZip} onChange={(e) => { onChange('splitAsZip', e.target.checked); }} /><span>{isAr ? 'تصدير كملف ZIP' : 'Export as ZIP'}</span></label>
        </div>
      );
    }

    if (activeTool === 'compress') {
      const size = props.activeDocSizeBytes;
      const sizeWith = (preset: CompressionPreset): number => expectedSize(size, props.activeDocPictures ?? [], preset);
      const describe = (preset: CompressionPreset): string => {
        if (size <= 0) return '';
        const after = sizeWith(preset);
        if (hardlyShrinks(size, after)) return isAr ? 'قد لا يصغر كثيراً' : 'May not get much smaller';
        return isAr ? `نحو ${formatBytes(after)} أو أقل` : `About ${formatBytes(after)} or less`;
      };
      const presets: readonly { readonly id: CompressionPreset; readonly label: string; readonly est: string }[] = [
        { id: 'web', label: dict.compression.webPreset, est: describe('web') },
        { id: 'balanced', label: dict.compression.balancedPreset, est: describe('balanced') },
        { id: 'print', label: dict.compression.printPreset, est: describe('print') },
      ];
      return (
        <div className="tool-panel">
          <CompressionProofModal
            open={compProofOpen}
            loadPdfBuffer={props.loadActivePdfBuffer}
            pageCount={props.activeDocPageCount}
            onChoosePreset={(preset) => { onChange('compressionPreset', preset); }}
            onClose={() => { setCompProofOpen(false); }}
          />
          <div className="preset-cards" role="radiogroup">
            {presets.map((p) => (
              <button key={p.id} type="button" role="radio" aria-checked={options.compressionPreset === p.id} className={options.compressionPreset === p.id ? 'preset-card preset-card--selected' : 'preset-card'} onClick={() => { onChange('compressionPreset', p.id); }}>
                <span>{p.label}</span>
                {p.est !== '' && <small className="field-hint" style={{ display: 'block', marginBlockStart: '0.25rem' }}>{p.est}</small>}
              </button>
            ))}
          </div>
          {size > 0 && hardlyShrinks(size, sizeWith('web')) && (
            <p className="field-hint" role="status" style={{ margin: 0 }}>
              {isAr ? 'ليس في هذا الملف صور كبيرة، وهي ما يجعل الملفات تصغر.' : 'There are no big pictures in this file, and those are what makes files smaller.'}
            </p>
          )}
          {sizeWith(options.compressionPreset) > 2_000_000 && (
            <p className="field-hint" role="status" style={{ margin: 0 }}>
              {isAr ? 'قد يبقى الملف أكبر من 2 MB. للمواقع التي تضع حداً، اختر «إلى حجم تختاره» أعلاه.' : 'This may still be over 2 MB. For websites with a limit, choose “To a Size You Choose” above.'}
            </p>
          )}
          <MoreSettings>
          <div className="actions-row" style={{ marginBlockStart: 0, justifyContent: 'space-between' }}>
            <span className="field-hint" style={{ margin: 0 }}>{isAr ? 'دقة الصور بالترتيب: 96 و150 و300' : 'Picture quality in this order: 96, 150 and 300'} <GlossaryTerm term="dpi" /></span>
            {props.hasDocs && (
              <button type="button" className="btn btn--sm" onClick={() => { setCompProofOpen(true); }}>
                ⚖ {isAr ? 'قارن إعدادين على الصفحة 1 قبل الضغط' : 'Compare 2 settings on Page 1 first'}
              </button>
            )}
          </div>
          </MoreSettings>
        </div>
      );
    }

    if (activeTool === 'flatten') {
      return (
        <div className="tool-panel">
          <details className="result-more-menu" style={{ marginBlockStart: 0 }}>
            <summary>ℹ {isAr ? 'ما معنى التسطيح؟ (قفل الإجابات المعبّأة بشكل دائم)' : 'What does Flatten do? (Make filled answers permanent)'}</summary>
            <div className="bayan-split-grid" style={{ marginBlockStart: '0.45rem', fontSize: 'var(--text-xs)' }}>
              <div>
                <strong>{isAr ? 'قبل التسطيح' : 'Before Flatten'}</strong>
                <p className="field-hint" style={{ margin: '0.2rem 0 0' }}>{isAr ? 'يمكن لأي شخص تعديل خانات النموذج والتعليقات.' : 'Recipients can still edit form answers and comments.'}</p>
              </div>
              <div>
                <strong>{isAr ? 'بعد التسطيح' : 'After Flatten'}</strong>
                <p className="field-hint" style={{ margin: '0.2rem 0 0' }}>{isAr ? 'تُدمج الإجابات في الصفحة نفسها لتصبح غير قابلة للتعديل، مع إبقاء النص قابلاً للبحث.' : 'Answers are baked into the page as read-only ink while keeping regular text searchable.'}</p>
              </div>
            </div>
          </details>
          <label className="checkbox-label"><input type="checkbox" checked={options.flattenForms} onChange={(e) => { onChange('flattenForms', e.target.checked); }} /><span>{isAr ? 'تسطيح النماذج (AcroForm)' : 'Flatten Forms'}</span></label>
          <label className="checkbox-label"><input type="checkbox" checked={options.flattenAnnotations} onChange={(e) => { onChange('flattenAnnotations', e.target.checked); }} /><span>{isAr ? 'دمج التعليقات' : 'Bake Annotations'}</span></label>
          <label className="checkbox-label"><input type="checkbox" checked={options.removeScripts} onChange={(e) => { onChange('removeScripts', e.target.checked); }} /><span>{isAr ? 'حذف السكريبتات المضمّنة (/JS, /OpenAction)' : 'Strip Embedded Scripts'}</span></label>
        </div>
      );
    }

    if (activeTool === 'metadata') {
      return (
        <div className="tool-panel">
          {props.hasDocs && (
            <div className="actions-row" style={{ marginBlockStart: 0 }}>
              <button
                type="button"
                className="btn btn--sm"
                onClick={() => {
                  void props.loadActivePdfBuffer().then(async (buf) => {
                    if (buf === null) return;
                    const { openLocalPdfJsDocument } = await import('@core/rendering/pdfjsLoader');
                    const d = await openLocalPdfJsDocument(new Uint8Array(buf));
                    try {
                      const pg = await d.getPage(1);
                      try {
                        const tc = await pg.getTextContent();
                        const text = tc.items.map((it) => it.str ?? '').join('\n');
                        setSuggestedTitle(suggestDocumentTitleFromPageText(text));
                      } finally {
                        pg.cleanup();
                      }
                    } finally {
                      await d.destroy();
                    }
                  }).catch(() => { setSuggestedTitle(null); });
                }}
              >
                ✨ {isAr ? 'اقتراح العنوان من الصفحة الأولى' : 'Detect Title from Page 1'}
              </button>
              {suggestedTitle !== null && (
                <button
                  type="button"
                  className="chip-pill chip-pill--active"
                  onClick={() => { onChange('metaTitle', suggestedTitle.displayTitle); }}
                >
                  ✓ {isAr ? `استخدام: ${suggestedTitle.displayTitle}` : `Use: ${suggestedTitle.displayTitle}`}
                </button>
              )}
            </div>
          )}
          <div className="form-grid">
            <label className="field"><span>{isAr ? 'العنوان' : 'Title'}</span><input type="text" className="text-input" value={options.metaTitle} onChange={(e) => { onChange('metaTitle', e.target.value); }} /></label>
            <label className="field"><span>{isAr ? 'المؤلف' : 'Author'}</span><input type="text" className="text-input" value={options.metaAuthor} onChange={(e) => { onChange('metaAuthor', e.target.value); }} /></label>
            <label className="field"><span>{isAr ? 'الموضوع' : 'Subject'}</span><input type="text" className="text-input" value={options.metaSubject} onChange={(e) => { onChange('metaSubject', e.target.value); }} /></label>
            <label className="field"><span>{isAr ? 'الكلمات المفتاحية (بفاصلة)' : 'Keywords (comma-separated)'}</span><input type="text" className="text-input" value={options.metaKeywords} onChange={(e) => { onChange('metaKeywords', e.target.value); }} /></label>
          </div>
          <button type="button" className="btn btn--danger-outline" disabled={!props.hasDocs || props.busy} onClick={props.onWipeMetadata}>🧹 {dict.actions.wipeMetadataForPrivacy}</button>
        </div>
      );
    }

    if (activeTool === 'images-to-pdf') {
      return (
        <div className="tool-panel form-grid">
          <label className="field"><span>{isAr ? 'الورق' : 'Paper'}</span><select className="select-input" value={options.paperSize} onChange={(e) => { onChange('paperSize', e.target.value as PaperSize); }}><option value="A4">A4</option><option value="LETTER">Letter</option><option value="FIT">{isAr ? 'مطابق لمقاس الصورة' : 'Fit to Image'}</option></select></label>
          <label className="field"><span>{isAr ? 'الاتجاه' : 'Orientation'}</span><select className="select-input" value={options.orientation} onChange={(e) => { onChange('orientation', e.target.value as PageOrientation); }}><option value="auto">{isAr ? 'تلقائي حسب الصورة' : 'Auto'}</option><option value="portrait">{isAr ? 'عمودي' : 'Portrait'}</option><option value="landscape">{isAr ? 'أفقي' : 'Landscape'}</option></select></label>
          <label className="field"><span>{isAr ? 'الهامش (ملم)' : 'Margin (mm)'}</span><NumberInput min={0} max={40} className="text-input" value={options.marginMm} onChange={(e) => { onChange('marginMm', Math.max(0, Number(e.target.value) || 0)); }} /></label>
        </div>
      );
    }

    if (activeTool === 'pdf-to-images') {
      return (
        <div className="tool-panel">
          <div className="form-grid">
            <label className="field"><span>{isAr ? 'الصيغة' : 'Format'}</span><select className="select-input" value={options.exportImageFormat} onChange={(e) => { onChange('exportImageFormat', e.target.value as 'image/png' | 'image/jpeg'); }}><option value="image/png">PNG</option><option value="image/jpeg">JPEG</option></select></label>
            <label className="field"><span>DPI</span><select className="select-input" value={options.exportImageDpi} onChange={(e) => { onChange('exportImageDpi', Number(e.target.value) as 72 | 150 | 300); }}><option value={72}>72</option><option value={150}>150</option><option value={300}>300</option></select></label>
          </div>
          <label className="checkbox-label"><input type="checkbox" checked={options.exportImagesAsZip} onChange={(e) => { onChange('exportImagesAsZip', e.target.checked); }} /><span>{isAr ? 'تصدير كملف ZIP' : 'Export as ZIP'}</span></label>
        </div>
      );
    }

    if (activeTool === 'encrypt') {
      return (
        <div className="tool-panel">
          <div className="form-grid">
            <label className="field">
              <span>{isAr ? 'كلمة مرور الفتح' : 'User Open Password'}</span>
              <input type={showPasswords ? 'text' : 'password'} className="text-input" value={options.userPassword} onChange={(e) => { onChange('userPassword', e.target.value); }} />
              {options.userPassword.length > 0 && (
                <small className={options.userPassword.length >= 10 ? 'text-safe' : 'text-warn'}>
                  {options.userPassword.length >= 10
                    ? (isAr ? 'قوة كلمة المرور: قوية ✓' : 'Strength: Strong ✓')
                    : options.userPassword.length >= 6
                      ? (isAr ? 'قوة كلمة المرور: متوسطة' : 'Strength: Fair')
                      : (isAr ? 'قوة كلمة المرور: ضعيفة (يُنصح بـ 8+ أحرف)' : 'Strength: Weak (use 8+ chars)')}
                </small>
              )}
            </label>
            <label className="field">
              <span>{isAr ? 'تأكيد كلمة المرور' : 'Confirm Password'}</span>
              <input type={showPasswords ? 'text' : 'password'} className="text-input" value={options.confirmUserPassword} onChange={(e) => { onChange('confirmUserPassword', e.target.value); }} />
              {options.userPassword.length > 0 && options.confirmUserPassword !== options.userPassword && (
                <small className="text-warn">{isAr ? 'كلمتا المرور غير متطابقتين' : 'Passwords do not match'}</small>
              )}
            </label>
          </div>
          <label className="checkbox-label">
            <input type="checkbox" checked={showPasswords} onChange={(e) => { setShowPasswords(e.target.checked); }} />
            <span>{isAr ? 'إظهار كلمات المرور' : 'Show passwords'}</span>
          </label>
          <p className="field-hint text-warn">
            {isAr
              ? 'تنبيه مهم: التشفير محلي 100% ولا توجد طريقة لاستعادة كلمة المرور إذا نسيتها.'
              : 'Important: Encryption is 100% local — a lost password cannot be recovered.'}
          </p>
          <MoreSettings>
            <label className="field" style={{ maxInlineSize: '280px' }}>
              <span>{isAr ? 'كلمة مرور المالك (اختياري)' : 'Owner Password (Optional)'}</span>
              <input type={showPasswords ? 'text' : 'password'} className="text-input" value={options.ownerPassword} onChange={(e) => { onChange('ownerPassword', e.target.value); }} />
            </label>
          <div className="security-presets-grid" role="group" aria-label={isAr ? 'قوالب الحماية المبسّطة' : 'Plain-language security presets'}>
            {SECURITY_INTENT_PRESETS.map((preset) => {
              const active =
                options.permissions.allowPrinting === preset.permissions.allowPrinting &&
                options.permissions.allowCopying === preset.permissions.allowCopying &&
                options.permissions.allowModifying === preset.permissions.allowModifying &&
                options.permissions.allowAnnotations === preset.permissions.allowAnnotations;
              return (
                <button
                  key={preset.id}
                  type="button"
                  className={active ? 'errand-recipe-card errand-recipe-card--active' : 'errand-recipe-card'}
                  onClick={() => { onChange('permissions', { ...preset.permissions }); }}
                >
                  <strong>🛡 {isAr ? preset.titleAr : preset.titleEn}</strong>
                  <small className="field-hint" style={{ margin: 0 }}>{isAr ? preset.descAr : preset.descEn}</small>
                </button>
              );
            })}
          </div>
          <fieldset className="permissions-fieldset">
            <legend>{isAr ? 'الصلاحيات التفصيلية' : 'Detailed Permissions'}</legend>
            {(
              [
                ['allowPrinting', isAr ? 'السماح بالطباعة عالية الدقة' : 'Allow High-Res Printing'],
                ['allowCopying', isAr ? 'السماح بنسخ النص والصور' : 'Allow Copying Text & Images'],
                ['allowModifying', isAr ? 'السماح بالتعديل وتعبئة النماذج' : 'Allow Editing & Form Filling'],
                ['allowAnnotations', isAr ? 'السماح بالتعليقات والتوقيع' : 'Allow Comments & Annotations'],
              ] as const
            ).map(([key, label]) => (
              <label key={key} className="checkbox-label"><input type="checkbox" checked={options.permissions[key]} onChange={(e) => { onChange('permissions', { ...options.permissions, [key]: e.target.checked }); }} /><span>{label}</span></label>
            ))}
          </fieldset>
          <div className="storage-explain-box" role="note">
            <strong>🔐 {isAr ? 'الفرق بين كلمة مرور الفتح وقيود التعديل:' : 'Open Password vs. Edit Restrictions:'}</strong>
            <p className="field-hint" style={{ margin: '0.2rem 0 0' }}>
              {isAr
                ? '«كلمة مرور الفتح» تشفّر محتوى الملف بـ AES-256 وتمنع فتحه دونها، أما «كلمة مرور المالك / الصلاحيات» فهي قيود استرشادية للقارئات فقط. بعد التشفير يمكنك اختبار فتح النسخة مباشرة من بطاقة النتيجة.'
                : 'The "User Open Password" encrypts file content with AES-256 so nobody can open it without the password; "Owner / Permissions" are advisory viewer restrictions. Test-open your encrypted copy in the Result Card before leaving.'}
            </p>
          </div>
          </MoreSettings>
        </div>
      );
    }

    if (activeTool === 'unlock') {
      return (
        <div className="tool-panel">
          {props.hasDocs && props.activeDocEncrypted === false && (
            <div className="alert-banner alert-banner--info" role="status">
              <span>
                ℹ {isAr
                  ? 'هذا المستند غير مشفّر ومفتوح بالفعل — لا يحتاج لإزالة كلمة مرور.'
                  : 'This PDF is already unencrypted and unlocked — no password removal is needed.'}
              </span>
            </div>
          )}
          <label className="field" style={{ maxInlineSize: '280px' }}>
            <span>{isAr ? 'كلمة المرور' : 'Password'}</span>
            <input type="password" className="text-input" value={options.unlockPassword} onChange={(e) => { onChange('unlockPassword', e.target.value); }} />
          </label>
        </div>
      );
    }

    if (activeTool === 'watermark-and-number') {
      const digits = (n: number): string => (options.pageNumberFormat === 'arabic-indic' ? formatDisplayDigits(n, 'arabic-indic') : String(n));
      const firstPageNumber = options.enablePageNumbers
        ? options.pageNumberTemplate.replace('{n}', digits(1)).replace('{total}', digits(Math.max(1, props.activeDocPageCount)))
        : '';
      return (
        <div className="tool-panel">
          <WatermarkPreview
            page={props.previewPage}
            renderPage={props.renderPagePreview}
            pageWidthMm={props.activePageGeometryMm?.widthMm ?? 210}
            pageHeightMm={props.activePageGeometryMm?.heightMm ?? 297}
            text={options.watermarkText}
            position={options.watermarkPosition}
            opacity={options.watermarkOpacity}
            fontSize={options.watermarkFontSize}
            pageNumber={firstPageNumber}
          />
          <div className="form-grid">
            <label className="field"><span>{isAr ? 'نص العلامة المائية' : 'Watermark Text'}</span><input type="text" className="text-input" value={options.watermarkText} onChange={(e) => { onChange('watermarkText', e.target.value); }} /></label>
            <label className="field"><span>{isAr ? 'الموضع' : 'Position'}</span><select className="select-input" value={options.watermarkPosition} onChange={(e) => { onChange('watermarkPosition', e.target.value as WatermarkPosition); }}><option value="diagonal">{isAr ? 'مائل قطرياً (45°)' : 'Diagonal (45°)'}</option><option value="center">{isAr ? 'منتصف الصفحة' : 'Center'}</option><option value="top-start">{isAr ? 'أعلى اليسار' : 'Top left'}</option><option value="bottom-end">{isAr ? 'أسفل اليمين' : 'Bottom right'}</option></select></label>
          </div>
          <label className="checkbox-label"><input type="checkbox" checked={options.enablePageNumbers} onChange={(e) => { onChange('enablePageNumbers', e.target.checked); }} /><span>{isAr ? 'ترقيم الصفحات' : 'Page Numbers'}</span></label>
          {options.enablePageNumbers && (
            <div className="form-grid">
              <label className="field"><span>{isAr ? 'الأرقام' : 'Digits'}</span><select className="select-input" value={options.pageNumberFormat} onChange={(e) => { onChange('pageNumberFormat', e.target.value as PageNumberFormat); }}><option value="arabic-indic">١، ٢، ٣</option><option value="western">1, 2, 3</option></select></label>
            </div>
          )}
          <MoreSettings>
            <div className="form-grid">
            <label className="field"><span>{isAr ? 'الشفافية' : 'Opacity'} ({Math.round(options.watermarkOpacity * 100)}%)</span><input type="range" min={0.05} max={0.8} step={0.05} value={options.watermarkOpacity} onChange={(e) => { onChange('watermarkOpacity', Number(e.target.value)); }} /></label>
            <label className="field"><span>{isAr ? 'حجم الخط' : 'Font Size'} ({options.watermarkFontSize} pt)</span><input type="range" min={14} max={72} step={2} value={options.watermarkFontSize} onChange={(e) => { onChange('watermarkFontSize', Number(e.target.value)); }} /></label>
            <label className="field">
              <span>{isAr ? 'خط عربي مخصص (اختياري — يتوفر خط عربي مدمج)' : 'Custom Arabic Font (Optional — built-in font active)'}</span>
              <FilePick accept=".ttf,.otf" onChange={handleFontFile} fileName={options.arabicFontName} />
              <small className="field-hint" style={{ margin: 0 }}>
                {isAr ? 'لا نغير خطوط ملفك — يُستخدم هذا الخط للنص الذي تضيفه فقط.' : 'Your PDF’s own fonts are never altered — used only for text you add.'}
              </small>
            </label>
              {options.enablePageNumbers && (
              <label className="field"><span>{isAr ? 'نص الترقيم' : 'Page number text'}</span><input type="text" className="text-input" value={options.pageNumberTemplate} onChange={(e) => { onChange('pageNumberTemplate', e.target.value); }} /></label>
              )}
            </div>
          </MoreSettings>
        </div>
      );
    }

    return (
      <div className="tool-panel">
        {!isDesktop ? (
          <p className="field-hint">{isAr ? 'تعمل المعالجة الدفعية للمجلدات عبر Tauri 2 Desktop.' : 'Folder batch mode runs inside Tauri 2 Desktop.'}</p>
        ) : (
          <div className="form-grid">
            <label className="field"><span>Input Dir</span><input type="text" dir="ltr" className="text-input" value={options.batchInputDir} onChange={(e) => { onChange('batchInputDir', e.target.value); }} /></label>
            <label className="field"><span>Output Dir</span><input type="text" dir="ltr" className="text-input" value={options.batchOutputDir} onChange={(e) => { onChange('batchOutputDir', e.target.value); }} /></label>
            <button type="button" className="btn btn--primary" disabled={props.busy} onClick={props.onRunDesktopBatch}>{isAr ? 'بدء الدفعة' : 'Run Batch'}</button>
          </div>
        )}
      </div>
    );
  };

  return (
    <UnifiedToolFrame
      activeTool={activeTool}
      onSwitchToolMode={props.onSwitchToolMode}
      isDesktopRuntime={props.isDesktopRuntime}
      plainLanguageMode={props.plainLanguageMode === true}
    >
      <div className="tool-guide-row">
        <div className="micro-guide-bar">
          <button
            type="button"
            className={showGuide ? 'icon-btn' : 'btn btn--sm micro-guide-open'}
            aria-expanded={showGuide}
            {...(showGuide ? { 'aria-label': isAr ? 'إخفاء الشرح' : 'Hide the help' } : {})}
            onClick={() => { setGuideChoice(!showGuide); }}
          >
            <Icon name="help" size={16} />{!showGuide && <span>{isAr ? 'كيف تعمل؟' : 'How does it work?'}</span>}
          </button>
          {showGuide && <span className="micro-guide-text">{isAr ? guide.ar : guide.en}</span>}
        </div>
        {props.onCopySettingsLink !== undefined && (
          <button
            type="button"
            className="btn btn--sm"
            onClick={props.onCopySettingsLink}
            title={isAr ? 'انسخ رابطاً يفتح هذه الأداة بنفس الإعدادات (دون ملفات أو نصوص شخصية)' : 'Copy a link that opens this tool with the same settings (no files, no personal text)'}
          >
            <Icon name="share" size={14} />{' '}
            {props.settingsLinkCopied === true ? (isAr ? 'نُسخ الرابط ✓' : 'Link copied ✓') : isAr ? 'رابط بالإعدادات' : 'Settings link'}
          </button>
        )}
        <button type="button" className="btn btn--sm" onClick={onTogglePin} title={isAr ? 'تثبيت في المفضلة' : 'Pin to Favorites'}>
          <Icon name={isPinned ? 'star-filled' : 'star'} size={14} />{' '}
          {isAr ? (isPinned ? 'مثبّت' : 'تثبيت') : isPinned ? 'Pinned' : 'Pin'}
        </button>
      </div>
      {props.settingsFromLink === true && (
        <p className="field-hint" role="status" style={{ marginBlock: '0.4rem 0' }}>
          🔗 {isAr ? 'فُتحت الأداة بإعدادات من رابط مُشارك. راجعها قبل التنفيذ.' : 'Opened with settings from a shared link. Check them before you run.'}
        </p>
      )}
      {(activeTool === 'grayscale-pdf' || activeTool === 'invert-dark-slides') && (
        <p className="field-hint" style={{ marginBlockStart: '0.5rem' }}>
          ℹ {isAr
            ? 'ملاحظة: الصفحات المعالجة بهذه الأداة تتحول إلى صور عالية الدقة، لذا لن يكون النص قابلاً للتحديد أو النسخ في الصفحات المعالجة.'
            : 'Trade-off note: Processed pages are rasterized for visual accuracy/security, so text on those pages will no longer be selectable.'}
        </p>
      )}
      <GuidedHelpClip activeTool={activeTool} />
      <Suspense fallback={<div className="thumb-skeleton" style={{ blockSize: '120px', inlineSize: '100%' }} aria-busy="true" />}>
        {renderBody()}
      </Suspense>
    </UnifiedToolFrame>
  );
}
