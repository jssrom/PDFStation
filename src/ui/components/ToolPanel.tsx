import { useState, type ChangeEvent } from 'react';
import { parseRangeExpression } from '@core/engines/structural/pageRangeParser';
import type { ThumbnailLruCache } from '@core/memory/thumbnailLruCache';
import type { CompressionPreset, PageOrientation, PageReference, PaperSize, SplitMode } from '@core/types';
import type { SavedPipeline, ScannerFilter, ScannerImageFrame } from '@core/types.campus';
import type { ReceiptEntryInput } from '@core/types.everyday';
import type { DesktopBatchProgress, PageNumberFormat, PdfPermissions, WatermarkPosition } from '@core/types.v2';
import type { ActiveWorkspaceTool } from '@core/types.unified';
import { isTauriDesktopRuntime } from '@core/desktop/tauriBatchBridge';
import { TOOL_MICRO_GUIDES } from '@core/utils/toolMicroGuides';
import { useI18n } from '@i18n/I18nProvider';
import { CampusToolPanels, type CampusOptionsState } from './CampusToolPanels';
import { EverydayToolPanels, type EverydayOptionsState } from './EverydayToolPanels';
import { StudentToolPanels, type Stage5OptionsState } from './StudentToolPanels';
import { UnifiedToolFrame } from './UnifiedToolFrame';
import { BayanArabicStudio } from './BayanArabicStudio';
import { DesignerToolPanels, type DesignerOptionsState } from './DesignerToolPanels';
import { TeacherToolPanels, type Stage6OptionsState } from './TeacherToolPanels';
import { VirtualizedThumbnailGrid } from './VirtualizedThumbnailGrid';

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
  readonly activeDocName: string | null;
  readonly isPinned: boolean;
  readonly onTogglePin: () => void;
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
  readonly onUpdateReceiptMeta: (id: string, field: 'storeName' | 'purchaseDate' | 'amountText', value: string) => void;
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
  readonly onDeletePage: (index: number) => void;
  readonly busy: boolean;
  readonly hasDocs: boolean;
  readonly totalDocsCount: number;
  readonly loadedDocsMeta: readonly { readonly id: string; readonly fileName: string }[];
  readonly onSwitchToolMode: (tool: ActiveWorkspaceTool) => void;
  readonly isDesktopRuntime: boolean;
  readonly activeDocSizeBytes: number;
  readonly activeDocPageCount: number;
}

const DESIGNER_TOOLS = new Set<ActiveWorkspaceTool>([
  'bleed-crop-marks',
  'color-preflight',
  'font-inspector',
  'export-svg-png',
  'step-and-repeat',
  'extract-palette',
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
  const [showGuide, setShowGuide] = useState(true);
  const [confirmUserPw, setConfirmUserPw] = useState('');
  const [showPasswords, setShowPasswords] = useState(false);
  const guide = TOOL_MICRO_GUIDES[activeTool];
  const isDesktop = isTauriDesktopRuntime();

  const handleFontFile = (e: ChangeEvent<HTMLInputElement>): void => {
    const file = e.target.files?.[0];
    if (file !== undefined) props.onSelectArabicFont(file);
    e.target.value = '';
  };

  const renderBody = () => {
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
          activeTool={activeTool}
          designer={props.designer}
          onChange={props.onDesignerChange}
        />
      );
    }

    if (STAGE6_TOOLS.has(activeTool)) {
      return (
        <TeacherToolPanels
          activeTool={activeTool}
          stage6={props.stage6}
          onChange={props.onStage6Change}
          arabicFontName={options.arabicFontName}
          onSelectArabicFont={props.onSelectArabicFont}
          activeDocKey={props.selectedDocId}
          loadActivePdfBuffer={props.loadActivePdfBuffer}
        />
      );
    }

    if (STAGE5_TOOLS.has(activeTool)) {
      return (
        <StudentToolPanels
          activeTool={activeTool}
          stage5={props.stage5}
          onChange={props.onStage5Change}
          arabicFontName={options.arabicFontName}
          onSelectArabicFont={props.onSelectArabicFont}
          totalDocsCount={props.totalDocsCount}
          loadedDocsMeta={props.loadedDocsMeta}
        />
      );
    }

    if (EVERYDAY_TOOLS.has(activeTool)) {
      return (
        <EverydayToolPanels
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
        />
      );
    }

    if (!CORE_AND_PRO_TOOLS.has(activeTool)) {
      return (
        <CampusToolPanels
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
              <VirtualizedThumbnailGrid
                pages={props.pages}
                cache={props.thumbnailCache}
                renderThumbnail={props.renderThumbnail}
                selectedIndices={props.selectedPages}
                onToggleSelect={props.onToggleSelectPage}
                onZoomPage={props.onZoomPage}
                onReorderPages={props.onReorderPages}
                onRotatePage={props.onRotatePage}
                onDeletePage={props.onDeletePage}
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
                  try {
                    const groups = parseRangeExpression(options.splitRangeExpr, props.activeDocPageCount);
                    return (
                      <small className="text-safe">
                        ✓ {isAr ? `سينشئ ${String(groups.length)} ملفاً` : `Will create ${String(groups.length)} file(s)`}
                      </small>
                    );
                  } catch {
                    return (
                      <small className="text-warn">
                        {isAr ? `أدخل أرقاماً بين 1 و ${String(props.activeDocPageCount)}` : `Use page numbers between 1 and ${String(props.activeDocPageCount)}`}
                      </small>
                    );
                  }
                })()}
              </label>
            )}
            {options.splitKind === 'every-n' && <label className="field"><span>N</span><input type="number" min={1} className="text-input" value={options.splitInterval} onChange={(e) => { onChange('splitInterval', Math.max(1, Number(e.target.value) || 1)); }} /></label>}
          </div>
          <label className="checkbox-label"><input type="checkbox" checked={options.splitAsZip} onChange={(e) => { onChange('splitAsZip', e.target.checked); }} /><span>{isAr ? 'تصدير كملف ZIP' : 'Export as ZIP'}</span></label>
        </div>
      );
    }

    if (activeTool === 'compress') {
      const fmtEst = (ratio: number): string => {
        if (props.activeDocSizeBytes <= 0) return '';
        const estMb = (props.activeDocSizeBytes * ratio) / (1024 * 1024);
        return estMb >= 1 ? `~${estMb.toFixed(1)} MB` : `~${String(Math.max(10, Math.round((props.activeDocSizeBytes * ratio) / 1024)))} KB`;
      };
      const presets: readonly { readonly id: CompressionPreset; readonly label: string; readonly est: string }[] = [
        { id: 'web', label: dict.compression.webPreset, est: fmtEst(0.32) },
        { id: 'balanced', label: dict.compression.balancedPreset, est: fmtEst(0.55) },
        { id: 'print', label: dict.compression.printPreset, est: fmtEst(0.82) },
      ];
      return (
        <div className="tool-panel">
          <div className="preset-cards" role="radiogroup">
            {presets.map((p) => (
              <button key={p.id} type="button" role="radio" aria-checked={options.compressionPreset === p.id} className={options.compressionPreset === p.id ? 'preset-card preset-card--selected' : 'preset-card'} onClick={() => { onChange('compressionPreset', p.id); }}>
                <span>{p.label}</span>
                {p.est !== '' && <small className="field-hint" style={{ display: 'block', marginBlockStart: '0.25rem' }}>{isAr ? `الحجم المتوقع: ${p.est}` : `Est. output: ${p.est}`}</small>}
              </button>
            ))}
          </div>
        </div>
      );
    }

    if (activeTool === 'flatten') {
      return (
        <div className="tool-panel">
          <label className="checkbox-label"><input type="checkbox" checked={options.flattenForms} onChange={(e) => { onChange('flattenForms', e.target.checked); }} /><span>{isAr ? 'تسطيح النماذج (AcroForm)' : 'Flatten Forms'}</span></label>
          <label className="checkbox-label"><input type="checkbox" checked={options.flattenAnnotations} onChange={(e) => { onChange('flattenAnnotations', e.target.checked); }} /><span>{isAr ? 'دمج التعليقات' : 'Bake Annotations'}</span></label>
          <label className="checkbox-label"><input type="checkbox" checked={options.removeScripts} onChange={(e) => { onChange('removeScripts', e.target.checked); }} /><span>{isAr ? 'حذف السكريبتات المضمّنة (/JS, /OpenAction)' : 'Strip Embedded Scripts'}</span></label>
        </div>
      );
    }

    if (activeTool === 'metadata') {
      return (
        <div className="tool-panel">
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
          <label className="field"><span>{isAr ? 'الهامش (ملم)' : 'Margin (mm)'}</span><input type="number" min={0} max={40} className="text-input" value={options.marginMm} onChange={(e) => { onChange('marginMm', Math.max(0, Number(e.target.value) || 0)); }} /></label>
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
              <input type={showPasswords ? 'text' : 'password'} className="text-input" value={confirmUserPw} onChange={(e) => { setConfirmUserPw(e.target.value); }} />
              {confirmUserPw.length > 0 && confirmUserPw !== options.userPassword && (
                <small className="text-warn">{isAr ? 'كلمتا المرور غير متطابقتين' : 'Passwords do not match'}</small>
              )}
            </label>
            <label className="field">
              <span>{isAr ? 'كلمة مرور المالك (اختياري)' : 'Owner Password (Optional)'}</span>
              <input type={showPasswords ? 'text' : 'password'} className="text-input" value={options.ownerPassword} onChange={(e) => { onChange('ownerPassword', e.target.value); }} />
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
          <fieldset className="permissions-fieldset">
            <legend>{isAr ? 'الصلاحيات' : 'Permissions'}</legend>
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
        </div>
      );
    }

    if (activeTool === 'unlock') {
      return <div className="tool-panel"><label className="field" style={{ maxInlineSize: '280px' }}><span>{isAr ? 'كلمة المرور' : 'Password'}</span><input type="password" className="text-input" value={options.unlockPassword} onChange={(e) => { onChange('unlockPassword', e.target.value); }} /></label></div>;
    }

    if (activeTool === 'watermark-and-number') {
      return (
        <div className="tool-panel">
          <div className="form-grid">
            <label className="field"><span>{isAr ? 'نص العلامة المائية' : 'Watermark Text'}</span><input type="text" className="text-input" value={options.watermarkText} onChange={(e) => { onChange('watermarkText', e.target.value); }} /></label>
            <label className="field"><span>{isAr ? 'الموضع' : 'Position'}</span><select className="select-input" value={options.watermarkPosition} onChange={(e) => { onChange('watermarkPosition', e.target.value as WatermarkPosition); }}><option value="diagonal">{isAr ? 'مائل قطرياً (45°)' : 'Diagonal (45°)'}</option><option value="center">{isAr ? 'منتصف الصفحة' : 'Center'}</option><option value="top-start">{isAr ? 'أعلى البداية' : 'Top Start'}</option><option value="bottom-end">{isAr ? 'أسفل النهاية' : 'Bottom End'}</option></select></label>
            <label className="field"><span>{isAr ? 'الشفافية' : 'Opacity'} ({Math.round(options.watermarkOpacity * 100)}%)</span><input type="range" min={0.05} max={0.8} step={0.05} value={options.watermarkOpacity} onChange={(e) => { onChange('watermarkOpacity', Number(e.target.value)); }} /></label>
            <label className="field"><span>{isAr ? 'حجم الخط' : 'Font Size'} ({options.watermarkFontSize} pt)</span><input type="range" min={14} max={72} step={2} value={options.watermarkFontSize} onChange={(e) => { onChange('watermarkFontSize', Number(e.target.value)); }} /></label>
            <label className="field"><span>{isAr ? 'خط عربي (.ttf / .otf)' : 'Local Arabic Font'}</span><input type="file" accept=".ttf,.otf" onChange={handleFontFile} />{options.arabicFontName !== null && <small className="text-safe">✓ {options.arabicFontName}</small>}</label>
          </div>
          <label className="checkbox-label"><input type="checkbox" checked={options.enablePageNumbers} onChange={(e) => { onChange('enablePageNumbers', e.target.checked); }} /><span>{isAr ? 'ترقيم الصفحات' : 'Page Numbers'}</span></label>
          {options.enablePageNumbers && (
            <div className="form-grid">
              <label className="field"><span>{isAr ? 'الأرقام' : 'Digits'}</span><select className="select-input" value={options.pageNumberFormat} onChange={(e) => { onChange('pageNumberFormat', e.target.value as PageNumberFormat); }}><option value="arabic-indic">١، ٢، ٣</option><option value="western">1, 2, 3</option></select></label>
              <label className="field"><span>{isAr ? 'القالب' : 'Template'}</span><input type="text" className="text-input" value={options.pageNumberTemplate} onChange={(e) => { onChange('pageNumberTemplate', e.target.value); }} /></label>
            </div>
          )}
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
      activeDocName={props.activeDocName}
      totalDocsCount={props.totalDocsCount}
      isDesktopRuntime={props.isDesktopRuntime}
    >
      <div className="actions-row" style={{ marginBlockStart: 0, justifyContent: 'space-between' }}>
        <div className="micro-guide-bar" style={{ flex: 1 }}>
          <button type="button" className="icon-btn" aria-label="Toggle help guide" onClick={() => { setShowGuide((s) => !s); }}>?</button>
          {showGuide && <span className="micro-guide-text">{isAr ? guide.ar : guide.en}</span>}
        </div>
        <button type="button" className="btn btn--sm" onClick={onTogglePin} title={isAr ? 'تثبيت في المفضلة' : 'Pin to Favorites'}>
          {isPinned ? '★' : '☆'} {isAr ? (isPinned ? 'مثبّت' : 'تثبيت') : isPinned ? 'Pinned' : 'Pin'}
        </button>
      </div>
      {props.showDocSelector && props.availableDocs.length > 1 && (
        <label className="field" style={{ marginBlockStart: '0.75rem', maxInlineSize: '360px' }}>
          <span>{isAr ? 'الملف المستهدف للمعالجة' : 'Target Document to Process'}</span>
          <select className="select-input" value={props.selectedDocId ?? ''} onChange={(e) => { props.onSelectDocId(e.target.value); }}>
            {props.availableDocs.map((d) => (<option key={d.id} value={d.id}>{d.name}</option>))}
          </select>
        </label>
      )}
      {(activeTool === 'grayscale-pdf' || activeTool === 'invert-dark-slides' || activeTool === 'true-redaction') && (
        <p className="field-hint" style={{ marginBlockStart: '0.5rem' }}>
          ℹ {isAr
            ? 'ملاحظة: الصفحات المعالجة بهذه الأداة تتحول إلى صور عالية الدقة، لذا لن يكون النص قابلاً للتحديد أو النسخ في الصفحات المعالجة.'
            : 'Trade-off note: Processed pages are rasterized for visual accuracy/security, so text on those pages will no longer be selectable.'}
        </p>
      )}
      {renderBody()}
    </UnifiedToolFrame>
  );
}
