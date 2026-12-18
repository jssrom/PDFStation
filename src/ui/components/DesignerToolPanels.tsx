import { useState } from 'react';
import type { RedactionBox } from '@core/types.campus';
import type {
  PdfXStandard,
  SeparationPlate,
  PortfolioImageItem,
  SoftProofProfile,
  StepRepeatSheetSize,
} from '@core/types.designer';
import type { ActiveWorkspaceTool } from '@core/types.unified';
import {
  ARABIC_SAFETY_SPECIMEN,
  buildApprovedProofRecord,
  buildClientReviewLog,
  buildCustomIccSoftProofNote,
  calculateScaledPrintPpi,
  compareVectorLogoPaths,
  computeBookBindingGutterShifts,
  computeBookletFoldPlan,
  computePlatformCropPlan,
  consolidateSpotInkAliases,
  DEFAULT_PRINT_SHOP_SPEC,
  exportClientReviewLogCsv,
  loadFontLicenseRegistry,
  parseIccProfileHeader,
  parsePrintShopSpecJson,
  setFontLicenseEntry,
  verifyDeliveryAgainstApprovedProof,
  type ApprovedProofRecord,
  type ClientReviewComment,
  type ClientReviewStatus,
  type FontLicenseRecord,
  type FontLicenseStatus,
  type ParsedIccProfileHeader,
  type PrintShopSpecProfile,
} from '@core/utils/designerStage4Utils';
import { getLocalIsoDate } from '@core/utils/securityUtils';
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
  readonly richBlackMaxTextPt: number;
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
  // Stage 4 Designer Pro Studio local panel state (Suggestions 17–31)
  const [printShopSpec, setPrintShopSpec] = useState<PrintShopSpecProfile>(DEFAULT_PRINT_SHOP_SPEC);
  const [spotAliasText, setSpotAliasText] = useState('PANTONE 326 C = PMS 326C, Brand Teal');
  const [spotDetectedInput, setSpotDetectedInput] = useState('PANTONE 326 C, PMS 326C, Brand Teal, Metallic Gold');
  const [fontLicenseReg, setFontLicenseReg] = useState<Readonly<Record<string, FontLicenseRecord>>>(loadFontLicenseRegistry);
  const [licFontName, setLicFontName] = useState('');
  const [licStatus, setLicStatus] = useState<FontLicenseStatus>('unknown');
  const [licSource, setLicSource] = useState('');
  const [scaleImgPxW, setScaleImgPxW] = useState(2400);
  const [scaleImgPxH, setScaleImgPxH] = useState(1600);
  const [scaleFinalWidthMm, setScaleFinalWidthMm] = useState(600);
  const [scaleFinalHeightMm, setScaleFinalHeightMm] = useState(400);
  const [scaleViewDistM, setScaleViewDistM] = useState(1.5);
  const [customIccHeader, setCustomIccHeader] = useState<ParsedIccProfileHeader | null>(null);
  const [approvedProof, setApprovedProof] = useState<ApprovedProofRecord | null>(null);
  const [proofVersionInput, setProofVersionInput] = useState('v1.0-Client');
  const [deliveryVerifyMsg, setDeliveryVerifyMsg] = useState<string | null>(null);
  const [reviewComments, setReviewComments] = useState<readonly ClientReviewComment[]>([]);
  const [newRevDraft, setNewRevDraft] = useState('v1');
  const [newRevPage, setNewRevPage] = useState(1);
  const [newRevAuthor, setNewRevAuthor] = useState('');
  const [newRevText, setNewRevText] = useState('');
  const [spineThicknessMm, setSpineThicknessMm] = useState(16);
  const [excludedSpreadsText, setExcludedSpreadsText] = useState('');
  const [bookletPagesPreview, setBookletPagesPreview] = useState(16);
  const [bookletCreepMm, setBookletCreepMm] = useState(0.25);
  const [focalX, setFocalX] = useState(0.5);
  const [focalY, setFocalY] = useState(0.45);
  const [dupAssetsSummary, setDupAssetsSummary] = useState<string | null>(null);
  const [ocgLayers, setOcgLayers] = useState<readonly { readonly name: string; readonly isProductionHeuristic: boolean; readonly currentlyOff: boolean }[] | null>(null);
  const [ocgHideNames, setOcgHideNames] = useState<readonly string[]>([]);
  const [ocgSplitMsg, setOcgSplitMsg] = useState<string | null>(null);
  const [vecAfterOffsetX, setVecAfterOffsetX] = useState(0);
  const [vecAfterOffsetY, setVecAfterOffsetY] = useState(0);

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
    const aliasRules = spotAliasText
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l.includes('='))
      .map((l) => {
        const [canon, rest] = l.split('=');
        return {
          canonicalName: (canon ?? '').trim(),
          aliases: (rest ?? '').split(/[,،]+/).map((s) => s.trim()).filter((s) => s.length > 0),
        };
      });
    const detectedSpots = spotDetectedInput.split(/[,،\n]+/).map((s) => s.trim()).filter((s) => s.length > 0);
    const spotConsolidation = consolidateSpotInkAliases(detectedSpots, aliasRules);
    return (
      <div className="tool-panel">
        <div><GlossaryTerm term="cmyk" /></div>
        <p className="field-hint">
          {isAr
            ? 'يفحص كل صفحة لتحديد عدد الصور والرسوم بنظام RGB وCMYK والرمادي والألوان الخاصة (Spot/Separation) ويصدّر تقريراً تفصيلياً بصيغة CSV.'
            : 'Scans every page for RGB, CMYK, grayscale, and Spot/Separation colour spaces and exports a print-shop CSV audit.'}
        </p>
        <details className="result-more-menu">
          <summary>{isAr ? '🏭 مواصفات قبول المطبعة (استيراد JSON للنزف والدقة والألوان)' : '🏭 Print-Shop Acceptance Spec (Import JSON for Bleed, PPI & Ink)'}</summary>
          <div className="tool-panel" style={{ marginBlockStart: '0.5rem' }}>
            <div className="actions-row" style={{ marginBlockStart: 0 }}>
              <label className="btn btn--sm">
                <span>⬆ {isAr ? 'استيراد مواصفات المطبعة (JSON)' : 'Import Press Spec (JSON)'}</span>
                <input
                  type="file"
                  accept="application/json,.json"
                  style={{ display: 'none' }}
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f !== undefined) {
                      void f.text().then((txt) => {
                        try { setPrintShopSpec(parsePrintShopSpecJson(txt)); } catch { /* ignore invalid json */ }
                      });
                    }
                    e.target.value = '';
                  }}
                />
              </label>
              <span className="meta-chip">{printShopSpec.shopName} · Bleed ≥ {String(printShopSpec.minBleedMm)}mm · ≥ {String(printShopSpec.minImagePpi)} PPI · TAC ≤ {String(printShopSpec.maxTacPercent)}%</span>
            </div>
          </div>
        </details>
        <details className="result-more-menu">
          <summary>{isAr ? `🎨 مكتبة أحبار خاصة وتوحيد ألواح الطباعة (${String(spotConsolidation.platesBefore)} ← ${String(spotConsolidation.platesAfter)} لوح)` : `🎨 Spot Ink Alias Library & Plate Count (${String(spotConsolidation.platesBefore)} → ${String(spotConsolidation.platesAfter)} plates)`}</summary>
          <div className="tool-panel" style={{ marginBlockStart: '0.5rem' }}>
            <label className="field">
              <span>{isAr ? 'قواعد ربط الأسماء البديلة (المعتمد = بديل1، بديل2)' : 'Spot alias mapping (Canonical = Alias1, Alias2)'}</span>
              <textarea className="text-input" rows={2} value={spotAliasText} onChange={(e) => { setSpotAliasText(e.target.value); }} />
            </label>
            <label className="field">
              <span>{isAr ? 'أحبار Spot المكتشفة في الملف' : 'Detected Spot Inks'}</span>
              <input type="text" className="text-input" value={spotDetectedInput} onChange={(e) => { setSpotDetectedInput(e.target.value); }} />
            </label>
            <p className="field-hint text-safe" style={{ margin: 0 }}>
              {isAr
                ? `عدد ألواح الطباعة المتوقع: ${String(spotConsolidation.platesBefore)} لوح قبل الدمج → ${String(spotConsolidation.platesAfter)} لوح بعد التوحيد (توفير ${String(spotConsolidation.platesSaved)} لوح).`
                : `Expected press plates: ${String(spotConsolidation.platesBefore)} before alias merge → ${String(spotConsolidation.platesAfter)} after (${String(spotConsolidation.platesSaved)} plate(s) saved).`}
            </p>
          </div>
        </details>
      </div>
    );
  }

  if (activeTool === 'font-inspector') {
    const regList = Object.values(fontLicenseReg);
    return (
      <div className="tool-panel">
        <p className="field-hint">
          {isAr
            ? 'يستخرج قائمة كاملة بجميع الخطوط في الملف مع حالة التضمين (Embedded) والتجزئة (Subset) ونوع الخط والترميز.'
            : 'Inspects every font dictionary in the PDF, listing embedded vs. unembedded status, subset tags, subtype, and encoding.'}
        </p>
        <details className="result-more-menu">
          <summary>{isAr ? `📜 سجل تراخيص الخطوط التجارية (${String(regList.length)} خط — تبقى الحقوق «مجهولة» حتى يؤكدها المصمم)` : `📜 Commercial Font License Registry (${String(regList.length)} saved — defaults to Unknown until confirmed)`}</summary>
          <div className="tool-panel" style={{ marginBlockStart: '0.5rem' }}>
            <div className="form-grid">
              <label className="field"><span>{isAr ? 'اسم الخط' : 'Font name'}</span><input type="text" className="text-input" value={licFontName} onChange={(e) => { setLicFontName(e.target.value); }} placeholder="IBM Plex Sans Arabic" /></label>
              <label className="field">
                <span>{isAr ? 'حالة الحقوق' : 'Rights status'}</span>
                <select className="select-input" value={licStatus} onChange={(e) => { setLicStatus(e.target.value as FontLicenseStatus); }}>
                  <option value="unknown">{isAr ? 'مجهول (لم يؤكد بعد)' : 'Unknown (Unverified)'}</option>
                  <option value="commercial-verified">{isAr ? 'تجاري مرخّص ومؤكد' : 'Commercial — Verified'}</option>
                  <option value="open-source-ofl">{isAr ? 'مفتوح المصدر (OFL)' : 'Open Source (OFL)'}</option>
                  <option value="restricted-no-embed">{isAr ? 'مقيّد التضمين' : 'Restricted — Do Not Embed'}</option>
                </select>
              </label>
              <label className="field"><span>{isAr ? 'المصدر / رقم الفاتورة' : 'License source / invoice'}</span><input type="text" className="text-input" value={licSource} onChange={(e) => { setLicSource(e.target.value); }} placeholder="Google Fonts / Foundry #402" /></label>
            </div>
            <button
              type="button"
              className="btn btn--sm btn--primary"
              disabled={licFontName.trim().length === 0}
              onClick={() => {
                setFontLicenseReg(setFontLicenseEntry(fontLicenseReg, licFontName, licStatus, licSource, getLocalIsoDate()));
                setLicFontName('');
                setLicSource('');
              }}
            >
              💾 {isAr ? 'حفظ سجل رخصة الخط' : 'Save Font License Record'}
            </button>
            {regList.length > 0 && (
              <ul className="doc-list">
                {regList.map((r) => (
                  <li key={r.fontName} className="doc-item">
                    <span><strong>{r.fontName}</strong> · {r.licenseSource || '—'}</span>
                    <span className={r.rightsStatus === 'unknown' ? 'badge-pill send-badge--over' : 'badge-pill send-badge--ok'}>{r.rightsStatus}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </details>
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
            boxHintAr="اسحب فوق الشعار أو الشكل المتجه لتحديد منطقة الاستخراج"
            boxHintEn="Drag around a logo or vector graphic to select the extraction region"
            onAddBox={(box) => { onChange('vectorRegionBox', box); }}
          />
        )}
        {designer.vectorRegionBox !== null && (
          <div className="actions-row" style={{ marginBlockStart: 0 }}>
            <span className="meta-chip">{isAr ? `تم تحديد منطقة في الصفحة ${String(designer.vectorRegionBox.pageIndex + 1)}` : `Region selected on Page ${String(designer.vectorRegionBox.pageIndex + 1)}`}</span>
            <button type="button" className="btn btn--sm" onClick={() => { onChange('vectorRegionBox', null); }}>{isAr ? 'مسح التحديد' : 'Clear region'}</button>
          </div>
        )}
        <details className="result-more-menu">
          <summary>{isAr ? '🔷 مقارنة مسارات الشعارات قبل وبعد التصدير (ΔX / ΔY / ΔW / ΔH)' : '🔷 Vector Logo Path Overlay Comparator (Before vs. After Deltas)'}</summary>
          <div className="tool-panel" style={{ marginBlockStart: '0.5rem' }}>
            <div className="form-grid">
              <label className="field"><span>{isAr ? 'إزاحة X بعد التصدير (pt)' : 'Post-export X offset (pt)'}</span><input type="number" step={0.25} className="text-input" value={vecAfterOffsetX} onChange={(e) => { setVecAfterOffsetX(Number(e.target.value) || 0); }} /></label>
              <label className="field"><span>{isAr ? 'إزاحة Y بعد التصدير (pt)' : 'Post-export Y offset (pt)'}</span><input type="number" step={0.25} className="text-input" value={vecAfterOffsetY} onChange={(e) => { setVecAfterOffsetY(Number(e.target.value) || 0); }} /></label>
            </div>
            {(() => {
              const cmp = compareVectorLogoPaths(
                { xPt: 20, yPt: 20, widthPt: 120, heightPt: 60 },
                { xPt: 20 + vecAfterOffsetX, yPt: 20 + vecAfterOffsetY, widthPt: 120, heightPt: 60 },
              );
              return (
                <p className={cmp.withinTolerance ? 'field-hint text-safe' : 'field-hint text-warn'} style={{ margin: 0 }}>
                  {cmp.withinTolerance ? '✓' : '⚠'} ΔX: {String(cmp.dxPt)} pt ({String(cmp.dxMm)} mm) · ΔY: {String(cmp.dyPt)} pt ({String(cmp.dyMm)} mm) · ΔW: {String(cmp.dWidthPt)} pt · ΔH: {String(cmp.dHeightPt)} pt
                </p>
              );
            })()}
          </div>
        </details>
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
        <div className="storage-explain-box" role="region" aria-label={isAr ? 'عينة فحص سلامة النص العربي عند تبديل الخط' : 'Arabic font substitution safety specimen'}>
          <strong>{isAr ? 'عينة سلامة النص العربي (لا + التشكيل + الأرقام + لاتيني):' : 'Arabic Substitution Safety Specimen (Lam-Alef, Tashkeel, Digits & Latin):'}</strong>
          <p style={{ margin: '0.35rem 0 0', fontSize: '1.05rem', color: 'var(--text-primary)' }} dir="rtl">{ARABIC_SAFETY_SPECIMEN}</p>
        </div>
      </div>
    );
  }

  if (activeTool === 'print-handoff-package') {
    return (
      <div className="tool-panel">
        <div className="form-grid">
          <label className="field"><span>{isAr ? 'اسم العمل / المشروع' : 'Job name'}</span><input type="text" className="text-input" value={designer.handoffJobName} onChange={(e) => { onChange('handoffJobName', e.target.value); }} placeholder="Annual Report 2026" /></label>
          <label className="field"><span>{isAr ? 'اسم العميل' : 'Client name'}</span><input type="text" className="text-input" value={designer.handoffClientName} onChange={(e) => { onChange('handoffClientName', e.target.value); }} placeholder="Muscat Press" /></label>
          <label className="field"><span>{isAr ? 'الورق والملف اللوني' : 'Press stock & profile'}</span><input type="text" className="text-input" value={designer.handoffPressStock} onChange={(e) => { onChange('handoffPressStock', e.target.value); }} placeholder="Coated 150 gsm (FOGRA39)" /></label>
        </div>
        <details className="result-more-menu">
          <summary>{isAr ? '🧬 تتبع الأصول والصور المتكررة حسب البصمة (SHA-256)' : '🧬 Duplicate Asset & Logo Hash Tracker (SHA-256)'}</summary>
          <div className="tool-panel" style={{ marginBlockStart: '0.5rem' }}>
            <button
              type="button"
              className="btn btn--sm"
              disabled={loadActivePdfBuffer === undefined || activeDocKey === null}
              onClick={() => {
                if (loadActivePdfBuffer === undefined) return;
                void loadActivePdfBuffer().then(async (buf) => {
                  if (buf === null) return;
                  const { trackDuplicatePdfAssets } = await import('@core/engines/designer/designerStage4Engine');
                  const rep = await trackDuplicatePdfAssets(buf);
                  setDupAssetsSummary(rep.markdownReport);
                });
              }}
            >
              🔍 {isAr ? 'فحص الأصول والصور المتكررة' : 'Scan Duplicate Embedded Assets'}
            </button>
            {dupAssetsSummary !== null && <textarea readOnly className="text-input" rows={5} value={dupAssetsSummary} />}
          </div>
        </details>
        <details className="result-more-menu">
          <summary>{isAr ? '🗂 إخفاء طبقات الإنتاج (OCG): تصدير نسختين للعميل والمطبعة' : '🗂 Production Layers (OCG): Client Proof vs. Press Copy Split'}</summary>
          <div className="tool-panel" style={{ marginBlockStart: '0.5rem' }}>
            <div className="actions-row" style={{ marginBlockStart: 0 }}>
              <button
                type="button"
                className="btn btn--sm"
                disabled={loadActivePdfBuffer === undefined || activeDocKey === null}
                onClick={() => {
                  if (loadActivePdfBuffer === undefined) return;
                  void loadActivePdfBuffer().then(async (buf) => {
                    if (buf === null) return;
                    const { inspectPdfProductionLayers } = await import('@core/engines/designer/designerStage4Engine');
                    const layers = await inspectPdfProductionLayers(buf);
                    setOcgLayers(layers);
                    setOcgHideNames(layers.filter((l) => l.isProductionHeuristic).map((l) => l.name));
                  });
                }}
              >
                🔎 {isAr ? 'قراءة طبقات PDF (OCG)' : 'Inspect PDF Layers (OCG)'}
              </button>
              {ocgLayers !== null && ocgLayers.length > 0 && (
                <button
                  type="button"
                  className="btn btn--sm btn--primary"
                  onClick={() => {
                    if (loadActivePdfBuffer === undefined) return;
                    void loadActivePdfBuffer().then(async (buf) => {
                      if (buf === null) return;
                      const { executeProductionLayerSplit } = await import('@core/engines/designer/designerStage4Engine');
                      const { triggerArtifactDownload } = await import('@ui/utils/safeDownload');
                      const res = await executeProductionLayerSplit(buf, ocgHideNames, designer.handoffJobName || 'artwork');
                      triggerArtifactDownload(res.clientArtifact);
                      triggerArtifactDownload(res.pressArtifact);
                      setOcgSplitMsg(
                        isAr
                          ? `✓ تم تصدير نسختي العميل والمطبعة والتحقق من إخفاء: ${res.verifiedHiddenLayerNames.join('، ') || '—'}`
                          : `✓ Exported Client + Press PDFs and verified hidden layers in Client copy: ${res.verifiedHiddenLayerNames.join(', ') || 'none'}`,
                      );
                    });
                  }}
                >
                  ⬇ {isAr ? 'تصدير نسختي العميل والمطبعة' : 'Export Client & Press Copies'}
                </button>
              )}
            </div>
            {ocgLayers !== null && ocgLayers.length === 0 && (
              <p className="field-hint" style={{ margin: 0 }}>{isAr ? 'لا يحتوي هذا الملف على طبقات OCG منفصلة.' : 'No Optional Content Group (OCG) layers found in this PDF.'}</p>
            )}
            {ocgLayers !== null && ocgLayers.length > 0 && (
              <ul className="doc-list">
                {ocgLayers.map((l) => {
                  const hidden = ocgHideNames.includes(l.name);
                  return (
                    <li key={l.name} className="doc-item">
                      <label className="checkbox-label" style={{ margin: 0 }}>
                        <input
                          type="checkbox"
                          checked={hidden}
                          onChange={(e) => {
                            setOcgHideNames(e.target.checked ? [...ocgHideNames, l.name] : ocgHideNames.filter((n) => n !== l.name));
                          }}
                        />
                        <span>{l.name} {l.isProductionHeuristic ? (isAr ? '(طبقة إنتاج مقترح إخفاؤها للعميل)' : '(Production layer — hide for client)') : ''}</span>
                      </label>
                    </li>
                  );
                })}
              </ul>
            )}
            {ocgSplitMsg !== null && <p className="field-hint text-safe" style={{ margin: 0 }}>{ocgSplitMsg}</p>}
          </div>
        </details>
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
        <div className="actions-row" style={{ marginBlockStart: 0 }}>
          <label className="btn btn--sm">
            <span>⬆ {isAr ? 'استيراد ملف ICC مخصص للعميل (.icc / .icm)' : 'Import Client Custom ICC Profile (.icc / .icm)'}</span>
            <input
              type="file"
              accept=".icc,.icm"
              style={{ display: 'none' }}
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f !== undefined) {
                  void f.arrayBuffer().then((buf) => {
                    setCustomIccHeader(parseIccProfileHeader(new Uint8Array(buf), f.name));
                  });
                }
                e.target.value = '';
              }}
            />
          </label>
        </div>
        {customIccHeader !== null && (
          <div className={customIccHeader.valid ? 'alert-banner alert-banner--info' : 'alert-banner alert-banner--warn'} role="status">
            <span>
              {customIccHeader.valid
                ? (isAr
                    ? buildCustomIccSoftProofNote(customIccHeader, designer.softProofPaperWhite).noteAr
                    : buildCustomIccSoftProofNote(customIccHeader, designer.softProofPaperWhite).noteEn)
                : (isAr ? 'ملف ICC غير صالح (توقيع acsp مفقود).' : 'Invalid ICC profile file (missing acsp header signature).')}
            </span>
          </div>
        )}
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
        <details className="result-more-menu" style={{ gridColumn: '1 / -1' }}>
          <summary>{isAr ? '📏 حاسبة دقة الصور بعد التكبير ومسافة المشاهدة (اللوحات والبنرات)' : '📏 Effective PPI After Scaling & Viewing Distance Calculator'}</summary>
          <div className="tool-panel" style={{ marginBlockStart: '0.5rem' }}>
            <div className="form-grid">
              <label className="field"><span>{isAr ? 'عرض الصورة (px)' : 'Image Width (px)'}</span><input type="number" min={100} className="text-input" value={scaleImgPxW} onChange={(e) => { setScaleImgPxW(Math.max(100, Number(e.target.value) || 1000)); }} /></label>
              <label className="field"><span>{isAr ? 'ارتفاع الصورة (px)' : 'Image Height (px)'}</span><input type="number" min={100} className="text-input" value={scaleImgPxH} onChange={(e) => { setScaleImgPxH(Math.max(100, Number(e.target.value) || 1000)); }} /></label>
              <label className="field"><span>{isAr ? 'عرض اللوحة النهائي (مم)' : 'Final Print Width (mm)'}</span><input type="number" min={10} className="text-input" value={scaleFinalWidthMm} onChange={(e) => { setScaleFinalWidthMm(Math.max(10, Number(e.target.value) || 300)); }} /></label>
              <label className="field"><span>{isAr ? 'ارتفاع اللوحة النهائي (مم)' : 'Final Print Height (mm)'}</span><input type="number" min={10} className="text-input" value={scaleFinalHeightMm} onChange={(e) => { setScaleFinalHeightMm(Math.max(10, Number(e.target.value) || 200)); }} /></label>
              <label className="field"><span>{isAr ? 'مسافة المشاهدة (متر)' : 'Viewing Distance (m)'}</span><input type="number" min={0.25} step={0.25} className="text-input" value={scaleViewDistM} onChange={(e) => { setScaleViewDistM(Math.max(0.25, Number(e.target.value) || 1)); }} /></label>
            </div>
            {(() => {
              const ppiRes = calculateScaledPrintPpi({
                imagePixelWidth: scaleImgPxW,
                imagePixelHeight: scaleImgPxH,
                finalPrintWidthMm: scaleFinalWidthMm,
                finalPrintHeightMm: scaleFinalHeightMm,
                viewingDistanceMeters: scaleViewDistM,
              });
              return (
                <div className={ppiRes.status === 'pixelated' ? 'alert-banner alert-banner--warn' : 'alert-banner alert-banner--safe'} role="status">
                  <span>
                    {isAr
                      ? `الدقة الفعلية عند حجم الطباعة: ${String(ppiRes.effectiveMinPpi)} PPI (الموصى به لمسافة ${String(scaleViewDistM)} م: ≥ ${String(ppiRes.recommendedMinPpiForDistance)} PPI) — الحالة: ${ppiRes.status}`
                      : `Effective PPI at print size: ${String(ppiRes.effectiveMinPpi)} PPI (Recommended at ${String(scaleViewDistM)} m: ≥ ${String(ppiRes.recommendedMinPpiForDistance)} PPI) — Status: ${ppiRes.status}`}
                  </span>
                </div>
              );
            })()}
          </div>
        </details>
      </div>
    );
  }

  if (activeTool === 'rich-black-overprint') {
    return (
      <div className="tool-panel">
        <label className="field" style={{ maxInlineSize: '280px' }}>
          <span>{isAr ? 'حد حجم النص الصغير للأسود الغني (pt)' : 'Small-text Rich-Black threshold (pt)'}</span>
          <input
            type="number"
            min={6}
            max={36}
            step={1}
            className="text-input"
            value={designer.richBlackMaxTextPt}
            onChange={(e) => { onChange('richBlackMaxTextPt', Math.min(36, Math.max(6, Number(e.target.value) || 14))); }}
          />
        </label>
        <p className="field-hint" style={{ margin: 0 }}>
          {isAr
            ? `يفصل تحذير النص الصغير متعدد الأحبار (≤ ${String(designer.richBlackMaxTextPt)} pt) عن الخلفيات السوداء المقصودة والعناوين الكبيرة، كما يرصد العناصر البيضاء المضبوطة على Overprint.`
            : `Separates multi-ink small-text warnings (≤ ${String(designer.richBlackMaxTextPt)} pt) from intentional rich-black backgrounds/large headlines, and flags white-overprint hazards.`}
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
    const revLog = buildClientReviewLog(reviewComments);
    return (
      <div className="tool-panel">
        <div className="form-grid">
          <label className="field"><span>{isAr ? 'اسم العميل' : 'Client name'}</span><input type="text" className="text-input" value={designer.proofClientName} onChange={(e) => { onChange('proofClientName', e.target.value); }} placeholder="Al-Batinah Press" /></label>
          <label className="field"><span>{isAr ? 'عنوان المشروع' : 'Project title'}</span><input type="text" className="text-input" value={designer.proofProjectTitle} onChange={(e) => { onChange('proofProjectTitle', e.target.value); }} placeholder="Annual Report 2026" /></label>
          <label className="field"><span>{isAr ? 'رمز العمل (Job Code)' : 'Job code'}</span><input type="text" dir="ltr" className="text-input" value={designer.proofJobCode} onChange={(e) => { onChange('proofJobCode', e.target.value); }} placeholder="PR-2026-04" /></label>
        </div>
        <details className="result-more-menu">
          <summary>{isAr ? '🔐 إثبات النسخة المعتمدة ومطابقة بصمة SHA-256 لملف التسليم' : '🔐 Approved Proof Fingerprint & Delivery Hash Guard'}</summary>
          <div className="tool-panel" style={{ marginBlockStart: '0.5rem' }}>
            <div className="actions-row" style={{ marginBlockStart: 0 }}>
              <input type="text" className="text-input" style={{ maxInlineSize: '150px' }} value={proofVersionInput} onChange={(e) => { setProofVersionInput(e.target.value); }} placeholder="v1.0-Client" />
              <button
                type="button"
                className="btn btn--sm btn--primary"
                disabled={loadActivePdfBuffer === undefined || activeDocKey === null}
                onClick={() => {
                  if (loadActivePdfBuffer === undefined) return;
                  void loadActivePdfBuffer().then(async (buf) => {
                    if (buf === null) return;
                    const { computePdfSha256Hex } = await import('@core/engines/designer/designerStage4Engine');
                    const hash = await computePdfSha256Hex(buf);
                    setApprovedProof(buildApprovedProofRecord(proofVersionInput, activeDocKey ?? 'proof.pdf', hash, designer.proofClientName, getLocalIsoDate()));
                    setDeliveryVerifyMsg(null);
                  });
                }}
              >
                📌 {isAr ? 'تثبيت بصمة النسخة المعتمدة' : 'Lock Approved Proof Hash'}
              </button>
              {approvedProof !== null && (
                <label className="btn btn--sm">
                  <span>🔍 {isAr ? 'فحص ملف التسليم النهائي' : 'Verify Delivery PDF'}</span>
                  <input
                    type="file"
                    accept="application/pdf,.pdf"
                    style={{ display: 'none' }}
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f !== undefined) {
                        void f.arrayBuffer().then(async (buf) => {
                          const { computePdfSha256Hex } = await import('@core/engines/designer/designerStage4Engine');
                          const delHash = await computePdfSha256Hex(buf);
                          const ver = verifyDeliveryAgainstApprovedProof(approvedProof, delHash);
                          setDeliveryVerifyMsg(isAr ? ver.warningAr : ver.warningEn);
                        });
                      }
                      e.target.value = '';
                    }}
                  />
                </label>
              )}
            </div>
            {approvedProof !== null && (
              <p className="field-hint" style={{ margin: 0 }}>
                {isAr ? `المعتمد: ${approvedProof.versionLabel} · SHA-256: ${approvedProof.sha256Hex.slice(0, 16)}…` : `Locked: ${approvedProof.versionLabel} · SHA-256: ${approvedProof.sha256Hex.slice(0, 16)}…`}
              </p>
            )}
            {deliveryVerifyMsg !== null && <p className="field-hint text-warn" style={{ margin: 0 }}>{deliveryVerifyMsg}</p>}
          </div>
        </details>
        <details className="result-more-menu">
          <summary>{isAr ? `📝 سجل مراجعات العميل متعدد الإصدارات (${String(revLog.doneCount)}/${String(revLog.totalComments)} مكتمل)` : `📝 Multi-Draft Client Review Comment Tracker (${String(revLog.doneCount)}/${String(revLog.totalComments)} done)`}</summary>
          <div className="tool-panel" style={{ marginBlockStart: '0.5rem' }}>
            <div className="form-grid">
              <label className="field"><span>{isAr ? 'الإصدار' : 'Draft'}</span><input type="text" className="text-input" value={newRevDraft} onChange={(e) => { setNewRevDraft(e.target.value); }} /></label>
              <label className="field"><span>{isAr ? 'الصفحة' : 'Page'}</span><input type="number" min={1} className="text-input" value={newRevPage} onChange={(e) => { setNewRevPage(Math.max(1, Number(e.target.value) || 1)); }} /></label>
              <label className="field"><span>{isAr ? 'المراجع' : 'Reviewer'}</span><input type="text" className="text-input" value={newRevAuthor} onChange={(e) => { setNewRevAuthor(e.target.value); }} /></label>
            </div>
            <div className="actions-row" style={{ marginBlockStart: 0 }}>
              <input type="text" className="text-input" style={{ flex: 1 }} value={newRevText} onChange={(e) => { setNewRevText(e.target.value); }} placeholder={isAr ? 'ملاحظة العميل...' : 'Client revision note...'} />
              <button
                type="button"
                className="btn btn--sm"
                disabled={newRevText.trim().length === 0}
                onClick={() => {
                  setReviewComments([
                    ...reviewComments,
                    { id: `rev-${String(Date.now())}`, draftVersion: newRevDraft || 'v1', pageNumber1: newRevPage, author: newRevAuthor || 'Client', text: newRevText.trim(), status: 'open' },
                  ]);
                  setNewRevText('');
                }}
              >
                + {isAr ? 'إضافة ملاحظة' : 'Add Note'}
              </button>
              {reviewComments.length > 0 && (
                <button
                  type="button"
                  className="btn btn--sm"
                  onClick={() => {
                    const csv = `\uFEFF${exportClientReviewLogCsv(revLog)}`;
                    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
                    const url = URL.createObjectURL(blob);
                    const a = document.createElement('a');
                    a.href = url;
                    a.download = 'client-review-log.csv';
                    a.click();
                    window.setTimeout(() => { URL.revokeObjectURL(url); }, 10_000);
                  }}
                >
                  ⬇ CSV
                </button>
              )}
            </div>
            {reviewComments.length > 0 && (
              <ul className="doc-list">
                {reviewComments.map((c) => (
                  <li key={c.id} className="doc-item">
                    <span><strong>[{c.draftVersion} · p.{String(c.pageNumber1)}]</strong> {c.text}</span>
                    <select
                      className="select-input"
                      style={{ maxInlineSize: '125px' }}
                      value={c.status}
                      onChange={(e) => {
                        setReviewComments(reviewComments.map((item) => (item.id === c.id ? { ...item, status: e.target.value as ClientReviewStatus } : item)));
                      }}
                    >
                      <option value="open">Open</option>
                      <option value="in-progress">In Progress</option>
                      <option value="done">Done</option>
                    </select>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </details>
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
        <details className="result-more-menu">
          <summary>{isAr ? '📖 نموذج طي الكتيب (وجه/ظهر + تجليد يمين RTL + زحف الورق + ورقة اختبار أول ملزمة)' : '📖 Booklet Fold & Creep Preview + 1st-Signature Test Sheet'}</summary>
          <div className="tool-panel" style={{ marginBlockStart: '0.5rem' }}>
            <div className="form-grid">
              <label className="field"><span>{isAr ? 'عدد صفحات الكتيب' : 'Booklet pages'}</span><input type="number" min={4} step={4} className="text-input" value={bookletPagesPreview} onChange={(e) => { setBookletPagesPreview(Math.max(4, Number(e.target.value) || 8)); }} /></label>
              <label className="field"><span>{isAr ? 'زحف الورق لكل ورقة (مم)' : 'Creep per sheet (mm)'}</span><input type="number" min={0} max={2} step={0.05} className="text-input" value={bookletCreepMm} onChange={(e) => { setBookletCreepMm(Math.max(0, Number(e.target.value) || 0)); }} /></label>
            </div>
            {(() => {
              const plan = computeBookletFoldPlan(bookletPagesPreview, designer.spreadsRtl ? 'rtl' : 'ltr', bookletCreepMm);
              const s1 = plan.sheets[0];
              return s1 !== undefined ? (
                <p className="field-hint" style={{ margin: 0 }}>
                  {isAr
                    ? `أول ملزمة (${plan.bindingDirection.toUpperCase()}): الوجه [${String(s1.frontLeftPage1 ?? '—')} | ${String(s1.frontRightPage1 ?? '—')}] · الظهر [${String(s1.backLeftPage1 ?? '—')} | ${String(s1.backRightPage1 ?? '—')}] · أقصى زحف: ${String(plan.maxCreepMm)} مم`
                    : `Sheet 1 (${plan.bindingDirection.toUpperCase()}): Front [${String(s1.frontLeftPage1 ?? '—')} | ${String(s1.frontRightPage1 ?? '—')}] · Back [${String(s1.backLeftPage1 ?? '—')} | ${String(s1.backRightPage1 ?? '—')}] · Max creep: ${String(plan.maxCreepMm)} mm`}
                </p>
              ) : null;
            })()}
            <button
              type="button"
              className="btn btn--sm"
              onClick={() => {
                void (async () => {
                  const { generateFirstSignatureFoldTestPdf } = await import('@core/engines/designer/designerStage4Engine');
                  const { triggerArtifactDownload } = await import('@ui/utils/safeDownload');
                  const out = await generateFirstSignatureFoldTestPdf(bookletPagesPreview, designer.spreadsRtl ? 'rtl' : 'ltr', bookletCreepMm);
                  triggerArtifactDownload(out.artifact);
                })();
              }}
            >
              ⬇ {isAr ? 'تنزيل ورقة اختبار الطي لأول ملزمة (PDF)' : 'Download 1st-Signature Fold Test PDF'}
            </button>
          </div>
        </details>
        <details className="result-more-menu">
          <summary>{isAr ? '📚 تعويض هامش تجليد الكتب (حسب سماكة الكعب مع استثناء الصفحات الممتدة)' : '📚 Spine-Width Inner Gutter Compensation (Exclude Spreads)'}</summary>
          <div className="tool-panel" style={{ marginBlockStart: '0.5rem' }}>
            <div className="form-grid">
              <label className="field"><span>{isAr ? 'سماكة الكعب (مم)' : 'Spine thickness (mm)'}</span><input type="number" min={2} max={60} className="text-input" value={spineThicknessMm} onChange={(e) => { setSpineThicknessMm(Math.max(2, Number(e.target.value) || 12)); }} /></label>
              <label className="field"><span>{isAr ? 'صفحات ممتدة مستثناة (مثال: 6, 7)' : 'Excluded spread pages (e.g. 6, 7)'}</span><input type="text" dir="ltr" className="text-input" value={excludedSpreadsText} onChange={(e) => { setExcludedSpreadsText(e.target.value); }} placeholder="6, 7" /></label>
            </div>
            {(() => {
              const ex = excludedSpreadsText.split(/[,،\s]+/).map((n) => Number.parseInt(n, 10)).filter((n) => Number.isFinite(n) && n > 0);
              const calc = computeBookBindingGutterShifts(8, spineThicknessMm, designer.spreadsRtl ? 'rtl' : 'ltr', ex);
              return (
                <div className="actions-row" style={{ marginBlockStart: 0 }}>
                  <span className="meta-chip">{isAr ? `إزاحة الهامش الداخلي: ${String(calc.recommendedGutterMm)} مم` : `Inner gutter shift: ${String(calc.recommendedGutterMm)} mm`}</span>
                  <button
                    type="button"
                    className="btn btn--sm btn--primary"
                    disabled={loadActivePdfBuffer === undefined || activeDocKey === null}
                    onClick={() => {
                      if (loadActivePdfBuffer === undefined) return;
                      void loadActivePdfBuffer().then(async (buf) => {
                        if (buf === null) return;
                        const { executeBookGutterCompensation } = await import('@core/engines/designer/designerStage4Engine');
                        const { triggerArtifactDownload } = await import('@ui/utils/safeDownload');
                        const res = await executeBookGutterCompensation(buf, spineThicknessMm, designer.spreadsRtl ? 'rtl' : 'ltr', ex, 'gutter-compensated.pdf');
                        triggerArtifactDownload(res.artifact);
                      });
                    }}
                  >
                    ⬇ {isAr ? 'تصدير PDF بتعويض التجليد' : 'Export Gutter-Compensated PDF'}
                  </button>
                </div>
              );
            })()}
          </div>
        </details>
        <details className="result-more-menu">
          <summary>{isAr ? '📱 مقاسات منصات النشر (نقطة اهتمام ثابتة + دليل مناطق النص)' : '📱 Multi-Platform Publish Sizes (Locked Focal Point & Text Safe Zones)'}</summary>
          <div className="tool-panel" style={{ marginBlockStart: '0.5rem' }}>
            <div className="form-grid">
              <label className="field"><span>{isAr ? `نقطة الاهتمام الأفقية X (${String(Math.round(focalX * 100))}%)` : `Focal X (${String(Math.round(focalX * 100))}%)`}</span><input type="range" min={0.1} max={0.9} step={0.05} value={focalX} onChange={(e) => { setFocalX(Number(e.target.value)); }} /></label>
              <label className="field"><span>{isAr ? `نقطة الاهتمام الرأسية Y (${String(Math.round(focalY * 100))}%)` : `Focal Y (${String(Math.round(focalY * 100))}%)`}</span><input type="range" min={0.1} max={0.9} step={0.05} value={focalY} onChange={(e) => { setFocalY(Number(e.target.value)); }} /></label>
            </div>
            <ul className="doc-list">
              {computePlatformCropPlan(1600, 1200, focalX, focalY).map((pl) => (
                <li key={pl.presetId} className="doc-item">
                  <span><strong>{pl.label}</strong> ({String(pl.targetWidthPx)}×{String(pl.targetHeightPx)}) · Safe Y: {String(pl.safeTextZoneTopPx)}–{String(pl.safeTextZoneBottomPx)} px</span>
                  <span className={pl.focalPointInsideSafeZone ? 'badge-pill send-badge--ok' : 'badge-pill send-badge--over'}>
                    {pl.focalPointInsideSafeZone ? (isAr ? 'داخل المنطقة الآمنة' : 'Safe focal') : (isAr ? 'قد يغطيها نص المنصة' : 'Overlay risk')}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        </details>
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
