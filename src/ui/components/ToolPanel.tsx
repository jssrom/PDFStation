import { useState, type ChangeEvent } from 'react';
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
  readonly isPinned: boolean;
  readonly onTogglePin: () => void;
  readonly options: ToolOptionsState;
  readonly onChange: <K extends keyof ToolOptionsState>(key: K, value: ToolOptionsState[K]) => void;
  readonly campus: CampusOptionsState;
  readonly onCampusChange: <K extends keyof CampusOptionsState>(key: K, value: CampusOptionsState[K]) => void;
  readonly everyday: EverydayOptionsState;
  readonly onEverydayChange: <K extends keyof EverydayOptionsState>(key: K, value: EverydayOptionsState[K]) => void;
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
}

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
  const guide = TOOL_MICRO_GUIDES[activeTool];
  const isDesktop = isTauriDesktopRuntime();

  const handleFontFile = (e: ChangeEvent<HTMLInputElement>): void => {
    const file = e.target.files?.[0];
    if (file !== undefined) props.onSelectArabicFont(file);
    e.target.value = '';
  };

  const renderBody = () => {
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
            {options.splitKind === 'ranges' && <label className="field"><span>{isAr ? 'النطاقات' : 'Ranges'}</span><input type="text" dir="ltr" className="text-input" value={options.splitRangeExpr} onChange={(e) => { onChange('splitRangeExpr', e.target.value); }} /></label>}
            {options.splitKind === 'every-n' && <label className="field"><span>N</span><input type="number" min={1} className="text-input" value={options.splitInterval} onChange={(e) => { onChange('splitInterval', Math.max(1, Number(e.target.value) || 1)); }} /></label>}
          </div>
          <label className="checkbox-label"><input type="checkbox" checked={options.splitAsZip} onChange={(e) => { onChange('splitAsZip', e.target.checked); }} /><span>{isAr ? 'تصدير كملف ZIP' : 'Export as ZIP'}</span></label>
        </div>
      );
    }

    if (activeTool === 'compress') {
      const presets: readonly { readonly id: CompressionPreset; readonly label: string }[] = [
        { id: 'web', label: dict.compression.webPreset },
        { id: 'balanced', label: dict.compression.balancedPreset },
        { id: 'print', label: dict.compression.printPreset },
      ];
      return (
        <div className="tool-panel">
          <div className="preset-cards" role="radiogroup">
            {presets.map((p) => (
              <button key={p.id} type="button" role="radio" aria-checked={options.compressionPreset === p.id} className={options.compressionPreset === p.id ? 'preset-card preset-card--selected' : 'preset-card'} onClick={() => { onChange('compressionPreset', p.id); }}>{p.label}</button>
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
            <label className="field"><span>Title</span><input type="text" className="text-input" value={options.metaTitle} onChange={(e) => { onChange('metaTitle', e.target.value); }} /></label>
            <label className="field"><span>Author</span><input type="text" className="text-input" value={options.metaAuthor} onChange={(e) => { onChange('metaAuthor', e.target.value); }} /></label>
            <label className="field"><span>Subject</span><input type="text" className="text-input" value={options.metaSubject} onChange={(e) => { onChange('metaSubject', e.target.value); }} /></label>
            <label className="field"><span>Keywords</span><input type="text" className="text-input" value={options.metaKeywords} onChange={(e) => { onChange('metaKeywords', e.target.value); }} /></label>
          </div>
          <button type="button" className="btn btn--danger-outline" disabled={!props.hasDocs || props.busy} onClick={props.onWipeMetadata}>🧹 {dict.actions.wipeMetadataForPrivacy}</button>
        </div>
      );
    }

    if (activeTool === 'images-to-pdf') {
      return (
        <div className="tool-panel form-grid">
          <label className="field"><span>{isAr ? 'الورق' : 'Paper'}</span><select className="select-input" value={options.paperSize} onChange={(e) => { onChange('paperSize', e.target.value as PaperSize); }}><option value="A4">A4</option><option value="LETTER">Letter</option><option value="FIT">Fit</option></select></label>
          <label className="field"><span>{isAr ? 'الاتجاه' : 'Orientation'}</span><select className="select-input" value={options.orientation} onChange={(e) => { onChange('orientation', e.target.value as PageOrientation); }}><option value="auto">Auto</option><option value="portrait">Portrait</option><option value="landscape">Landscape</option></select></label>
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
            <label className="field"><span>{isAr ? 'كلمة مرور الفتح' : 'User Password'}</span><input type="password" className="text-input" value={options.userPassword} onChange={(e) => { onChange('userPassword', e.target.value); }} /></label>
            <label className="field"><span>{isAr ? 'كلمة مرور المالك' : 'Owner Password'}</span><input type="password" className="text-input" value={options.ownerPassword} onChange={(e) => { onChange('ownerPassword', e.target.value); }} /></label>
          </div>
          <fieldset className="permissions-fieldset">
            <legend>{isAr ? 'الصلاحيات' : 'Permissions'}</legend>
            {(['allowPrinting', 'allowCopying', 'allowModifying', 'allowAnnotations'] as const).map((key) => (
              <label key={key} className="checkbox-label"><input type="checkbox" checked={options.permissions[key]} onChange={(e) => { onChange('permissions', { ...options.permissions, [key]: e.target.checked }); }} /><span>{key}</span></label>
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
            <label className="field"><span>{isAr ? 'نص العلامة' : 'Watermark'}</span><input type="text" className="text-input" value={options.watermarkText} onChange={(e) => { onChange('watermarkText', e.target.value); }} /></label>
            <label className="field"><span>{isAr ? 'الموضع' : 'Position'}</span><select className="select-input" value={options.watermarkPosition} onChange={(e) => { onChange('watermarkPosition', e.target.value as WatermarkPosition); }}><option value="diagonal">Diagonal</option><option value="center">Center</option><option value="top-start">Top Start</option><option value="bottom-end">Bottom End</option></select></label>
            <label className="field"><span>{isAr ? 'خط عربي (.ttf)' : 'Arabic Font'}</span><input type="file" accept=".ttf,.otf" onChange={handleFontFile} />{options.arabicFontName !== null && <small className="text-safe">✓ {options.arabicFontName}</small>}</label>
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
    <div>
      <div className="active-tool-header">
        <h2 className="active-tool-title">{props.activeToolTitle}</h2>
        <button type="button" className="btn btn--sm" onClick={onTogglePin} title={isAr ? 'تثبيت في المفضلة' : 'Pin to Favorites'}>
          {isPinned ? '★' : '☆'} {isAr ? (isPinned ? 'مثبّت' : 'تثبيت') : isPinned ? 'Pinned' : 'Pin'}
        </button>
      </div>
      <div className="micro-guide-bar">
        <button type="button" className="icon-btn" aria-label="Toggle help guide" onClick={() => { setShowGuide((s) => !s); }}>?</button>
        {showGuide && <span className="micro-guide-text">{isAr ? guide.ar : guide.en}</span>}
      </div>
      {props.showDocSelector && props.availableDocs.length > 1 && (
        <label className="field" style={{ marginBlockStart: '0.75rem', maxInlineSize: '360px' }}>
          <span>{isAr ? 'الملف المستهدف للمعالجة' : 'Target Document to Process'}</span>
          <select className="select-input" value={props.selectedDocId ?? ''} onChange={(e) => { props.onSelectDocId(e.target.value); }}>
            {props.availableDocs.map((d) => (<option key={d.id} value={d.id}>{d.name}</option>))}
          </select>
        </label>
      )}
      {renderBody()}
    </div>
  );
}
