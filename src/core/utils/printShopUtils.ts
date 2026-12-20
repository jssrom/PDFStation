import { isUniversityLabModeActive } from './preferencesStore';
import { neutralizeCsvFormula } from './securityUtils';

/* ============================================================================
 * Suggestion 17: Print-Shop Spec Preflight Profile
 * ============================================================================ */

export interface PrintShopSpecProfile {
  readonly shopName: string;
  readonly minBleedMm: number;
  readonly minImagePpi: number;
  readonly maxTacPercent: number;
  readonly allowRgb: boolean;
  readonly requireAllFontsEmbedded: boolean;
}

export interface PageMeasuredMetrics {
  readonly pageNumber1: number;
  readonly bleedMm: number;
  readonly minImagePpi: number | null;
  readonly maxTacPercent: number;
  readonly hasRgb: boolean;
  readonly unembeddedFontCount: number;
}

export interface PrintShopViolation {
  readonly pageNumber1: number;
  readonly category: 'bleed' | 'resolution' | 'ink-tac' | 'color-space' | 'fonts';
  readonly measured: string;
  readonly required: string;
  readonly messageEn: string;
  readonly messageAr: string;
}

export interface PrintShopSpecReport {
  readonly shopName: string;
  readonly accepted: boolean;
  readonly violations: readonly PrintShopViolation[];
  readonly markdownReport: string;
}

export const DEFAULT_PRINT_SHOP_SPEC: PrintShopSpecProfile = {
  shopName: 'Commercial Offset Press (Standard)',
  minBleedMm: 3,
  minImagePpi: 300,
  maxTacPercent: 300,
  allowRgb: false,
  requireAllFontsEmbedded: true,
};

export function parsePrintShopSpecJson(rawJson: string): PrintShopSpecProfile {
  const parsed = JSON.parse(rawJson) as Record<string, unknown>;
  return {
    shopName: typeof parsed['shopName'] === 'string' && parsed['shopName'].trim().length > 0 ? parsed['shopName'].trim() : DEFAULT_PRINT_SHOP_SPEC.shopName,
    minBleedMm: typeof parsed['minBleedMm'] === 'number' && parsed['minBleedMm'] >= 0 ? parsed['minBleedMm'] : DEFAULT_PRINT_SHOP_SPEC.minBleedMm,
    minImagePpi: typeof parsed['minImagePpi'] === 'number' && parsed['minImagePpi'] >= 72 ? parsed['minImagePpi'] : DEFAULT_PRINT_SHOP_SPEC.minImagePpi,
    maxTacPercent: typeof parsed['maxTacPercent'] === 'number' && parsed['maxTacPercent'] >= 150 ? parsed['maxTacPercent'] : DEFAULT_PRINT_SHOP_SPEC.maxTacPercent,
    allowRgb: typeof parsed['allowRgb'] === 'boolean' ? parsed['allowRgb'] : DEFAULT_PRINT_SHOP_SPEC.allowRgb,
    requireAllFontsEmbedded: typeof parsed['requireAllFontsEmbedded'] === 'boolean' ? parsed['requireAllFontsEmbedded'] : DEFAULT_PRINT_SHOP_SPEC.requireAllFontsEmbedded,
  };
}

export function evaluatePrintShopSpec(
  spec: PrintShopSpecProfile,
  pages: readonly PageMeasuredMetrics[],
): PrintShopSpecReport {
  const violations: PrintShopViolation[] = [];

  for (const p of pages) {
    if (p.bleedMm + 0.05 < spec.minBleedMm) {
      violations.push({
        pageNumber1: p.pageNumber1,
        category: 'bleed',
        measured: `${p.bleedMm.toFixed(1)} mm`,
        required: `>= ${spec.minBleedMm.toFixed(1)} mm`,
        messageEn: `p.${String(p.pageNumber1)}: Bleed ${p.bleedMm.toFixed(1)} mm is below required ${spec.minBleedMm.toFixed(1)} mm.`,
        messageAr: `ص ${String(p.pageNumber1)}: النزف ${p.bleedMm.toFixed(1)} مم أقل من المطلوب (${spec.minBleedMm.toFixed(1)} مم).`,
      });
    }
    if (p.minImagePpi !== null && p.minImagePpi < spec.minImagePpi) {
      violations.push({
        pageNumber1: p.pageNumber1,
        category: 'resolution',
        measured: `${String(Math.round(p.minImagePpi))} PPI`,
        required: `>= ${String(spec.minImagePpi)} PPI`,
        messageEn: `p.${String(p.pageNumber1)}: Image resolution ${String(Math.round(p.minImagePpi))} PPI is below ${String(spec.minImagePpi)} PPI.`,
        messageAr: `ص ${String(p.pageNumber1)}: دقة الصورة ${String(Math.round(p.minImagePpi))} PPI أقل من الحد المطلوب (${String(spec.minImagePpi)} PPI).`,
      });
    }
    if (p.maxTacPercent > spec.maxTacPercent) {
      violations.push({
        pageNumber1: p.pageNumber1,
        category: 'ink-tac',
        measured: `${String(Math.round(p.maxTacPercent))}% TAC`,
        required: `<= ${String(spec.maxTacPercent)}% TAC`,
        messageEn: `p.${String(p.pageNumber1)}: Ink coverage ${String(Math.round(p.maxTacPercent))}% exceeds press limit ${String(spec.maxTacPercent)}%.`,
        messageAr: `ص ${String(p.pageNumber1)}: تغطية الحبر ${String(Math.round(p.maxTacPercent))}% تتجاوز سقف المطبعة (${String(spec.maxTacPercent)}%).`,
      });
    }
    if (!spec.allowRgb && p.hasRgb) {
      violations.push({
        pageNumber1: p.pageNumber1,
        category: 'color-space',
        measured: 'DeviceRGB',
        required: 'CMYK / Gray / Spot only',
        messageEn: `p.${String(p.pageNumber1)}: RGB objects found where press requires CMYK-only.`,
        messageAr: `ص ${String(p.pageNumber1)}: يحتوي على عناصر RGB بينما المطبعة تشترط CMYK فقط.`,
      });
    }
    if (spec.requireAllFontsEmbedded && p.unembeddedFontCount > 0) {
      violations.push({
        pageNumber1: p.pageNumber1,
        category: 'fonts',
        measured: `${String(p.unembeddedFontCount)} unembedded`,
        required: '0 unembedded',
        messageEn: `p.${String(p.pageNumber1)}: ${String(p.unembeddedFontCount)} unembedded font(s) detected.`,
        messageAr: `ص ${String(p.pageNumber1)}: تم رصد ${String(p.unembeddedFontCount)} خط غير مضمّن.`,
      });
    }
  }

  const mdLines = [
    `# Print-Shop Acceptance Report — ${spec.shopName}`,
    `- Status: **${violations.length === 0 ? '✓ ACCEPTED' : `⚠ ${String(violations.length)} VIOLATION(S)`}**`,
    `- Spec: Bleed >= ${spec.minBleedMm.toFixed(1)} mm · Resolution >= ${String(spec.minImagePpi)} PPI · TAC <= ${String(spec.maxTacPercent)}% · RGB: ${spec.allowRgb ? 'Allowed' : 'Blocked'}`,
    '',
    ...(violations.length === 0
      ? ['- ✓ Every inspected page satisfies the imported print-shop specifications.']
      : violations.map((v) => `- ⚠ **p.${String(v.pageNumber1)} [${v.category}]**: Measured ${v.measured} (Required: ${v.required})`)),
  ];

  return {
    shopName: spec.shopName,
    accepted: violations.length === 0,
    violations,
    markdownReport: mdLines.join('\n'),
  };
}

/* ============================================================================
 * Suggestion 18: Approved Proof Version & SHA-256 Fingerprint Guard
 * ============================================================================ */

export interface ApprovedProofRecord {
  readonly versionLabel: string;
  readonly fileName: string;
  readonly sha256Hex: string;
  readonly approvedAtIso: string;
  readonly clientName: string;
}

export interface DeliveryProofVerification {
  readonly matched: boolean;
  readonly approvedVersion: string;
  readonly approvedHashShort: string;
  readonly deliveryHashShort: string;
  readonly warningEn: string;
  readonly warningAr: string;
}

export function buildApprovedProofRecord(
  versionLabel: string,
  fileName: string,
  sha256Hex: string,
  clientName: string,
  approvedAtIso: string,
): ApprovedProofRecord {
  return {
    versionLabel: versionLabel.trim() || 'v1.0',
    fileName,
    sha256Hex: sha256Hex.trim().toLowerCase(),
    approvedAtIso,
    clientName: clientName.trim() || 'Client',
  };
}

export function verifyDeliveryAgainstApprovedProof(
  approved: ApprovedProofRecord,
  deliverySha256Hex: string,
): DeliveryProofVerification {
  const normApproved = approved.sha256Hex.trim().toLowerCase();
  const normDelivery = deliverySha256Hex.trim().toLowerCase();
  const matched = normApproved.length >= 16 && normApproved === normDelivery;
  const approvedHashShort = normApproved.slice(0, 12);
  const deliveryHashShort = normDelivery.slice(0, 12);

  return {
    matched,
    approvedVersion: approved.versionLabel,
    approvedHashShort,
    deliveryHashShort,
    warningEn: matched
      ? `Delivery file matches client-approved ${approved.versionLabel} (${approvedHashShort}…).`
      : `MISMATCH: Delivery file (${deliveryHashShort}…) differs from client-approved ${approved.versionLabel} (${approvedHashShort}…). Re-approve before printing!`,
    warningAr: matched
      ? `ملف التسليم يطابق النسخة المعتمدة من العميل ${approved.versionLabel} (${approvedHashShort}…).`
      : `تحذير عدم تطابق: ملف التسليم (${deliveryHashShort}…) يختلف عن النسخة المعتمدة ${approved.versionLabel} (${approvedHashShort}…). أعد اعتماد العميل قبل الطباعة!`,
  };
}

/* ============================================================================
 * Suggestion 19: Vector Logo Path Overlay Comparator
 * ============================================================================ */

export interface VectorPathBox {
  readonly xPt: number;
  readonly yPt: number;
  readonly widthPt: number;
  readonly heightPt: number;
  readonly svgPathD?: string;
}

export interface VectorLogoComparisonResult {
  readonly dxPt: number;
  readonly dyPt: number;
  readonly dWidthPt: number;
  readonly dHeightPt: number;
  readonly dxMm: number;
  readonly dyMm: number;
  readonly dWidthMm: number;
  readonly dHeightMm: number;
  readonly withinTolerance: boolean;
  readonly overlaySvg: string;
}

const PT_TO_MM = 25.4 / 72;

export function sanitizeSvgPathData(rawD: string): string {
  // Strictly allow only SVG path command tokens and numeric coordinates (blocks attribute/tag injection)
  return rawD.replace(/[^MmLlHhVvCcSsQqTtAaZz0-9.,+\-\s]/g, '').replace(/\s+/g, ' ').trim().slice(0, 8000);
}

export function compareVectorLogoPaths(
  before: VectorPathBox,
  after: VectorPathBox,
  tolerancePt = 0.5,
): VectorLogoComparisonResult {
  const dxPt = Number((after.xPt - before.xPt).toFixed(2));
  const dyPt = Number((after.yPt - before.yPt).toFixed(2));
  const dWidthPt = Number((after.widthPt - before.widthPt).toFixed(2));
  const dHeightPt = Number((after.heightPt - before.heightPt).toFixed(2));

  const withinTolerance =
    Math.abs(dxPt) <= tolerancePt &&
    Math.abs(dyPt) <= tolerancePt &&
    Math.abs(dWidthPt) <= tolerancePt &&
    Math.abs(dHeightPt) <= tolerancePt;

  const minX = Math.min(before.xPt, after.xPt) - 8;
  const minY = Math.min(before.yPt, after.yPt) - 8;
  const maxX = Math.max(before.xPt + before.widthPt, after.xPt + after.widthPt) + 8;
  const maxY = Math.max(before.yPt + before.heightPt, after.yPt + after.heightPt) + 8;
  const vbW = Math.max(20, maxX - minX);
  const vbH = Math.max(20, maxY - minY);

  const safeBeforeD = before.svgPathD !== undefined ? sanitizeSvgPathData(before.svgPathD) : '';
  const safeAfterD = after.svgPathD !== undefined ? sanitizeSvgPathData(after.svgPathD) : '';
  const beforeShape =
    safeBeforeD.length > 0
      ? `<path d="${safeBeforeD}" fill="none" stroke="#0072B2" stroke-width="1.5" />`
      : `<rect x="${String(before.xPt)}" y="${String(before.yPt)}" width="${String(before.widthPt)}" height="${String(before.heightPt)}" fill="none" stroke="#0072B2" stroke-width="1.5" />`;
  const afterShape =
    safeAfterD.length > 0
      ? `<path d="${safeAfterD}" fill="none" stroke="#D55E00" stroke-width="1.5" stroke-dasharray="4 2" />`
      : `<rect x="${String(after.xPt)}" y="${String(after.yPt)}" width="${String(after.widthPt)}" height="${String(after.heightPt)}" fill="none" stroke="#D55E00" stroke-width="1.5" stroke-dasharray="4 2" />`;

  const overlaySvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${minX.toFixed(1)} ${minY.toFixed(1)} ${vbW.toFixed(1)} ${vbH.toFixed(1)}">${beforeShape}${afterShape}</svg>`;

  return {
    dxPt,
    dyPt,
    dWidthPt,
    dHeightPt,
    dxMm: Number((dxPt * PT_TO_MM).toFixed(2)),
    dyMm: Number((dyPt * PT_TO_MM).toFixed(2)),
    dWidthMm: Number((dWidthPt * PT_TO_MM).toFixed(2)),
    dHeightMm: Number((dHeightPt * PT_TO_MM).toFixed(2)),
    withinTolerance,
    overlaySvg,
  };
}

/* ============================================================================
 * Suggestion 20: Spot Ink Alias Library & Plate Count Consolidation
 * ============================================================================ */

export interface SpotInkAliasRule {
  readonly canonicalName: string;
  readonly aliases: readonly string[];
}

export interface SpotInkConsolidationResult {
  readonly rawSpotInks: readonly string[];
  readonly canonicalSpotInks: readonly string[];
  readonly platesBefore: number; // 4 CMYK + raw spots
  readonly platesAfter: number;  // 4 CMYK + canonical spots
  readonly platesSaved: number;
  readonly mappings: readonly { readonly original: string; readonly mappedTo: string }[];
}

function normInkKey(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9\u0600-\u06FF]+/g, '');
}

export function consolidateSpotInkAliases(
  detectedSpotInks: readonly string[],
  aliasLibrary: readonly SpotInkAliasRule[],
  baseProcessPlates = 4,
): SpotInkConsolidationResult {
  const uniqueRaw = Array.from(new Set(detectedSpotInks.map((s) => s.trim()).filter((s) => s.length > 0)));
  const aliasToCanonical = new Map<string, string>();
  for (const rule of aliasLibrary) {
    const canon = rule.canonicalName.trim();
    if (canon.length === 0) continue;
    aliasToCanonical.set(normInkKey(canon), canon);
    for (const alias of rule.aliases) {
      const k = normInkKey(alias);
      if (k.length > 0) aliasToCanonical.set(k, canon);
    }
  }

  const mappings: { readonly original: string; readonly mappedTo: string }[] = [];
  const canonicalSet = new Set<string>();
  for (const raw of uniqueRaw) {
    const mapped = aliasToCanonical.get(normInkKey(raw)) ?? raw;
    canonicalSet.add(mapped);
    mappings.push({ original: raw, mappedTo: mapped });
  }

  const canonicalSpotInks = Array.from(canonicalSet);
  const platesBefore = baseProcessPlates + uniqueRaw.length;
  const platesAfter = baseProcessPlates + canonicalSpotInks.length;

  return {
    rawSpotInks: uniqueRaw,
    canonicalSpotInks,
    platesBefore,
    platesAfter,
    platesSaved: Math.max(0, platesBefore - platesAfter),
    mappings,
  };
}

/* ============================================================================
 * Suggestion 21: Effective PPI at Final Print Size & Viewing Distance
 * ============================================================================ */

export interface ScaledImagePpiInput {
  readonly imagePixelWidth: number;
  readonly imagePixelHeight: number;
  readonly finalPrintWidthMm: number;
  readonly finalPrintHeightMm: number;
  readonly viewingDistanceMeters: number;
}

export interface ScaledImagePpiResult {
  readonly effectivePpiX: number;
  readonly effectivePpiY: number;
  readonly effectiveMinPpi: number;
  readonly recommendedMinPpiForDistance: number;
  readonly status: 'sharp' | 'acceptable' | 'pixelated';
}

export function calculateScaledPrintPpi(input: ScaledImagePpiInput): ScaledImagePpiResult {
  const widthInches = Math.max(0.1, input.finalPrintWidthMm / 25.4);
  const heightInches = Math.max(0.1, input.finalPrintHeightMm / 25.4);
  const effectivePpiX = Number((input.imagePixelWidth / widthInches).toFixed(1));
  const effectivePpiY = Number((input.imagePixelHeight / heightInches).toFixed(1));
  const effectiveMinPpi = Math.min(effectivePpiX, effectivePpiY);

  // Standard print viewing-distance rule: ~300 PPI at 0.35 m arm's length, scaling inversely with distance (min 30 PPI for billboards)
  const safeDist = Math.max(0.25, input.viewingDistanceMeters);
  const recommendedMinPpiForDistance = Math.max(
    30,
    Math.min(300, Math.round(300 * (0.35 / safeDist))),
  );

  const status: ScaledImagePpiResult['status'] =
    effectiveMinPpi >= recommendedMinPpiForDistance
      ? 'sharp'
      : effectiveMinPpi >= recommendedMinPpiForDistance * 0.72
        ? 'acceptable'
        : 'pixelated';

  return {
    effectivePpiX,
    effectivePpiY,
    effectiveMinPpi,
    recommendedMinPpiForDistance,
    status,
  };
}

/* ============================================================================
 * Suggestion 22: Arabic Font Substitution Safety Specimen
 * ============================================================================ */

export const ARABIC_SAFETY_SPECIMEN =
  'لا إله إلا الله — بِسْمِ اللّٰهِ — محطة PDF Station ٢٠٢٦ / 2026 (أبجد هوز)';

export interface ArabicGlyphSafetyReport {
  readonly specimen: string;
  readonly missingChars: readonly string[];
  readonly hasLamAlef: boolean;
  readonly hasTashkeel: boolean;
  readonly hasArabicDigits: boolean;
  readonly hasLatin: boolean;
  readonly safeForSubstitution: boolean;
}

export function auditArabicFontGlyphSafety(
  canEncodeChar: (ch: string) => boolean,
  specimen = ARABIC_SAFETY_SPECIMEN,
): ArabicGlyphSafetyReport {
  const missingSet = new Set<string>();
  for (const ch of Array.from(specimen)) {
    if (ch.trim().length === 0) continue;
    if (!canEncodeChar(ch)) missingSet.add(ch);
  }
  const hasLamAlef = canEncodeChar('ل') && canEncodeChar('ا');
  const hasTashkeel = canEncodeChar('\u064E') && canEncodeChar('\u0650') && canEncodeChar('\u064F');
  const hasArabicDigits = canEncodeChar('٢') && canEncodeChar('٠') && canEncodeChar('٦');
  const hasLatin = canEncodeChar('P') && canEncodeChar('D') && canEncodeChar('F');

  return {
    specimen,
    missingChars: Array.from(missingSet),
    hasLamAlef,
    hasTashkeel,
    hasArabicDigits,
    hasLatin,
    safeForSubstitution: missingSet.size === 0 && hasLamAlef && hasTashkeel && hasArabicDigits && hasLatin,
  };
}

/* ============================================================================
 * Suggestion 23: Rich-Black Small-Text vs. Intentional Dark Background Classifier
 * ============================================================================ */

export interface RichBlackStreamAudit {
  readonly smallTextRichBlackHits: number;
  readonly intentionalBackgroundRichBlackHits: number;
  readonly minRichBlackFontPt: number | null;
  readonly maxTextThresholdPt: number;
}

/**
 * Separates multi-ink rich-black text below `maxTextThresholdPt` (press misregistration hazard)
 * from large headlines or non-text vector fills (intentional rich-black backgrounds).
 */
export function classifyRichBlackStream(
  streamText: string,
  maxTextThresholdPt = 14,
): RichBlackStreamAudit {
  const richBlackColorRx = /(\d*\.\d+|1(?:\.0+)?)\s+(\d*\.\d+|1(?:\.0+)?)\s+(\d*\.\d+|1(?:\.0+)?)\s+(0\.[5-9]\d*|1(?:\.0+)?)\s+k\b/;
  const tfRx = /\/[^\s/]+\s+(\d+(?:\.\d+)?)\s+Tf\b/;

  let inTextBlock = false;
  let currentIsRichBlack = false;
  let currentFontPt = 12;
  let smallTextHits = 0;
  let backgroundHits = 0;
  let minRichBlackFontPt: number | null = null;

  const lines = streamText.split(/\r?\n/);
  for (const raw of lines) {
    const line = raw.trim();
    if (/\bBT\b/.test(line)) inTextBlock = true;
    const cm = richBlackColorRx.exec(line);
    if (cm !== null) {
      const c = Number.parseFloat(cm[1] ?? '0');
      const m = Number.parseFloat(cm[2] ?? '0');
      const y = Number.parseFloat(cm[3] ?? '0');
      const k = Number.parseFloat(cm[4] ?? '0');
      currentIsRichBlack = c > 0.08 && m > 0.08 && y > 0.08 && k >= 0.5;
    } else if (/\b0\s+0\s+0\s+\d*(?:\.\d+)?\s+k\b/.test(line) || /\b\d*(?:\.\d+)?\s+g\b/.test(line)) {
      currentIsRichBlack = false;
    }
    const tf = tfRx.exec(line);
    if (tf !== null) {
      const parsedPt = Number.parseFloat(tf[1] ?? '12');
      if (Number.isFinite(parsedPt) && parsedPt > 0) currentFontPt = parsedPt;
    }

    if (currentIsRichBlack) {
      if (inTextBlock && /\b(?:Tj|TJ|'|")\b/.test(line)) {
        if (currentFontPt <= maxTextThresholdPt) {
          smallTextHits += 1;
          minRichBlackFontPt = minRichBlackFontPt === null ? currentFontPt : Math.min(minRichBlackFontPt, currentFontPt);
        } else {
          backgroundHits += 1;
        }
      } else if (!inTextBlock && /\b(?:f|f\*|B|B\*|re)\b/.test(line)) {
        backgroundHits += 1;
      }
    }
    if (/\bET\b/.test(line)) inTextBlock = false;
  }

  return {
    smallTextRichBlackHits: smallTextHits,
    intentionalBackgroundRichBlackHits: backgroundHits,
    minRichBlackFontPt,
    maxTextThresholdPt,
  };
}

/* ============================================================================
 * Suggestion 24: Booklet Fold, RTL Binding & Creep Preview Plan
 * ============================================================================ */

export interface BookletFoldSheetSpec {
  readonly sheetNumber1: number;
  readonly frontLeftPage1: number | null;
  readonly frontRightPage1: number | null;
  readonly backLeftPage1: number | null;
  readonly backRightPage1: number | null;
  readonly creepInwardMm: number;
}

export interface BookletFoldPlan {
  readonly paddedPageCount: number;
  readonly sheetCount: number;
  readonly bindingDirection: 'rtl' | 'ltr';
  readonly maxCreepMm: number;
  readonly sheets: readonly BookletFoldSheetSpec[];
}

export function computeBookletFoldPlan(
  pageCount: number,
  bindingDirection: 'rtl' | 'ltr',
  creepMmPerSheet = 0.25,
): BookletFoldPlan {
  const safeCount = Math.max(4, pageCount);
  const padded = Math.ceil(safeCount / 4) * 4;
  const sheetCount = padded / 4;
  const sheets: BookletFoldSheetSpec[] = [];

  for (let s = 0; s < sheetCount; s += 1) {
    const outerHigh = padded - s * 2;
    const outerLow = s * 2 + 1;
    const innerLow = s * 2 + 2;
    const innerHigh = padded - s * 2 - 1;

    const toPage = (n: number): number | null => (n <= pageCount ? n : null);
    const creep = Number((s * Math.max(0, creepMmPerSheet)).toFixed(2));

    // RTL Arabic booklets bind on the right: Page 1 sits on the LEFT side of the outside cover spread!
    if (bindingDirection === 'rtl') {
      sheets.push({
        sheetNumber1: s + 1,
        frontLeftPage1: toPage(outerLow),
        frontRightPage1: toPage(outerHigh),
        backLeftPage1: toPage(innerHigh),
        backRightPage1: toPage(innerLow),
        creepInwardMm: creep,
      });
    } else {
      sheets.push({
        sheetNumber1: s + 1,
        frontLeftPage1: toPage(outerHigh),
        frontRightPage1: toPage(outerLow),
        backLeftPage1: toPage(innerLow),
        backRightPage1: toPage(innerHigh),
        creepInwardMm: creep,
      });
    }
  }

  return {
    paddedPageCount: padded,
    sheetCount,
    bindingDirection,
    maxCreepMm: sheets[sheets.length - 1]?.creepInwardMm ?? 0,
    sheets,
  };
}

/* ============================================================================
 * Suggestion 25: Spine-Width Inner Gutter Compensation (Excluding Spreads)
 * ============================================================================ */

export interface BookGutterShiftRow {
  readonly pageNumber1: number;
  readonly side: 'recto' | 'verso' | 'excluded-spread';
  readonly shiftXMm: number;
}

export function computeBookBindingGutterShifts(
  totalPages: number,
  spineThicknessMm: number,
  bindingDirection: 'rtl' | 'ltr',
  excludedSpreadPages1: readonly number[] = [],
): {
  readonly recommendedGutterMm: number;
  readonly rows: readonly BookGutterShiftRow[];
} {
  // Practical bookbinding rule: inner margin shift grows with spine thickness (base 2 mm + 25% of spine, clamped 1..14 mm)
  const recommendedGutterMm = Number(Math.min(14, Math.max(1, 2 + Math.max(0, spineThicknessMm) * 0.25)).toFixed(2));
  const excluded = new Set(excludedSpreadPages1);
  const rows: BookGutterShiftRow[] = [];

  for (let p = 1; p <= totalPages; p += 1) {
    if (excluded.has(p)) {
      rows.push({ pageNumber1: p, side: 'excluded-spread', shiftXMm: 0 });
      continue;
    }
    const isOdd = p % 2 === 1;
    // LTR: odd page (recto) spine is on LEFT -> shift +X right; even page spine is on RIGHT -> shift -X left.
    // RTL: odd page (recto) spine is on RIGHT -> shift -X left; even page spine is on LEFT -> shift +X right.
    const shiftRight = bindingDirection === 'ltr' ? isOdd : !isOdd;
    rows.push({
      pageNumber1: p,
      side: isOdd ? 'recto' : 'verso',
      shiftXMm: shiftRight ? recommendedGutterMm : -recommendedGutterMm,
    });
  }

  return { recommendedGutterMm, rows };
}

/* ============================================================================
 * Suggestion 26: Multi-Platform Publish Resizer (Focal Point + Text Safe Zones)
 * ============================================================================ */

export interface PlatformPresetSpec {
  readonly id: string;
  readonly label: string;
  readonly widthPx: number;
  readonly heightPx: number;
  readonly topOverlaySafePct: number;
  readonly bottomOverlaySafePct: number;
}

export const PLATFORM_PUBLISH_PRESETS: readonly PlatformPresetSpec[] = [
  { id: 'ig-post', label: 'Instagram Portrait (4:5)', widthPx: 1080, heightPx: 1350, topOverlaySafePct: 6, bottomOverlaySafePct: 12 },
  { id: 'ig-story', label: 'Instagram / TikTok Story (9:16)', widthPx: 1080, heightPx: 1920, topOverlaySafePct: 14, bottomOverlaySafePct: 20 },
  { id: 'x-banner', label: 'X / LinkedIn Landscape (16:9)', widthPx: 1600, heightPx: 900, topOverlaySafePct: 8, bottomOverlaySafePct: 10 },
  { id: 'square-1x1', label: 'Square Feed (1:1)', widthPx: 1080, heightPx: 1080, topOverlaySafePct: 6, bottomOverlaySafePct: 8 },
];

export interface PlatformCropOutput {
  readonly presetId: string;
  readonly label: string;
  readonly targetWidthPx: number;
  readonly targetHeightPx: number;
  readonly cropXRatio: number;
  readonly cropYRatio: number;
  readonly cropWidthRatio: number;
  readonly cropHeightRatio: number;
  readonly safeTextZoneTopPx: number;
  readonly safeTextZoneBottomPx: number;
  readonly focalPointInsideSafeZone: boolean;
}

export function computePlatformCropPlan(
  sourceWidthPx: number,
  sourceHeightPx: number,
  focalXRatio: number,
  focalYRatio: number,
  presets: readonly PlatformPresetSpec[] = PLATFORM_PUBLISH_PRESETS,
): readonly PlatformCropOutput[] {
  const srcRatio = Math.max(0.1, sourceWidthPx / Math.max(1, sourceHeightPx));
  const fx = Math.min(1, Math.max(0, focalXRatio));
  const fy = Math.min(1, Math.max(0, focalYRatio));

  return presets.map((preset) => {
    const tgtRatio = preset.widthPx / preset.heightPx;
    let cropWRatio = 1;
    let cropHRatio = 1;
    if (srcRatio > tgtRatio) {
      cropWRatio = tgtRatio / srcRatio;
    } else {
      cropHRatio = srcRatio / tgtRatio;
    }
    const cropXRatio = Number(Math.min(1 - cropWRatio, Math.max(0, fx - cropWRatio / 2)).toFixed(4));
    const cropYRatio = Number(Math.min(1 - cropHRatio, Math.max(0, fy - cropHRatio / 2)).toFixed(4));

    const focalInCropY = (fy - cropYRatio) / Math.max(0.0001, cropHRatio);
    const safeTop = preset.topOverlaySafePct / 100;
    const safeBottom = 1 - preset.bottomOverlaySafePct / 100;
    const focalPointInsideSafeZone = focalInCropY >= safeTop && focalInCropY <= safeBottom;

    return {
      presetId: preset.id,
      label: preset.label,
      targetWidthPx: preset.widthPx,
      targetHeightPx: preset.heightPx,
      cropXRatio,
      cropYRatio,
      cropWidthRatio: Number(cropWRatio.toFixed(4)),
      cropHeightRatio: Number(cropHRatio.toFixed(4)),
      safeTextZoneTopPx: Math.round(preset.heightPx * safeTop),
      safeTextZoneBottomPx: Math.round(preset.heightPx * safeBottom),
      focalPointInsideSafeZone,
    };
  });
}

/* ============================================================================
 * Suggestion 27: Custom ICC Profile Parser & Paper-White Soft-Proof Disclaimer
 * ============================================================================ */

export interface ParsedIccProfileHeader {
  readonly valid: boolean;
  readonly profileSize: number;
  readonly version: string;
  readonly colorSpace: string;
  readonly pcs: string;
  readonly renderingIntent: 'Perceptual' | 'Relative Colorimetric' | 'Saturation' | 'Absolute Colorimetric';
  readonly description: string;
}

export function parseIccProfileHeader(bytes: Uint8Array, fileName = 'custom.icc'): ParsedIccProfileHeader {
  if (bytes.byteLength < 128) {
    return { valid: false, profileSize: bytes.byteLength, version: 'unknown', colorSpace: 'unknown', pcs: 'unknown', renderingIntent: 'Relative Colorimetric', description: fileName };
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const dec = new TextDecoder('ascii', { fatal: false });
  const sig = dec.decode(bytes.subarray(36, 40));
  if (sig !== 'acsp') {
    return { valid: false, profileSize: bytes.byteLength, version: 'unknown', colorSpace: 'unknown', pcs: 'unknown', renderingIntent: 'Relative Colorimetric', description: fileName };
  }
  const profileSize = view.getUint32(0, false);
  const major = bytes[8] ?? 2;
  const minor = ((bytes[9] ?? 0) >> 4) & 0xf;
  const colorSpace = dec.decode(bytes.subarray(16, 20)).trim();
  const pcs = dec.decode(bytes.subarray(20, 24)).trim();
  const intentCode = view.getUint32(64, false) & 0x3;
  const intents = ['Perceptual', 'Relative Colorimetric', 'Saturation', 'Absolute Colorimetric'] as const;
  const renderingIntent = intents[intentCode] ?? 'Relative Colorimetric';

  return {
    valid: true,
    profileSize,
    version: `${String(major)}.${String(minor)}`,
    colorSpace,
    pcs,
    renderingIntent,
    description: fileName.replace(/\.(?:icc|icm)$/i, ''),
  };
}

export function buildCustomIccSoftProofNote(
  header: ParsedIccProfileHeader,
  simulatePaperWhite: boolean,
): { readonly noteEn: string; readonly noteAr: string } {
  const modeEn = simulatePaperWhite ? 'with paper-white simulation enabled' : 'without paper-white lift';
  const modeAr = simulatePaperWhite ? 'مع محاكاة بياض الورق' : 'بدون محاكاة بياض الورق';
  return {
    noteEn: `Soft proof profile: ${header.description} (ICC v${header.version}, ${header.colorSpace}→${header.pcs}, ${header.renderingIntent}, ${modeEn}). Disclaimer: Browser displays are sRGB/P3-limited and uncalibrated — use a hardware-calibrated monitor or press contract proof for final colour sign-off.`,
    noteAr: `ملف المحاكاة اللونية: ${header.description} (ICC v${header.version}، ${header.colorSpace}→${header.pcs}، ${modeAr}). تنبيه حدود الشاشة: شاشات المتصفح محدودة بمساحة sRGB/P3 وغير معايرة؛ اعتمد بروفة مطبعة فعلية للموافقة اللونية النهائية.`,
  };
}

/* ============================================================================
 * Suggestion 29: Commercial Font License Registry (Defaults to 'unknown')
 * ============================================================================ */

const FONT_LICENSE_KEY = 'pdfstation.designer.fontlicenses.v1';

export type FontLicenseStatus = 'unknown' | 'commercial-verified' | 'open-source-ofl' | 'restricted-no-embed';

export interface FontLicenseRecord {
  readonly fontName: string;
  readonly rightsStatus: FontLicenseStatus;
  readonly licenseSource: string;
  readonly updatedAtIso: string;
}

export function loadFontLicenseRegistry(): Readonly<Record<string, FontLicenseRecord>> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(FONT_LICENSE_KEY);
    if (raw === null) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return {};
    return parsed as Record<string, FontLicenseRecord>;
  } catch {
    return {};
  }
}

export function saveFontLicenseRegistry(reg: Readonly<Record<string, FontLicenseRecord>>): void {
  if (typeof window === 'undefined' || isUniversityLabModeActive()) return;
  try {
    window.localStorage.setItem(FONT_LICENSE_KEY, JSON.stringify(reg));
  } catch {
    // Ignore restricted storage
  }
}

export function setFontLicenseEntry(
  existing: Readonly<Record<string, FontLicenseRecord>>,
  fontName: string,
  rightsStatus: FontLicenseStatus,
  licenseSource: string,
  dateIso: string,
): Readonly<Record<string, FontLicenseRecord>> {
  const key = fontName.trim();
  if (key.length === 0) return existing;
  const next = {
    ...existing,
    [key]: { fontName: key, rightsStatus, licenseSource: licenseSource.trim(), updatedAtIso: dateIso },
  };
  saveFontLicenseRegistry(next);
  return next;
}

export function mergeFontsWithLicenseRegistry(
  inspectedFonts: readonly { readonly name: string; readonly embedded: boolean }[],
  registry: Readonly<Record<string, FontLicenseRecord>>,
): readonly {
  readonly name: string;
  readonly embedded: boolean;
  readonly rightsStatus: FontLicenseStatus;
  readonly licenseSource: string;
}[] {
  return inspectedFonts.map((f) => {
    const rec = registry[f.name];
    return {
      name: f.name,
      embedded: f.embedded,
      rightsStatus: rec?.rightsStatus ?? 'unknown',
      licenseSource: rec?.licenseSource ?? '',
    };
  });
}

/* ============================================================================
 * Suggestion 31: Multi-Draft Client Review Comment Tracker
 * ============================================================================ */

export type ClientReviewStatus = 'open' | 'in-progress' | 'done';

export interface ClientReviewComment {
  readonly id: string;
  readonly draftVersion: string; // e.g. "v1", "v2"
  readonly pageNumber1: number;
  readonly author: string;
  readonly text: string;
  readonly status: ClientReviewStatus;
}

export interface ClientReviewLogSummary {
  readonly totalComments: number;
  readonly openCount: number;
  readonly inProgressCount: number;
  readonly doneCount: number;
  readonly readyForFinalApproval: boolean;
  readonly finalApprovedBy?: string;
  readonly finalApprovedAtIso?: string;
  readonly comments: readonly ClientReviewComment[];
}

export function buildClientReviewLog(
  comments: readonly ClientReviewComment[],
  finalApproval?: { readonly approvedBy: string; readonly approvedAtIso: string },
): ClientReviewLogSummary {
  const openCount = comments.filter((c) => c.status === 'open').length;
  const inProgressCount = comments.filter((c) => c.status === 'in-progress').length;
  const doneCount = comments.filter((c) => c.status === 'done').length;
  const readyForFinalApproval = comments.length > 0 && openCount === 0 && inProgressCount === 0;
  return {
    totalComments: comments.length,
    openCount,
    inProgressCount,
    doneCount,
    readyForFinalApproval,
    ...(finalApproval !== undefined && readyForFinalApproval
      ? { finalApprovedBy: finalApproval.approvedBy, finalApprovedAtIso: finalApproval.approvedAtIso }
      : {}),
    comments,
  };
}

function csvCell(v: string): string {
  const safe = neutralizeCsvFormula(v);
  return safe.includes(',') || safe.includes('"') || safe.includes('\n')
    ? `"${safe.replace(/"/g, '""')}"`
    : safe;
}

export function exportClientReviewLogCsv(log: ClientReviewLogSummary): string {
  const header = 'ID,Draft_Version,Page,Author,Comment,Status,Final_Approved_By,Final_Approved_Date';
  const rows = log.comments.map((c) =>
    [
      c.id,
      c.draftVersion,
      String(c.pageNumber1),
      c.author,
      c.text,
      c.status,
      log.finalApprovedBy ?? '',
      log.finalApprovedAtIso ?? '',
    ]
      .map(csvCell)
      .join(','),
  );
  return [header, ...rows].join('\n');
}
