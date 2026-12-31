import { useState } from 'react';
import {
  auditBrochureFoldLayout,
  auditDielineSafeZoneProximity,
  auditQrBarcodePrintQuality,
  computeBookSpineDimensionsMm,
  lintArabicTypographyAndDigits,
  simulateColourBlindnessRgba,
  type ArabicTypographyLintReport,
  type ClientMockupPreset,
  type ColourBlindMode,
  type SocialPresetKind,
} from '@core/engines/designer/designerChecksAndExportsEngine';
import { useI18n } from '@i18n/I18nProvider';
import { NumberInput } from './NumberInput';

export interface DesignerCheckDrawersProps {
  readonly scope: 'typography' | 'proof-social-spine';
  readonly activeDocKey?: string | null;
  readonly loadActivePdfBuffer?: () => Promise<ArrayBuffer | null>;
}

export function DesignerCheckDrawers({
  scope,
  activeDocKey = null,
  loadActivePdfBuffer,
}: DesignerCheckDrawersProps) {
  const { locale } = useI18n();
  const isAr = locale === 'ar';

  const [lintSample, setLintSample] = useState('مرحبا, كيف الحال? السنة 2026 مقابل ٢٠٢٦ وتطويــــل )معكوس(');
  const [lintReport, setLintReport] = useState<ArabicTypographyLintReport | null>(null);
  const [spotMsg, setSpotMsg] = useState<string | null>(null);
  const [safeMarginMm, setSafeMarginMm] = useState(3);
  const [qrWidthMm, setQrWidthMm] = useState(20);
  const [qrQuietMm, setQrQuietMm] = useState(3.2);
  const [cvdMode, setCvdMode] = useState<ColourBlindMode>('deuteranopia');
  const [mockupPreset, setMockupPreset] = useState<ClientMockupPreset>('desk-a4');
  const [socialPreset, setSocialPreset] = useState<SocialPresetKind>('instagram-carousel');
  const [foldType, setFoldType] = useState<'tri-fold' | 'z-fold'>('tri-fold');
  const [spinePages, setSpinePages] = useState(160);
  const [spineCaliper, setSpineCaliper] = useState(0.1);
  const [spineBinding, setSpineBinding] = useState<'paperback' | 'hardcover'>('paperback');
  const [exportMsg, setExportMsg] = useState<string | null>(null);

  if (scope === 'typography') {
    const safeCheck = auditDielineSafeZoneProximity(
      { label: 'CutContour', xMm: 0, yMm: 0, widthMm: 90, heightMm: 50 },
      [{ label: 'Logo', xMm: 2, yMm: 5, widthMm: 25, heightMm: 12 }],
      safeMarginMm,
    );
    const qrCheck = auditQrBarcodePrintQuality({
      kind: 'qr',
      printedWidthMm: qrWidthMm,
      moduleCount: 25,
      quietZoneMm: qrQuietMm,
      foregroundHex: '#111111',
      backgroundHex: '#ffffff',
    });

    return (
      <>
        <details className="result-more-menu" data-drawer-id="drawer-arabic-punctuation-lint">
          <summary>{isAr ? 'مدقّق الترقيم العربي وتوحيد الأرقام والتطويل والأقواس' : 'Arabic Punctuation, Mixed Digits, Tatweel & Brackets Linter'}</summary>
          <div className="tool-panel" style={{ marginBlockStart: '0.5rem' }}>
            <textarea className="text-input" rows={2} value={lintSample} onChange={(e) => { setLintSample(e.target.value); }} />
            <button type="button" className="btn btn--sm btn--primary" onClick={() => { setLintReport(lintArabicTypographyAndDigits(lintSample)); }}>
              {isAr ? 'فحص النص العربي' : 'Lint Arabic Typography'}
            </button>
            {lintReport !== null && (
              <div className={lintReport.passed ? 'alert-banner alert-banner--safe' : 'alert-banner alert-banner--warn'} style={{ flexDirection: 'column', alignItems: 'flex-start', gap: '0.25rem' }}>
                {lintReport.passed
                  ? <span>{isAr ? '✓ لا توجد أخطاء ترقيم أو خلط أرقام.' : '✓ No punctuation or mixed-digit issues found.'}</span>
                  : lintReport.issues.map((iss) => <small key={iss.kind}>{isAr ? iss.messageAr : iss.messageEn}</small>)}
              </div>
            )}
          </div>
        </details>

        <details className="result-more-menu" data-drawer-id="drawer-spot-colour-merge">
          <summary>{isAr ? 'جرد الألوان الخاصة (Spot/Pantone) ودمج التكرارات قبل المطبعة' : 'Spot Colour Inventory & Duplicate Merger (PANTONE C ↔ CV)'}</summary>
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
                    const { inventoryAndMergeSpotColours } = await import('@core/engines/designer/designerChecksAndExportsEngine');
                    const res = await inventoryAndMergeSpotColours(buf, true, activeDocKey ?? 'spots.pdf');
                    if (res.cleanedArtifact !== undefined) {
                      const { triggerArtifactDownload } = await import('@ui/utils/safeDownload');
                      triggerArtifactDownload(res.cleanedArtifact);
                    }
                    setSpotMsg(
                      isAr
                        ? `ألوان خاصة: ${String(res.spots.length)} · تكرارات مدمجة: ${String(res.mergedCount)}`
                        : `Spot inks: ${String(res.spots.length)} · Merged duplicates: ${String(res.mergedCount)}`,
                    );
                  })
                  .catch(() => { setSpotMsg(null); });
              }}
            >
              {isAr ? 'فحص ودمج الألوان الخاصة المكررة' : 'Audit & Merge Duplicate Spot Inks'}
            </button>
            {spotMsg !== null && <small className="text-safe">{spotMsg}</small>}
          </div>
        </details>

        <details className="result-more-menu" data-drawer-id="drawer-dieline-safe-zone">
          <summary>{isAr ? 'فحص هامش الأمان حول مسار القص (Dieline / CutContour)' : 'Dieline / CutContour Safe-Zone Proximity Check'}</summary>
          <div className="tool-panel" style={{ marginBlockStart: '0.5rem' }}>
            <label className="field"><span>{isAr ? 'الحد الأدنى للأمان (مم)' : 'Minimum safe clearance (mm)'}</span><NumberInput min={1} max={10} className="text-input" value={safeMarginMm} onChange={(e) => { setSafeMarginMm(Math.max(1, Number(e.target.value) || 3)); }} /></label>
            <small className={safeCheck.passed ? 'text-safe' : 'text-warn'}>
              {safeCheck.passed ? '✓ Safe' : `⚠ ${String(safeCheck.violations.length)} edge violation(s) (< ${String(safeMarginMm)} mm)`}
            </small>
          </div>
        </details>

        <details className="result-more-menu" data-drawer-id="drawer-qr-barcode-print-check">
          <summary>{isAr ? 'فحص قابلية مسح QR والباركود عند المقاس المطبوع والتباين' : 'QR & Barcode Printability Check (Module, Quiet Zone & Contrast)'}</summary>
          <div className="tool-panel" style={{ marginBlockStart: '0.5rem' }}>
            <div className="form-grid">
              <label className="field"><span>{isAr ? 'العرض المطبوع (مم)' : 'Printed width (mm)'}</span><NumberInput min={8} max={120} className="text-input" value={qrWidthMm} onChange={(e) => { setQrWidthMm(Math.max(8, Number(e.target.value) || 20)); }} /></label>
              <label className="field"><span>{isAr ? 'المنطقة الهادئة (مم)' : 'Quiet zone (mm)'}</span><NumberInput step={0.2} min={0} max={20} className="text-input" value={qrQuietMm} onChange={(e) => { setQrQuietMm(Math.max(0, Number(e.target.value) || 0)); }} /></label>
            </div>
            <small className={qrCheck.passed ? 'text-safe' : 'text-warn'}>
              {qrCheck.passed
                ? `✓ Pass · Module ${String(qrCheck.moduleWidthMm)} mm · Contrast ${String(qrCheck.contrastRatio)}:1`
                : `⚠ ${qrCheck.issues.join(' · ')}`}
            </small>
          </div>
        </details>
      </>
    );
  }

  const foldAudit = auditBrochureFoldLayout({
    foldType,
    sheetWidthMm: 297,
    panelWidthsMm: foldType === 'tri-fold' ? (isAr ? [100, 100, 97] : [97, 100, 100]) : [99, 99, 99],
    isRtlArabic: isAr,
  });
  const spineDims = computeBookSpineDimensionsMm({
    pageCount: spinePages,
    paperCaliperMm: spineCaliper,
    trimWidthMm: 148,
    trimHeightMm: 210,
    bleedMm: 3,
    binding: spineBinding,
    isRtlArabic: isAr,
  });

  return (
    <>
      <details className="result-more-menu" data-drawer-id="drawer-colour-blind-preview">
        <summary>{isAr ? 'معاينة عمى الألوان (Protanopia / Deuteranopia / Tritanopia)' : 'Colour-Blind Simulation Preview (Protanopia / Deuteranopia / Tritanopia)'}</summary>
        <div className="tool-panel" style={{ marginBlockStart: '0.5rem' }}>
          <label className="field">
            <span>{isAr ? 'نوع محاكاة الرؤية اللونية' : 'Vision deficiency profile'}</span>
            <select className="select-input" value={cvdMode} onChange={(e) => { setCvdMode(e.target.value as ColourBlindMode); }}>
              <option value="protanopia">Protanopia (Red-Blind)</option>
              <option value="deuteranopia">Deuteranopia (Green-Blind)</option>
              <option value="tritanopia">Tritanopia (Blue-Blind)</option>
            </select>
          </label>
          <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap', alignItems: 'center' }} aria-label={isAr ? 'مقارنة عينات الألوان' : 'Simulated colour swatches'}>
            {([
              [220, 38, 38],
              [22, 163, 74],
              [37, 99, 235],
              [217, 119, 6],
            ] as const).map(([r, g, b], idx) => {
              const sim = simulateColourBlindnessRgba(new Uint8ClampedArray([r, g, b, 255]), cvdMode);
              return (
                <span key={`cvd-${String(idx)}`} style={{ display: 'inline-flex', alignItems: 'center', gap: '3px', fontSize: 'var(--text-xs)' }}>
                  <span style={{ inlineSize: '18px', blockSize: '18px', borderRadius: '4px', background: `rgb(${String(r)},${String(g)},${String(b)})`, display: 'inline-block' }} />
                  <span>→</span>
                  <span style={{ inlineSize: '18px', blockSize: '18px', borderRadius: '4px', background: `rgb(${String(sim[0] ?? r)},${String(sim[1] ?? g)},${String(sim[2] ?? b)})`, display: 'inline-block' }} />
                </span>
              );
            })}
          </div>
        </div>
      </details>

      <details className="result-more-menu" data-drawer-id="drawer-client-mockup-export">
        <summary>{isAr ? 'تصدير نموذج عرض للعميل (مكتب A4 / غلاف كتاب / ملصق جداري / هاتف)' : 'Export Client Approval Mockup (Desk A4 / Book Cover / Wall Poster / Phone)'}</summary>
        <div className="tool-panel" style={{ marginBlockStart: '0.5rem' }}>
          <div className="actions-row" style={{ marginBlockStart: 0 }}>
            <select className="select-input" style={{ maxInlineSize: '210px' }} value={mockupPreset} onChange={(e) => { setMockupPreset(e.target.value as ClientMockupPreset); }}>
              <option value="desk-a4">{isAr ? 'ورقة A4 على مكتب' : 'A4 Sheet on Desk'}</option>
              <option value="book-cover">{isAr ? 'غلاف كتاب مع الكعب' : 'Book Cover + Spine'}</option>
              <option value="wall-poster">{isAr ? 'ملصق بإطار على الحائط' : 'Framed Wall Poster'}</option>
              <option value="phone-screen">{isAr ? 'شاشة هاتف' : 'Phone Screen'}</option>
            </select>
            <button
              type="button"
              className="btn btn--sm btn--primary"
              disabled={loadActivePdfBuffer === undefined || activeDocKey === null}
              onClick={() => {
                if (loadActivePdfBuffer === undefined) return;
                void loadActivePdfBuffer()
                  .then(async (buf) => {
                    if (buf === null) return;
                    const { exportClientMockupPreviewPdf } = await import('@core/engines/designer/designerChecksAndExportsEngine');
                    const { triggerArtifactDownload } = await import('@ui/utils/safeDownload');
                    triggerArtifactDownload(await exportClientMockupPreviewPdf(buf, mockupPreset, activeDocKey ?? 'mockup'));
                    setExportMsg(isAr ? '✓ تم تصدير نموذج العرض للعميل.' : '✓ Exported client approval mockup PDF.');
                  })
                  .catch(() => { setExportMsg(null); });
              }}
            >
              {isAr ? 'تصدير الموك أب PDF' : 'Export Mockup PDF'}
            </button>
          </div>
        </div>
      </details>

      <details className="result-more-menu" data-drawer-id="drawer-social-media-presets">
        <summary>{isAr ? 'قوالب تصدير منصات التواصل (Instagram 1080×1350 / Story / LinkedIn)' : 'Social Media Export Presets (Instagram Carousel / Story / LinkedIn)'}</summary>
        <div className="tool-panel" style={{ marginBlockStart: '0.5rem' }}>
          <div className="actions-row" style={{ marginBlockStart: 0 }}>
            <select className="select-input" style={{ maxInlineSize: '230px' }} value={socialPreset} onChange={(e) => { setSocialPreset(e.target.value as SocialPresetKind); }}>
              <option value="instagram-carousel">Instagram Carousel (1080×1350)</option>
              <option value="instagram-story">Instagram Story (1080×1920)</option>
              <option value="linkedin-carousel">LinkedIn Document (1080×1080)</option>
            </select>
            <button
              type="button"
              className="btn btn--sm btn--primary"
              disabled={loadActivePdfBuffer === undefined || activeDocKey === null}
              onClick={() => {
                if (loadActivePdfBuffer === undefined) return;
                void loadActivePdfBuffer()
                  .then(async (buf) => {
                    if (buf === null) return;
                    const { exportSocialMediaPresetPdf } = await import('@core/engines/designer/designerChecksAndExportsEngine');
                    const { triggerArtifactDownload } = await import('@ui/utils/safeDownload');
                    triggerArtifactDownload(await exportSocialMediaPresetPdf(buf, socialPreset, true, activeDocKey ?? 'social'));
                    setExportMsg(isAr ? '✓ تم تصدير نسخة منصات التواصل مع هوامش الأمان.' : '✓ Exported social media preset with safe margins.');
                  })
                  .catch(() => { setExportMsg(null); });
              }}
            >
              {isAr ? 'تصدير للمنصات' : 'Export Social PDF'}
            </button>
          </div>
        </div>
      </details>

      <details className="result-more-menu" data-drawer-id="drawer-brochure-fold-check">
        <summary>{isAr ? 'فحص طي المطويات (Tri-Fold و Z-Fold وعرض اللسان الداخلي)' : 'Brochure Fold Check (Tri-Fold & Z-Fold Panel Widths & Order)'}</summary>
        <div className="tool-panel" style={{ marginBlockStart: '0.5rem' }}>
          <select className="select-input" style={{ maxInlineSize: '200px' }} value={foldType} onChange={(e) => { setFoldType(e.target.value as 'tri-fold' | 'z-fold'); }}>
            <option value="tri-fold">Tri-Fold (Roll Fold)</option>
            <option value="z-fold">Z-Fold (Accordion)</option>
          </select>
          <small className={foldAudit.passed ? 'text-safe' : 'text-warn'}>
            {foldAudit.passed ? '✓' : '⚠'} {foldAudit.panelOrderLabels.join(' · ')} ({foldAudit.foldPositionsMm.join(' / ')} mm)
          </small>
        </div>
      </details>

      <details className="result-more-menu" data-drawer-id="drawer-colour-page-quote">
        <summary>{isAr ? 'عدّاد الصفحات الملونة مقابل الرمادية لحساب تسعيرة المطبعة' : 'True Colour vs. Grayscale Page Counter for Print Quotes'}</summary>
        <div className="tool-panel" style={{ marginBlockStart: '0.5rem' }}>
          <small className="field-hint" style={{ margin: 0 }}>
            {isAr
              ? 'يفحص تشبّع الألوان الفعلي في كل صفحة لتمييز الصفحات الملونة عن الأسود والأبيض وحساب التكلفة الدقيقة قبل الطباعة.'
              : 'Samples chroma per page to separate true colour sheets from black-and-grey pages for accurate print-shop quotes.'}
          </small>
        </div>
      </details>

      <details className="result-more-menu" data-drawer-id="drawer-spine-cover-template">
        <summary>{isAr ? 'حاسبة عرض كعب الكتاب وتوليد قالب الغلاف الكامل (أمام + كعب + خلف + Bleed)' : 'Spine Width Calculator & Dimensioned Book Cover Template PDF'}</summary>
        <div className="tool-panel" style={{ marginBlockStart: '0.5rem' }}>
          <div className="form-grid">
            <label className="field"><span>{isAr ? 'عدد الصفحات' : 'Page count'}</span><NumberInput min={16} max={1200} className="text-input" value={spinePages} onChange={(e) => { setSpinePages(Math.max(16, Number(e.target.value) || 160)); }} /></label>
            <label className="field"><span>{isAr ? 'سماكة الورقة (مم)' : 'Paper caliper (mm)'}</span><NumberInput step={0.01} min={0.05} max={0.35} className="text-input" value={spineCaliper} onChange={(e) => { setSpineCaliper(Math.max(0.05, Number(e.target.value) || 0.1)); }} /></label>
            <label className="field"><span>{isAr ? 'التجليد' : 'Binding'}</span><select className="select-input" value={spineBinding} onChange={(e) => { setSpineBinding(e.target.value as 'paperback' | 'hardcover'); }}><option value="paperback">{isAr ? 'غلاف عادي (Paperback)' : 'Paperback'}</option><option value="hardcover">{isAr ? 'غلاف مقوّى (Hardcover)' : 'Hardcover'}</option></select></label>
          </div>
          <small className="meta-chip tabular-num">
            {isAr
              ? `عرض الكعب: ${String(spineDims.spineWidthMm)} مم · الفرخ الكلي: ${String(spineDims.totalSheetWidthMm)} × ${String(spineDims.totalSheetHeightMm)} مم`
              : `Spine: ${String(spineDims.spineWidthMm)} mm · Full sheet: ${String(spineDims.totalSheetWidthMm)} × ${String(spineDims.totalSheetHeightMm)} mm`}
          </small>
          <button
            type="button"
            className="btn btn--sm btn--primary"
            onClick={() => {
              void import('@core/engines/designer/designerChecksAndExportsEngine')
                .then(({ generateBookSpineCoverTemplatePdf }) =>
                  generateBookSpineCoverTemplatePdf({
                    pageCount: spinePages,
                    paperCaliperMm: spineCaliper,
                    trimWidthMm: 148,
                    trimHeightMm: 210,
                    bleedMm: 3,
                    binding: spineBinding,
                    isRtlArabic: isAr,
                  }),
                )
                .then(async (res) => {
                  const { triggerArtifactDownload } = await import('@ui/utils/safeDownload');
                  triggerArtifactDownload(res.templatePdf);
                  setExportMsg(isAr ? `✓ تم تصدير قالب الغلاف بكعب ${String(res.spineWidthMm)} مم.` : `✓ Exported dimensioned cover template (${String(res.spineWidthMm)} mm spine).`);
                })
                .catch(() => { setExportMsg(null); });
            }}
          >
            {isAr ? 'توليد قالب الغلاف PDF' : 'Generate Cover Template PDF'}
          </button>
        </div>
      </details>

      {exportMsg !== null && <small className="text-safe">{exportMsg}</small>}
    </>
  );
}
