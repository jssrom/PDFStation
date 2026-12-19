import { normalizeLocalizedDigits, parseCsvRows } from './csvUtils';
import { neutralizeCsvFormula } from './securityUtils';

const PT_TO_MM = 25.4 / 72;

function safeCsv(v: string): string {
  const s = neutralizeCsvFormula(v);
  return s.includes(',') || s.includes('"') || s.includes('\n') ? `"${s.replace(/"/g, '""')}"` : s;
}

/* ============================================================================
 * Roadmap #17 (Designers): Map Missing Glyphs
 * Distinguish a bad text map (/ToUnicode) from a missing printed glyph (.notdef / unembedded)
 * ============================================================================ */

export type GlyphMappingIssueKind = 'bad-text-map' | 'missing-printed-glyph';

export interface MissingGlyphAuditFinding {
  readonly pageNumber1: number;
  readonly fontName: string;
  readonly kind: GlyphMappingIssueKind;
  readonly embedded: boolean;
  readonly hasToUnicode: boolean;
  readonly replacementCharCount: number;
  readonly sampleSnippet: string;
  readonly detailEn: string;
  readonly detailAr: string;
}

export interface MissingGlyphAuditReport {
  readonly totalFontsChecked: number;
  readonly badTextMapCount: number;
  readonly missingPrintedGlyphCount: number;
  readonly findings: readonly MissingGlyphAuditFinding[];
}

export function classifyGlyphAuditFinding(input: {
  readonly pageNumber1: number;
  readonly fontName: string;
  readonly embedded: boolean;
  readonly hasToUnicode: boolean;
  readonly replacementCharCount: number;
  readonly sampleSnippet: string;
}): MissingGlyphAuditFinding | null {
  if (!input.embedded || input.replacementCharCount > 0) {
    return {
      ...input,
      kind: 'missing-printed-glyph',
      detailEn: !input.embedded
        ? 'Unembedded font — RIP substitution can print missing-glyph boxes.'
        : `${String(input.replacementCharCount)} replacement/tofu character(s) detected on page.`,
      detailAr: !input.embedded
        ? 'خط غير مضمّن — قد يطبع مربعات مفقودة عند التبديل في المطبعة.'
        : `تم رصد ${String(input.replacementCharCount)} محرف بديل/مربع مفقود في الصفحة.`,
    };
  }
  if (!input.hasToUnicode) {
    return {
      ...input,
      kind: 'bad-text-map',
      detailEn: 'Embedded font lacks /ToUnicode CMap — printed glyphs stay intact, text map is broken.',
      detailAr: 'الخط مضمّن لكن خريطة /ToUnicode مفقودة — الطباعة سليمة لكن النص المستخرج تالف.',
    };
  }
  return null;
}

/* ============================================================================
 * Roadmap #18 (Designers): Inspect White Overprint & Plate Context
 * ============================================================================ */

export interface WhiteOverprintFinding {
  readonly pageNumber1: number;
  readonly objectType: 'fill' | 'stroke' | 'text';
  readonly colorExpression: string;
  readonly plateContext: string;
  readonly screenSimulationInconclusive: boolean;
  readonly detailEn: string;
  readonly detailAr: string;
}

export interface WhiteOverprintReport {
  readonly pagesScanned: number;
  readonly findings: readonly WhiteOverprintFinding[];
  readonly printerProofRecommended: boolean;
  readonly advisoryEn: string;
  readonly advisoryAr: string;
}

export function auditWhiteOverprintContentStream(
  pageNumber1: number,
  streamText: string,
  overprintGsNames: ReadonlySet<string>,
  spotPlatesOnPage: readonly string[],
): readonly WhiteOverprintFinding[] {
  const findings: WhiteOverprintFinding[] = [];
  const lines = streamText.replace(/\r\n/g, '\n').split('\n');
  let overprintActive = false;
  let fillWhite = false;
  let strokeWhite = false;
  let lastFillExpr = '';
  let lastStrokeExpr = '';
  let inText = false;
  const plateContext =
    spotPlatesOnPage.length > 0
      ? `CMYK + Spot (${spotPlatesOnPage.slice(0, 3).join(', ')})`
      : 'CMYK / DeviceRGB process plates';

  for (const raw of lines) {
    const line = raw.trim();
    if (line.length === 0) continue;
    if (/\bBT\b/.test(line)) inText = true;

    const gsMatch = /\/([A-Za-z0-9_.-]+)\s+gs\b/.exec(line);
    if (gsMatch !== null) {
      const gsName = gsMatch[1] ?? '';
      overprintActive = overprintGsNames.has(gsName);
    }

    if (/\b0(?:\.0+)?\s+0(?:\.0+)?\s+0(?:\.0+)?\s+0(?:\.0+)?\s+k\b/.test(line) || /\b1(?:\.0+)?\s+1(?:\.0+)?\s+1(?:\.0+)?\s+rg\b/.test(line) || /\b1(?:\.0+)?\s+g\b/.test(line)) {
      fillWhite = true;
      lastFillExpr = line.slice(0, 40);
    } else if (/\b(?:k|rg|g)\b/.test(line)) {
      fillWhite = false;
    }

    if (/\b0(?:\.0+)?\s+0(?:\.0+)?\s+0(?:\.0+)?\s+0(?:\.0+)?\s+K\b/.test(line) || /\b1(?:\.0+)?\s+1(?:\.0+)?\s+1(?:\.0+)?\s+RG\b/.test(line) || /\b1(?:\.0+)?\s+G\b/.test(line)) {
      strokeWhite = true;
      lastStrokeExpr = line.slice(0, 40);
    } else if (/\b(?:K|RG|G)\b/.test(line)) {
      strokeWhite = false;
    }

    if (overprintActive && fillWhite && inText && /\b(?:Tj|TJ)\b/.test(line)) {
      findings.push({
        pageNumber1,
        objectType: 'text',
        colorExpression: lastFillExpr,
        plateContext,
        screenSimulationInconclusive: true,
        detailEn: 'White text set to overprint can vanish on press — request a hard printer proof.',
        detailAr: 'نص أبيض مضبوط على الطباعة الفوقية قد يختفي في المطبعة — اطلب بروفة ورقية من المطبعة.',
      });
    } else if (overprintActive && fillWhite && /\b(?:f|F|f\*|B|B\*)\b/.test(line)) {
      findings.push({
        pageNumber1,
        objectType: 'fill',
        colorExpression: lastFillExpr,
        plateContext,
        screenSimulationInconclusive: true,
        detailEn: 'White fill with Overprint ON — verify plate knockouts with printer RIP proof.',
        detailAr: 'تعبئة بيضاء مع تفعيل Overprint — تحقق من تفريغ الألواح ببروفة RIP من المطبعة.',
      });
    } else if (overprintActive && strokeWhite && /\b(?:S|s|B|B\*)\b/.test(line)) {
      findings.push({
        pageNumber1,
        objectType: 'stroke',
        colorExpression: lastStrokeExpr,
        plateContext,
        screenSimulationInconclusive: true,
        detailEn: 'White stroke with Overprint ON — request a press proof where screen preview is inconclusive.',
        detailAr: 'حد أبيض مع تفعيل Overprint — اطلب بروفة مطبعة لأن محاكاة الشاشة غير حاسمة.',
      });
    }

    if (/\bET\b/.test(line)) inText = false;
  }
  return findings;
}

/* ============================================================================
 * Roadmap #19 (Designers): Audit Dielines
 * Check closedness, continuity, duplicate overlapping segments, and exact open endpoints
 * ============================================================================ */

export interface DielineSegmentPt {
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
}

export interface DielineEndpointIssue {
  readonly xPt: number;
  readonly yPt: number;
  readonly xMm: number;
  readonly yMm: number;
  readonly degree: number;
}

export interface DielineAuditReport {
  readonly pathName: string;
  readonly segmentCount: number;
  readonly isClosed: boolean;
  readonly isContinuous: boolean;
  readonly duplicateSegmentCount: number;
  readonly openEndpoints: readonly DielineEndpointIssue[];
  readonly connectedComponentCount: number;
  readonly passed: boolean;
}

export function auditDielinePathSegments(
  pathName: string,
  segments: readonly DielineSegmentPt[],
  snapTolerancePt = 0.5,
): DielineAuditReport {
  const tol = Math.max(0.05, snapTolerancePt);
  const quant = (v: number): number => Math.round(v / tol) * tol;
  const ptKey = (x: number, y: number): string => `${quant(x).toFixed(2)},${quant(y).toFixed(2)}`;

  const seenEdges = new Set<string>();
  let duplicateSegmentCount = 0;
  const degreeByNode = new Map<string, { x: number; y: number; deg: number }>();
  const adj = new Map<string, Set<string>>();

  for (const seg of segments) {
    const k1 = ptKey(seg.x1, seg.y1);
    const k2 = ptKey(seg.x2, seg.y2);
    if (k1 === k2) continue;

    const edgeKey = k1 < k2 ? `${k1}|${k2}` : `${k2}|${k1}`;
    if (seenEdges.has(edgeKey)) {
      duplicateSegmentCount += 1;
    } else {
      seenEdges.add(edgeKey);
    }

    const n1 = degreeByNode.get(k1) ?? { x: seg.x1, y: seg.y1, deg: 0 };
    n1.deg += 1;
    degreeByNode.set(k1, n1);

    const n2 = degreeByNode.get(k2) ?? { x: seg.x2, y: seg.y2, deg: 0 };
    n2.deg += 1;
    degreeByNode.set(k2, n2);

    const a1 = adj.get(k1) ?? new Set<string>();
    a1.add(k2);
    adj.set(k1, a1);

    const a2 = adj.get(k2) ?? new Set<string>();
    a2.add(k1);
    adj.set(k2, a2);
  }

  const openEndpoints: DielineEndpointIssue[] = [];
  for (const node of degreeByNode.values()) {
    if (node.deg === 1) {
      openEndpoints.push({
        xPt: Number(node.x.toFixed(2)),
        yPt: Number(node.y.toFixed(2)),
        xMm: Number((node.x * PT_TO_MM).toFixed(2)),
        yMm: Number((node.y * PT_TO_MM).toFixed(2)),
        degree: node.deg,
      });
    }
  }

  // Count connected components via BFS
  const visited = new Set<string>();
  let connectedComponentCount = 0;
  for (const nodeKey of adj.keys()) {
    if (visited.has(nodeKey)) continue;
    connectedComponentCount += 1;
    const queue: string[] = [nodeKey];
    visited.add(nodeKey);
    while (queue.length > 0) {
      const cur = queue.shift();
      if (cur === undefined) break;
      for (const nxt of adj.get(cur) ?? []) {
        if (!visited.has(nxt)) {
          visited.add(nxt);
          queue.push(nxt);
        }
      }
    }
  }

  const isClosed = segments.length >= 3 && openEndpoints.length === 0;
  const isContinuous = connectedComponentCount === 1;
  return {
    pathName: pathName.trim() || 'Dieline',
    segmentCount: segments.length,
    isClosed,
    isContinuous,
    duplicateSegmentCount,
    openEndpoints,
    connectedComponentCount,
    passed: isClosed && isContinuous && duplicateSegmentCount === 0,
  };
}

/* ============================================================================
 * Roadmap #20 (Designers): Measure Finishing Clearance (Foil / Emboss / Trim)
 * ============================================================================ */

export type FinishingLayerKind = 'foil' | 'emboss' | 'spot-uv' | 'trim';

export interface FinishingBoxMm {
  readonly id: string;
  readonly label: string;
  readonly kind: FinishingLayerKind;
  readonly xMm: number;
  readonly yMm: number;
  readonly widthMm: number;
  readonly heightMm: number;
}

export interface FinishingClearancePair {
  readonly itemA: string;
  readonly itemB: string;
  readonly gapMm: number;
  readonly tightestPointXMm: number;
  readonly tightestPointYMm: number;
  readonly withinTolerance: boolean;
}

export interface FinishingClearanceReport {
  readonly supplierToleranceMm: number;
  readonly smallestGapMm: number;
  readonly tightestPair: FinishingClearancePair | null;
  readonly violations: readonly FinishingClearancePair[];
  readonly allPairs: readonly FinishingClearancePair[];
  readonly passed: boolean;
}

function rectGapAndPoint(
  a: FinishingBoxMm,
  b: FinishingBoxMm,
): { readonly gapMm: number; readonly px: number; readonly py: number } {
  const aRight = a.xMm + a.widthMm;
  const aBottom = a.yMm + a.heightMm;
  const bRight = b.xMm + b.widthMm;
  const bBottom = b.yMm + b.heightMm;

  const dx = Math.max(0, b.xMm - aRight, a.xMm - bRight);
  const dy = Math.max(0, b.yMm - aBottom, a.yMm - bBottom);
  const gapMm = Number(Math.hypot(dx, dy).toFixed(2));
  const px = Number(((Math.max(a.xMm, b.xMm) + Math.min(aRight, bRight)) / 2).toFixed(2));
  const py = Number(((Math.max(a.yMm, b.yMm) + Math.min(aBottom, bBottom)) / 2).toFixed(2));
  return { gapMm, px, py };
}

export function measureFinishingClearances(
  shapes: readonly FinishingBoxMm[],
  trimWidthMm: number,
  trimHeightMm: number,
  supplierToleranceMm = 3,
): FinishingClearanceReport {
  const tol = Math.max(0.2, supplierToleranceMm);
  const pairs: FinishingClearancePair[] = [];

  for (const s of shapes) {
    if (s.kind === 'trim') continue;
    // Distance to nearest of the 4 trim edges
    const dLeft = s.xMm;
    const dRight = trimWidthMm - (s.xMm + s.widthMm);
    const dTop = s.yMm;
    const dBottom = trimHeightMm - (s.yMm + s.heightMm);
    const minEdge = Math.min(dLeft, dRight, dTop, dBottom);
    const px = minEdge === dLeft ? 0 : minEdge === dRight ? trimWidthMm : s.xMm + s.widthMm / 2;
    const py = minEdge === dTop ? 0 : minEdge === dBottom ? trimHeightMm : s.yMm + s.heightMm / 2;
    pairs.push({
      itemA: s.label,
      itemB: 'Trim Edge',
      gapMm: Number(minEdge.toFixed(2)),
      tightestPointXMm: Number(px.toFixed(2)),
      tightestPointYMm: Number(py.toFixed(2)),
      withinTolerance: minEdge >= tol - 1e-6,
    });
  }

  for (let i = 0; i < shapes.length; i += 1) {
    for (let j = i + 1; j < shapes.length; j += 1) {
      const a = shapes[i];
      const b = shapes[j];
      if (a === undefined || b === undefined || a.kind === 'trim' || b.kind === 'trim') continue;
      const g = rectGapAndPoint(a, b);
      pairs.push({
        itemA: a.label,
        itemB: b.label,
        gapMm: g.gapMm,
        tightestPointXMm: g.px,
        tightestPointYMm: g.py,
        withinTolerance: g.gapMm >= tol - 1e-6,
      });
    }
  }

  const sorted = [...pairs].sort((a, b) => a.gapMm - b.gapMm);
  const violations = sorted.filter((p) => !p.withinTolerance);
  const tightestPair = sorted[0] ?? null;

  return {
    supplierToleranceMm: tol,
    smallestGapMm: tightestPair?.gapMm ?? 0,
    tightestPair,
    violations,
    allPairs: sorted,
    passed: violations.length === 0,
  };
}

/* ============================================================================
 * Roadmap #21 (Designers): Check Barcode Geometry at Final Scale
 * ============================================================================ */

export type BarcodeSymbologyKind = 'ean-13' | 'code-128' | 'qr-code';

export interface BarcodeGeometryInput {
  readonly symbology: BarcodeSymbologyKind;
  readonly finalPrintedWidthMm: number;
  readonly moduleCount: number; // e.g., 95 for EAN-13, 21..41 for QR
  readonly leftQuietZoneMm: number;
  readonly rightQuietZoneMm: number;
}

export interface BarcodeGeometryAudit {
  readonly symbology: BarcodeSymbologyKind;
  readonly xDimensionMm: number;
  readonly minRequiredXDimMm: number;
  readonly leftQuietModules: number;
  readonly rightQuietModules: number;
  readonly minRequiredQuietModules: number;
  readonly geometryPassed: boolean;
  readonly issues: readonly string[];
  readonly physicalVerificationNoteEn: string;
  readonly physicalVerificationNoteAr: string;
}

export function auditBarcodeGeometryAtScale(input: BarcodeGeometryInput): BarcodeGeometryAudit {
  const mods = Math.max(11, Math.round(input.moduleCount));
  const xDim = Number((Math.max(1, input.finalPrintedWidthMm) / mods).toFixed(3));
  const minX = input.symbology === 'qr-code' ? 0.35 : 0.264;
  const minQuietMods = input.symbology === 'qr-code' ? 4 : input.symbology === 'ean-13' ? 7 : 10;
  const leftMods = Number((Math.max(0, input.leftQuietZoneMm) / Math.max(0.01, xDim)).toFixed(1));
  const rightMods = Number((Math.max(0, input.rightQuietZoneMm) / Math.max(0.01, xDim)).toFixed(1));

  const issues: string[] = [];
  if (xDim < minX) {
    issues.push(`X-dimension ${String(xDim)} mm is below ${String(minX)} mm minimum for ${input.symbology.toUpperCase()}.`);
  }
  if (leftMods < minQuietMods) {
    issues.push(`Left quiet zone ${String(leftMods)}X is below ${String(minQuietMods)}X minimum.`);
  }
  if (rightMods < minQuietMods) {
    issues.push(`Right quiet zone ${String(rightMods)}X is below ${String(minQuietMods)}X minimum.`);
  }

  return {
    symbology: input.symbology,
    xDimensionMm: xDim,
    minRequiredXDimMm: minX,
    leftQuietModules: leftMods,
    rightQuietModules: rightMods,
    minRequiredQuietModules: minQuietMods,
    geometryPassed: issues.length === 0,
    issues,
    physicalVerificationNoteEn:
      'Geometry check only — always verify contrast, ink gain, and ISO/ANSI scan grade on an actual printed sample.',
    physicalVerificationNoteAr:
      'هذا فحص هندسي للأبعاد فقط — يلزم اختبار التباين وتمدّد الحبر وقراءة الماسح الضوئي على عيّنة مطبوعة فعلية.',
  };
}

/* ============================================================================
 * Roadmap #22 (Designers): Compare Transparency Edges Over Black/White/Checkerboard
 * ============================================================================ */

export type TransparencyBackdropKind = 'black' | 'white' | 'checkerboard';

export interface TransparencyBackdropSpec {
  readonly kind: TransparencyBackdropKind;
  readonly labelEn: string;
  readonly labelAr: string;
  readonly cssBackground: string;
  readonly exposesHaloTypeEn: string;
  readonly exposesHaloTypeAr: string;
}

export const TRANSPARENCY_BACKDROPS: readonly TransparencyBackdropSpec[] = [
  {
    kind: 'black',
    labelEn: 'Pure Black (#000)',
    labelAr: 'أسود خالص (#000)',
    cssBackground: '#000000',
    exposesHaloTypeEn: 'Exposes white/light anti-aliasing fringes around clipped cutouts.',
    exposesHaloTypeAr: 'يكشف الهالات البيضاء والفاتحة حول حواف الصور المقصوصة.',
  },
  {
    kind: 'white',
    labelEn: 'Pure White (#FFF)',
    labelAr: 'أبيض خالص (#FFF)',
    cssBackground: '#ffffff',
    exposesHaloTypeEn: 'Exposes dark shadow matting or premultiplied black edges.',
    exposesHaloTypeAr: 'يكشف الحواف الداكنة أو بقايا الظلال السوداء حول الشفافية.',
  },
  {
    kind: 'checkerboard',
    labelEn: 'Neutral Checkerboard',
    labelAr: 'خلفية شطرنجية متعادلة',
    cssBackground: 'repeating-conic-gradient(#cbd5e1 0% 25%, #f8fafc 0% 50%) 50% / 16px 16px',
    exposesHaloTypeEn: 'Reveals semi-transparent soft masks (SMask) and partial opacity pixels.',
    exposesHaloTypeAr: 'يُظهر الأقنعة الناعمة (SMask) ومناطق الشفافية الجزئية بوضوح.',
  },
];

/* ============================================================================
 * Roadmap #23 (Designers): Check Tile Seams for Wide Displays
 * ============================================================================ */

export interface ProtectedDisplayBoxMm {
  readonly id: string;
  readonly label: string;
  readonly kind: 'face' | 'text' | 'barcode';
  readonly xStartMm: number;
  readonly xEndMm: number;
}

export interface TilePanelSpec {
  readonly panelNumber1: number;
  readonly xStartMm: number;
  readonly xEndMm: number;
  readonly overlapLeftMm: number;
  readonly overlapRightMm: number;
}

export interface TileSeamConflict {
  readonly seamXMm: number;
  readonly boxLabel: string;
  readonly boxKind: 'face' | 'text' | 'barcode';
}

export interface WideDisplayTilePlan {
  readonly totalWidthMm: number;
  readonly panelWidthMm: number;
  readonly overlapMm: number;
  readonly seamShiftMm: number;
  readonly panels: readonly TilePanelSpec[];
  readonly seamPositionsMm: readonly number[];
  readonly conflicts: readonly TileSeamConflict[];
  readonly cleanSeams: boolean;
}

export function planWideDisplayTileSeams(
  totalWidthMm: number,
  panelWidthMm: number,
  overlapMm: number,
  seamShiftMm: number,
  protectedBoxes: readonly ProtectedDisplayBoxMm[],
): WideDisplayTilePlan {
  const totalW = Math.max(100, totalWidthMm);
  const panelW = Math.max(50, Math.min(totalW, panelWidthMm));
  const overlap = Math.max(0, Math.min(panelW * 0.4, overlapMm));
  const shift = Math.max(-panelW * 0.5, Math.min(panelW * 0.5, seamShiftMm));

  const panels: TilePanelSpec[] = [];
  const seamPositionsMm: number[] = [];

  let curStart = 0;
  let idx = 1;
  while (curStart < totalW - 0.1 && idx <= 40) {
    const rawEnd = idx === 1 ? Math.min(totalW, panelW + shift) : Math.min(totalW, curStart + panelW);
    const clampedEnd = Math.max(curStart + 20, Math.min(totalW, rawEnd));
    panels.push({
      panelNumber1: idx,
      xStartMm: Number(curStart.toFixed(1)),
      xEndMm: Number(clampedEnd.toFixed(1)),
      overlapLeftMm: idx === 1 ? 0 : overlap,
      overlapRightMm: clampedEnd < totalW ? overlap : 0,
    });
    if (clampedEnd < totalW - 0.1) {
      seamPositionsMm.push(Number((clampedEnd - overlap / 2).toFixed(1)));
      curStart = Math.max(curStart + 10, clampedEnd - overlap);
    } else {
      break;
    }
    idx += 1;
  }

  const conflicts: TileSeamConflict[] = [];
  for (const seamX of seamPositionsMm) {
    for (const box of protectedBoxes) {
      if (seamX >= box.xStartMm && seamX <= box.xEndMm) {
        conflicts.push({ seamXMm: seamX, boxLabel: box.label, boxKind: box.kind });
      }
    }
  }

  return {
    totalWidthMm: totalW,
    panelWidthMm: panelW,
    overlapMm: overlap,
    seamShiftMm: shift,
    panels,
    seamPositionsMm,
    conflicts,
    cleanSeams: conflicts.length === 0,
  };
}

/* ============================================================================
 * Roadmap #24 (Designers): Simulate Paper Tint (Warm vs Bright Stock Swatches)
 * ============================================================================ */

export interface MeasuredPaperSwatch {
  readonly id: string;
  readonly nameEn: string;
  readonly nameAr: string;
  readonly baseHex: string;
  readonly brightnessPercent: number;
  readonly warmShiftLabB: number;
}

export const MEASURED_PAPER_SWATCHES: readonly MeasuredPaperSwatch[] = [
  { id: 'bright-coated', nameEn: 'Bright Coated White (ISO 98)', nameAr: 'كوشيه أبيض ناصع (ISO 98)', baseHex: '#FAFBFD', brightnessPercent: 98, warmShiftLabB: -2.4 },
  { id: 'uncoated-ivory', nameEn: 'Natural Uncoated Ivory (ISO 88)', nameAr: 'ورق طبيعي عاجي غير مطلي (ISO 88)', baseHex: '#F7F2E4', brightnessPercent: 88, warmShiftLabB: 4.5 },
  { id: 'warm-cream-book', nameEn: 'Warm Book Cream Bulk (ISO 80)', nameAr: 'ورق كتب كريمي دافئ (ISO 80)', baseHex: '#F3E7CC', brightnessPercent: 80, warmShiftLabB: 9.2 },
  { id: 'recycled-news', nameEn: 'Recycled Matte Stock (ISO 72)', nameAr: 'ورق معاد التدوير مطفي (ISO 72)', baseHex: '#E7E2D4', brightnessPercent: 72, warmShiftLabB: 6.1 },
];

export const PAPER_TINT_APPROXIMATION_EN =
  'Screen approximation only — ambient lighting and display gamut differ from physical paper stocks.';
export const PAPER_TINT_APPROXIMATION_AR =
  'معاينة تقريبية على الشاشة فقط — تختلف الإضاءة المحيطة وشاشة الجهاز عن لون الورق الفعلي في المطبعة.';

export function blendHexOverPaperSwatch(inkHex: string, swatchHex: string): string {
  const parse = (h: string): readonly [number, number, number] => {
    const clean = h.replace('#', '');
    const n = Number.parseInt(clean.length === 6 ? clean : 'ffffff', 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  };
  const [ir, ig, ib] = parse(inkHex);
  const [pr, pg, pb] = parse(swatchHex);
  const r = Math.round((ir * pr) / 255);
  const g = Math.round((ig * pg) / 255);
  const b = Math.round((ib * pb) / 255);
  const hex2 = (v: number): string => v.toString(16).padStart(2, '0');
  return `#${hex2(r)}${hex2(g)}${hex2(b)}`;
}

/* ============================================================================
 * Roadmap #25 (Designers): Plan a Book Jacket Spread
 * ============================================================================ */

export interface BookJacketSpreadInput {
  readonly trimWidthMm: number;
  readonly trimHeightMm: number;
  readonly sheetCount: number; // leaves (pages / 2)
  readonly caliperMmPerSheet: number;
  readonly boardThicknessMm: number;
  readonly hingeWidthMm: number;
  readonly flapWidthMm: number;
  readonly bleedMm: number;
}

export interface BookJacketSpreadPlan {
  readonly spineWidthMm: number;
  readonly hingeWidthMm: number;
  readonly flapWidthMm: number;
  readonly trimWidthMm: number;
  readonly trimHeightMm: number;
  readonly bleedMm: number;
  readonly totalTrimWidthMm: number;
  readonly totalTrimHeightMm: number;
  readonly totalWithBleedWidthMm: number;
  readonly totalWithBleedHeightMm: number;
  readonly foldPositionsFromLeftTrimMm: readonly { readonly label: string; readonly xMm: number }[];
}

export function calculateBookJacketSpread(input: BookJacketSpreadInput): BookJacketSpreadPlan {
  const trimW = Math.max(80, input.trimWidthMm);
  const trimH = Math.max(100, input.trimHeightMm);
  const leaves = Math.max(4, Math.round(input.sheetCount));
  const caliper = Math.max(0.05, input.caliperMmPerSheet);
  const board = Math.max(0, input.boardThicknessMm);
  const hinge = Math.max(4, input.hingeWidthMm);
  const flap = Math.max(0, input.flapWidthMm);
  const bleed = Math.max(0, input.bleedMm);

  const spineWidthMm = Number((leaves * caliper + board * 2).toFixed(2));
  const totalTrimWidthMm = Number((flap + trimW + hinge + spineWidthMm + hinge + trimW + flap).toFixed(2));
  const totalTrimHeightMm = Number(trimH.toFixed(2));

  const x1 = flap;
  const x2 = flap + trimW;
  const x3 = x2 + hinge;
  const x4 = x3 + spineWidthMm;
  const x5 = x4 + hinge;
  const x6 = x5 + trimW;

  return {
    spineWidthMm,
    hingeWidthMm: hinge,
    flapWidthMm: flap,
    trimWidthMm: trimW,
    trimHeightMm: trimH,
    bleedMm: bleed,
    totalTrimWidthMm,
    totalTrimHeightMm,
    totalWithBleedWidthMm: Number((totalTrimWidthMm + bleed * 2).toFixed(2)),
    totalWithBleedHeightMm: Number((totalTrimHeightMm + bleed * 2).toFixed(2)),
    foldPositionsFromLeftTrimMm: [
      { label: 'Left Flap Fold', xMm: Number(x1.toFixed(2)) },
      { label: 'Back Hinge Start', xMm: Number(x2.toFixed(2)) },
      { label: 'Spine Left', xMm: Number(x3.toFixed(2)) },
      { label: 'Spine Right', xMm: Number(x4.toFixed(2)) },
      { label: 'Front Hinge End', xMm: Number(x5.toFixed(2)) },
      { label: 'Right Flap Fold', xMm: Number(x6.toFixed(2)) },
    ],
  };
}

/* ============================================================================
 * Roadmap #27 (Designers): Reconcile Variable Data (Mailing List vs Pages)
 * ============================================================================ */

export interface VariableDataReconciliationReport {
  readonly expectedRows: number;
  readonly generatedPages: number;
  readonly matchedCount: number;
  readonly missingIds: readonly string[];
  readonly duplicateIds: readonly string[];
  readonly oversetNames: readonly { readonly id: string; readonly name: string; readonly charLength: number }[];
  readonly readyToDispatch: boolean;
  readonly csvReport: string;
}

export function reconcileVariableDataMailingList(
  mailingListCsv: string,
  generatedPageTexts: readonly string[],
  maxNameChars = 32,
): VariableDataReconciliationReport {
  const rows = parseCsvRows(mailingListCsv);
  const startIdx = rows[0] !== undefined && /^(?:id|code|رقم)/i.test((rows[0][0] ?? '').trim()) ? 1 : 0;
  const records: { readonly id: string; readonly name: string }[] = [];

  for (let i = startIdx; i < rows.length; i += 1) {
    const r = rows[i];
    if (r === undefined) continue;
    const id = normalizeLocalizedDigits((r[0] ?? '').trim());
    const name = (r[1] ?? '').trim();
    if (id.length === 0 && name.length === 0) continue;
    records.push({ id: id || `ROW-${String(i)}`, name });
  }

  const seenIds = new Set<string>();
  const duplicateSet = new Set<string>();
  const missingIds: string[] = [];
  const oversetNames: { readonly id: string; readonly name: string; readonly charLength: number }[] = [];
  let matchedCount = 0;

  const normPages = generatedPageTexts.map((t) => normalizeLocalizedDigits(t.normalize('NFKC')).toLowerCase());

  records.forEach((rec, idx) => {
    const key = rec.id.toUpperCase();
    if (seenIds.has(key)) duplicateSet.add(rec.id);
    else seenIds.add(key);

    if (rec.name.length > maxNameChars) {
      oversetNames.push({ id: rec.id, name: rec.name, charLength: rec.name.length });
    }

    const pageText = normPages[idx] ?? '';
    if (pageText.includes(rec.id.toLowerCase()) || (rec.name.length >= 3 && pageText.includes(rec.name.toLowerCase()))) {
      matchedCount += 1;
    } else {
      missingIds.push(rec.id);
    }
  });

  const duplicateIds = Array.from(duplicateSet);
  const csvLines = ['Issue,ID,Detail'];
  for (const id of missingIds) csvLines.push(['MISSING_ON_PAGE', safeCsv(id), 'Not found on corresponding generated page'].join(','));
  for (const id of duplicateIds) csvLines.push(['DUPLICATE_ID', safeCsv(id), 'Appears more than once in mailing list'].join(','));
  for (const ov of oversetNames) csvLines.push(['OVERSET_NAME', safeCsv(ov.id), `${safeCsv(ov.name)} (${String(ov.charLength)} chars > ${String(maxNameChars)})`].join(','));

  return {
    expectedRows: records.length,
    generatedPages: generatedPageTexts.length,
    matchedCount,
    missingIds,
    duplicateIds,
    oversetNames,
    readyToDispatch: records.length > 0 && missingIds.length === 0 && duplicateIds.length === 0 && oversetNames.length === 0,
    csvReport: csvLines.join('\n'),
  };
}

/* ============================================================================
 * Roadmap #28 (Designers): Prepare a Braille Overlay (Trim & Fold Intersections)
 * ============================================================================ */

export interface BrailleRegionBoxMm {
  readonly id: string;
  readonly label: string;
  readonly xMm: number;
  readonly yMm: number;
  readonly widthMm: number;
  readonly heightMm: number;
}

export interface BrailleOverlayAuditIssue {
  readonly regionLabel: string;
  readonly kind: 'trim-clearance' | 'fold-intersection';
  readonly detailEn: string;
  readonly detailAr: string;
}

export interface BrailleOverlayAuditReport {
  readonly regionCount: number;
  readonly issues: readonly BrailleOverlayAuditIssue[];
  readonly passedGeometry: boolean;
  readonly specialistDisclaimerEn: string;
  readonly specialistDisclaimerAr: string;
}

export function auditBrailleOverlayIntersections(
  regions: readonly BrailleRegionBoxMm[],
  trimWidthMm: number,
  trimHeightMm: number,
  verticalFoldPositionsMm: readonly number[],
  minClearanceMm = 5,
): BrailleOverlayAuditReport {
  const issues: BrailleOverlayAuditIssue[] = [];
  const safe = Math.max(2, minClearanceMm);

  for (const r of regions) {
    const right = r.xMm + r.widthMm;
    const bottom = r.yMm + r.heightMm;
    if (r.xMm < safe || r.yMm < safe || trimWidthMm - right < safe || trimHeightMm - bottom < safe) {
      issues.push({
        regionLabel: r.label,
        kind: 'trim-clearance',
        detailEn: `Braille zone "${r.label}" sits within ${String(safe)} mm of the trim edge.`,
        detailAr: `منطقة برايل «${r.label}» أقرب من ${String(safe)} مم لحافة القص.`,
      });
    }
    for (const foldX of verticalFoldPositionsMm) {
      if (foldX >= r.xMm - 2 && foldX <= right + 2) {
        issues.push({
          regionLabel: r.label,
          kind: 'fold-intersection',
          detailEn: `Braille zone "${r.label}" crosses or touches fold line at ${String(foldX)} mm.`,
          detailAr: `منطقة برايل «${r.label}» تتقاطع مع خط الطي عند ${String(foldX)} مم.`,
        });
      }
    }
  }

  return {
    regionCount: regions.length,
    issues,
    passedGeometry: regions.length > 0 && issues.length === 0,
    specialistDisclaimerEn:
      'Placement geometry check only — Braille transcription accuracy, Marburg Medium dot spacing, and tactile approval must be verified by a certified Braille specialist.',
    specialistDisclaimerAr:
      'هذا فحص هندسي للموقع فقط — يجب اعتماد دقة التحويل إلى برايل ومقاسات النقاط البارزة وجودة اللمس عبر مختص معتمد في برايل.',
  };
}

/* ============================================================================
 * Roadmap #29 (Designers): Preview Alternate Languages by Matching Image Anchors
 * ============================================================================ */

export interface LanguageProofAnchor {
  readonly anchorId: string;
  readonly pageNumber1: number;
  readonly captionLines: number;
  readonly maxAllowedLines: number;
  readonly captionText: string;
}

export interface AlternateLanguageAnchorDiff {
  readonly anchorId: string;
  readonly basePage1: number;
  readonly altPage1: number | null;
  readonly lineDelta: number;
  readonly clippedCaption: boolean;
  readonly noteEn: string;
  readonly noteAr: string;
}

export interface AlternateLanguageSyncReport {
  readonly matchedAnchors: number;
  readonly clippedCaptionCount: number;
  readonly diffs: readonly AlternateLanguageAnchorDiff[];
}

export function compareAlternateLanguageProofs(
  baseAnchors: readonly LanguageProofAnchor[],
  altAnchors: readonly LanguageProofAnchor[],
): AlternateLanguageSyncReport {
  const altMap = new Map(altAnchors.map((a) => [a.anchorId, a]));
  const diffs: AlternateLanguageAnchorDiff[] = [];
  let matchedAnchors = 0;

  for (const base of baseAnchors) {
    const alt = altMap.get(base.anchorId);
    if (alt === undefined) {
      diffs.push({
        anchorId: base.anchorId,
        basePage1: base.pageNumber1,
        altPage1: null,
        lineDelta: 0,
        clippedCaption: false,
        noteEn: `Image anchor "${base.anchorId}" missing in alternate language proof.`,
        noteAr: `مرساة الصورة «${base.anchorId}» غير موجودة في النسخة اللغوية البديلة.`,
      });
      continue;
    }
    matchedAnchors += 1;
    const lineDelta = alt.captionLines - base.captionLines;
    const clippedCaption = alt.captionLines > alt.maxAllowedLines;
    diffs.push({
      anchorId: base.anchorId,
      basePage1: base.pageNumber1,
      altPage1: alt.pageNumber1,
      lineDelta,
      clippedCaption,
      noteEn: clippedCaption
        ? `Clipped caption (${String(alt.captionLines)}/${String(alt.maxAllowedLines)} lines, ${lineDelta >= 0 ? '+' : ''}${String(lineDelta)} vs base).`
        : `Synced (p.${String(base.pageNumber1)} ↔ p.${String(alt.pageNumber1)}, line delta ${lineDelta >= 0 ? '+' : ''}${String(lineDelta)}).`,
      noteAr: clippedCaption
        ? `تسمية مقصوصة (${String(alt.captionLines)} من ${String(alt.maxAllowedLines)} سطر، فرق ${lineDelta >= 0 ? '+' : ''}${String(lineDelta)}).`
        : `متطابق (ص ${String(base.pageNumber1)} ↔ ص ${String(alt.pageNumber1)}، فرق الأسطر ${lineDelta >= 0 ? '+' : ''}${String(lineDelta)}).`,
    });
  }

  return {
    matchedAnchors,
    clippedCaptionCount: diffs.filter((d) => d.clippedCaption).length,
    diffs,
  };
}

/* ============================================================================
 * Roadmap #30 (Designers): Press Correction Pin Types
 * ============================================================================ */

export interface PressCorrectionPin {
  readonly pinNumber: number;
  readonly pageNumber1: number;
  readonly xRatio: number; // 0..1
  readonly yRatio: number; // 0..1
  readonly instruction: string;
}

/* ============================================================================
 * Roadmap #31 (Designers): Physical Sign-Off Record (Separate Local Job Folder)
 * ============================================================================ */

export interface PhysicalSignOffInput {
  readonly jobCode: string;
  readonly paperReference: string;
  readonly proofDateIso: string;
  readonly approvedBy: string;
  readonly pressNotes: string;
  readonly samplePhotoFileName: string;
}

export interface PhysicalSignOffRecord extends PhysicalSignOffInput {
  readonly storedSeparatelyFromClientPdf: true;
  readonly recordedAtIso: string;
}

export function buildPhysicalSignOffRecord(input: PhysicalSignOffInput): PhysicalSignOffRecord {
  return {
    jobCode: input.jobCode.trim() || 'JOB-2026',
    paperReference: input.paperReference.trim() || 'Uncoated 150 gsm',
    proofDateIso: input.proofDateIso.trim() || new Date().toISOString().slice(0, 10),
    approvedBy: input.approvedBy.trim() || 'Press Supervisor',
    pressNotes: input.pressNotes.trim(),
    samplePhotoFileName: input.samplePhotoFileName.trim() || 'sample-photo.jpg',
    storedSeparatelyFromClientPdf: true,
    recordedAtIso: new Date().toISOString(),
  };
}
