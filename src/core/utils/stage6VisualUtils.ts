import { TOOL_REGISTRY } from '../registry/toolRegistry';

/* ============================================================================
 * Suggestion 72: Two-Tier Tool Catalog Counts (Primary Tools vs. Sub-Modes)
 * ============================================================================ */

export interface ToolCatalogCounts {
  readonly primaryCount: number;
  readonly subModeCount: number;
  readonly totalRegisteredCount: number;
}

export function getToolCatalogCounts(isDesktopRuntime: boolean): ToolCatalogCounts {
  const available = TOOL_REGISTRY.filter((t) => t.desktopOnly !== true || isDesktopRuntime);
  const primaryCount = available.filter((t) => t.foldedInto === undefined).length;
  const subModeCount = available.length - primaryCount;
  return {
    primaryCount,
    subModeCount,
    totalRegisteredCount: available.length,
  };
}

/* ============================================================================
 * Suggestion 73: Fixed-Scale Neutral Thumbnail Paper-Size Classifier
 * ============================================================================ */

export interface PaperSizeBadgeInfo {
  readonly standardName: string; // e.g. "A4", "A3", "Letter", "Custom"
  readonly orientation: 'portrait' | 'landscape' | 'square';
  readonly badgeEn: string;
  readonly badgeAr: string;
}

function near(a: number, b: number, tol = 5): boolean {
  return Math.abs(a - b) <= tol;
}

export function classifyPaperSizeBadge(widthMm: number, heightMm: number): PaperSizeBadgeInfo {
  const shortSide = Math.min(widthMm, heightMm);
  const longSide = Math.max(widthMm, heightMm);
  const orientation: PaperSizeBadgeInfo['orientation'] =
    Math.abs(widthMm - heightMm) <= 2 ? 'square' : widthMm > heightMm ? 'landscape' : 'portrait';

  let standardName = `${String(Math.round(widthMm))}×${String(Math.round(heightMm))} mm`;
  if (near(shortSide, 210) && near(longSide, 297)) standardName = 'A4';
  else if (near(shortSide, 297) && near(longSide, 420)) standardName = 'A3';
  else if (near(shortSide, 148) && near(longSide, 210)) standardName = 'A5';
  else if (near(shortSide, 216) && near(longSide, 279)) standardName = 'Letter';
  else if (near(shortSide, 216) && near(longSide, 356)) standardName = 'Legal';

  const oriEn = orientation === 'landscape' ? 'Landscape' : orientation === 'portrait' ? 'Portrait' : 'Square';
  const oriAr = orientation === 'landscape' ? 'أفقي' : orientation === 'portrait' ? 'رأسي' : 'مربع';
  return {
    standardName,
    orientation,
    badgeEn: `${standardName} ${oriEn}`,
    badgeAr: `${standardName} ${oriAr}`,
  };
}

/* ============================================================================
 * Suggestion 75: Size Comparison with Exact Byte Diff When Zero Savings
 * ============================================================================ */

export interface SizeDeltaSummary {
  readonly savedBytes: number;
  readonly exactDeltaBytes: number; // result - original
  readonly hasSavings: boolean;
  readonly labelEn: string;
  readonly labelAr: string;
}

export function describeExactSizeDelta(originalBytes: number, resultBytes: number): SizeDeltaSummary {
  const exactDeltaBytes = resultBytes - originalBytes;
  const savedBytes = Math.max(0, originalBytes - resultBytes);
  const hasSavings = savedBytes > 0;

  if (hasSavings) {
    const pct = Math.round((savedBytes / Math.max(1, originalBytes)) * 100);
    return {
      savedBytes,
      exactDeltaBytes,
      hasSavings: true,
      labelEn: `Saved ${savedBytes.toLocaleString('en-US')} bytes (-${String(pct)}%)`,
      labelAr: `تم توفير ${savedBytes.toLocaleString('en-US')} بايت (-${String(pct)}%)`,
    };
  }

  const sign = exactDeltaBytes > 0 ? '+' : '';
  return {
    savedBytes: 0,
    exactDeltaBytes,
    hasSavings: false,
    labelEn: `No size reduction (${sign}${exactDeltaBytes.toLocaleString('en-US')} bytes difference)`,
    labelAr: `لم يحدث توفير في الحجم (الفرق: ${sign}${exactDeltaBytes.toLocaleString('en-US')} بايت)`,
  };
}

/* ============================================================================
 * Suggestion 76: Clickable Quality-Issue Map Strip
 * ============================================================================ */

export interface QualityMapMarker {
  readonly pageNumber1: number;
  readonly severity: 'ok' | 'warn' | 'fail';
  readonly issueCount: number;
  readonly summary: string;
}

export function buildQualityIssueMap(
  totalPages: number,
  issues: readonly { readonly pageNumber1: number; readonly severity: 'warn' | 'fail'; readonly label: string }[],
): readonly QualityMapMarker[] {
  const safeTotal = Math.max(1, Math.min(200, totalPages));
  const byPage = new Map<number, { severity: 'warn' | 'fail'; labels: string[] }>();

  for (const iss of issues) {
    const pg = Math.max(1, Math.min(safeTotal, Math.round(iss.pageNumber1)));
    const cur = byPage.get(pg);
    if (cur === undefined) {
      byPage.set(pg, { severity: iss.severity, labels: [iss.label] });
    } else {
      if (iss.severity === 'fail') cur.severity = 'fail';
      cur.labels.push(iss.label);
    }
  }

  const out: QualityMapMarker[] = [];
  for (let p = 1; p <= safeTotal; p += 1) {
    const hit = byPage.get(p);
    if (hit === undefined) {
      out.push({ pageNumber1: p, severity: 'ok', issueCount: 0, summary: `Page ${String(p)}: OK` });
    } else {
      out.push({
        pageNumber1: p,
        severity: hit.severity,
        issueCount: hit.labels.length,
        summary: `Page ${String(p)}: ${hit.labels.join('; ')}`,
      });
    }
  }
  return out;
}
