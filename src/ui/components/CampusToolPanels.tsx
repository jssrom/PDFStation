import { KeepTextSetting } from './KeepTextSetting';
import { inAndroidApp } from '@pwa/androidApp';
import { useEffect, useState, type ChangeEvent } from 'react';
import type { PaperSize } from '@core/types';
import type {
  BookmarkNodeInput,
  FrontMatterStyle,
  NoteInsertMode,
  NotePagePattern,
  NupSlidesPerPage,
  OcrLanguage,
  PipelineStepKind,
  RedactionBox,
  SavedPipeline,
  ScannerFilter,
  ScannerImageFrame,
  SignaturePlacement,
} from '@core/types.campus';
import type { ActiveWorkspaceTool } from '@core/types.unified';
import { useI18n } from '@i18n/I18nProvider';
import { FilePick } from './FilePick';
import { MoreSettings } from './MoreSettings';
import { CameraScannerPanel } from './CameraScannerPanel';
import { bestModelDownloadMb, getOcrCacheReadiness, type OcrCacheReadinessStatus } from '@core/engines/campus/ocrAssetCache';
import { calculatePrintBudgetComparison } from '@core/engines/student/revisionPlannerEngine';
import { dryRunPipelineSteps } from '@core/utils/uxIntelligence';
import { PrintSheetDiagram } from './PrintSheetDiagram';
import { RedactionProofView } from './RedactionProofView';
import { SegmentedControl } from './SegmentedControl';
import { InteractivePageCanvas } from './InteractivePageCanvas';
import { computeBeforeYouPrintSummary } from '@core/utils/uxPolishBatch2Utils';
import { BookmarkVisualEditor } from './BookmarkVisualEditor';
import { EverydayAndClassroomDrawers } from './EverydayAndClassroomDrawers';
import { LiveLayoutDiagram } from './LiveLayoutDiagram';
import { VisualCropHandles } from './VisualCropHandles';
import { SignaturePad } from './SignaturePad';

export interface CampusOptionsState {
  readonly nupSlidesPerPage: NupSlidesPerPage;
  readonly nupIncludeNotes: boolean;
  readonly nupOrientation: 'portrait' | 'landscape';
  readonly nupRtlOrder: boolean;
  readonly nupIncludeSlideNumbers: boolean;
  readonly nupTrimHeaderPercent: number;
  readonly nupDeduplicateReveals: boolean;
  readonly invertOnlyDark: boolean;
  readonly invertDpi: 110 | 150 | 200;
  readonly cropPaddingPt: number;
  readonly cropWhiteThreshold: number;
  readonly cropUniformAllPages: boolean;
  readonly notePattern: NotePagePattern;
  readonly noteInsertMode: NoteInsertMode;
  readonly noteInterval: number;
  readonly normalizeTargetSize: Exclude<PaperSize, 'FIT'>;
  readonly normalizeOrientation: 'portrait' | 'landscape' | 'auto';
  readonly normalizeMarginMm: number;
  readonly targetSizeMb: number;
  readonly targetStripMetadata: boolean;
  readonly targetIncludeArchiveCopy: boolean;
  readonly targetAutoSplitIfOver: boolean;
  readonly coverDirection: 'rtl' | 'ltr';
  readonly coverUniversity: string;
  readonly coverDepartment: string;
  readonly coverCourse: string;
  readonly coverTitle: string;
  readonly coverStudentName: string;
  readonly coverStudentId: string;
  readonly coverInstructor: string;
  readonly coverDate: string;
  readonly coverTemplate: 'classic' | 'modern' | 'calligraphic';
  readonly coverAccentColor: string;
  readonly coverLogoName: string | null;
  readonly bookmarks: readonly BookmarkNodeInput[];
  readonly mixedSkipFirst: number;
  readonly mixedFrontMatterEnd: number;
  readonly mixedFrontStyle: FrontMatterStyle;
  readonly mixedMainDigits: 'arabic-indic' | 'western';
  readonly sigPageNumber: number;
  readonly sigPlacement: SignaturePlacement;
  readonly sigWidthPt: number;
  readonly sigIncludeDate: boolean;
  readonly arabicReverseVisual: boolean;
  readonly arabicOutputFormat: 'txt' | 'md';
  readonly ocrLanguage: OcrLanguage;
  readonly ocrDpi: 150 | 200;
  readonly ocrAllowDownload: boolean;
  readonly ocrHighAccuracy: boolean;
  readonly scannerFilter: ScannerFilter;
  readonly scannerCropInset: number;
  readonly scannerPaperSize: PaperSize;
  readonly blankWhiteRatio: number;
  readonly tablesFormat: 'xlsx' | 'csv';
  readonly markdownText: string;
  readonly markdownDirection: 'rtl' | 'ltr';
  readonly markdownPaperSize: Exclude<PaperSize, 'FIT'>;
  readonly redactionBoxes: readonly RedactionBox[];
  readonly redactionDpi: 150 | 200;
  /** Delete only what is under the boxes and keep the rest of each page as text. */
  readonly redactionKeepText: boolean;
  readonly stripTopMm: number;
  readonly stripBottomMm: number;
  readonly stripLeftMm: number;
  readonly stripRightMm: number;
  readonly stripWhiteout: boolean;
  readonly shareWatermarkText: string;
  readonly shareOwnerPassword: string;
  readonly shareStripAttachments: boolean;
  readonly shareRemoveHidden: boolean;
  readonly pipelineSteps: readonly PipelineStepKind[];
  readonly pipelineSaveName: string;
}

export interface CampusToolPanelsProps {
  readonly activeTool: ActiveWorkspaceTool;
  readonly campus: CampusOptionsState;
  readonly onChange: <K extends keyof CampusOptionsState>(key: K, value: CampusOptionsState[K]) => void;
  readonly arabicFontName: string | null;
  readonly onSelectArabicFont: (file: File) => void;
  readonly onSelectCoverLogo: (file: File) => void;
  readonly hasSignaturePng: boolean;
  readonly onCaptureSignature: (pngBuf: ArrayBuffer) => void;
  readonly onClearSignature: () => void;
  readonly scannerFrames: readonly ScannerImageFrame[];
  readonly onAddScannerFrame: (frame: ScannerImageFrame) => void;
  readonly onRemoveScannerFrame: (id: string) => void;
  readonly onUpdateAllScannerFrames: (filter: ScannerFilter, cropInsetRatio: number) => void;
  readonly activeDocKey: string | null;
  readonly loadActivePdfBuffer: () => Promise<ArrayBuffer | null>;
  readonly savedPipelines: readonly SavedPipeline[];
  readonly onSavePipeline: () => void;
  readonly onLoadPipeline: (pipeline: SavedPipeline) => void;
  readonly onDeletePipeline: (id: string) => void;
  readonly totalDocsCount: number;
  readonly activeDocAttachmentCount?: number;
  readonly activeDocAttachmentNames?: readonly string[];
  readonly activeDocPageCount?: number;
}

const ALL_PIPELINE_STEPS: readonly { readonly id: PipelineStepKind; readonly ar: string; readonly en: string }[] = [
  { id: 'remove-blank-pages', ar: 'حذف الصفحات الفارغة', en: 'Remove Blank Pages' },
  { id: 'auto-crop', ar: 'قص الهوامش البيضاء', en: 'Smart Auto-Crop' },
  { id: 'normalize-a4', ar: 'توحيد مقاس A4', en: 'Normalize to A4' },
  { id: 'mixed-numbering', ar: 'ترقيم أكاديمي', en: 'Academic Numbering' },
  { id: 'wipe-metadata', ar: 'مسح البيانات الوصفية', en: 'Wipe Metadata' },
  { id: 'flatten-sanitize', ar: 'تسطيح وتعقيم', en: 'Flatten & Sanitize' },
  { id: 'compress-balanced', ar: 'ضغط متوازن (150 DPI)', en: 'Balanced Compress' },
  { id: 'compress-target-5mb', ar: 'ضغط لأقل من 5 MB', en: 'Compress Under 5 MB' },
];

export function CampusToolPanels({
  activeTool,
  campus,
  onChange,
  arabicFontName,
  onSelectArabicFont,
  onSelectCoverLogo,
  hasSignaturePng,
  onCaptureSignature,
  onClearSignature,
  scannerFrames,
  onAddScannerFrame,
  onRemoveScannerFrame,
  onUpdateAllScannerFrames,
  activeDocKey,
  loadActivePdfBuffer,
  savedPipelines,
  onSavePipeline,
  onLoadPipeline,
  onDeletePipeline,
  totalDocsCount,
  activeDocAttachmentCount = 0,
  activeDocAttachmentNames = [],
  activeDocPageCount = 0,
}: CampusToolPanelsProps) {
  const { locale } = useI18n();
  const isAr = locale === 'ar';
  const [opaqueRedactionPreview, setOpaqueRedactionPreview] = useState(false);
  const [ocrReadiness, setOcrReadiness] = useState<OcrCacheReadinessStatus | null>(null);
  const [printPricePerSheet, setPrintPricePerSheet] = useState(0.05);
  const [printBudgetLimit, setPrintBudgetLimit] = useState(1.0);
  const [printDoubleSided, setPrintDoubleSided] = useState(true);
  const [cleanroomBusy, setCleanroomBusy] = useState(false);
  const [cleanroomMsg, setCleanroomMsg] = useState<string | null>(null);

  useEffect(() => {
    if (activeTool !== 'offline-ocr') return;
    let active = true;
    const isActive = (): boolean => active;
    void getOcrCacheReadiness(campus.ocrLanguage, campus.ocrHighAccuracy ? 'best' : 'standard').then((status) => {
      if (isActive()) setOcrReadiness(status);
    });
    return () => { active = false; };
  }, [activeTool, campus.ocrLanguage, campus.ocrHighAccuracy]);

  const handleFontFile = (e: ChangeEvent<HTMLInputElement>): void => {
    const file = e.target.files?.[0];
    if (file !== undefined) onSelectArabicFont(file);
    e.target.value = '';
  };

  const handleLogoFile = (e: ChangeEvent<HTMLInputElement>): void => {
    const file = e.target.files?.[0];
    if (file !== undefined) onSelectCoverLogo(file);
    e.target.value = '';
  };

  if (activeTool === 'nup-handout') {
    const printImpact = computeBeforeYouPrintSummary({
      totalPages: Math.max(4, activeDocPageCount || 12),
      pagesPerSide: campus.nupSlidesPerPage,
      monochromeOnly: false,
    });
    return (
      <div className="tool-panel">
        <LiveLayoutDiagram
          kind="nup"
          slidesPerPage={campus.nupSlidesPerPage}
          orientation={campus.nupOrientation}
          includeNotes={campus.nupIncludeNotes}
          rtlOrder={campus.nupRtlOrder}
        />
        <div className="alert-banner alert-banner--safe" role="status">
          <span>🖨 {isAr ? printImpact.labelAr : printImpact.labelEn}</span>
        </div>
        <div className="form-grid">
          <label className="field">
            <span>{isAr ? 'عدد الشرائح / صفحة A4' : 'Slides per A4 Sheet'}</span>
            <select className="select-input" value={campus.nupSlidesPerPage} onChange={(e) => { onChange('nupSlidesPerPage', Number(e.target.value) as NupSlidesPerPage); }}>
              <option value={2}>2</option>
              <option value={4}>4</option>
              <option value={6}>6</option>
            </select>
          </label>
          <label className="field">
            <span>{isAr ? 'اتجاه الورقة' : 'Orientation'}</span>
            <select className="select-input" value={campus.nupOrientation} onChange={(e) => { onChange('nupOrientation', e.target.value as 'portrait' | 'landscape'); }}>
              <option value="portrait">{isAr ? 'عمودي' : 'Portrait'}</option>
              <option value="landscape">{isAr ? 'أفقي' : 'Landscape'}</option>
            </select>
          </label>
        </div>
        <label className="checkbox-label">
          <input type="checkbox" checked={campus.nupIncludeNotes} onChange={(e) => { onChange('nupIncludeNotes', e.target.checked); }} />
          <span>{isAr ? 'أسطر ملاحظات بجانب كل شريحة' : 'Add ruled note lines beside each slide'}</span>
        </label>
        <label className="checkbox-label">
          <input type="checkbox" checked={campus.nupRtlOrder} onChange={(e) => { onChange('nupRtlOrder', e.target.checked); }} />
          <span>{isAr ? 'ترتيب عربي من اليمين لليسار للشرائح (RTL)' : 'Right-to-Left slide order (for Arabic decks)'}</span>
        </label>
        <label className="checkbox-label">
          <input type="checkbox" checked={campus.nupIncludeSlideNumbers} onChange={(e) => { onChange('nupIncludeSlideNumbers', e.target.checked); }} />
          <span>{isAr ? 'طباعة رقم الشريحة أسفل كل شريحة' : 'Print slide number under each slide'}</span>
        </label>
        <label className="checkbox-label">
          <input type="checkbox" checked={campus.nupDeduplicateReveals} onChange={(e) => { onChange('nupDeduplicateReveals', e.target.checked); }} />
          <span>{isAr ? 'دمج شرائح الحركات المتكررة (الإبقاء على الشريحة المكتملة فقط لتوفير الورق)' : 'Collapse incremental PowerPoint reveal builds (keep only final complete slide)'}</span>
        </label>
        <label className="field" style={{ maxInlineSize: '260px' }}>
          <span>{isAr ? 'قص شريط العنوان المتكرر أعلى الشريحة' : 'Trim Repeated Top Title Bar'} ({campus.nupTrimHeaderPercent}%)</span>
          <input type="range" min={0} max={20} step={2} value={campus.nupTrimHeaderPercent} onChange={(e) => { onChange('nupTrimHeaderPercent', Number(e.target.value)); }} />
        </label>
        <details className="result-more-menu">
          <summary>{isAr ? '💰 حاسبة رصيد الطباعة ومعاينة أصغر خط (2 / 4 / 6 شرائح)' : '💰 Print Budget Calculator & Smallest-Font Preview (2 / 4 / 6-up)'}</summary>
          <div className="tool-panel" style={{ marginBlockStart: '0.5rem' }}>
            <div className="form-grid">
              <label className="field">
                <span>{isAr ? 'سعر الورقة الواحدة' : 'Price per sheet'}</span>
                <input type="number" min={0} step={0.01} className="text-input" value={printPricePerSheet} onChange={(e) => { setPrintPricePerSheet(Math.max(0, Number(e.target.value) || 0)); }} />
              </label>
              <label className="field">
                <span>{isAr ? 'الحد الأقصى للميزانية' : 'Budget limit'}</span>
                <input type="number" min={0} step={0.25} className="text-input" value={printBudgetLimit} onChange={(e) => { setPrintBudgetLimit(Math.max(0, Number(e.target.value) || 0)); }} />
              </label>
              <label className="checkbox-label" style={{ alignSelf: 'end' }}>
                <input type="checkbox" checked={printDoubleSided} onChange={(e) => { setPrintDoubleSided(e.target.checked); }} />
                <span>{isAr ? 'طباعة على الوجهين' : 'Double-sided (duplex)'}</span>
              </label>
            </div>
            {(() => {
              const rows = calculatePrintBudgetComparison({
                totalPages: Math.max(1, activeDocPageCount || 24),
                pricePerSheet: printPricePerSheet,
                budgetLimit: printBudgetLimit,
                doubleSided: printDoubleSided,
                baseFontPt: 14,
              });
              const activeRow = rows.find((r) => r.slidesPerPage === campus.nupSlidesPerPage) ?? rows[0];
              return (
                <>
                  <ul className="doc-list">
                    {rows.map((r) => (
                      <li key={r.slidesPerPage} className="doc-item">
                        <span>
                          <strong>{String(r.slidesPerPage)} {isAr ? 'شرائح/صفحة' : 'slides/page'}</strong> · {String(r.physicalSheets)} {isAr ? 'ورقة' : 'sheet(s)'} · {r.estimatedCost.toFixed(2)}
                        </span>
                        <span className={r.withinBudget ? 'badge-pill send-badge--ok' : 'badge-pill send-badge--over'}>
                          {r.withinBudget ? (isAr ? 'ضمن الميزانية' : 'In budget') : (isAr ? 'تجاوز الميزانية' : 'Over budget')} · {String(r.smallestFontPt)} pt
                        </span>
                      </li>
                    ))}
                  </ul>
                  {activeRow !== undefined && (
                    <div className="storage-explain-box" style={{ marginBlockStart: '0.45rem' }}>
                      <div style={{ fontSize: 'var(--text-xs)', marginBlockEnd: '0.25rem' }}>
                        {isAr ? `معاينة مقروئية أصغر خط متوقع لوضع ${String(activeRow.slidesPerPage)} شرائح (~${String(activeRow.smallestFontPt)} pt):` : `Estimated smallest body text preview for ${String(activeRow.slidesPerPage)}-up (~${String(activeRow.smallestFontPt)} pt):`}
                      </div>
                      <p style={{ margin: 0, fontSize: `${String(activeRow.smallestFontPt)}pt`, lineHeight: 1.4, color: 'var(--text-primary)' }}>
                        {isAr ? 'مثال عملي لحجم النص المطبوع على ورقة A4 — Sample printed body text (2026).' : 'Sample printed body text on A4 — مثال عملي لحجم النص المطبوع (2026).'}
                      </p>
                    </div>
                  )}
                </>
              );
            })()}
          </div>
        </details>
      </div>
    );
  }

  if (activeTool === 'invert-dark-slides') {
    return (
      <div className="tool-panel">
        <label className="field" style={{ maxInlineSize: '240px' }}>
          <span>{isAr ? 'الدقة (DPI)' : 'Render DPI'}</span>
          <select className="select-input" value={campus.invertDpi} onChange={(e) => { onChange('invertDpi', Number(e.target.value) as 110 | 150 | 200); }}>
            <option value={110}>110 DPI</option>
            <option value={150}>150 DPI</option>
            <option value={200}>200 DPI</option>
          </select>
        </label>
        <label className="checkbox-label">
          <input type="checkbox" checked={campus.invertOnlyDark} onChange={(e) => { onChange('invertOnlyDark', e.target.checked); }} />
          <span>{isAr ? 'عكس الشرائح الداكنة فقط تلقائياً' : 'Smart detect dark slides only'}</span>
        </label>
      </div>
    );
  }

  if (activeTool === 'auto-crop') {
    return (
      <div className="tool-panel">
        <div className="form-grid">
          <label className="field">
            <span>{isAr ? 'هامش الأمان (نقطة)' : 'Padding (pt)'}</span>
            <input type="number" min={0} max={48} className="text-input" value={campus.cropPaddingPt} onChange={(e) => { onChange('cropPaddingPt', Math.max(0, Number(e.target.value) || 0)); }} />
          </label>
          <label className="field">
            <span>{isAr ? 'حساسية الأبيض (200-252)' : 'White Threshold'}</span>
            <input type="number" min={200} max={252} className="text-input" value={campus.cropWhiteThreshold} onChange={(e) => { onChange('cropWhiteThreshold', Math.min(252, Math.max(200, Number(e.target.value) || 242))); }} />
          </label>
        </div>
        <label className="checkbox-label">
          <input type="checkbox" checked={campus.cropUniformAllPages} onChange={(e) => { onChange('cropUniformAllPages', e.target.checked); }} />
          <span>{isAr ? 'توحيد مقاس القص لجميع الصفحات (مثالي للمذاكرة على التابلت)' : 'Use same uniform crop box for all pages (prevents size jumps on tablets)'}</span>
        </label>
        <VisualCropHandles
          paddingPt={campus.cropPaddingPt}
          onChangePaddingPt={(pt) => { onChange('cropPaddingPt', pt); }}
          onChangeUniformAll={(u) => { onChange('cropUniformAllPages', u); }}
        />
      </div>
    );
  }

  if (activeTool === 'insert-note-pages') {
    return (
      <div className="tool-panel form-grid">
        <label className="field">
          <span>{isAr ? 'النمط' : 'Pattern'}</span>
          <select className="select-input" value={campus.notePattern} onChange={(e) => { onChange('notePattern', e.target.value as NotePagePattern); }}>
            <option value="ruled">{isAr ? 'مسطّر' : 'Ruled'}</option>
            <option value="grid">{isAr ? 'شبكي' : 'Grid'}</option>
            <option value="dot-grid">{isAr ? 'نقطي' : 'Dot Grid'}</option>
            <option value="blank">{isAr ? 'فارغ' : 'Blank'}</option>
          </select>
        </label>
        <label className="field">
          <span>{isAr ? 'الموضع' : 'Mode'}</span>
          <select className="select-input" value={campus.noteInsertMode} onChange={(e) => { onChange('noteInsertMode', e.target.value as NoteInsertMode); }}>
            <option value="after-each">{isAr ? 'بعد كل صفحة' : 'After Each Page'}</option>
            <option value="every-n">{isAr ? 'كل N صفحة' : 'Every N Pages'}</option>
            <option value="at-end">{isAr ? 'في النهاية' : 'At End'}</option>
          </select>
        </label>
        {campus.noteInsertMode !== 'after-each' && (
          <label className="field">
            <span>N</span>
            <input type="number" min={1} className="text-input" value={campus.noteInterval} onChange={(e) => { onChange('noteInterval', Math.max(1, Number(e.target.value) || 1)); }} />
          </label>
        )}
      </div>
    );
  }

  if (activeTool === 'extract-annotated') {
    return <p className="field-hint" style={{ marginBlockStart: '0.75rem' }}>{isAr ? 'يستخرج الصفحات التي تحتوي على تظليل أو ملاحظات فقط.' : 'Extracts only pages with highlights or notes.'}</p>;
  }

  if (activeTool === 'normalize-pages') {
    const isA4 = campus.normalizeTargetSize === 'A4';
    const baseW = isA4 ? 210 : 216;
    const baseH = isA4 ? 297 : 279;
    const wMm = campus.normalizeOrientation === 'landscape' ? baseH : baseW;
    const hMm = campus.normalizeOrientation === 'landscape' ? baseW : baseH;
    return (
      <div className="tool-panel">
        <PrintSheetDiagram widthMm={wMm} heightMm={hMm} marginMm={campus.normalizeMarginMm} label={`${campus.normalizeTargetSize} (${campus.normalizeOrientation})`} />
        <div className="form-grid">
        <label className="field">
          <span>{isAr ? 'المقاس' : 'Size'}</span>
          <select className="select-input" value={campus.normalizeTargetSize} onChange={(e) => { onChange('normalizeTargetSize', e.target.value as Exclude<PaperSize, 'FIT'>); }}>
            <option value="A4">A4</option>
            <option value="LETTER">Letter</option>
          </select>
        </label>
        <label className="field">
          <span>{isAr ? 'الاتجاه' : 'Orientation'}</span>
          <select className="select-input" value={campus.normalizeOrientation} onChange={(e) => { onChange('normalizeOrientation', e.target.value as 'portrait' | 'landscape' | 'auto'); }}>
            <option value="portrait">{isAr ? 'عمودي' : 'Portrait'}</option>
            <option value="landscape">{isAr ? 'أفقي' : 'Landscape'}</option>
            <option value="auto">{isAr ? 'تلقائي' : 'Auto'}</option>
          </select>
        </label>
        <label className="field">
          <span>{isAr ? 'الهامش (ملم)' : 'Margin (mm)'}</span>
          <input type="number" min={0} max={30} className="text-input" value={campus.normalizeMarginMm} onChange={(e) => { onChange('normalizeMarginMm', Math.max(0, Number(e.target.value) || 0)); }} />
        </label>
        </div>
      </div>
    );
  }

  if (activeTool === 'compress-target-size') {
    return (
      <div className="tool-panel">
        <label className="field" style={{ maxInlineSize: '260px' }}>
          <span>{isAr ? 'الحجم الأقصى المطلوب (MB)' : 'Target Max Size (MB)'}</span>
          <input type="number" min={0.2} max={100} step={0.5} className="text-input" value={campus.targetSizeMb} onChange={(e) => { onChange('targetSizeMb', Math.max(0.2, Number(e.target.value) || 2)); }} />
        </label>
        <div className="actions-row" style={{ marginBlockStart: 0 }}>
          {[1, 2, 5, 10].map((mb) => (
            <button key={mb} type="button" className="btn btn--sm" onClick={() => { onChange('targetSizeMb', mb); }}>≤ {mb} MB</button>
          ))}
        </div>
        <label className="checkbox-label">
          <input type="checkbox" checked={campus.targetStripMetadata} onChange={(e) => { onChange('targetStripMetadata', e.target.checked); }} />
          <span>{isAr ? 'مسح البيانات الوصفية لتوفير إضافي' : 'Strip metadata for extra savings'}</span>
        </label>
        <label className="checkbox-label">
          <input type="checkbox" checked={campus.targetIncludeArchiveCopy} onChange={(e) => { onChange('targetIncludeArchiveCopy', e.target.checked); }} />
          <span>{isAr ? 'نسخة للإرسال + نسخة للأرشيف: تصدير ملفين (مضغوط تحت الحد + أصلي عالي الدقة)' : 'Dual export: output both the portal-cap send copy and a high-res archive copy'}</span>
        </label>
        <label className="checkbox-label">
          <input type="checkbox" checked={campus.targetAutoSplitIfOver} onChange={(e) => { onChange('targetAutoSplitIfOver', e.target.checked); }} />
          <span>{isAr ? 'تقسيم تلقائي لأجزاء مرقّمة تحت الحد (لواتساب والبوابات) إذا بقي الحجم أكبر من المطلوب' : 'Auto-split into numbered parts under target MB (WhatsApp/portal fallback) if still over cap'}</span>
        </label>
      </div>
    );
  }

  if (activeTool === 'academic-cover') {
    return (
      <div className="tool-panel form-grid">
        <label className="field"><span>{isAr ? 'الجامعة' : 'University'}</span><input type="text" className="text-input" value={campus.coverUniversity} placeholder={isAr ? 'اسم الجامعة' : 'University Name'} onChange={(e) => { onChange('coverUniversity', e.target.value); }} /></label>
        <label className="field"><span>{isAr ? 'القسم' : 'Department'}</span><input type="text" className="text-input" value={campus.coverDepartment} placeholder={isAr ? 'الكلية أو القسم' : 'Department'} onChange={(e) => { onChange('coverDepartment', e.target.value); }} /></label>
        <label className="field"><span>{isAr ? 'المادة' : 'Course'}</span><input type="text" className="text-input" value={campus.coverCourse} placeholder={isAr ? 'اسم المقرر (اختياري)' : 'Course (Optional)'} onChange={(e) => { onChange('coverCourse', e.target.value); }} /></label>
        <label className="field"><span>{isAr ? 'العنوان' : 'Title'}</span><input type="text" className="text-input" value={campus.coverTitle} placeholder={isAr ? 'عنوان البحث أو الواجب' : 'Assignment / Report Title'} onChange={(e) => { onChange('coverTitle', e.target.value); }} /></label>
        <label className="field"><span>{isAr ? 'الطالب' : 'Student'}</span><input type="text" className="text-input" value={campus.coverStudentName} onChange={(e) => { onChange('coverStudentName', e.target.value); }} /></label>
        <label className="field"><span>{isAr ? 'الرقم الجامعي' : 'Student ID'}</span><input type="text" className="text-input" value={campus.coverStudentId} onChange={(e) => { onChange('coverStudentId', e.target.value); }} /></label>
        <label className="field"><span>{isAr ? 'المشرف' : 'Instructor'}</span><input type="text" className="text-input" value={campus.coverInstructor} onChange={(e) => { onChange('coverInstructor', e.target.value); }} /></label>
        <label className="field"><span>{isAr ? 'التاريخ' : 'Date'}</span><input type="text" className="text-input" value={campus.coverDate} onChange={(e) => { onChange('coverDate', e.target.value); }} /></label>
        <label className="field"><span>{isAr ? 'قالب التصميم' : 'Cover Template'}</span><select className="select-input" value={campus.coverTemplate} onChange={(e) => { onChange('coverTemplate', e.target.value as 'classic' | 'modern' | 'calligraphic'); }}><option value="classic">{isAr ? 'كلاسيكي بإطار مزدوج' : 'Classic Double Border'}</option><option value="modern">{isAr ? 'عصري بترويسة ملونة' : 'Modern Color Header'}</option><option value="calligraphic">{isAr ? 'زخرفي أكاديمي' : 'Ornamental Academic'}</option></select></label>
        <label className="field"><span>{isAr ? 'الشعار (PNG/JPG)' : 'Logo'}</span><FilePick accept="image/png,image/jpeg" onChange={handleLogoFile} fileName={campus.coverLogoName} /></label>
        <MoreSettings>
        <label className="field"><span>{isAr ? 'الاتجاه' : 'Direction'}</span><select className="select-input" value={campus.coverDirection} onChange={(e) => { onChange('coverDirection', e.target.value as 'rtl' | 'ltr'); }}><option value="rtl">RTL</option><option value="ltr">LTR</option></select></label>
        <label className="field"><span>{isAr ? 'اللون الرئيسي' : 'Accent Color'}</span><input type="color" className="text-input" value={campus.coverAccentColor} onChange={(e) => { onChange('coverAccentColor', e.target.value); }} /></label>
        <label className="field"><span>{isAr ? 'خط عربي (.ttf)' : 'Arabic Font'}</span><FilePick accept=".ttf,.otf" onChange={handleFontFile} fileName={arabicFontName} /></label>
        </MoreSettings>
      </div>
    );
  }

  if (activeTool === 'edit-bookmarks') {
    return (
      <BookmarkVisualEditor
        bookmarks={campus.bookmarks}
        maxPage={Math.max(1, activeDocPageCount)}
        onChangeBookmarks={(next) => {
          onChange('bookmarks', next.map((b) => ({ id: b.id, title: b.title, pageNumber: b.pageNumber })));
        }}
      />
    );
  }

  if (activeTool === 'mixed-numbering') {
    return (
      <div className="tool-panel form-grid">
        <label className="field"><span>{isAr ? 'استثناء أول N صفحة' : 'Skip First N'}</span><input type="number" min={0} className="text-input" value={campus.mixedSkipFirst} onChange={(e) => { onChange('mixedSkipFirst', Math.max(0, Number(e.target.value) || 0)); }} /></label>
        <label className="field"><span>{isAr ? 'نهاية التمهيد' : 'Front Matter End'}</span><input type="number" min={0} className="text-input" value={campus.mixedFrontMatterEnd} onChange={(e) => { onChange('mixedFrontMatterEnd', Math.max(0, Number(e.target.value) || 0)); }} /></label>
        <label className="field"><span>{isAr ? 'نمط التمهيد' : 'Front Style'}</span><select className="select-input" value={campus.mixedFrontStyle} onChange={(e) => { onChange('mixedFrontStyle', e.target.value as FrontMatterStyle); }}><option value="roman">i, ii, iii</option><option value="arabic-abjad">أ، ب، ج</option></select></label>
        <label className="field"><span>{isAr ? 'أرقام المتن' : 'Main Digits'}</span><select className="select-input" value={campus.mixedMainDigits} onChange={(e) => { onChange('mixedMainDigits', e.target.value as 'arabic-indic' | 'western'); }}><option value="western">1, 2, 3</option><option value="arabic-indic">١، ٢، ٣</option></select></label>
        <MoreSettings><label className="field"><span>{isAr ? 'خط عربي' : 'Arabic Font'}</span><FilePick accept=".ttf,.otf" onChange={handleFontFile} fileName={arabicFontName} /></label></MoreSettings>
      </div>
    );
  }

  if (activeTool === 'sign-handwritten') {
    return (
      <div className="tool-panel">
        <SignaturePad hasSignature={hasSignaturePng} onCapturePng={onCaptureSignature} onClear={onClearSignature} />
        <div className="form-grid">
          <label className="field"><span>{isAr ? 'رقم الصفحة' : 'Page'}</span><input type="number" min={1} className="text-input" value={campus.sigPageNumber} onChange={(e) => { onChange('sigPageNumber', Math.max(1, Number(e.target.value) || 1)); }} /></label>
          <label className="field"><span>{isAr ? 'الموضع' : 'Placement'}</span><select className="select-input" value={campus.sigPlacement} onChange={(e) => { onChange('sigPlacement', e.target.value as SignaturePlacement); }}><option value="bottom-end">{isAr ? 'أسفل النهاية' : 'Bottom Right'}</option><option value="bottom-center">{isAr ? 'أسفل المنتصف' : 'Bottom Center'}</option><option value="bottom-start">{isAr ? 'أسفل البداية' : 'Bottom Left'}</option></select></label>
        </div>
        <label className="checkbox-label"><input type="checkbox" checked={campus.sigIncludeDate} onChange={(e) => { onChange('sigIncludeDate', e.target.checked); }} /><span>{isAr ? 'إضافة تاريخ اليوم' : 'Add today’s date'}</span></label>
        <MoreSettings>
          <label className="field" style={{ maxInlineSize: '180px' }}><span>{isAr ? 'العرض (نقطة)' : 'Width (pt)'}</span><input type="number" min={50} max={300} className="text-input" value={campus.sigWidthPt} onChange={(e) => { onChange('sigWidthPt', Math.max(50, Number(e.target.value) || 140)); }} /></label>
        </MoreSettings>
      </div>
    );
  }

  if (activeTool === 'arabic-text-fixer') {
    return (
      <div className="tool-panel">
        <label className="field" style={{ maxInlineSize: '240px' }}><span>{isAr ? 'الصيغة' : 'Format'}</span><select className="select-input" value={campus.arabicOutputFormat} onChange={(e) => { onChange('arabicOutputFormat', e.target.value as 'txt' | 'md'); }}><option value="txt">.txt</option><option value="md">.md</option></select></label>
        <label className="checkbox-label"><input type="checkbox" checked={campus.arabicReverseVisual} onChange={(e) => { onChange('arabicReverseVisual', e.target.checked); }} /><span>{isAr ? 'إصلاح السطور العربية المعكوسة' : 'Fix visually reversed Arabic RTL lines'}</span></label>
      </div>
    );
  }

  if (activeTool === 'offline-ocr') {
    return (
      <div className="tool-panel">
        <div className="form-grid">
          <SegmentedControl
            label={isAr ? 'اللغة' : 'Language'}
            value={campus.ocrLanguage}
            onChange={(val) => { onChange('ocrLanguage', val); }}
            options={[
              { value: 'ara+eng', label: 'العربية + EN' },
              { value: 'ara', label: 'العربية' },
              { value: 'eng', label: 'English' },
              // The Android app cannot download, and only carries Arabic and English.
              ...(inAndroidApp() ? [] : [{ value: 'fas+eng' as const, label: 'فارسی' }, { value: 'urd+eng' as const, label: 'اردو' }]),
            ]}
          />
        </div>
        {ocrReadiness !== null && (
          <div className="actions-row" style={{ marginBlockStart: 0 }}>
            <span className={ocrReadiness.runtimeReady ? 'badge-pill send-badge--ok' : 'badge-pill'}>
              {ocrReadiness.runtimeReady
                ? (isAr ? '✓ محرك OCR جاهز محلياً' : '✓ OCR runtime cached')
                : (isAr ? 'محرك OCR غير مثبّت محلياً بعد' : 'OCR runtime not cached yet')}
            </span>
            <span className={ocrReadiness.languageReady ? 'badge-pill send-badge--ok' : 'badge-pill send-badge--over'}>
              {ocrReadiness.languageReady
                ? (isAr ? `✓ حزمة اللغة (${campus.ocrLanguage}) جاهزة دون اتصال` : `✓ Language pack (${campus.ocrLanguage}) ready offline`)
                : (isAr ? `حزمة اللغة ناقصة: ${ocrReadiness.missingLanguages.join(', ')}` : `Missing language pack: ${ocrReadiness.missingLanguages.join(', ')}`)}
            </span>
          </div>
        )}
        {!inAndroidApp() && (
          <>
            <label className="checkbox-label">
              <input type="checkbox" checked={campus.ocrHighAccuracy} onChange={(e) => { onChange('ocrHighAccuracy', e.target.checked); }} />
              <span>
                {isAr
                  ? `دقة أعلى للمسح الضعيف أو القديم (تنزيل لمرة واحدة ≈ ${String(Math.round(bestModelDownloadMb(campus.ocrLanguage)))} ميجابايت، أبطأ قليلاً)`
                  : `Higher accuracy for poor or old scans (one-time download ≈ ${String(Math.round(bestModelDownloadMb(campus.ocrLanguage)))} MB, a little slower)`}
              </span>
            </label>
            <label className="checkbox-label">
              <input type="checkbox" checked={campus.ocrAllowDownload} onChange={(e) => { onChange('ocrAllowDownload', e.target.checked); }} />
              <span>
                {isAr
                  ? 'تنزيل وحفظ حزمة اللغة لـ OCR لمرة واحدة (حتى 20.9 MB من jsDelivr — يُنصح بـ Wi-Fi) للعمل لاحقاً دون إنترنت'
                  : 'Allow one-time download & local cache of OCR language pack (up to 20.9 MB from jsDelivr — Wi-Fi recommended) for offline use'}
              </span>
            </label>
          </>
        )}
        <MoreSettings>
          <SegmentedControl
            label="DPI"
            value={campus.ocrDpi}
            onChange={(val) => { onChange('ocrDpi', val); }}
            options={[
              { value: 150 as const, label: '150 DPI' },
              { value: 200 as const, label: '200 DPI' },
            ]}
          />
          <label className="field"><span>{isAr ? 'خط آخر للنص العربي في الملف' : 'Another font for the Arabic text in the file'}</span><FilePick accept=".ttf,.otf" onChange={handleFontFile} fileName={arabicFontName} /></label>
        <div className="storage-explain-box" role="note">
          <strong>💡 {isAr ? 'ما معنى OCR (التعرّف الضوئي)؟' : 'What does OCR do?'}</strong>
          <p className="field-hint" style={{ margin: '0.25rem 0 0' }}>
            {isAr
              ? 'يحوّل صور الصفحات الممسوحة إلى نص حقيقي قابل للنسخ والبحث داخل الملف — قبل: [صورة ثابتة لا يمكن نسخ كلماتها] ← بعد: [ملف PDF يمكنك البحث فيه عن أي كلمة ونسخها].'
              : 'Turns scanned word images into real selectable, searchable text — Before: [flat photo you cannot search or copy] → After: [searchable PDF where every word can be copied].'}
          </p>
        </div>
        </MoreSettings>
      </div>
    );
  }

  if (activeTool === 'camera-scanner') {
    return (
      <CameraScannerPanel
        frames={scannerFrames}
        defaultFilter={campus.scannerFilter}
        cropInsetRatio={campus.scannerCropInset}
        onChangeFilter={(f) => { onChange('scannerFilter', f); }}
        onChangeCropInset={(r) => { onChange('scannerCropInset', r); }}
        onAddFrame={onAddScannerFrame}
        onRemoveFrame={onRemoveScannerFrame}
        onUpdateAllFrames={onUpdateAllScannerFrames}
      />
    );
  }

  if (activeTool === 'remove-blank-pages') {
    return (
      <div className="tool-panel">
        <label className="field"><span>{isAr ? 'عتبة البياض' : 'Whiteness Threshold'} ({(campus.blankWhiteRatio * 100).toFixed(1)}%)</span><input type="range" min={0.95} max={0.999} step={0.002} value={campus.blankWhiteRatio} onChange={(e) => { onChange('blankWhiteRatio', Number(e.target.value)); }} /></label>
      </div>
    );
  }

  if (activeTool === 'extract-images' || activeTool === 'print-preflight') {
    return null;
  }

  if (activeTool === 'extract-tables-csv') {
    return (
      <div className="tool-panel">
        <div className="form-grid">
          <label className="field">
            <span>{isAr ? 'نوع الملف' : 'File type'}</span>
            <select className="select-input" value={campus.tablesFormat} onChange={(e) => { onChange('tablesFormat', e.target.value === 'csv' ? 'csv' : 'xlsx'); }}>
              <option value="xlsx">{isAr ? 'Excel (‎.xlsx): ورقة لكل جدول' : 'Excel (.xlsx): a sheet for each table'}</option>
              <option value="csv">{isAr ? 'CSV: كل الأسطر في ملف نصي' : 'CSV: every line in one text file'}</option>
            </select>
          </label>
        </div>
        <p className="field-hint" style={{ margin: 0 }}>
          {isAr
            ? 'راجع الأرقام قبل الاعتماد عليها، فالجدول في PDF ليس إلا كلمات وخطوطاً. للملفات الممسوحة ضوئياً شغّل «استخراج النص (OCR)» أولاً.'
            : 'Check the numbers before you rely on them: in a PDF, a table is only words and lines. For scanned files, run Extract Text (OCR) first.'}
        </p>
      </div>
    );
  }

  if (activeTool === 'pdf-to-powerpoint') {
    return (
      <p className="field-hint" style={{ margin: 0 }}>
        {isAr
          ? 'تصبح كل صفحة شريحة: النص قابل للتعديل، والصور قابلة للتحريك، والألوان والخطوط والرسوم خلفية للشريحة. الصفحات الممسوحة ضوئياً تصبح صوراً.'
          : 'Every page becomes a slide: the text can be edited and the pictures moved, while colours, lines and drawings are the background of the slide. Scanned pages become pictures.'}
      </p>
    );
  }

  if (activeTool === 'pdf-to-word') {
    return (
      <p className="field-hint" style={{ margin: 0 }}>
        {isAr
          ? 'ينقل النص والعناوين والجداول والصور إلى ملف Word قابل للتعديل، مع فقرات عربية من اليمين إلى اليسار. لا يُنقل التنسيق الدقيق: الأعمدة تأتي واحداً بعد الآخر، والرسوم البيانية تصبح صوراً. للملفات الممسوحة ضوئياً شغّل «استخراج النص (OCR)» أولاً.'
          : 'Moves text, headings, tables and pictures into an editable Word file, with Arabic paragraphs right-to-left. The exact layout is not kept: columns follow one another, and drawn charts become pictures. For scanned files, run Extract Text (OCR) first.'}
      </p>
    );
  }

  if (activeTool === 'markdown-to-pdf') {
    return (
      <div className="tool-panel">
        <div className="form-grid">
          <label className="field"><span>{isAr ? 'الاتجاه' : 'Direction'}</span><select className="select-input" value={campus.markdownDirection} onChange={(e) => { onChange('markdownDirection', e.target.value as 'rtl' | 'ltr'); }}><option value="ltr">LTR</option><option value="rtl">RTL</option></select></label>
          <label className="field"><span>{isAr ? 'الورق' : 'Paper'}</span><select className="select-input" value={campus.markdownPaperSize} onChange={(e) => { onChange('markdownPaperSize', e.target.value as Exclude<PaperSize, 'FIT'>); }}><option value="A4">A4</option><option value="LETTER">Letter</option></select></label>
          <MoreSettings><label className="field"><span>{isAr ? 'خط عربي' : 'Arabic Font'}</span><FilePick accept=".ttf,.otf" onChange={handleFontFile} fileName={arabicFontName} /></label></MoreSettings>
        </div>
        <div className="actions-row" style={{ marginBlockStart: 0 }}>
          <button type="button" className="btn btn--sm" onClick={() => {
            onChange('markdownDirection', 'ltr');
            onChange('markdownText', '# Lab Report: Experiment 01\n\n## Objective\nVerify system performance and measure latency.\n\n## Measurements\n| Trial | Input | Output | Error % |\n| --- | --- | --- | --- |\n| 1 | 10.0 | 9.92 | 0.8% |\n| 2 | 20.0 | 19.88 | 0.6% |\n\n## Observations\n1. Results closely match theoretical predictions.\n2. Minor drift observed at higher loads.');
          }}>
            🧪 {isAr ? 'قالب تقرير مختبر (EN)' : 'Lab Report Template (EN)'}
          </button>
          <button type="button" className="btn btn--sm" onClick={() => {
            onChange('markdownDirection', 'rtl');
            onChange('markdownText', '# تقرير مختبر: التجربة الأولى\n\n## الهدف من التجربة\nقياس الأداء ومقارنة النتائج العملية بالقيم النظرية.\n\n## النتائج\n- المحاولة الأولى: دقة 99.2%\n- المحاولة الثانية: دقة 99.4%\n\n> تذكير: أرفق خطاً عربياً (.ttf) لتصدير النص العربي بشكل مثالي.');
          }}>
            🧪 {isAr ? 'قالب تقرير مختبر (عربي)' : 'Lab Report Template (AR)'}
          </button>
        </div>
        <textarea className="text-input" rows={7} value={campus.markdownText} onChange={(e) => { onChange('markdownText', e.target.value); }} placeholder={isAr ? 'اكتب ملخصك بصيغة Markdown هنا...' : 'Write your Markdown lab report or notes here...'} />
      </div>
    );
  }

  if (activeTool === 'visual-diff') {
    return (
      <div className="tool-panel">
        <p className="field-hint" style={{ margin: 0 }}>
          {totalDocsCount < 2
            ? (isAr ? 'ارفع آخر مسودة (الملف 1) ونسخة التسليم النهائية (الملف 2) لتحديد الصفحات المتغيّرة وتنبيهك فوراً إن اختفت صفحة المراجع.' : 'Upload your last draft (File 1) and final submission (File 2) to highlight changed pages and alert if the References section disappeared.')
            : (isAr ? '✓ تم تحميل المسودتين — سيتم فحص التغيّرات البصرية والتحقق من بقاء قسم المراجع (References / المراجع).' : '✓ Two drafts ready — will compare every page visually and verify that the References section is still present.')}
        </p>
      </div>
    );
  }

  if (activeTool === 'true-redaction') {
    return (
      <div className="tool-panel">
        <InteractivePageCanvas
          mode="box"
          docKey={activeDocKey}
          loadPdfBuffer={loadActivePdfBuffer}
          boxes={campus.redactionBoxes}
          opaqueBoxes={opaqueRedactionPreview}
          boxHintAr="اسحب فوق الصفحة لرسم مستطيل الطمس النهائي"
          boxHintEn="Click & drag on the page to draw a permanent redaction area"
          onAddBox={(box) => { onChange('redactionBoxes', [...campus.redactionBoxes, box]); }}
        />
        <button type="button" className="btn btn--sm" onClick={() => { onChange('redactionBoxes', [...campus.redactionBoxes, { pageIndex: 0, xRatio: 0.1, yRatio: 0.15, widthRatio: 0.35, heightRatio: 0.06 }]); }}>+ {isAr ? 'إضافة منطقة طمس يدوياً' : 'Add Redaction Region Manually'}</button>
        <KeepTextSetting checked={campus.redactionKeepText} onChange={(on) => { onChange('redactionKeepText', on); }} isAr={isAr} />
        <RedactionProofView
          boxes={campus.redactionBoxes}
          opaquePreview={opaqueRedactionPreview}
          onToggleOpaquePreview={() => { setOpaqueRedactionPreview((v) => !v); }}
          onRemoveBox={(idx) => { onChange('redactionBoxes', campus.redactionBoxes.filter((_, i) => i !== idx)); }}
        />
        <ul className="doc-list">
          {campus.redactionBoxes.map((box, idx) => (
            <li key={idx} className="doc-item">
              <label className="field" style={{ inlineSize: '74px' }}><span>{isAr ? 'صفحة' : 'Pg'}</span><input type="number" min={1} className="text-input" value={box.pageIndex + 1} onChange={(e) => { onChange('redactionBoxes', campus.redactionBoxes.map((b, i) => (i === idx ? { ...b, pageIndex: Math.max(0, (Number(e.target.value) || 1) - 1) } : b))); }} /></label>
              {(['xRatio', 'yRatio', 'widthRatio', 'heightRatio'] as const).map((field) => (
                <label key={field} className="field" style={{ inlineSize: '74px' }}><span>{field.slice(0, 1).toUpperCase()}%</span><input type="number" min={0} max={100} className="text-input" value={Math.round(box[field] * 100)} onChange={(e) => { onChange('redactionBoxes', campus.redactionBoxes.map((b, i) => (i === idx ? { ...b, [field]: Math.min(1, Math.max(0, (Number(e.target.value) || 0) / 100)) } : b))); }} /></label>
              ))}
              <button type="button" className="icon-btn" onClick={() => { onChange('redactionBoxes', campus.redactionBoxes.filter((_, i) => i !== idx)); }}>×</button>
            </li>
          ))}
        </ul>
      </div>
    );
  }

  if (activeTool === 'strip-header-footer') {
    return (
      <div className="tool-panel">
        <div className="form-grid">
          {([['stripTopMm', isAr ? 'أعلى (ملم)' : 'Top (mm)'], ['stripBottomMm', isAr ? 'أسفل (ملم)' : 'Bottom (mm)'], ['stripLeftMm', isAr ? 'يسار (ملم)' : 'Left (mm)'], ['stripRightMm', isAr ? 'يمين (ملم)' : 'Right (mm)']] as const).map(([key, label]) => (
            <label key={key} className="field"><span>{label}</span><input type="number" min={0} max={80} className="text-input" value={campus[key]} onChange={(e) => { onChange(key, Math.max(0, Number(e.target.value) || 0)); }} /></label>
          ))}
        </div>
        <label className="checkbox-label"><input type="checkbox" checked={campus.stripWhiteout} onChange={(e) => { onChange('stripWhiteout', e.target.checked); }} /><span>{isAr ? 'أبقِ حجم الصفحة A4 واترك مكان الترويسة أبيض بدلاً من قصّها (يُحذف النص من الملف في الحالتين)' : 'Keep the A4 size and leave the header area white instead of cropping it (the text is deleted from the file either way)'}</span></label>
      </div>
    );
  }

  if (activeTool === 'share-safe-preset') {
    return (
      <div className="tool-panel">
        <p className="field-hint">
          {isAr
            ? 'تنبيه أمني: قفل التعديل بكلمة مرور المالك هو قيد استرشادي لقارئات PDF فقط ولا يمنع فك القفل. للسرية الكاملة استخدم أداة التشفير AES-256 بكلمة مرور فتح.'
            : 'Security note: Owner-password edit locks are advisory viewer restrictions (any PDF tool can strip them). For true confidentiality, use Encrypt AES-256 with a user open password.'}
        </p>
        <div className={activeDocAttachmentCount > 0 ? 'alert-banner alert-banner--warn' : 'alert-banner alert-banner--info'} role="status">
          <span>
            {activeDocAttachmentCount > 0
              ? isAr
                ? `تم رصد ${String(activeDocAttachmentCount)} مرفق مضمّن داخل الملف (${activeDocAttachmentNames.slice(0, 4).join('، ')}). سيتم مسح المرفقات تلقائياً مع الخيار أدناه.`
                : `Detected ${String(activeDocAttachmentCount)} embedded attachment(s) (${activeDocAttachmentNames.slice(0, 4).join(', ')}). Attachments will be stripped when enabled below.`
              : isAr
                ? 'لا توجد مرفقات ملفات مضمّنة في هذا المستند. سيتم مسح بيانات XMP وInfo نهائياً.'
                : 'No embedded file attachments detected. XMP and /Info metadata will be purged and verified.'}
          </span>
        </div>
        <label className="checkbox-label">
          <input type="checkbox" checked={campus.shareRemoveHidden} onChange={(e) => { onChange('shareRemoveHidden', e.target.checked); }} />
          <span>{isAr ? 'ابحث عن نص مخفي تحت المربعات أو في طبقات مطفأة أو خارج الصفحة، واحذفه نهائياً (يُنصح به)' : 'Find text hidden under boxes, on switched-off layers or outside the page, and delete it (recommended)'}</span>
        </label>
        <label className="checkbox-label">
          <input type="checkbox" checked={campus.shareStripAttachments} onChange={(e) => { onChange('shareStripAttachments', e.target.checked); }} />
          <span>{isAr ? 'إزالة جميع المرفقات المضمّنة (EmbeddedFiles وملفات التعليقات) قبل المشاركة' : 'Strip all embedded file attachments before sharing (recommended)'}</span>
        </label>
        <div className="form-grid">
          <label className="field"><span>{isAr ? 'علامة نسب الملخص' : 'Attribution Watermark'}</span><input type="text" className="text-input" value={campus.shareWatermarkText} onChange={(e) => { onChange('shareWatermarkText', e.target.value); }} /></label>
          <label className="field"><span>{isAr ? 'كلمة مرور قفل التعديل' : 'Edit-Lock Password'}</span><input type="password" className="text-input" value={campus.shareOwnerPassword} onChange={(e) => { onChange('shareOwnerPassword', e.target.value); }} /></label>
          <MoreSettings><label className="field"><span>{isAr ? 'خط عربي' : 'Arabic Font'}</span><FilePick accept=".ttf,.otf" onChange={handleFontFile} fileName={arabicFontName} /></label></MoreSettings>
        </div>
        <div className="storage-explain-box" style={{ display: 'flex', flexDirection: 'column', gap: '0.45rem' }}>
          <strong>🏛 {isAr ? 'تصدير «الغرفة النظيفة» للبوابات الحكومية والقانونية (Cleanroom Preset)' : 'One-Click "Portal & Legal Cleanroom" Export Preset'}</strong>
          <small className="field-hint" style={{ margin: 0 }}>
            {isAr
              ? 'يدمج تسطيح النماذج + إزالة JavaScript وLaunch + مسح XMP/PieceInfo والمرفقات + توليد شهادة بصمة SHA-256 في خطوة واحدة.'
              : 'Combines form flattening, JavaScript/Launch stripping, XMP/PieceInfo & attachment purge, and a SHA-256 verification certificate in one click.'}
          </small>
          <div className="actions-row" style={{ marginBlockStart: 0 }}>
            <button
              type="button"
              className="btn btn--sm btn--primary"
              disabled={activeDocKey === null || cleanroomBusy}
              onClick={() => {
                setCleanroomBusy(true);
                setCleanroomMsg(null);
                void loadActivePdfBuffer()
                  .then(async (buf) => {
                    if (buf === null) return;
                    const { executePortalLegalCleanroomExport } = await import('@core/engines/everyday/portalCleanroomExportEngine');
                    const { triggerArtifactDownload } = await import('@ui/utils/safeDownload');
                    const res = await executePortalLegalCleanroomExport(buf, 'legal-submission');
                    triggerArtifactDownload(res.pdfArtifact);
                    triggerArtifactDownload(res.receiptArtifact);
                    setCleanroomMsg(
                      isAr
                        ? `✓ تم تصدير نسخة Cleanroom + شهادة SHA-256 (${res.sha256Hex.slice(0, 12)}...).`
                        : `✓ Exported Cleanroom PDF + SHA-256 receipt (${res.sha256Hex.slice(0, 12)}...).`,
                    );
                  })
                  .catch(() => {
                    setCleanroomMsg(isAr ? 'تعذر تشغيل تصدير الغرفة النظيفة.' : 'Failed to run Cleanroom export.');
                  })
                  .finally(() => { setCleanroomBusy(false); });
              }}
            >
              🛡 {cleanroomBusy ? (isAr ? 'جارٍ التعقيم...' : 'Sanitizing...') : (isAr ? 'تصدير نسخة Cleanroom + شهادة SHA-256' : 'Export Cleanroom PDF + SHA-256 Receipt')}
            </button>
          </div>
          {cleanroomMsg !== null && <small className="text-safe">{cleanroomMsg}</small>}
        </div>
        <EverydayAndClassroomDrawers
          scope="safety-search"
          activeDocKey={activeDocKey}
          loadActivePdfBuffer={loadActivePdfBuffer}
        />
      </div>
    );
  }

  const dryRun = dryRunPipelineSteps(campus.pipelineSteps);
  return (
    <div className="tool-panel">
      <div className="cost-preview-banner" role="region" aria-label={isAr ? 'معاينة خطوات المسار قبل التشغيل' : 'Pipeline dry-run preview'}>
        <strong>{isAr ? `معاينة جافة للمسار (${String(dryRun.items.length)} خطوات):` : `Pipeline Dry-Run (${String(dryRun.items.length)} step(s)):`}</strong>
        <ol style={{ margin: '0.35rem 0 0', paddingInlineStart: '1.2rem', fontSize: 'var(--text-xs)' }}>
          {dryRun.items.map((it, idx) => (
            <li key={`dr-${String(idx)}`} style={{ marginBlockEnd: '0.3rem' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', flexWrap: 'wrap' }}>
                <span>{isAr ? it.labelAr : it.labelEn}</span>
                {it.irreversible && <span className="badge-pill">{isAr ? 'يزيل التعليقات/التوقيع الرقمي' : 'Strips comments / breaks digital sig'}</span>}
                <button
                  type="button"
                  className="btn btn--sm"
                  onClick={() => {
                    onChange('pipelineSteps', campus.pipelineSteps.filter((s) => s !== it.step));
                  }}
                >
                  × {isAr ? 'تعطيل هذه الخطوة' : 'Disable step'}
                </button>
              </div>
              {it.warningEn !== undefined && (
                <div className="text-warn" style={{ fontSize: 'var(--text-xs)' }}>⚠ {isAr ? (it.warningAr ?? it.warningEn) : it.warningEn}</div>
              )}
            </li>
          ))}
        </ol>
      </div>
      <div className="actions-row" style={{ marginBlockStart: 0 }}>
        {savedPipelines.map((pl) => (
          <div key={pl.id} style={{ display: 'inline-flex', gap: '0.25rem', alignItems: 'center' }}>
            <button type="button" className="btn btn--sm" onClick={() => { onLoadPipeline(pl); }}>⚡ {pl.name}</button>
            <button type="button" className="icon-btn" onClick={() => { onDeletePipeline(pl.id); }}>×</button>
          </div>
        ))}
      </div>
      <fieldset className="permissions-fieldset">
        <legend>{isAr ? 'خطوات السلسلة' : 'Chained Steps'}</legend>
        {ALL_PIPELINE_STEPS.map((st) => (
          <label key={st.id} className="checkbox-label">
            <input type="checkbox" checked={campus.pipelineSteps.includes(st.id)} onChange={() => {
              const nextSet = new Set(campus.pipelineSteps);
              if (nextSet.has(st.id)) nextSet.delete(st.id);
              else nextSet.add(st.id);
              const ordered = ALL_PIPELINE_STEPS.map((step) => step.id).filter((id) => nextSet.has(id));
              onChange('pipelineSteps', ordered);
            }} />
            <span>{isAr ? st.ar : st.en}</span>
          </label>
        ))}
      </fieldset>
      <div className="actions-row" style={{ marginBlockStart: 0 }}>
        <input type="text" className="text-input" value={campus.pipelineSaveName} onChange={(e) => { onChange('pipelineSaveName', e.target.value); }} placeholder={isAr ? 'اسم الوصفة...' : 'Recipe name...'} />
        <button type="button" className="btn btn--sm" disabled={campus.pipelineSteps.length === 0 || campus.pipelineSaveName.trim() === ''} onClick={onSavePipeline}>💾 {isAr ? 'حفظ' : 'Save'}</button>
      </div>
    </div>
  );
}
