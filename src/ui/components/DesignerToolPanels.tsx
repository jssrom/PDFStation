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
  evaluatePrintShopSpec,
  exportClientReviewLogCsv,
  loadFontLicenseRegistry,
  mergeFontsWithLicenseRegistry,
  parseIccProfileHeader,
  parsePrintShopSpecJson,
  setFontLicenseEntry,
  verifyDeliveryAgainstApprovedProof,
  type ApprovedProofRecord,
  type ClientReviewComment,
  type ClientReviewStatus,
  type FontLicenseRecord,
  type ArabicGlyphSafetyReport,
  type FontLicenseStatus,
  type ParsedIccProfileHeader,
  type PrintShopSpecProfile,
  type PrintShopSpecReport,
} from '@core/utils/designerStage4Utils';
import { getLocalIsoDate } from '@core/utils/securityUtils';
import {
  auditBarcodeGeometryAtScale,
  auditBrailleOverlayIntersections,
  blendHexOverPaperSwatch,
  buildPhysicalSignOffRecord,
  calculateBookJacketSpread,
  compareAlternateLanguageProofs,
  MEASURED_PAPER_SWATCHES,
  measureFinishingClearances,
  PAPER_TINT_APPROXIMATION_AR,
  PAPER_TINT_APPROXIMATION_EN,
  planWideDisplayTileSeams,
  reconcileVariableDataMailingList,
  TRANSPARENCY_BACKDROPS,
  type BarcodeSymbologyKind,
  type DielineAuditReport,
  type MissingGlyphAuditReport,
  type PressCorrectionPin,
  type TransparencyBackdropKind,
  type WhiteOverprintReport,
} from '@core/utils/roadmapStage5Utils';
import { BOOK_PAPER_STOCKS, calculateBookSpineWidthMm, type BookPaperStockId } from '@core/utils/top10UpgradesUtils';
import { useI18n } from '@i18n/I18nProvider';
import { EditableCsvTable } from './EditableCsvTable';
import { GlossaryTerm } from './GlossaryTerm';
import { SecondaryToolsGroup } from './SecondaryToolsGroup';
import { InteractivePageCanvas } from './InteractivePageCanvas';
import { PrintSheetDiagram } from './PrintSheetDiagram';
import { Phase5DesignerDrawers } from './Phase5DesignerDrawers';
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
  const [pressSpecReport, setPressSpecReport] = useState<PrintShopSpecReport | null>(null);
  const [pressSpecError, setPressSpecError] = useState<string | null>(null);
  const [pressSpecBusy, setPressSpecBusy] = useState(false);
  const [mergedPdfFonts, setMergedPdfFonts] = useState<readonly { readonly name: string; readonly embedded: boolean; readonly rightsStatus: FontLicenseStatus; readonly licenseSource: string }[] | null>(null);
  const [arabicGlyphReport, setArabicGlyphReport] = useState<ArabicGlyphSafetyReport | null>(null);
  const [spineCalcPages, setSpineCalcPages] = useState(160);
  const [spineCalcStock, setSpineCalcStock] = useState<BookPaperStockId>('uncoated-80');
  // Stage 5 Roadmap (#17–#31 Designers & Prepress) local panel state
  const [missingGlyphReport, setMissingGlyphReport] = useState<MissingGlyphAuditReport | null>(null);
  const [whiteOverprintReport, setWhiteOverprintReport] = useState<WhiteOverprintReport | null>(null);
  const [dielinePathName, setDielinePathName] = useState('Dieline');
  const [dielineReport, setDielineReport] = useState<DielineAuditReport | null>(null);
  const [finishToleranceMm, setFinishToleranceMm] = useState(3);
  const [finishFoilXMm, setFinishFoilXMm] = useState(12);
  const [finishEmbossXMm, setFinishEmbossXMm] = useState(55);
  const [focusedClearancePt, setFocusedClearancePt] = useState<string | null>(null);
  const [barcodeSymbology, setBarcodeSymbology] = useState<BarcodeSymbologyKind>('ean-13');
  const [barcodeWidthMm, setBarcodeWidthMm] = useState(37.29);
  const [barcodeModules, setBarcodeModules] = useState(95);
  const [barcodeQuietMm, setBarcodeQuietMm] = useState(3.6);
  const [transBackdrop, setTransBackdrop] = useState<TransparencyBackdropKind>('checkerboard');
  const [tileTotalWidthMm, setTileTotalWidthMm] = useState(2400);
  const [tilePanelWidthMm, setTilePanelWidthMm] = useState(850);
  const [tileOverlapMm, setTileOverlapMm] = useState(30);
  const [tileSeamShiftMm, setTileSeamShiftMm] = useState(0);
  const [paperSwatchA, setPaperSwatchA] = useState('warm-cream-book');
  const [paperSwatchB, setPaperSwatchB] = useState('bright-coated');
  const [jacketSheetCount, setJacketSheetCount] = useState(120);
  const [jacketCaliperMm, setJacketCaliperMm] = useState(0.11);
  const [jacketHingeMm, setJacketHingeMm] = useState(8);
  const [jacketFlapMm, setJacketFlapMm] = useState(85);
  const [jacketExportMsg, setJacketExportMsg] = useState<string | null>(null);
  const [repeatedArtSummary, setRepeatedArtSummary] = useState<string | null>(null);
  const [vdpMailCsv, setVdpMailCsv] = useState('ID,Name\nM-001,Salim Al-Harthi\nM-002,Fatma Al-Lawati');
  const [vdpSamplePagesText, setVdpSamplePagesText] = useState('M-001 Salim Al-Harthi\nM-002 Fatma Al-Lawati');
  const [brailleRegionXMm, setBrailleRegionXMm] = useState(14);
  const [brailleRegionYMm, setBrailleRegionYMm] = useState(14);
  const [brailleFoldXMm, setBrailleFoldXMm] = useState(105);
  const [altLangBaseLines, setAltLangBaseLines] = useState(2);
  const [altLangTranslatedLines, setAltLangTranslatedLines] = useState(3);
  const [altLangMaxLines, setAltLangMaxLines] = useState(2);
  const [pressPins, setPressPins] = useState<readonly PressCorrectionPin[]>([
    { pinNumber: 1, pageNumber1: 1, xRatio: 0.5, yRatio: 0.35, instruction: 'Reduce cyan by 5% on headline shadow' },
  ]);
  const [newPinPage, setNewPinPage] = useState(1);
  const [newPinInstruction, setNewPinInstruction] = useState('');
  const [pressPinMsg, setPressPinMsg] = useState<string | null>(null);
  const [signOffPaperRef, setSignOffPaperRef] = useState('150 gsm Matte Art — Lot #44');
  const [signOffDate, setSignOffDate] = useState(getLocalIsoDate());
  const [signOffApprover, setSignOffApprover] = useState('');
  const [signOffNotes, setSignOffNotes] = useState('');
  const [signOffPhoto, setSignOffPhoto] = useState<{ readonly name: string; readonly bytes: Uint8Array } | null>(null);
  const [signOffMsg, setSignOffMsg] = useState<string | null>(null);
  const [dualLogoMsg, setDualLogoMsg] = useState<string | null>(null);
  const [remediateTarget, setRemediateTarget] = useState<'PDF/A-2b' | 'PDF/X-4'>('PDF/X-4');
  const [remediateBusy, setRemediateBusy] = useState(false);
  const [remediateMsg, setRemediateMsg] = useState<string | null>(null);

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
        <details className="result-more-menu" data-drawer-id="drawer-finishing-clearance">
          <summary>{isAr ? '✨ قياس خلوص التشطيبات (الفويل والبارز والقص — القفز لأضيق نقطة)' : '✨ Measure Finishing Clearance (Foil, Emboss & Trim — Jump to Tightest Point)'}</summary>
          <div className="tool-panel" style={{ marginBlockStart: '0.5rem' }}>
            <div className="form-grid">
              <label className="field"><span>{isAr ? 'سماحية المطبعة (مم)' : 'Supplier tolerance (mm)'}</span><input type="number" min={0.5} max={15} step={0.5} className="text-input" value={finishToleranceMm} onChange={(e) => { setFinishToleranceMm(Math.max(0.5, Number(e.target.value) || 3)); }} /></label>
              <label className="field"><span>{isAr ? 'موضع الفويل X (مم)' : 'Foil shape X (mm)'}</span><input type="number" min={0} max={200} className="text-input" value={finishFoilXMm} onChange={(e) => { setFinishFoilXMm(Math.max(0, Number(e.target.value) || 0)); }} /></label>
              <label className="field"><span>{isAr ? 'موضع البارز Emboss X (مم)' : 'Emboss shape X (mm)'}</span><input type="number" min={0} max={200} className="text-input" value={finishEmbossXMm} onChange={(e) => { setFinishEmbossXMm(Math.max(0, Number(e.target.value) || 0)); }} /></label>
            </div>
            {(() => {
              const trimW = activePageGeometryMm?.widthMm ?? 210;
              const trimH = activePageGeometryMm?.heightMm ?? 297;
              const rep = measureFinishingClearances(
                [
                  { id: 'f1', label: 'Gold Foil Logo', kind: 'foil', xMm: finishFoilXMm, yMm: 18, widthMm: 40, heightMm: 22 },
                  { id: 'e1', label: 'Blind Emboss Seal', kind: 'emboss', xMm: finishEmbossXMm, yMm: 18, widthMm: 34, heightMm: 22 },
                ],
                trimW,
                trimH,
                finishToleranceMm,
              );
              const tp = rep.tightestPair;
              return (
                <div className={rep.passed ? 'alert-banner alert-banner--safe' : 'alert-banner alert-banner--warn'} role="status">
                  <span>
                    {rep.passed ? '✓' : '⚠'}{' '}
                    {tp !== null
                      ? (isAr
                          ? `أضيق فجوة: ${String(tp.gapMm)} مم بين (${tp.itemA} ↔ ${tp.itemB}) عند (${String(tp.tightestPointXMm)}، ${String(tp.tightestPointYMm)} مم)`
                          : `Smallest gap: ${String(tp.gapMm)} mm (${tp.itemA} ↔ ${tp.itemB}) at (${String(tp.tightestPointXMm)}, ${String(tp.tightestPointYMm)} mm)`)
                      : '—'}
                  </span>
                  {tp !== null && (
                    <button
                      type="button"
                      className="btn btn--sm"
                      onClick={() => {
                        setFocusedClearancePt(`X=${String(tp.tightestPointXMm)} mm, Y=${String(tp.tightestPointYMm)} mm (${tp.itemA} ↔ ${tp.itemB}: ${String(tp.gapMm)} mm)`);
                      }}
                    >
                      🎯 {isAr ? 'القفز لأضيق نقطة' : 'Jump to tightest point'}
                    </button>
                  )}
                </div>
              );
            })()}
            {focusedClearancePt !== null && <p className="field-hint" style={{ margin: 0 }}>📍 {focusedClearancePt}</p>}
          </div>
        </details>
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
                        try {
                          setPrintShopSpec(parsePrintShopSpecJson(txt));
                          setPressSpecError(null);
                        } catch {
                          setPressSpecError(isAr ? 'ملف JSON غير صالح — تأكد من بنية مواصفات المطبعة.' : 'Invalid Press Spec JSON — please check the file syntax and fields.');
                        }
                      });
                    }
                    e.target.value = '';
                  }}
                />
              </label>
              <span className="meta-chip">{printShopSpec.shopName} · Bleed ≥ {String(printShopSpec.minBleedMm)}mm · ≥ {String(printShopSpec.minImagePpi)} PPI · TAC ≤ {String(printShopSpec.maxTacPercent)}%</span>
              <button
                type="button"
                className="btn btn--sm btn--primary"
                disabled={loadActivePdfBuffer === undefined || activeDocKey === null || pressSpecBusy}
                onClick={() => {
                  if (loadActivePdfBuffer === undefined) return;
                  setPressSpecBusy(true);
                  void loadActivePdfBuffer()
                    .then(async (buf) => {
                      if (buf === null) return;
                      const { executeColorPreflight, executeFontInspector } = await import('@core/engines/designer/designerPrintEngine');
                      const { asDocumentId } = await import('@core/types');
                      const tmpId = asDocumentId('press-spec-eval');
                      const [colorOut, fontOut] = await Promise.all([
                        executeColorPreflight({ tool: 'color-preflight', documentId: tmpId, outputBaseName: 'spec' }, { [tmpId]: buf }, () => {}),
                        executeFontInspector({ tool: 'font-inspector', documentId: tmpId, outputBaseName: 'spec' }, { [tmpId]: buf }, () => {}),
                      ]);
                      const unembeddedTotal = fontOut.fonts.filter((f) => !f.embedded).length;
                      const measuredPages = colorOut.pages.map((entry) => ({
                        pageNumber1: entry.pageNumber,
                        bleedMm: designer.bleedMm,
                        minImagePpi: designer.lowResMinPpi,
                        maxTacPercent: designer.inkMaxTacPercent,
                        hasRgb: entry.rgbImages > 0 || entry.hasRgbVectors,
                        unembeddedFontCount: unembeddedTotal,
                      }));
                      setPressSpecReport(evaluatePrintShopSpec(printShopSpec, measuredPages));
                    })
                    .catch(() => { setPressSpecReport(null); })
                    .finally(() => { setPressSpecBusy(false); });
                }}
              >
                ✓ {pressSpecBusy ? (isAr ? 'جارٍ الفحص...' : 'Checking...') : (isAr ? 'فحص الملف وفق مواصفات المطبعة' : 'Evaluate Active PDF Against Spec')}
              </button>
            </div>
            {pressSpecError !== null && <div className="alert-banner alert-banner--danger" role="alert"><span>⚠ {pressSpecError}</span></div>}
            {pressSpecReport !== null && (
              <div className={pressSpecReport.accepted ? 'alert-banner alert-banner--safe' : 'alert-banner alert-banner--warn'} role="status">
                <span>
                  {pressSpecReport.accepted
                    ? (isAr ? `✓ مقبول وفق مواصفات ${pressSpecReport.shopName}` : `✓ Accepted under ${pressSpecReport.shopName} spec`)
                    : (isAr ? `⚠ ${String(pressSpecReport.violations.length)} مخالفة لمواصفات ${pressSpecReport.shopName}: ${pressSpecReport.violations.slice(0, 3).map((v) => v.messageAr).join(' | ')}` : `⚠ ${String(pressSpecReport.violations.length)} violation(s) under ${pressSpecReport.shopName}: ${pressSpecReport.violations.slice(0, 3).map((v) => v.messageEn).join(' | ')}`)}
                </span>
              </div>
            )}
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
            <div className="actions-row" style={{ marginBlockStart: 0 }}>
              <button
                type="button"
                className="btn btn--sm btn--primary"
                disabled={licFontName.trim().length === 0}
                onClick={() => {
                  const nextReg = setFontLicenseEntry(fontLicenseReg, licFontName, licStatus, licSource, getLocalIsoDate());
                  setFontLicenseReg(nextReg);
                  if (mergedPdfFonts !== null) {
                    setMergedPdfFonts(mergeFontsWithLicenseRegistry(mergedPdfFonts.map((f) => ({ name: f.name, embedded: f.embedded })), nextReg));
                  }
                  setLicFontName('');
                  setLicSource('');
                }}
              >
                💾 {isAr ? 'حفظ سجل رخصة الخط' : 'Save Font License Record'}
              </button>
              <button
                type="button"
                className="btn btn--sm"
                disabled={loadActivePdfBuffer === undefined || activeDocKey === null}
                onClick={() => {
                  if (loadActivePdfBuffer === undefined) return;
                  void loadActivePdfBuffer().then(async (buf) => {
                    if (buf === null) return;
                    const { executeFontInspector } = await import('@core/engines/designer/designerPrintEngine');
                    const { asDocumentId } = await import('@core/types');
                    const tmpId = asDocumentId('font-lic-audit');
                    const res = await executeFontInspector({ tool: 'font-inspector', documentId: tmpId, outputBaseName: 'fonts' }, { [tmpId]: buf }, () => {});
                    setMergedPdfFonts(mergeFontsWithLicenseRegistry(res.fonts.map((f) => ({ name: f.cleanName, embedded: f.embedded })), fontLicenseReg));
                  }).catch(() => { setMergedPdfFonts([]); });
                }}
              >
                🔍 {isAr ? 'مطابقة خطوط الملف النشط مع السجل' : 'Cross-Check Active PDF Fonts'}
              </button>
            </div>
            {mergedPdfFonts !== null && (
              <ul className="doc-list">
                {mergedPdfFonts.map((mf) => (
                  <li key={`mf-${mf.name}`} className="doc-item">
                    <span><strong>{mf.name}</strong> · {mf.embedded ? (isAr ? 'مضمّن' : 'Embedded') : (isAr ? 'غير مضمّن' : 'Unembedded')}</span>
                    <span className={mf.rightsStatus === 'unknown' ? 'badge-pill send-badge--over' : 'badge-pill send-badge--ok'}>{mf.rightsStatus}</span>
                  </li>
                ))}
              </ul>
            )}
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
        <details className="result-more-menu" data-drawer-id="drawer-missing-glyphs">
          <summary>{isAr ? '🔡 خريطة الحروف المفقودة (تمييز خريطة النص التالفة /ToUnicode عن الحرف غير المطبوع)' : '🔡 Map Missing Glyphs (Distinguish Bad /ToUnicode Text Map vs Missing Printed Glyph)'}</summary>
          <div className="tool-panel" style={{ marginBlockStart: '0.5rem' }}>
            <button
              type="button"
              className="btn btn--sm btn--primary"
              disabled={loadActivePdfBuffer === undefined || activeDocKey === null}
              onClick={() => {
                if (loadActivePdfBuffer === undefined) return;
                void loadActivePdfBuffer()
                  .then(async (buf) => {
                    if (buf === null) return;
                    const { inspectPdfMissingGlyphs } = await import('@core/engines/roadmap/roadmapStage5Engine');
                    setMissingGlyphReport(await inspectPdfMissingGlyphs(buf));
                  })
                  .catch(() => { setMissingGlyphReport(null); });
              }}
            >
              🔍 {isAr ? 'فحص خرائط الخطوط والحروف المفقودة' : 'Scan Fonts & Missing Glyph Map'}
            </button>
            {missingGlyphReport !== null && (
              <>
                <p className="field-hint" style={{ margin: 0 }}>
                  {isAr
                    ? `خطوط مفحوصة: ${String(missingGlyphReport.totalFontsChecked)} · خطر طباعة مفقودة: ${String(missingGlyphReport.missingPrintedGlyphCount)} · خريطة نص تالفة (/ToUnicode): ${String(missingGlyphReport.badTextMapCount)}`
                    : `Fonts scanned: ${String(missingGlyphReport.totalFontsChecked)} · Missing printed glyph risk: ${String(missingGlyphReport.missingPrintedGlyphCount)} · Bad text map (/ToUnicode): ${String(missingGlyphReport.badTextMapCount)}`}
                </p>
                {missingGlyphReport.findings.length > 0 && (
                  <ul className="doc-list">
                    {missingGlyphReport.findings.slice(0, 12).map((f, fi) => (
                      <li key={`mg-${String(fi)}`} className="doc-item">
                        <span><span className="badge-pill">p.{String(f.pageNumber1)}</span> <strong>{f.fontName}</strong> — {isAr ? f.detailAr : f.detailEn}</span>
                        <span className={f.kind === 'missing-printed-glyph' ? 'badge-pill send-badge--over' : 'badge-pill'}>{f.kind}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </>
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
        <details className="result-more-menu" data-drawer-id="drawer-dieline-audit" style={{ gridColumn: '1 / -1' }}>
          <summary>{isAr ? '✂ تدقيق مسارات القص Dieline (الإغلاق والاستمرارية والتكرار ونقاط الفتح)' : '✂ Audit Dieline Cutting Paths (Closed, Continuous, Duplicate Segments & Open Endpoints)'}</summary>
          <div className="tool-panel" style={{ marginBlockStart: '0.5rem' }}>
            <div className="actions-row" style={{ marginBlockStart: 0 }}>
              <input type="text" className="text-input" style={{ maxInlineSize: '200px' }} value={dielinePathName} onChange={(e) => { setDielinePathName(e.target.value); }} placeholder="Dieline / CutContour" />
              <button
                type="button"
                className="btn btn--sm btn--primary"
                disabled={loadActivePdfBuffer === undefined || activeDocKey === null}
                onClick={() => {
                  if (loadActivePdfBuffer === undefined) return;
                  void loadActivePdfBuffer()
                    .then(async (buf) => {
                      if (buf === null) return;
                      const { auditNamedDielineInPdf } = await import('@core/engines/roadmap/roadmapStage5Engine');
                      setDielineReport(await auditNamedDielineInPdf(buf, dielinePathName));
                    })
                    .catch(() => { setDielineReport(null); });
                }}
              >
                🔍 {isAr ? 'فحص مسار القص في الملف' : 'Audit Dieline Path'}
              </button>
            </div>
            {dielineReport !== null && (
              <div className={dielineReport.passed ? 'alert-banner alert-banner--safe' : 'alert-banner alert-banner--warn'} role="status">
                <span>
                  {dielineReport.passed ? '✓' : '⚠'}{' '}
                  {dielineReport.pathName}: {String(dielineReport.segmentCount)} segs · Closed: {dielineReport.isClosed ? 'Yes' : 'No'} · Continuous: {dielineReport.isContinuous ? 'Yes' : 'No'} · Duplicates: {String(dielineReport.duplicateSegmentCount)} · Open endpoints: {dielineReport.openEndpoints.map((ep) => `(${String(ep.xMm)}, ${String(ep.yMm)}mm)`).join(', ') || '0'}
                </span>
              </div>
            )}
          </div>
        </details>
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
        <details className="result-more-menu" data-drawer-id="drawer-braille-overlay">
          <summary>{isAr ? '⠿ فحص طبقة برايل البارزة (تقاطع القص والطي — اعتماد النص اللمسي عبر مختص)' : '⠿ Prepare a Braille Overlay (Check Trim & Fold Intersections — Specialist Approval Required)'}</summary>
          <div className="tool-panel" style={{ marginBlockStart: '0.5rem' }}>
            <div className="form-grid">
              <label className="field"><span>{isAr ? 'موضع لوح برايل X (مم)' : 'Braille zone X (mm)'}</span><input type="number" min={0} max={200} className="text-input" value={brailleRegionXMm} onChange={(e) => { setBrailleRegionXMm(Math.max(0, Number(e.target.value) || 0)); }} /></label>
              <label className="field"><span>{isAr ? 'موضع لوح برايل Y (مم)' : 'Braille zone Y (mm)'}</span><input type="number" min={0} max={280} className="text-input" value={brailleRegionYMm} onChange={(e) => { setBrailleRegionYMm(Math.max(0, Number(e.target.value) || 0)); }} /></label>
              <label className="field"><span>{isAr ? 'موضع خط الطي X (مم)' : 'Fold line X (mm)'}</span><input type="number" min={10} max={280} className="text-input" value={brailleFoldXMm} onChange={(e) => { setBrailleFoldXMm(Math.max(10, Number(e.target.value) || 105)); }} /></label>
            </div>
            {(() => {
              const rep = auditBrailleOverlayIntersections(
                [{ id: 'b1', label: 'Braille Front Panel', xMm: brailleRegionXMm, yMm: brailleRegionYMm, widthMm: 60, heightMm: 22 }],
                activePageGeometryMm?.widthMm ?? 210,
                activePageGeometryMm?.heightMm ?? 297,
                [brailleFoldXMm],
              );
              return (
                <>
                  <div className={rep.passedGeometry ? 'alert-banner alert-banner--safe' : 'alert-banner alert-banner--warn'} role="status">
                    <span>
                      {rep.passedGeometry
                        ? (isAr ? '✓ موضع طبقة برايل بعيد عن حواف القص وخطوط الطي.' : '✓ Braille placement clears trim edges and fold lines.')
                        : rep.issues.map((iss) => (isAr ? iss.detailAr : iss.detailEn)).join(' | ')}
                    </span>
                  </div>
                  <small className="field-hint" style={{ margin: 0 }}>{isAr ? rep.specialistDisclaimerAr : rep.specialistDisclaimerEn}</small>
                </>
              );
            })()}
          </div>
        </details>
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
    const syncRep = compareAlternateLanguageProofs(
      [{ anchorId: 'hero-img-1', pageNumber1: 1, captionLines: altLangBaseLines, maxAllowedLines: altLangMaxLines, captionText: 'Base caption' }],
      [{ anchorId: 'hero-img-1', pageNumber1: 1, captionLines: altLangTranslatedLines, maxAllowedLines: altLangMaxLines, captionText: 'Translated caption' }],
    );
    return (
      <div className="tool-panel">
        <p className="field-hint" style={{ margin: 0 }}>
          {isAr
            ? 'ارفع النسخة الأولى (مثلاً الإنجليزية) ثم النسخة المترجمة (العربية) للمقارنة واكتشاف اختلاف الصفحات أو المقاسات أو خروج العناوين قرب الحافة.'
            : 'Load Edition A (e.g. English) and Edition B (e.g. Arabic) to audit page drift, trim mismatches, text expansion, and edge clipping.'}
        </p>
        <details className="result-more-menu" data-drawer-id="drawer-alt-languages">
          <summary>{isAr ? '🌐 معاينة متزامنة للغات البديلة (ربط مراسي الصور + كشف قص التسميات)' : '🌐 Synchronized Alternate-Language Preview (Image Anchor Sync & Clipped Captions)'}</summary>
          <div className="tool-panel" style={{ marginBlockStart: '0.5rem' }}>
            <div className="form-grid">
              <label className="field"><span>{isAr ? 'أسطر التسمية الأصلية' : 'Base caption lines'}</span><input type="number" min={1} max={10} className="text-input" value={altLangBaseLines} onChange={(e) => { setAltLangBaseLines(Math.max(1, Number(e.target.value) || 1)); }} /></label>
              <label className="field"><span>{isAr ? 'أسطر التسمية المترجمة' : 'Translated caption lines'}</span><input type="number" min={1} max={10} className="text-input" value={altLangTranslatedLines} onChange={(e) => { setAltLangTranslatedLines(Math.max(1, Number(e.target.value) || 1)); }} /></label>
              <label className="field"><span>{isAr ? 'الحد الأقصى للأسطر قبل القص' : 'Max caption lines in frame'}</span><input type="number" min={1} max={10} className="text-input" value={altLangMaxLines} onChange={(e) => { setAltLangMaxLines(Math.max(1, Number(e.target.value) || 2)); }} /></label>
            </div>
            {syncRep.diffs.map((d) => (
              <div key={d.anchorId} className={d.clippedCaption ? 'alert-banner alert-banner--warn' : 'alert-banner alert-banner--safe'} role="status">
                <span>{d.clippedCaption ? '⚠' : '✓'} [{d.anchorId}] {isAr ? d.noteAr : d.noteEn}</span>
              </div>
            ))}
          </div>
        </details>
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
          <summary>{isAr ? '🔷 محاكي إزاحة مسار الشعار (مرجع 120×60 pt — ΔX / ΔY)' : '🔷 Vector Logo Offset Simulator (120×60 pt reference — ΔX / ΔY)'}</summary>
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
            <div className="actions-row" style={{ marginBlockStart: '0.35rem' }}>
              <button
                type="button"
                className="btn btn--sm btn--primary"
                disabled={loadActivePdfBuffer === undefined || activeDocKey === null}
                onClick={() => {
                  const inp = document.createElement('input');
                  inp.type = 'file';
                  inp.accept = 'application/pdf,.pdf';
                  inp.onchange = () => {
                    const f = inp.files?.[0];
                    if (f === undefined || loadActivePdfBuffer === undefined) return;
                    void Promise.all([loadActivePdfBuffer(), f.arrayBuffer()])
                      .then(async ([beforeBuf, afterBuf]) => {
                        if (beforeBuf === null) return;
                        const { compareDualPdfVectorLogoGeometry } = await import('@core/engines/designer/complianceRemediationEngine');
                        const res = await compareDualPdfVectorLogoGeometry(beforeBuf, afterBuf);
                        if (res.comparison === null) {
                          setDualLogoMsg(isAr ? 'لم يتم رصد مسارات متجهة قابلة للقياس في أحد الملفين.' : 'No measurable vector paths found in one of the PDFs.');
                        } else {
                          const c = res.comparison;
                          setDualLogoMsg(
                            `${c.withinTolerance ? '✓' : '⚠'} Measured Dual-PDF: ΔX=${String(c.dxPt)}pt, ΔY=${String(c.dyPt)}pt, ΔW=${String(c.dWidthPt)}pt, ΔH=${String(c.dHeightPt)}pt`,
                          );
                        }
                      })
                      .catch(() => { setDualLogoMsg(isAr ? 'تعذر قياس مسارات الملفين.' : 'Failed to measure dual-PDF vector paths.'); });
                  };
                  inp.click();
                }}
              >
                📐 {isAr ? 'قياس حقيقي لمسارات ملفي PDF (الأصلي مقابل المصدّر)' : 'Measure Real Dual-PDF Vector Paths (Compare Against Exported PDF)'}
              </button>
            </div>
            {dualLogoMsg !== null && <p className="field-hint" style={{ margin: 0 }}>{dualLogoMsg}</p>}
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
          <p style={{ margin: '0.35rem 0 0.5rem', fontSize: '1.05rem', color: 'var(--text-primary)' }} dir="rtl">{ARABIC_SAFETY_SPECIMEN}</p>
          <label className="btn btn--sm">
            <span>🔎 {isAr ? 'اختبار ملف خط بديل (.ttf / .otf) ضد العينة العربية' : 'Test Candidate Font (.ttf / .otf) Against Arabic Specimen'}</span>
            <input
              type="file"
              accept=".ttf,.otf"
              style={{ display: 'none' }}
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f !== undefined) {
                  void f.arrayBuffer().then(async (buf) => {
                    const { auditCandidateFontBufferForArabicSafety } = await import('@core/engines/designer/designerStage4Engine');
                    setArabicGlyphReport(await auditCandidateFontBufferForArabicSafety(buf));
                  }).catch(() => { setArabicGlyphReport(null); });
                }
                e.target.value = '';
              }}
            />
          </label>
          {arabicGlyphReport !== null && (
            <p className={arabicGlyphReport.safeForSubstitution ? 'field-hint text-safe' : 'field-hint text-warn'} style={{ margin: '0.4rem 0 0' }}>
              {arabicGlyphReport.safeForSubstitution
                ? (isAr ? '✓ الخط يغطي اللام ألف والتشكيل والأرقام واللاتيني بالكامل.' : '✓ Font covers Lam-Alef, tashkeel, Arabic digits, and Latin cleanly.')
                : (isAr ? `⚠ حروف مفقودة (${String(arabicGlyphReport.missingChars.length)}): ${arabicGlyphReport.missingChars.slice(0, 12).join(' ')}` : `⚠ Missing glyphs (${String(arabicGlyphReport.missingChars.length)}): ${arabicGlyphReport.missingChars.slice(0, 12).join(' ')}`)}
            </p>
          )}
        </div>
        <Phase5DesignerDrawers
          scope="typography"
          {...(activeDocKey !== undefined ? { activeDocKey } : {})}
          {...(loadActivePdfBuffer !== undefined ? { loadActivePdfBuffer } : {})}
        />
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
        <SecondaryToolsGroup count={2}>
        <details className="result-more-menu" data-drawer-id="drawer-repeated-artwork">
          <summary>{isAr ? '🖼 تدقيق الأعمال المكررة بمقاسات ودورات مختلفة + ورقة معاينة Contact Sheet' : '🖼 Audit Repeated Artwork (Scale & Rotation Variance) + Contact Sheet PDF'}</summary>
          <div className="tool-panel" style={{ marginBlockStart: '0.5rem' }}>
            <button
              type="button"
              className="btn btn--sm btn--primary"
              disabled={loadActivePdfBuffer === undefined || activeDocKey === null}
              onClick={() => {
                if (loadActivePdfBuffer === undefined) return;
                void loadActivePdfBuffer()
                  .then(async (buf) => {
                    if (buf === null) return;
                    const { auditRepeatedArtworkAndContactSheet } = await import('@core/engines/roadmap/roadmapStage5Engine');
                    const { triggerArtifactDownload } = await import('@ui/utils/safeDownload');
                    const res = await auditRepeatedArtworkAndContactSheet(buf, 'repeated-artwork-contact-sheet.pdf');
                    triggerArtifactDownload(res.contactSheetArtifact);
                    setRepeatedArtSummary(
                      isAr
                        ? `✓ تم رصد ${String(res.groups.length)} أصل مكرر وتنزيل ورقة المعاينة (Contact Sheet PDF).`
                        : `✓ Found ${String(res.groups.length)} repeated asset group(s) and exported Contact Sheet PDF.`,
                    );
                  })
                  .catch(() => { setRepeatedArtSummary(isAr ? 'تعذر فحص الأعمال المكررة.' : 'Failed to audit repeated artwork.'); });
              }}
            >
              ⬇ {isAr ? 'فحص وتصدير ورقة المعاينة (PDF)' : 'Audit & Export Contact Sheet (PDF)'}
            </button>
            {repeatedArtSummary !== null && <p className="field-hint text-safe" style={{ margin: 0 }}>{repeatedArtSummary}</p>}
          </div>
        </details>
        <details className="result-more-menu" data-drawer-id="drawer-physical-signoff">
          <summary>{isAr ? '📸 توثيق الاعتماد الورقي الفعلي (مجلد عمل محلي منفصل عن ملف العميل)' : '📸 Record Physical Print Sign-Off (Separate Local Job Folder ZIP)'}</summary>
          <div className="tool-panel" style={{ marginBlockStart: '0.5rem' }}>
            <div className="form-grid">
              <label className="field"><span>{isAr ? 'مرجع الورق' : 'Paper reference'}</span><input type="text" className="text-input" value={signOffPaperRef} onChange={(e) => { setSignOffPaperRef(e.target.value); }} /></label>
              <label className="field"><span>{isAr ? 'تاريخ البروفة' : 'Proof date'}</span><input type="date" dir="ltr" className="text-input" value={signOffDate} onChange={(e) => { setSignOffDate(e.target.value); }} /></label>
              <label className="field"><span>{isAr ? 'المعتمد' : 'Approved by'}</span><input type="text" className="text-input" value={signOffApprover} onChange={(e) => { setSignOffApprover(e.target.value); }} placeholder="Press Lead / Client" /></label>
            </div>
            <label className="field"><span>{isAr ? 'ملاحظات المطبعة' : 'Press notes'}</span><input type="text" className="text-input" value={signOffNotes} onChange={(e) => { setSignOffNotes(e.target.value); }} /></label>
            <div className="actions-row" style={{ marginBlockStart: 0 }}>
              <label className="btn btn--sm">
                <span>📷 {signOffPhoto !== null ? signOffPhoto.name : (isAr ? 'إرفاق صورة العيّنة المطبوعة' : 'Attach Printed Sample Photo')}</span>
                <input
                  type="file"
                  accept="image/*"
                  style={{ display: 'none' }}
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f !== undefined) {
                      void f.arrayBuffer().then((b) => { setSignOffPhoto({ name: f.name, bytes: new Uint8Array(b) }); });
                    }
                    e.target.value = '';
                  }}
                />
              </label>
              <button
                type="button"
                className="btn btn--sm btn--primary"
                onClick={() => {
                  void (async () => {
                    try {
                      const { exportPhysicalSignOffFolderZip } = await import('@core/engines/roadmap/roadmapStage5Engine');
                      const { triggerArtifactDownload } = await import('@ui/utils/safeDownload');
                      const rec = buildPhysicalSignOffRecord({
                        jobCode: designer.handoffJobName || 'JOB-2026',
                        paperReference: signOffPaperRef,
                        proofDateIso: signOffDate,
                        approvedBy: signOffApprover,
                        pressNotes: signOffNotes,
                        samplePhotoFileName: signOffPhoto?.name ?? 'no-photo-attached.txt',
                      });
                      const zipArt = exportPhysicalSignOffFolderZip(rec, signOffPhoto?.bytes ?? null);
                      triggerArtifactDownload(zipArt);
                      setSignOffMsg(isAr ? '✓ تم تصدير مجلد التوثيق الورقي المحلي منفصلاً عن ملف العميل.' : '✓ Exported local Physical Sign-Off job folder ZIP (separate from client PDF).');
                    } catch {
                      setSignOffMsg(isAr ? 'تعذر تصدير مجلد التوثيق.' : 'Failed to export sign-off folder.');
                    }
                  })();
                }}
              >
                ⬇ {isAr ? 'تصدير مجلد التوثيق المحلي (ZIP)' : 'Export Local Sign-Off Folder (ZIP)'}
              </button>
            </div>
            {signOffMsg !== null && <p className="field-hint text-safe" style={{ margin: 0 }}>{signOffMsg}</p>}
          </div>
        </details>
        </SecondaryToolsGroup>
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
        <details className="result-more-menu" data-drawer-id="drawer-paper-tint">
          <summary>{isAr ? '📄 محاكاة لون الورق (مقارنة ورق دافئ مقابل ناصع — تقريب شاشة)' : '📄 Simulate Paper Tint (Compare Warm vs Bright Stock Swatches — Approximation)'}</summary>
          <div className="tool-panel" style={{ marginBlockStart: '0.5rem' }}>
            <div className="form-grid">
              <label className="field">
                <span>{isAr ? 'الورق الأول' : 'Stock A'}</span>
                <select className="select-input" value={paperSwatchA} onChange={(e) => { setPaperSwatchA(e.target.value); }}>
                  {MEASURED_PAPER_SWATCHES.map((sw) => <option key={sw.id} value={sw.id}>{isAr ? sw.nameAr : sw.nameEn}</option>)}
                </select>
              </label>
              <label className="field">
                <span>{isAr ? 'الورق الثاني' : 'Stock B'}</span>
                <select className="select-input" value={paperSwatchB} onChange={(e) => { setPaperSwatchB(e.target.value); }}>
                  {MEASURED_PAPER_SWATCHES.map((sw) => <option key={sw.id} value={sw.id}>{isAr ? sw.nameAr : sw.nameEn}</option>)}
                </select>
              </label>
            </div>
            {(() => {
              const swA = MEASURED_PAPER_SWATCHES.find((s) => s.id === paperSwatchA) ?? MEASURED_PAPER_SWATCHES[0];
              const swB = MEASURED_PAPER_SWATCHES.find((s) => s.id === paperSwatchB) ?? MEASURED_PAPER_SWATCHES[1];
              if (swA === undefined || swB === undefined) return null;
              return (
                <div className="form-grid">
                  {[swA, swB].map((sw, idx) => (
                    <div key={`${sw.id}-${String(idx)}`} style={{ background: sw.baseHex, color: '#191b39', padding: '0.65rem', borderRadius: '8px', border: '1px solid #cbd5e1' }}>
                      <strong>{isAr ? sw.nameAr : sw.nameEn}</strong>
                      <div style={{ display: 'flex', gap: '0.4rem', marginTop: '0.4rem' }}>
                        <span style={{ background: blendHexOverPaperSwatch('#6835df', sw.baseHex), color: '#fff', padding: '0.2rem 0.5rem', borderRadius: '4px', fontSize: '0.78rem' }}>Brand Violet</span>
                        <span style={{ background: blendHexOverPaperSwatch('#ff641c', sw.baseHex), color: '#fff', padding: '0.2rem 0.5rem', borderRadius: '4px', fontSize: '0.78rem' }}>Accent Orange</span>
                      </div>
                    </div>
                  ))}
                </div>
              );
            })()}
            <small className="field-hint" style={{ margin: 0 }}>{isAr ? PAPER_TINT_APPROXIMATION_AR : PAPER_TINT_APPROXIMATION_EN}</small>
          </div>
        </details>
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
        <details className="result-more-menu" data-drawer-id="drawer-barcode-geometry" style={{ gridColumn: '1 / -1' }}>
          <summary>{isAr ? '║▌ فحص هندسة الباركود عند المقاس النهائي (X-Dimension + المنطقة الهادئة)' : '║▌ Check Barcode Geometry at Final Scale (Module X-Dim & Quiet Zones)'}</summary>
          <div className="tool-panel" style={{ marginBlockStart: '0.5rem' }}>
            <div className="form-grid">
              <label className="field">
                <span>{isAr ? 'نوع الرمز' : 'Symbology'}</span>
                <select className="select-input" value={barcodeSymbology} onChange={(e) => { setBarcodeSymbology(e.target.value as BarcodeSymbologyKind); }}>
                  <option value="ean-13">EAN-13 (95 modules)</option>
                  <option value="code-128">Code-128</option>
                  <option value="qr-code">QR Code (21–41 modules)</option>
                </select>
              </label>
              <label className="field"><span>{isAr ? 'العرض المطبوع النهائي (مم)' : 'Final printed width (mm)'}</span><input type="number" min={8} step={0.5} className="text-input" value={barcodeWidthMm} onChange={(e) => { setBarcodeWidthMm(Math.max(8, Number(e.target.value) || 30)); }} /></label>
              <label className="field"><span>{isAr ? 'عدد الوحدات Modules' : 'Module count'}</span><input type="number" min={11} max={177} className="text-input" value={barcodeModules} onChange={(e) => { setBarcodeModules(Math.max(11, Number(e.target.value) || 95)); }} /></label>
              <label className="field"><span>{isAr ? 'المنطقة الهادئة Quiet Zone (مم)' : 'Quiet zone each side (mm)'}</span><input type="number" min={0} step={0.2} className="text-input" value={barcodeQuietMm} onChange={(e) => { setBarcodeQuietMm(Math.max(0, Number(e.target.value) || 0)); }} /></label>
            </div>
            {(() => {
              const barAudit = auditBarcodeGeometryAtScale({
                symbology: barcodeSymbology,
                finalPrintedWidthMm: barcodeWidthMm,
                moduleCount: barcodeModules,
                leftQuietZoneMm: barcodeQuietMm,
                rightQuietZoneMm: barcodeQuietMm,
              });
              return (
                <>
                  <div className={barAudit.geometryPassed ? 'alert-banner alert-banner--safe' : 'alert-banner alert-banner--warn'} role="status">
                    <span>
                      {barAudit.geometryPassed ? '✓' : '⚠'} X-dim: {String(barAudit.xDimensionMm)} mm (min {String(barAudit.minRequiredXDimMm)} mm) · Quiet: {String(barAudit.leftQuietModules)}X (min {String(barAudit.minRequiredQuietModules)}X)
                      {barAudit.issues.length > 0 ? ` — ${barAudit.issues.join(' ')}` : ''}
                    </span>
                  </div>
                  <small className="field-hint" style={{ margin: 0 }}>{isAr ? barAudit.physicalVerificationNoteAr : barAudit.physicalVerificationNoteEn}</small>
                </>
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
        <details className="result-more-menu" data-drawer-id="drawer-white-overprint">
          <summary>{isAr ? '⬜ فحص العناصر البيضاء بالطباعة الفوقية وسياق الألواح (طلب بروفة مطبعة)' : '⬜ Inspect White Overprint Objects & Plate Context (Printer Proof Advisory)'}</summary>
          <div className="tool-panel" style={{ marginBlockStart: '0.5rem' }}>
            <button
              type="button"
              className="btn btn--sm btn--primary"
              disabled={loadActivePdfBuffer === undefined || activeDocKey === null}
              onClick={() => {
                if (loadActivePdfBuffer === undefined) return;
                void loadActivePdfBuffer()
                  .then(async (buf) => {
                    if (buf === null) return;
                    const { inspectPdfWhiteOverprint } = await import('@core/engines/roadmap/roadmapStage5Engine');
                    setWhiteOverprintReport(await inspectPdfWhiteOverprint(buf));
                  })
                  .catch(() => { setWhiteOverprintReport(null); });
              }}
            >
              🔍 {isAr ? 'فحص الطباعة الفوقية البيضاء الآن' : 'Inspect White Overprint Now'}
            </button>
            {whiteOverprintReport !== null && (
              <div className={whiteOverprintReport.printerProofRecommended ? 'alert-banner alert-banner--warn' : 'alert-banner alert-banner--safe'} role="status">
                <span>
                  {whiteOverprintReport.printerProofRecommended ? '⚠' : '✓'} {isAr ? whiteOverprintReport.advisoryAr : whiteOverprintReport.advisoryEn} ({String(whiteOverprintReport.findings.length)} hit(s))
                </span>
              </div>
            )}
          </div>
        </details>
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
        <div className="storage-explain-box" style={{ display: 'flex', flexDirection: 'column', gap: '0.45rem' }}>
          <strong>🛠 {isAr ? 'معالجة وتصدير نسخة مطابقة (PDF/A-2b أو PDF/X-4 Remediation)' : 'One-Click PDF/A-2b & PDF/X-4 Compliance Remediation'}</strong>
          <div className="actions-row" style={{ marginBlockStart: 0 }}>
            <SegmentedControl
              label={isAr ? 'معيار التصحيح' : 'Remediation target'}
              value={remediateTarget}
              onChange={(v) => { setRemediateTarget(v); }}
              options={[
                { value: 'PDF/X-4' as const, label: 'PDF/X-4 (Print)' },
                { value: 'PDF/A-2b' as const, label: 'PDF/A-2b (Archive)' },
              ]}
            />
            <button
              type="button"
              className="btn btn--sm btn--primary"
              disabled={loadActivePdfBuffer === undefined || activeDocKey === null || remediateBusy}
              onClick={() => {
                if (loadActivePdfBuffer === undefined) return;
                setRemediateBusy(true);
                setRemediateMsg(null);
                void loadActivePdfBuffer()
                  .then(async (buf) => {
                    if (buf === null) return;
                    const { remediatePdfCompliance } = await import('@core/engines/designer/complianceRemediationEngine');
                    const { triggerArtifactDownload } = await import('@ui/utils/safeDownload');
                    const res = await remediatePdfCompliance(buf, remediateTarget, 'remediated-doc.pdf');
                    triggerArtifactDownload(res.artifact);
                    setRemediateMsg(`✓ ${res.target}: ${res.actionsApplied.join(' · ')}`);
                  })
                  .catch(() => { setRemediateMsg(isAr ? 'تعذر تشغيل تصحيح المعيار.' : 'Compliance remediation failed.'); })
                  .finally(() => { setRemediateBusy(false); });
              }}
            >
              ⬇ {remediateBusy ? (isAr ? 'جارٍ المعالجة...' : 'Remediating...') : (isAr ? `تصدير نسخة ${remediateTarget}` : `Export ${remediateTarget} Copy`)}
            </button>
          </div>
          {remediateMsg !== null && <small className="text-safe">{remediateMsg}</small>}
        </div>
      </div>
    );
  }

  if (activeTool === 'transparency-report') {
    const activeBd = TRANSPARENCY_BACKDROPS.find((b) => b.kind === transBackdrop) ?? TRANSPARENCY_BACKDROPS[2];
    return (
      <div className="tool-panel">
        <p className="field-hint" style={{ margin: 0 }}>
          {isAr
            ? 'يسرد الصفحات التي تستخدم مجموعات شفافية أو أقنعة ناعمة (SMask) أو أوضاع دمج مثل Multiply وScreen قد تتشوه في المطابع القديمة.'
            : 'Lists every page using live transparency groups, soft masks, reduced opacity, or non-Normal blend modes.'}
        </p>
        <details className="result-more-menu" data-drawer-id="drawer-transparency-edges" open>
          <summary>{isAr ? '🏁 مقارنة حواف الشفافية فوق خلفية سوداء وبيضاء وشطرنجية لكشف الهالات' : '🏁 Compare Transparency Edges Over Black, White & Checkerboard Backdrops'}</summary>
          <div className="tool-panel" style={{ marginBlockStart: '0.5rem' }}>
            <SegmentedControl
              label={isAr ? 'خلفية فحص الحواف' : 'Edge inspection backdrop'}
              value={transBackdrop}
              onChange={(v) => { setTransBackdrop(v); }}
              options={TRANSPARENCY_BACKDROPS.map((b) => ({ value: b.kind, label: isAr ? b.labelAr : b.labelEn }))}
            />
            {activeBd !== undefined && (
              <div style={{ background: activeBd.cssBackground, padding: '1rem', borderRadius: '8px', border: '1px solid var(--border-subtle)', display: 'flex', alignItems: 'center', justifyContent: 'center', minBlockSize: '84px' }}>
                <span style={{ padding: '0.45rem 0.9rem', borderRadius: '999px', background: 'rgba(104, 53, 223, 0.72)', color: '#fff', fontWeight: 700, boxShadow: '0 0 0 2px rgba(255,255,255,0.35)' }}>
                  {isAr ? 'عينة حافة شفافة (Alpha / SMask)' : 'Clipped Alpha Edge Sample'}
                </span>
              </div>
            )}
            {activeBd !== undefined && (
              <small className="field-hint" style={{ margin: 0 }}>{isAr ? activeBd.exposesHaloTypeAr : activeBd.exposesHaloTypeEn}</small>
            )}
          </div>
        </details>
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
        <details className="result-more-menu" data-drawer-id="drawer-tile-seams" style={{ gridColumn: '1 / -1' }}>
          <summary>{isAr ? '🧱 فحص فواصل ألواح العرض العريض (إزاحة الفاصل بعيداً عن الوجوه والنصوص والباركود)' : '🧱 Check Wide-Display Tile Seams (Shift Joins Away from Faces, Text & Codes)'}</summary>
          <div className="tool-panel" style={{ marginBlockStart: '0.5rem' }}>
            <div className="form-grid">
              <label className="field"><span>{isAr ? 'العرض الكلي (مم)' : 'Total width (mm)'}</span><input type="number" min={300} step={50} className="text-input" value={tileTotalWidthMm} onChange={(e) => { setTileTotalWidthMm(Math.max(300, Number(e.target.value) || 2400)); }} /></label>
              <label className="field"><span>{isAr ? 'عرض اللوح (مم)' : 'Panel width (mm)'}</span><input type="number" min={100} step={25} className="text-input" value={tilePanelWidthMm} onChange={(e) => { setTilePanelWidthMm(Math.max(100, Number(e.target.value) || 850)); }} /></label>
              <label className="field"><span>{isAr ? 'التداخل Overlap (مم)' : 'Overlap (mm)'}</span><input type="number" min={0} max={100} step={5} className="text-input" value={tileOverlapMm} onChange={(e) => { setTileOverlapMm(Math.max(0, Number(e.target.value) || 30)); }} /></label>
              <label className="field"><span>{isAr ? `إزاحة الفاصل (${String(tileSeamShiftMm)} مم)` : `Shift seam (${String(tileSeamShiftMm)} mm)`}</span><input type="range" min={-200} max={200} step={10} value={tileSeamShiftMm} onChange={(e) => { setTileSeamShiftMm(Number(e.target.value)); }} /></label>
            </div>
            {(() => {
              const plan = planWideDisplayTileSeams(tileTotalWidthMm, tilePanelWidthMm, tileOverlapMm, tileSeamShiftMm, [
                { id: 'face-1', label: 'Speaker Portrait', kind: 'face', xStartMm: 790, xEndMm: 910 },
                { id: 'qr-1', label: 'Sponsor QR', kind: 'barcode', xStartMm: 1620, xEndMm: 1700 },
              ]);
              return (
                <div className={plan.cleanSeams ? 'alert-banner alert-banner--safe' : 'alert-banner alert-banner--warn'} role="status">
                  <span>
                    {plan.cleanSeams ? '✓' : '⚠'} {String(plan.panels.length)} panels · Seams: {plan.seamPositionsMm.map((x) => `${String(x)}mm`).join(', ') || 'none'}
                    {plan.conflicts.length > 0 ? ` — Crosses: ${plan.conflicts.map((c) => `${c.boxLabel}@${String(c.seamXMm)}mm`).join(', ')}` : ''}
                  </span>
                </div>
              );
            })()}
          </div>
        </details>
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
        <details className="result-more-menu" data-drawer-id="drawer-press-corrections">
          <summary>{isAr ? `📌 جمع تصحيحات المطبعة بدبابيس مرقّمة + تصدير قصاصات الأدلة للمطبعة (${String(pressPins.length)})` : `📌 Collect Press Corrections (Numbered Pins + Cropped Evidence PDF — ${String(pressPins.length)})`}</summary>
          <div className="tool-panel" style={{ marginBlockStart: '0.5rem' }}>
            <div className="form-grid">
              <label className="field"><span>{isAr ? 'الصفحة' : 'Page #'}</span><input type="number" min={1} className="text-input" value={newPinPage} onChange={(e) => { setNewPinPage(Math.max(1, Number(e.target.value) || 1)); }} /></label>
              <label className="field"><span>{isAr ? 'تعليمة التصحيح للمطبعة' : 'Correction instruction for printer'}</span><input type="text" className="text-input" value={newPinInstruction} onChange={(e) => { setNewPinInstruction(e.target.value); }} placeholder="Shift gold foil 1 mm right" /></label>
            </div>
            <div className="actions-row" style={{ marginBlockStart: 0 }}>
              <button
                type="button"
                className="btn btn--sm"
                disabled={newPinInstruction.trim().length === 0}
                onClick={() => {
                  setPressPins([...pressPins, { pinNumber: pressPins.length + 1, pageNumber1: newPinPage, xRatio: 0.5, yRatio: 0.4, instruction: newPinInstruction.trim() }]);
                  setNewPinInstruction('');
                }}
              >
                + {isAr ? 'إضافة دبوس مرقّم' : 'Add Numbered Pin'}
              </button>
              <button
                type="button"
                className="btn btn--sm btn--primary"
                disabled={loadActivePdfBuffer === undefined || activeDocKey === null || pressPins.length === 0}
                onClick={() => {
                  if (loadActivePdfBuffer === undefined) return;
                  void loadActivePdfBuffer()
                    .then(async (buf) => {
                      if (buf === null) return;
                      const { exportPressCorrectionsPackPdf } = await import('@core/engines/roadmap/roadmapStage5Engine');
                      const { triggerArtifactDownload } = await import('@ui/utils/safeDownload');
                      const art = await exportPressCorrectionsPackPdf(buf, pressPins, 'press-corrections-pins.pdf');
                      triggerArtifactDownload(art);
                      setPressPinMsg(isAr ? `✓ تم تصدير كشف تصحيحات المطبعة (${String(pressPins.length)} دبابيس مع قصاصات الأدلة).` : `✓ Exported Press Corrections PDF (${String(pressPins.length)} pin(s) with cropped evidence).`);
                    })
                    .catch(() => { setPressPinMsg(isAr ? 'تعذر تصدير كشف التصحيحات.' : 'Failed to export press corrections PDF.'); });
                }}
              >
                ⬇ {isAr ? 'تصدير كشف التصحيحات بالأدلة (PDF)' : 'Export Cropped Press Corrections (PDF)'}
              </button>
            </div>
            {pressPinMsg !== null && <p className="field-hint text-safe" style={{ margin: 0 }}>{pressPinMsg}</p>}
          </div>
        </details>
        <Phase5DesignerDrawers
          scope="proof-social-spine"
          {...(activeDocKey !== undefined ? { activeDocKey } : {})}
          {...(loadActivePdfBuffer !== undefined ? { loadActivePdfBuffer } : {})}
        />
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
          <summary>{isAr ? '📚 تعويض هامش تجليد الكتب + حاسبة الكعب حسب وزن الورق (GSM)' : '📚 Spine-Width Inner Gutter Compensation + GSM Spine Calculator'}</summary>
          <div className="tool-panel" style={{ marginBlockStart: '0.5rem' }}>
            <div className="storage-explain-box" role="region" aria-label={isAr ? 'حاسبة عرض كعب الكتاب' : 'Book spine width calculator'}>
              <div className="form-grid">
                <label className="field">
                  <span>{isAr ? 'عدد صفحات الكتاب' : 'Total book pages'}</span>
                  <input type="number" min={4} max={2000} step={2} className="text-input" value={spineCalcPages} onChange={(e) => { setSpineCalcPages(Math.max(4, Number(e.target.value) || 100)); }} />
                </label>
                <label className="field">
                  <span>{isAr ? 'نوع ووزن الورق (GSM)' : 'Paper stock (GSM)'}</span>
                  <select className="select-input" value={spineCalcStock} onChange={(e) => { setSpineCalcStock(e.target.value as BookPaperStockId); }}>
                    {BOOK_PAPER_STOCKS.map((st) => (
                      <option key={st.id} value={st.id}>{isAr ? st.labelAr : st.labelEn}</option>
                    ))}
                  </select>
                </label>
              </div>
              {(() => {
                const spineEst = calculateBookSpineWidthMm(spineCalcPages, spineCalcStock);
                return (
                  <div className="actions-row" style={{ marginBlockStart: '0.4rem' }}>
                    <span className="meta-chip">
                      {isAr
                        ? `سماكة الكعب المقدّرة: ${String(spineEst.totalSpineMm)} مم (${String(spineEst.leafCount)} ورقة · المتن ${String(spineEst.textBlockMm)} مم + الغلاف ${String(spineEst.coverBoardAllowanceMm)} مم)`
                        : `Estimated spine: ${String(spineEst.totalSpineMm)} mm (${String(spineEst.leafCount)} leaves · text block ${String(spineEst.textBlockMm)} mm + cover ${String(spineEst.coverBoardAllowanceMm)} mm)`}
                    </span>
                    <button
                      type="button"
                      className="btn btn--sm"
                      onClick={() => { setSpineThicknessMm(Math.max(2, Math.round(spineEst.totalSpineMm))); }}
                    >
                      ✓ {isAr ? 'تطبيق سماكة الكعب' : 'Apply spine width'}
                    </button>
                  </div>
                );
              })()}
            </div>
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
        <details className="result-more-menu" data-drawer-id="drawer-jacket-spread">
          <summary>{isAr ? '📕 تخطيط غلاف الكتاب الكامل Jacket Spread (غلاف + طيّات + مفاصل + كعب + تصدير قالب بأبعاد)' : '📕 Plan a Book Jacket Spread (Flaps, Hinges & Spine + Dimensioned Overlay PDF)'}</summary>
          <div className="tool-panel" style={{ marginBlockStart: '0.5rem' }}>
            <div className="form-grid">
              <label className="field"><span>{isAr ? 'عدد الأوراق (نصف الصفحات)' : 'Sheet/leaf count'}</span><input type="number" min={4} max={1000} className="text-input" value={jacketSheetCount} onChange={(e) => { setJacketSheetCount(Math.max(4, Number(e.target.value) || 120)); }} /></label>
              <label className="field"><span>{isAr ? 'سماكة الورقة من المطبعة (مم)' : 'Printer caliper (mm/leaf)'}</span><input type="number" min={0.05} max={0.4} step={0.005} className="text-input" value={jacketCaliperMm} onChange={(e) => { setJacketCaliperMm(Math.max(0.05, Number(e.target.value) || 0.11)); }} /></label>
              <label className="field"><span>{isAr ? 'عرض المفصل Hinge (مم)' : 'Hinge width (mm)'}</span><input type="number" min={4} max={20} className="text-input" value={jacketHingeMm} onChange={(e) => { setJacketHingeMm(Math.max(4, Number(e.target.value) || 8)); }} /></label>
              <label className="field"><span>{isAr ? 'عرض الطيّة الداخلية Flap (مم)' : 'Flap width (mm)'}</span><input type="number" min={0} max={140} className="text-input" value={jacketFlapMm} onChange={(e) => { setJacketFlapMm(Math.max(0, Number(e.target.value) || 85)); }} /></label>
            </div>
            {(() => {
              const plan = calculateBookJacketSpread({
                trimWidthMm: activePageGeometryMm?.widthMm ?? 155,
                trimHeightMm: activePageGeometryMm?.heightMm ?? 235,
                sheetCount: jacketSheetCount,
                caliperMmPerSheet: jacketCaliperMm,
                boardThicknessMm: 2,
                hingeWidthMm: jacketHingeMm,
                flapWidthMm: jacketFlapMm,
                bleedMm: 5,
              });
              return (
                <div className="actions-row" style={{ marginBlockStart: 0 }}>
                  <span className="meta-chip">
                    {isAr
                      ? `المقاس الكلي: ${String(plan.totalTrimWidthMm)}×${String(plan.totalTrimHeightMm)} مم (الكعب ${String(plan.spineWidthMm)} مم)`
                      : `Jacket trim: ${String(plan.totalTrimWidthMm)}×${String(plan.totalTrimHeightMm)} mm (Spine ${String(plan.spineWidthMm)} mm)`}
                  </span>
                  <button
                    type="button"
                    className="btn btn--sm btn--primary"
                    onClick={() => {
                      void (async () => {
                        try {
                          const { exportDimensionedJacketOverlayPdf } = await import('@core/engines/roadmap/roadmapStage5Engine');
                          const { triggerArtifactDownload } = await import('@ui/utils/safeDownload');
                          const art = await exportDimensionedJacketOverlayPdf(plan, 'book-jacket-overlay.pdf');
                          triggerArtifactDownload(art);
                          setJacketExportMsg(isAr ? '✓ تم تصدير مخطط غلاف الكتاب بالأبعاد للاعتماد (PDF).' : '✓ Exported dimensioned Book Jacket Overlay PDF.');
                        } catch {
                          setJacketExportMsg(isAr ? 'تعذر تصدير مخطط الغلاف.' : 'Failed to export jacket overlay.');
                        }
                      })();
                    }}
                  >
                    ⬇ {isAr ? 'تصدير مخطط الغلاف بالأبعاد (PDF)' : 'Export Dimensioned Overlay (PDF)'}
                  </button>
                </div>
              );
            })()}
            {jacketExportMsg !== null && <p className="field-hint text-safe" style={{ margin: 0 }}>{jacketExportMsg}</p>}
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
        <details className="result-more-menu" data-drawer-id="drawer-vdp-reconcile">
          <summary>{isAr ? '📬 مطابقة البيانات المتغيرة VDP (كشف الأرقام المفقودة والأسماء الزائدة والمكررة قبل الإرسال)' : '📬 Reconcile Variable Data (Flag Missing IDs, Overset Names & Duplicates Before Dispatch)'}</summary>
          <div className="tool-panel" style={{ marginBlockStart: '0.5rem' }}>
            <EditableCsvTable
              label={isAr ? 'قائمة المراسلة (ID, Name)' : 'Mailing List (ID, Name)'}
              csvValue={vdpMailCsv}
              onChangeCsv={setVdpMailCsv}
              columns={['ID', 'Name']}
              exampleCsv={'ID,Name\nM-001,Salim Al-Harthi\nM-002,Fatma Al-Lawati'}
            />
            <label className="field"><span>{isAr ? 'نص كل صفحة مولّدة (سطر لكل صفحة)' : 'Generated page texts (one line per page)'}</span><textarea className="text-input" dir="ltr" rows={3} value={vdpSamplePagesText} onChange={(e) => { setVdpSamplePagesText(e.target.value); }} /></label>
            {(() => {
              const vdpRep = reconcileVariableDataMailingList(vdpMailCsv, vdpSamplePagesText.split('\n'));
              return (
                <div className={vdpRep.readyToDispatch ? 'alert-banner alert-banner--safe' : 'alert-banner alert-banner--warn'} role="status">
                  <span>
                    {vdpRep.readyToDispatch
                      ? (isAr ? `✓ جاهز للإرسال (${String(vdpRep.matchedCount)}/${String(vdpRep.expectedRows)} مطابق)` : `✓ Ready to dispatch (${String(vdpRep.matchedCount)}/${String(vdpRep.expectedRows)} matched)`)
                      : (isAr
                          ? `⚠ مفقود: ${vdpRep.missingIds.join('، ') || '0'} · مكرر: ${vdpRep.duplicateIds.join('، ') || '0'} · أسماء طويلة: ${String(vdpRep.oversetNames.length)}`
                          : `⚠ Missing: ${vdpRep.missingIds.join(', ') || '0'} · Duplicates: ${vdpRep.duplicateIds.join(', ') || '0'} · Overset names: ${String(vdpRep.oversetNames.length)}`)}
                  </span>
                </div>
              );
            })()}
          </div>
        </details>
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
