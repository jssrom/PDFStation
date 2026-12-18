import type { RedactionBox } from '@core/types.campus';
import type {
  PdfXStandard,
  SeparationPlate,
  PortfolioImageItem,
  SoftProofProfile,
  StepRepeatSheetSize,
} from '@core/types.designer';
import type { ActiveWorkspaceTool } from '@core/types.unified';
import { useI18n } from '@i18n/I18nProvider';
import { GlossaryTerm } from './GlossaryTerm';
import { InteractivePageCanvas } from './InteractivePageCanvas';
import { PrintSheetDiagram } from './PrintSheetDiagram';
import { SegmentedControl } from './SegmentedControl';

export interface DesignerOptionsState {
  readonly bleedMm: number;
  readonly markLengthMm: number;
  readonly includeRegMarks: boolean;
  readonly bleedFillMode: 'white' | 'extend-edge';
  readonly exportFormat: 'svg' | 'transparent-png';
  readonly exportDpi: 150 | 300;
  readonly exportPageRange: string;
  readonly stepSourcePage: number;
  readonly stepSheetSize: StepRepeatSheetSize;
  readonly stepGapMm: number;
  readonly stepCropMarks: boolean;
  readonly palettePageNumber: number;
  readonly paletteMaxColors: number;
  // Stage 7 Pro Prepress & Designer Print Studio
  readonly inkMaxTacPercent: number;
  readonly softProofProfile: SoftProofProfile;
  readonly softProofPaperWhite: boolean;
  readonly softProofDpi: 110 | 150;
  readonly lowResMinPpi: number;
  readonly pdfXTarget: PdfXStandard;
  readonly guideMarginMm: number;
  readonly guideColumns: number;
  readonly guideGutterMm: number;
  readonly guideBaselinePt: number;
  readonly portfolioTitle: string;
  readonly portfolioSubtitle: string;
  readonly portfolioColumns: 2 | 3;
  readonly portfolioOrientation: 'landscape' | 'portrait';
  readonly proofClientName: string;
  readonly proofProjectTitle: string;
  readonly proofJobCode: string;
  readonly spreadsRtl: boolean;
  readonly spreadsSoloCover: boolean;
  readonly spreadsOutputMode: 'images-zip' | 'spreads-pdf';
  readonly spreadsDpi: 150 | 200;
  // v5 Stage 6 Designers Pro Suite (Items 21-31)
  readonly bleedCheckBandMm: number;
  readonly sepPlates: readonly SeparationPlate[];
  readonly sepPageNumber: number;
  readonly hairlineMinPt: number;
  readonly vectorRegionBox: RedactionBox | null;
  readonly handoffJobName: string;
  readonly handoffClientName: string;
  readonly handoffPressStock: string;
}

export interface DesignerToolPanelsProps {
  readonly activeTool: ActiveWorkspaceTool;
  readonly designer: DesignerOptionsState;
  readonly onChange: <K extends keyof DesignerOptionsState>(key: K, value: DesignerOptionsState[K]) => void;
  readonly portfolioImages?: readonly PortfolioImageItem[];
  readonly onAddPortfolioImages?: (files: readonly File[]) => void;
  readonly onUpdatePortfolioCaption?: (id: string, caption: string) => void;
  readonly onRemovePortfolioImage?: (id: string) => void;
  readonly activeDocKey?: string | null;
  readonly loadActivePdfBuffer?: () => Promise<ArrayBuffer | null>;
  readonly activePageGeometryMm?: { readonly widthMm: number; readonly heightMm: number; readonly rotation: 0 | 90 | 180 | 270; readonly mixedSizes: boolean } | null;
}

export function DesignerToolPanels({
  activeTool,
  designer,
  onChange,
  portfolioImages = [],
  onAddPortfolioImages,
  onUpdatePortfolioCaption,
  onRemovePortfolioImage,
  activeDocKey = null,
  loadActivePdfBuffer,
  activePageGeometryMm = null,
}: DesignerToolPanelsProps) {
  const { locale } = useI18n();
  const isAr = locale === 'ar';

  if (activeTool === 'bleed-crop-marks') {
    return (
      <div className="tool-panel">
        <PrintSheetDiagram
          widthMm={activePageGeometryMm?.widthMm ?? 210}
          heightMm={activePageGeometryMm?.heightMm ?? 297}
          bleedMm={designer.bleedMm}
          label={
            activePageGeometryMm !== null
              ? isAr
                ? `مقاس القص الفعلي: ${String(activePageGeometryMm.widthMm)} × ${String(activePageGeometryMm.heightMm)} مم${activePageGeometryMm.rotation !== 0 ? ` (تدوير ${String(activePageGeometryMm.rotation)}°)` : ''}${activePageGeometryMm.mixedSizes ? ' — مقاسات مختلطة!' : ''}`
                : `Actual TrimBox: ${String(activePageGeometryMm.widthMm)} × ${String(activePageGeometryMm.heightMm)} mm${activePageGeometryMm.rotation !== 0 ? ` (${String(activePageGeometryMm.rotation)}° rotated)` : ''}${activePageGeometryMm.mixedSizes ? ' — mixed page sizes!' : ''}`
              : isAr
                ? 'مخطط القص والتجاوز (A4 افتراضي قبل رفع ملف)'
                : 'Trim & Bleed preview (default A4 until PDF loaded)'
          }
        />
        <div className="form-grid">
          <label className="field">
            <span>{isAr ? 'هامش التجاوز للطباعة (مم)' : 'Bleed Margin (mm)'} <GlossaryTerm term="bleed" /></span>
            <input type="number" min={0} max={15} step={0.5} className="text-input" value={designer.bleedMm} onChange={(e) => { onChange('bleedMm', Math.min(15, Math.max(0, Number(e.target.value) || 0))); }} />
          </label>
          <label className="field">
            <span>{isAr ? 'طول علامة القص (مم)' : 'Crop Mark Length (mm)'}</span>
            <input type="number" min={3} max={12} step={1} className="text-input" value={designer.markLengthMm} onChange={(e) => { onChange('markLengthMm', Math.min(12, Math.max(3, Number(e.target.value) || 5))); }} />
          </label>
        </div>
        <SegmentedControl
          label={isAr ? 'معالجة منطقة التجاوز (Bleed)' : 'Bleed area fill'}
          value={designer.bleedFillMode}
          onChange={(val) => { onChange('bleedFillMode', val); }}
          options={[
            { value: 'extend-edge' as const, label: isAr ? 'تمديد التصميم للحافة (يمنع الحواف البيضاء)' : 'Extend artwork into bleed' },
            { value: 'white' as const, label: isAr ? 'إبقاء التصميم 100% (هامش أبيض)' : 'Keep artwork 100% (white bleed)' },
          ]}
        />
        <label className="checkbox-label">
          <input type="checkbox" checked={designer.includeRegMarks} onChange={(e) => { onChange('includeRegMarks', e.target.checked); }} />
          <span>{isAr ? 'إضافة علامات التسجيل (Registration Targets) في منتصف الحواف' : 'Include edge registration targets alongside corner crop marks'}</span>
        </label>
      </div>
    );
  }

  if (activeTool === 'color-preflight') {
    return (
      <div className="tool-panel">
        <div><GlossaryTerm term="cmyk" /></div>
        <p className="field-hint">
          {isAr
            ? 'يفحص كل صفحة لتحديد عدد الصور والرسوم بنظام RGB وCMYK والرمادي والألوان الخاصة (Spot/Separation) ويصدّر تقريراً تفصيلياً بصيغة CSV.'
            : 'Scans every page for RGB, CMYK, grayscale, and Spot/Separation colour spaces and exports a print-shop CSV audit.'}
        </p>
      </div>
    );
  }

  if (activeTool === 'font-inspector') {
    return (
      <div className="tool-panel">
        <p className="field-hint">
          {isAr
            ? 'يستخرج قائمة كاملة بجميع الخطوط في الملف مع حالة التضمين (Embedded) والتجزئة (Subset) ونوع الخط والترميز.'
            : 'Inspects every font dictionary in the PDF, listing embedded vs. unembedded status, subset tags, subtype, and encoding.'}
        </p>
      </div>
    );
  }

  if (activeTool === 'page-box-inspector') {
    return (
      <div className="tool-panel">
        <p className="field-hint" style={{ margin: 0 }}>
          {isAr
            ? 'يرسم مربعات MediaBox (رمادي) وCropBox (أزرق) وBleedBox (برتقالي) وTrimBox (أخضر) بالأبعاد الفعلية بالمليمتر ويكشف عدم اتساق الصفحات.'
            : 'Overlays MediaBox (grey), CropBox (blue), BleedBox (amber), and TrimBox (green) with mm offsets and flags multipage inconsistencies.'}
        </p>
      </div>
    );
  }

  if (activeTool === 'bleed-coverage-check') {
    return (
      <div className="tool-panel form-grid">
        <label className="field">
          <span>{isAr ? 'عرض شريط التجاوز المراد فحصه (مم)' : 'Outer bleed band width to sample (mm)'}</span>
          <input type="number" min={1} max={12} step={0.5} className="text-input" value={designer.bleedCheckBandMm} onChange={(e) => { onChange('bleedCheckBandMm', Math.min(12, Math.max(1, Number(e.target.value) || 3))); }} />
        </label>
        <p className="field-hint" style={{ alignSelf: 'end', margin: 0 }}>
          {isAr ? 'يفحص الحواف الأربع فعلياً لتمييز التجاوز المرسوم عن الهوامش البيضاء الفارغة.' : 'Samples actual pixels on all 4 outer edges to catch white/empty bleed borders.'}
        </p>
      </div>
    );
  }

  if (activeTool === 'plate-separations') {
    const togglePlate = (pl: SeparationPlate): void => {
      const has = designer.sepPlates.includes(pl);
      const next = has ? designer.sepPlates.filter((x) => x !== pl) : [...designer.sepPlates, pl];
      onChange('sepPlates', next);
    };
    return (
      <div className="tool-panel">
        <div className="form-grid">
          <label className="field"><span>{isAr ? 'رقم الصفحة المراد فصل ألواحها' : 'Page number to separate'}</span><input type="number" min={1} className="text-input" value={designer.sepPageNumber} onChange={(e) => { onChange('sepPageNumber', Math.max(1, Number(e.target.value) || 1)); }} /></label>
          <fieldset className="permissions-fieldset">
            <legend>{isAr ? 'ألواح CMYK المطلوب معاينتها' : 'Process plates to preview'}</legend>
            <div className="actions-row" style={{ marginBlockStart: 0 }}>
              {(['C', 'M', 'Y', 'K'] as const).map((pl) => (
                <label key={pl} className="checkbox-label">
                  <input type="checkbox" checked={designer.sepPlates.includes(pl)} onChange={() => { togglePlate(pl); }} />
                  <span>{pl}</span>
                </label>
              ))}
            </div>
          </fieldset>
        </div>
        <p className="field-hint" style={{ margin: 0 }}>
          {isAr
            ? 'يعرض ألواح C/M/Y/K كمعاينة تقريبية ويُظهر الصفحات التي تحتوي على أحبار خاصة (Spot/Pantone).'
            : 'Generates approximate C/M/Y/K plate sheets and lists pages using Spot/Separation inks.'}
        </p>
      </div>
    );
  }

  if (activeTool === 'hairline-finder') {
    return (
      <div className="tool-panel form-grid">
        <label className="field">
          <span>{isAr ? 'أقل سماكة مسموحة للخط المتجه (pt)' : 'Minimum safe vector stroke width (pt)'}</span>
          <input type="number" min={0.05} max={2} step={0.05} className="text-input" value={designer.hairlineMinPt} onChange={(e) => { onChange('hairlineMinPt', Math.min(2, Math.max(0.05, Number(e.target.value) || 0.25))); }} />
        </label>
        <p className="field-hint" style={{ alignSelf: 'end', margin: 0 }}>
          {isAr ? 'ينشئ بروفة تنبيه PDF وتقرير CSV بكل الخطوط الدقيقة التي قد تختفي في المطبعة.' : 'Exports an annotated proof PDF + CSV listing strokes thinner than your print limit.'}
        </p>
      </div>
    );
  }

  if (activeTool === 'translated-layout-check') {
    return (
      <div className="tool-panel">
        <p className="field-hint" style={{ margin: 0 }}>
          {isAr
            ? 'ارفع النسخة الأولى (مثلاً الإنجليزية) ثم النسخة المترجمة (العربية) للمقارنة واكتشاف اختلاف الصفحات أو المقاسات أو خروج العناوين قرب الحافة.'
            : 'Load Edition A (e.g. English) and Edition B (e.g. Arabic) to audit page drift, trim mismatches, text expansion, and edge clipping.'}
        </p>
      </div>
    );
  }

  if (activeTool === 'extract-vector-region') {
    return (
      <div className="tool-panel">
        <p className="field-hint" style={{ margin: 0 }}>
          {isAr
            ? 'ارسم مربعاً حول الشعار أو الرسم البياني لتصديره كملف SVG مقصوص مع تقرير المسارات والصور النقطية والخطوط.'
            : 'Draw a box around a logo or diagram to export a cropped SVG alongside a raster/font dependency report.'}
        </p>
        {loadActivePdfBuffer !== undefined && (
          <InteractivePageCanvas
            mode="box"
            docKey={activeDocKey}
            loadPdfBuffer={loadActivePdfBuffer}
            boxes={designer.vectorRegionBox !== null ? [designer.vectorRegionBox] : []}
            onAddBox={(box) => { onChange('vectorRegionBox', box); }}
          />
        )}
        {designer.vectorRegionBox !== null && (
          <div className="actions-row" style={{ marginBlockStart: 0 }}>
            <span className="meta-chip">{isAr ? `تم تحديد منطقة في الصفحة ${String(designer.vectorRegionBox.pageIndex + 1)}` : `Region selected on Page ${String(designer.vectorRegionBox.pageIndex + 1)}`}</span>
            <button type="button" className="btn btn--sm" onClick={() => { onChange('vectorRegionBox', null); }}>{isAr ? 'مسح التحديد' : 'Clear region'}</button>
          </div>
        )}
      </div>
    );
  }

  if (activeTool === 'typography-audit') {
    return (
      <div className="tool-panel">
        <p className="field-hint" style={{ margin: 0 }}>
          {isAr
            ? 'يجمع النصوص حسب الخط والحجم ويكشف الأنماط الفردية غير المتسقة والخطوط غير المضمّنة ومقاطع النص العربي.'
            : 'Groups type by font and size, flags isolated one-off styles and unembedded fonts, and summarizes Arabic text coverage.'}
        </p>
      </div>
    );
  }

  if (activeTool === 'print-handoff-package') {
    return (
      <div className="tool-panel form-grid">
        <label className="field"><span>{isAr ? 'اسم العمل / المشروع' : 'Job name'}</span><input type="text" className="text-input" value={designer.handoffJobName} onChange={(e) => { onChange('handoffJobName', e.target.value); }} placeholder="Annual Report 2026" /></label>
        <label className="field"><span>{isAr ? 'اسم العميل' : 'Client name'}</span><input type="text" className="text-input" value={designer.handoffClientName} onChange={(e) => { onChange('handoffClientName', e.target.value); }} placeholder="Muscat Press" /></label>
        <label className="field"><span>{isAr ? 'الورق والملف اللوني' : 'Press stock & profile'}</span><input type="text" className="text-input" value={designer.handoffPressStock} onChange={(e) => { onChange('handoffPressStock', e.target.value); }} placeholder="Coated 150 gsm (FOGRA39)" /></label>
      </div>
    );
  }

  if (activeTool === 'ink-coverage-check') {
    return (
      <div className="tool-panel form-grid">
        <label className="field">
          <span>{isAr ? 'الحد الأقصى لمجموع أحبار CMYK (%)' : 'Max Total Ink Coverage Limit (%)'}</span>
          <input type="number" min={200} max={360} step={10} className="text-input" value={designer.inkMaxTacPercent} onChange={(e) => { onChange('inkMaxTacPercent', Math.min(360, Math.max(200, Number(e.target.value) || 300))); }} />
        </label>
        <p className="field-hint" style={{ alignSelf: 'end', margin: 0 }}>
          {isAr ? 'ترفض أغلب المطابع التجارية تغطية حبر تتجاوز 300%؛ ستظهر البقع الزائدة باللون الأحمر.' : 'Most commercial offset presses reject ink coverage above 300%; excess spots are highlighted in red.'}
        </p>
      </div>
    );
  }

  if (activeTool === 'cmyk-soft-proof') {
    return (
      <div className="tool-panel">
        <div className="form-grid">
          <SegmentedControl
            label={isAr ? 'ملف ألوان المطبعة (ICC Profile)' : 'Press ICC Profile Simulation'}
            value={designer.softProofProfile}
            onChange={(val) => { onChange('softProofProfile', val); }}
            options={[
              { value: 'fogra39', label: 'FOGRA39 (Coated EU)' },
              { value: 'swop-v2', label: 'US Web Coated SWOP' },
              { value: 'uncoated-fogra29', label: 'FOGRA29 (Uncoated)' },
            ]}
          />
          <SegmentedControl
            label="DPI"
            value={designer.softProofDpi}
            onChange={(val) => { onChange('softProofDpi', val); }}
            options={[
              { value: 110 as const, label: '110 DPI (Fast)' },
              { value: 150 as const, label: '150 DPI' },
            ]}
          />
        </div>
        <label className="checkbox-label">
          <input type="checkbox" checked={designer.softProofPaperWhite} onChange={(e) => { onChange('softProofPaperWhite', e.target.checked); }} />
          <span>{isAr ? 'محاكاة بياض الورق الحقيقي ونقطة السواد في المطبعة' : 'Simulate real press paper white point and ink Dmax lift'}</span>
        </label>
      </div>
    );
  }

  if (activeTool === 'low-res-map') {
    return (
      <div className="tool-panel form-grid">
        <label className="field">
          <span>{isAr ? 'الحد الأدنى لدقة الطباعة (PPI)' : 'Minimum print resolution threshold (PPI)'} <GlossaryTerm term="dpi" /></span>
          <input type="number" min={72} max={600} step={25} className="text-input" value={designer.lowResMinPpi} onChange={(e) => { onChange('lowResMinPpi', Math.min(600, Math.max(72, Number(e.target.value) || 300))); }} />
        </label>
        <p className="field-hint" style={{ alignSelf: 'end', margin: 0 }}>
          {isAr ? 'يضع شارة PPI فوق كل صورة ويؤطّر الصور المنخفضة بالأحمر مع تقرير CSV.' : 'Draws an effective PPI callout on every placed image, highlighting anything below threshold in red.'}
        </p>
      </div>
    );
  }

  if (activeTool === 'rich-black-overprint') {
    return (
      <div className="tool-panel">
        <p className="field-hint" style={{ margin: 0 }}>
          {isAr
            ? 'يفحص الملف بحثاً عن نصوص صغيرة مضبوطة بأسود رباعي الألوان (Rich Black) أو عناصر بيضاء مضبوطة على الطباعة الفوقية (Overprint) التي تختفي عند الطباعة.'
            : 'Scans content streams and ExtGState dictionaries for 4-colour rich black text and white objects set to overprint.'}
        </p>
      </div>
    );
  }

  if (activeTool === 'pdfx-preflight') {
    return (
      <div className="tool-panel">
        <SegmentedControl
          label={isAr ? 'معيار PDF/X المستهدف' : 'Target PDF/X standard'}
          value={designer.pdfXTarget}
          onChange={(val) => { onChange('pdfXTarget', val); }}
          options={[
            { value: 'PDF/X-1a', label: 'PDF/X-1a (Strict CMYK, No Transparency)' },
            { value: 'PDF/X-4', label: 'PDF/X-4 (Modern Live Transparency)' },
          ]}
        />
      </div>
    );
  }

  if (activeTool === 'transparency-report') {
    return (
      <div className="tool-panel">
        <p className="field-hint" style={{ margin: 0 }}>
          {isAr
            ? 'يسرد الصفحات التي تستخدم مجموعات شفافية أو أقنعة ناعمة (SMask) أو أوضاع دمج مثل Multiply وScreen قد تتشوه في المطابع القديمة.'
            : 'Lists every page using live transparency groups, soft masks, reduced opacity, or non-Normal blend modes.'}
        </p>
      </div>
    );
  }

  if (activeTool === 'grid-guides-overlay') {
    return (
      <div className="tool-panel form-grid">
        <label className="field"><span>{isAr ? 'الهامش (مم)' : 'Page margin (mm)'}</span><input type="number" min={0} max={50} className="text-input" value={designer.guideMarginMm} onChange={(e) => { onChange('guideMarginMm', Math.min(50, Math.max(0, Number(e.target.value) || 15))); }} /></label>
        <label className="field"><span>{isAr ? 'عدد الأعمدة (1–12)' : 'Columns (1–12)'}</span><input type="number" min={1} max={12} className="text-input" value={designer.guideColumns} onChange={(e) => { onChange('guideColumns', Math.min(12, Math.max(1, Number(e.target.value) || 3))); }} /></label>
        <label className="field"><span>{isAr ? 'الفجوة بين الأعمدة (مم)' : 'Column gutter (mm)'}</span><input type="number" min={0} max={20} className="text-input" value={designer.guideGutterMm} onChange={(e) => { onChange('guideGutterMm', Math.min(20, Math.max(0, Number(e.target.value) || 5))); }} /></label>
        <label className="field"><span>{isAr ? 'شبكة الأسطر (pt — 0 لإخفائها)' : 'Baseline grid (pt — 0 off)'}</span><input type="number" min={0} max={48} className="text-input" value={designer.guideBaselinePt} onChange={(e) => { onChange('guideBaselinePt', Math.min(48, Math.max(0, Number(e.target.value) || 0))); }} /></label>
      </div>
    );
  }

  if (activeTool === 'portfolio-builder') {
    return (
      <div className="tool-panel">
        <div className="form-grid">
          <label className="field"><span>{isAr ? 'عنوان معرض الأعمال' : 'Portfolio title'}</span><input type="text" className="text-input" value={designer.portfolioTitle} onChange={(e) => { onChange('portfolioTitle', e.target.value); }} placeholder="Architecture & Print Portfolio" /></label>
          <label className="field"><span>{isAr ? 'عنوان فرعي (اختياري)' : 'Subtitle (optional)'}</span><input type="text" className="text-input" value={designer.portfolioSubtitle} onChange={(e) => { onChange('portfolioSubtitle', e.target.value); }} placeholder="Selected Works 2026" /></label>
          <SegmentedControl
            label={isAr ? 'الأعمدة في كل صفحة' : 'Columns per page'}
            value={designer.portfolioColumns}
            onChange={(val) => { onChange('portfolioColumns', val); }}
            options={[
              { value: 2 as const, label: '2×2 Grid' },
              { value: 3 as const, label: '3×2 Grid' },
            ]}
          />
          <SegmentedControl
            label={isAr ? 'اتجاه الصفحة' : 'Page orientation'}
            value={designer.portfolioOrientation}
            onChange={(val) => { onChange('portfolioOrientation', val); }}
            options={[
              { value: 'landscape' as const, label: isAr ? 'أفقي (A4 Landscape)' : 'Landscape A4' },
              { value: 'portrait' as const, label: isAr ? 'عمودي (A4 Portrait)' : 'Portrait A4' },
            ]}
          />
        </div>
        <label className="field">
          <span>{isAr ? 'أضف صور أعمالك (أو ارفع PDF أعلاه لاستخدام صفحاته)' : 'Add portfolio images (or load a PDF above to grid its pages)'}</span>
          <input
            type="file"
            multiple
            accept="image/jpeg,image/png,image/webp"
            onChange={(e) => {
              const list = e.target.files;
              if (list !== null && list.length > 0 && onAddPortfolioImages !== undefined) {
                onAddPortfolioImages(Array.from(list));
              }
              e.target.value = '';
            }}
          />
        </label>
        {portfolioImages.length > 0 && (
          <ul className="doc-list">
            {portfolioImages.map((img, idx) => (
              <li key={img.id} className="doc-item" style={{ flexWrap: 'wrap' }}>
                <span><strong>#{String(idx + 1)}</strong> <bdi>{img.fileName}</bdi></span>
                <input
                  type="text"
                  className="text-input"
                  style={{ flex: 1, minInlineSize: '180px' }}
                  value={img.caption}
                  placeholder={isAr ? 'تسمية توضيحية للعمل...' : 'Artwork caption...'}
                  onChange={(e) => { onUpdatePortfolioCaption?.(img.id, e.target.value); }}
                />
                <button type="button" className="icon-btn" onClick={() => { onRemovePortfolioImage?.(img.id); }}>×</button>
              </li>
            ))}
          </ul>
        )}
      </div>
    );
  }

  if (activeTool === 'client-proof-sheet') {
    return (
      <div className="tool-panel form-grid">
        <label className="field"><span>{isAr ? 'اسم العميل' : 'Client name'}</span><input type="text" className="text-input" value={designer.proofClientName} onChange={(e) => { onChange('proofClientName', e.target.value); }} placeholder="Al-Batinah Press" /></label>
        <label className="field"><span>{isAr ? 'عنوان المشروع' : 'Project title'}</span><input type="text" className="text-input" value={designer.proofProjectTitle} onChange={(e) => { onChange('proofProjectTitle', e.target.value); }} placeholder="Annual Report 2026" /></label>
        <label className="field"><span>{isAr ? 'رمز العمل (Job Code)' : 'Job code'}</span><input type="text" dir="ltr" className="text-input" value={designer.proofJobCode} onChange={(e) => { onChange('proofJobCode', e.target.value); }} placeholder="PR-2026-04" /></label>
      </div>
    );
  }

  if (activeTool === 'export-spreads') {
    return (
      <div className="tool-panel">
        <div className="form-grid">
          <SegmentedControl
            label={isAr ? 'صيغة التصدير' : 'Spread export mode'}
            value={designer.spreadsOutputMode}
            onChange={(val) => { onChange('spreadsOutputMode', val); }}
            options={[
              { value: 'images-zip' as const, label: isAr ? 'صور PNG للمعرض والمنشورات (ZIP)' : 'PNG Spread Images (ZIP)' },
              { value: 'spreads-pdf' as const, label: isAr ? 'ملف PDF بصفحات متقابلة' : 'Facing Spreads PDF' },
            ]}
          />
          {designer.spreadsOutputMode === 'images-zip' && (
            <SegmentedControl
              label="DPI"
              value={designer.spreadsDpi}
              onChange={(val) => { onChange('spreadsDpi', val); }}
              options={[
                { value: 150 as const, label: '150 DPI (Web)' },
                { value: 200 as const, label: '200 DPI (HD)' },
              ]}
            />
          )}
        </div>
        <label className="checkbox-label">
          <input type="checkbox" checked={designer.spreadsSoloCover} onChange={(e) => { onChange('spreadsSoloCover', e.target.checked); }} />
          <span>{isAr ? 'إبقاء الغلاف (الصفحة 1) مفرداً وتقابل الصفحات ابتداءً من 2–3' : 'Keep page 1 solo as cover (pair facing pages starting at 2–3)'}</span>
        </label>
        <label className="checkbox-label">
          <input type="checkbox" checked={designer.spreadsRtl} onChange={(e) => { onChange('spreadsRtl', e.target.checked); }} />
          <span>{isAr ? 'اتجاه كتاب عربي من اليمين إلى اليسار (RTL Spreads)' : 'Arabic Right-to-Left book spread order'}</span>
        </label>
      </div>
    );
  }

  if (activeTool === 'export-svg-png') {
    return (
      <div className="tool-panel">
        <div className="form-grid">
          <SegmentedControl
            label={isAr ? 'صيغة التصدير التصميمية' : 'Export Format'}
            value={designer.exportFormat}
            onChange={(val) => { onChange('exportFormat', val); }}
            options={[
              { value: 'svg' as const, label: isAr ? 'SVG متجه (Figma / Illustrator)' : 'Vector SVG (Figma / Illustrator)' },
              { value: 'transparent-png' as const, label: isAr ? 'PNG بخلفية شفافة' : 'Transparent PNG' },
            ]}
          />
          {designer.exportFormat === 'transparent-png' && (
            <SegmentedControl
              label="DPI"
              value={designer.exportDpi}
              onChange={(val) => { onChange('exportDpi', val); }}
              options={[
                { value: 150 as const, label: '150 DPI' },
                { value: 300 as const, label: '300 DPI (Print)' },
              ]}
            />
          )}
          <label className="field">
            <span>{isAr ? 'نطاق الصفحات (اتركه فارغاً للكل)' : 'Page Range (blank = all pages)'}</span>
            <input type="text" dir="ltr" className="text-input" value={designer.exportPageRange} onChange={(e) => { onChange('exportPageRange', e.target.value); }} placeholder="1-3, 5" />
          </label>
        </div>
      </div>
    );
  }

  if (activeTool === 'step-and-repeat') {
    return (
      <div className="tool-panel">
        <div className="form-grid">
          <SegmentedControl
            label={isAr ? 'مقاس فرخ الطباعة' : 'Press Sheet Size'}
            value={designer.stepSheetSize}
            onChange={(val) => { onChange('stepSheetSize', val); }}
            options={[
              { value: 'A4', label: 'A4 (210×297 mm)' },
              { value: 'SRA3', label: 'SRA3 (320×450 mm)' },
            ]}
          />
          <label className="field">
            <span>{isAr ? 'المسافة بين البطاقات (مم)' : 'Gap Between Tiles (mm)'}</span>
            <input type="number" min={0} max={15} step={1} className="text-input" value={designer.stepGapMm} onChange={(e) => { onChange('stepGapMm', Math.min(15, Math.max(0, Number(e.target.value) || 0))); }} />
          </label>
          <label className="field">
            <span>{isAr ? 'رقم صفحة التصميم المصدر' : 'Source Artwork Page #'}</span>
            <input type="number" min={1} className="text-input" value={designer.stepSourcePage} onChange={(e) => { onChange('stepSourcePage', Math.max(1, Number(e.target.value) || 1)); }} />
          </label>
        </div>
        <label className="checkbox-label">
          <input type="checkbox" checked={designer.stepCropMarks} onChange={(e) => { onChange('stepCropMarks', e.target.checked); }} />
          <span>{isAr ? 'رسم علامات قص حول كل بطاقة' : 'Draw cut crop marks around every tile'}</span>
        </label>
      </div>
    );
  }

  return (
    <div className="tool-panel form-grid">
      <label className="field">
        <span>{isAr ? 'رقم الصفحة المراد سحب ألوانها' : 'Page Number to Sample'}</span>
        <input type="number" min={1} className="text-input" value={designer.palettePageNumber} onChange={(e) => { onChange('palettePageNumber', Math.max(1, Number(e.target.value) || 1)); }} />
      </label>
      <label className="field">
        <span>{isAr ? 'عدد الألوان المستخرجة (4–12)' : 'Max Swatches (4–12)'}</span>
        <input type="number" min={4} max={12} className="text-input" value={designer.paletteMaxColors} onChange={(e) => { onChange('paletteMaxColors', Math.min(12, Math.max(4, Number(e.target.value) || 8))); }} />
      </label>
    </div>
  );
}
