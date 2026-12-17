import type { StepRepeatSheetSize } from '@core/types.designer';
import type { ActiveWorkspaceTool } from '@core/types.unified';
import { useI18n } from '@i18n/I18nProvider';
import { SegmentedControl } from './SegmentedControl';

export interface DesignerOptionsState {
  // Designer 1: Bleed & Crop Marks
  readonly bleedMm: number;
  readonly markLengthMm: number;
  readonly includeRegMarks: boolean;
  // Designer 4: Export SVG / Transparent PNG
  readonly exportFormat: 'svg' | 'transparent-png';
  readonly exportDpi: 150 | 300;
  readonly exportPageRange: string;
  // Designer 5: Step-and-Repeat
  readonly stepSourcePage: number;
  readonly stepSheetSize: StepRepeatSheetSize;
  readonly stepGapMm: number;
  readonly stepCropMarks: boolean;
  // Designer 6: Extract Palette
  readonly palettePageNumber: number;
  readonly paletteMaxColors: number;
}

export interface DesignerToolPanelsProps {
  readonly activeTool: ActiveWorkspaceTool;
  readonly designer: DesignerOptionsState;
  readonly onChange: <K extends keyof DesignerOptionsState>(key: K, value: DesignerOptionsState[K]) => void;
}

export function DesignerToolPanels({ activeTool, designer, onChange }: DesignerToolPanelsProps) {
  const { locale } = useI18n();
  const isAr = locale === 'ar';

  if (activeTool === 'bleed-crop-marks') {
    return (
      <div className="tool-panel">
        <div className="form-grid">
          <label className="field">
            <span>{isAr ? 'هامش التجاوز للطباعة — Bleed (مم)' : 'Bleed Margin (mm)'}</span>
            <input type="number" min={0} max={15} step={0.5} className="text-input" value={designer.bleedMm} onChange={(e) => { onChange('bleedMm', Math.min(15, Math.max(0, Number(e.target.value) || 0))); }} />
          </label>
          <label className="field">
            <span>{isAr ? 'طول علامة القص (مم)' : 'Crop Mark Length (mm)'}</span>
            <input type="number" min={3} max={12} step={1} className="text-input" value={designer.markLengthMm} onChange={(e) => { onChange('markLengthMm', Math.min(12, Math.max(3, Number(e.target.value) || 5))); }} />
          </label>
        </div>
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
              { value: 'A4' as StepRepeatSheetSize, label: 'A4 (210×297 mm)' },
              { value: 'SRA3' as StepRepeatSheetSize, label: 'SRA3 (320×450 mm)' },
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

  // extract-palette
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
