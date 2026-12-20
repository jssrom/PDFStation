import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFName,
  PDFRawStream,
  PageSizes,
  StandardFonts,
  rgb,
} from 'pdf-lib';
import type { OutputArtifact } from '../../types';
import { ensurePageContents } from '../../utils/pageGeometry';
import { getLocalIsoDate, sanitizeFileName } from '../../utils/securityUtils';

const MM_TO_PT = 72 / 25.4;

function toIndependentBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

export interface ArabicTypographyLintIssue {
  readonly kind: 'latin-punctuation-in-arabic' | 'mixed-digit-systems' | 'excessive-tatweel' | 'reversed-brackets';
  readonly count: number;
  readonly sample: string;
  readonly messageEn: string;
  readonly messageAr: string;
}

export interface ArabicTypographyLintReport {
  readonly passed: boolean;
  readonly issues: readonly ArabicTypographyLintIssue[];
  readonly westernDigitCount: number;
  readonly arabicIndicDigitCount: number;
}

export function lintArabicTypographyAndDigits(rawText: string): ArabicTypographyLintReport {
  const issues: ArabicTypographyLintIssue[] = [];

  const withoutUrls = rawText.replace(/https?:\/\/\S+/gi, ' ');
  const latinPunctHits = withoutUrls.match(/(?:[\u0600-\u06FF]\s*[,?;]|[,?;]\s*[\u0600-\u06FF])/g) ?? [];
  if (latinPunctHits.length > 0) {
    issues.push({
      kind: 'latin-punctuation-in-arabic',
      count: latinPunctHits.length,
      sample: latinPunctHits.slice(0, 4).join(' | '),
      messageEn: `${String(latinPunctHits.length)} Latin punctuation mark(s) (, ? ;) found inside Arabic text — use Arabic ، ؟ ؛ instead.`,
      messageAr: `تم رصد ${String(latinPunctHits.length)} علامة ترقيم لاتينية (, ? ;) داخل النص العربي — استبدلها بـ (، ؟ ؛).`,
    });
  }

  const westernDigitCount = (rawText.match(/[0-9]+/g) ?? []).length;
  const arabicIndicDigitCount = (rawText.match(/[\u0660-\u0669]+/g) ?? []).length;
  if (westernDigitCount > 0 && arabicIndicDigitCount > 0) {
    issues.push({
      kind: 'mixed-digit-systems',
      count: Math.min(westernDigitCount, arabicIndicDigitCount),
      sample: `${String(westernDigitCount)} Western vs ${String(arabicIndicDigitCount)} Arabic-Indic`,
      messageEn: `Mixed digit systems detected (${String(westernDigitCount)} Western runs and ${String(arabicIndicDigitCount)} Arabic-Indic runs).`,
      messageAr: `خلط بين الأرقام الغربية (${String(westernDigitCount)}) والعربية الهندية (${String(arabicIndicDigitCount)}) في نفس المستند.`,
    });
  }

  const heavyTatweel = rawText.match(/\u0640{3,}/g) ?? [];
  if (heavyTatweel.length > 0) {
    issues.push({
      kind: 'excessive-tatweel',
      count: heavyTatweel.length,
      sample: heavyTatweel.slice(0, 3).join(' '),
      messageEn: `${String(heavyTatweel.length)} heavily stretched tatweel run(s) (ـ) may break press justification.`,
      messageAr: `تم رصد ${String(heavyTatweel.length)} موضع تطويل مفرط (ـ) قد يشوّه الضبط عند الطباعة.`,
    });
  }

  const revBrackets = rawText.match(/(?:\)[\u0600-\u06FF\s]{2,}\(|»[\u0600-\u06FF\s]{2,}«)/g) ?? [];
  if (revBrackets.length > 0) {
    issues.push({
      kind: 'reversed-brackets',
      count: revBrackets.length,
      sample: revBrackets.slice(0, 3).join(' | '),
      messageEn: `${String(revBrackets.length)} reversed bracket pair(s) facing the wrong way around Arabic text.`,
      messageAr: `تم رصد ${String(revBrackets.length)} قوس معكوس الاتجاه حول النص العربي.`,
    });
  }

  return {
    passed: issues.length === 0,
    issues,
    westernDigitCount,
    arabicIndicDigitCount,
  };
}

export interface SpotColourEntry {
  readonly name: string;
  readonly normalizedFamily: string;
  readonly pages: readonly number[];
}

export interface SpotColourDuplicatePair {
  readonly canonicalName: string;
  readonly duplicateName: string;
}

export interface SpotColourAuditAndMergeResult {
  readonly spots: readonly SpotColourEntry[];
  readonly duplicatePairs: readonly SpotColourDuplicatePair[];
  readonly mergedCount: number;
  readonly cleanedArtifact?: OutputArtifact;
}

export function normalizeSpotColourBaseKey(spotName: string): string {
  return spotName
    .trim()
    .toUpperCase()
    .replace(/\s+/g, ' ')
    .replace(/\b(?:CVC|CVU|CV|EC|PC|CP|UP|C|U|M)\b$/g, '')
    .trim();
}

export async function inventoryAndMergeSpotColours(
  pdfBuffer: ArrayBuffer,
  applyMerge = false,
  outputBaseName = 'spot-cleaned',
): Promise<SpotColourAuditAndMergeResult> {
  const doc = await PDFDocument.load(new Uint8Array(pdfBuffer), {
    ignoreEncryption: true,
    updateMetadata: false,
    throwOnInvalidObject: false,
  });

  const pagesBySpot = new Map<string, Set<number>>();
  const colorSpaceArrays: { readonly arr: PDFArray; readonly nameIndex: number; readonly spotName: string }[] = [];

  const inspectResourcesSpots = (res: PDFDict, pageNum1: number, depth: number): void => {
    if (depth > 4) return;
    const csRaw = res.get(PDFName.of('ColorSpace'));
    const csDict = csRaw !== undefined ? doc.context.lookup(csRaw) : undefined;
    if (csDict instanceof PDFDict) {
      for (const [, val] of csDict.entries()) {
        const csObj = doc.context.lookup(val);
        if (!(csObj instanceof PDFArray) || csObj.size() < 2) continue;
        const csType = csObj.get(0);
        if (csType === PDFName.of('Separation')) {
          const nmObj = csObj.get(1);
          if (nmObj instanceof PDFName) {
            const nm = nmObj.decodeText();
            if (nm !== 'All' && nm !== 'None') {
              const set = pagesBySpot.get(nm) ?? new Set<number>();
              set.add(pageNum1);
              pagesBySpot.set(nm, set);
              colorSpaceArrays.push({ arr: csObj, nameIndex: 1, spotName: nm });
            }
          }
        } else if (csType === PDFName.of('DeviceN')) {
          const namesObj = csObj.get(1);
          const namesArr = doc.context.lookup(namesObj);
          if (namesArr instanceof PDFArray) {
            for (let i = 0; i < namesArr.size(); i += 1) {
              const nmObj = namesArr.get(i);
              if (nmObj instanceof PDFName) {
                const nm = nmObj.decodeText();
                if (!['Cyan', 'Magenta', 'Yellow', 'Black', 'All', 'None'].includes(nm)) {
                  const set = pagesBySpot.get(nm) ?? new Set<number>();
                  set.add(pageNum1);
                  pagesBySpot.set(nm, set);
                  colorSpaceArrays.push({ arr: namesArr, nameIndex: i, spotName: nm });
                }
              }
            }
          }
        }
      }
    }
    const xObjRaw = res.get(PDFName.of('XObject'));
    const xObjDict = xObjRaw !== undefined ? doc.context.lookup(xObjRaw) : undefined;
    if (xObjDict instanceof PDFDict) {
      for (const [, xRef] of xObjDict.entries()) {
        const xObj = doc.context.lookup(xRef);
        if (xObj instanceof PDFRawStream && xObj.dict.get(PDFName.of('Subtype')) === PDFName.of('Form')) {
          const subResRaw = xObj.dict.get(PDFName.of('Resources'));
          const subRes = subResRaw !== undefined ? doc.context.lookup(subResRaw) : undefined;
          if (subRes instanceof PDFDict) inspectResourcesSpots(subRes, pageNum1, depth + 1);
        }
      }
    }
  };

  const pages = doc.getPages();
  for (let pIdx = 0; pIdx < pages.length; pIdx += 1) {
    const pg = pages[pIdx];
    if (pg === undefined) continue;
    inspectResourcesSpots(pg.node.normalizedEntries().Resources, pIdx + 1, 0);
  }

  const spots: SpotColourEntry[] = Array.from(pagesBySpot.entries()).map(([name, pgSet]) => ({
    name,
    normalizedFamily: normalizeSpotColourBaseKey(name),
    pages: Array.from(pgSet).sort((a, b) => a - b),
  }));

  const canonicalByFamily = new Map<string, string>();
  const duplicatePairs: SpotColourDuplicatePair[] = [];
  const mergeMap = new Map<string, string>();

  for (const s of spots) {
    const existing = canonicalByFamily.get(s.normalizedFamily);
    if (existing === undefined) {
      canonicalByFamily.set(s.normalizedFamily, s.name);
    } else if (existing !== s.name) {
      duplicatePairs.push({ canonicalName: existing, duplicateName: s.name });
      mergeMap.set(s.name, existing);
    }
  }

  let mergedCount = 0;
  let cleanedArtifact: OutputArtifact | undefined;

  if (applyMerge && mergeMap.size > 0) {
    for (const ref of colorSpaceArrays) {
      const canonical = mergeMap.get(ref.spotName);
      if (canonical !== undefined) {
        ref.arr.set(ref.nameIndex, PDFName.of(canonical));
        mergedCount += 1;
      }
    }
    const saved = await doc.save({ useObjectStreams: true });
    cleanedArtifact = {
      fileName: sanitizeFileName(`${outputBaseName.replace(/\.pdf$/i, '')}-spots-merged`, '.pdf'),
      mimeType: 'application/pdf',
      byteLength: saved.byteLength,
      buffer: toIndependentBuffer(saved),
    };
  }

  return {
    spots,
    duplicatePairs,
    mergedCount,
    ...(cleanedArtifact !== undefined ? { cleanedArtifact } : {}),
  };
}

export interface BoxMm {
  readonly label: string;
  readonly xMm: number;
  readonly yMm: number;
  readonly widthMm: number;
  readonly heightMm: number;
}

export interface SafeZoneViolation {
  readonly itemLabel: string;
  readonly edge: 'left' | 'right' | 'top' | 'bottom';
  readonly clearanceMm: number;
  readonly requiredMm: number;
}

export function auditDielineSafeZoneProximity(
  dielineBoxMm: BoxMm,
  artworkItemsMm: readonly BoxMm[],
  minSafeMarginMm = 3,
): { readonly passed: boolean; readonly violations: readonly SafeZoneViolation[] } {
  const violations: SafeZoneViolation[] = [];
  const dieRight = dielineBoxMm.xMm + dielineBoxMm.widthMm;
  const dieTop = dielineBoxMm.yMm + dielineBoxMm.heightMm;

  for (const item of artworkItemsMm) {
    const checks: readonly { readonly edge: SafeZoneViolation['edge']; readonly clr: number }[] = [
      { edge: 'left', clr: item.xMm - dielineBoxMm.xMm },
      { edge: 'right', clr: dieRight - (item.xMm + item.widthMm) },
      { edge: 'bottom', clr: item.yMm - dielineBoxMm.yMm },
      { edge: 'top', clr: dieTop - (item.yMm + item.heightMm) },
    ];
    for (const c of checks) {
      if (c.clr < minSafeMarginMm) {
        violations.push({
          itemLabel: item.label,
          edge: c.edge,
          clearanceMm: Number(c.clr.toFixed(2)),
          requiredMm: minSafeMarginMm,
        });
      }
    }
  }
  return { passed: violations.length === 0, violations };
}

export interface BarcodePrintSpec {
  readonly kind: 'qr' | 'ean13' | 'code128';
  readonly printedWidthMm: number;
  readonly moduleCount: number;
  readonly quietZoneMm: number;
  readonly foregroundHex: string;
  readonly backgroundHex: string;
}

export interface BarcodePrintAuditResult {
  readonly passed: boolean;
  readonly moduleWidthMm: number;
  readonly minQuietZoneMm: number;
  readonly contrastRatio: number;
  readonly issues: readonly string[];
}

function relativeLuminanceFromHex(hex: string): number | null {
  const clean = hex.replace('#', '').trim();
  if (!/^(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(clean)) return null;
  const full = clean.length === 3 ? clean.split('').map((c) => `${c}${c}`).join('') : clean;
  const r = Number.parseInt(full.slice(0, 2), 16) / 255;
  const g = Number.parseInt(full.slice(2, 4), 16) / 255;
  const b = Number.parseInt(full.slice(4, 6), 16) / 255;
  const lin = (c: number): number => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

export function auditQrBarcodePrintQuality(spec: BarcodePrintSpec): BarcodePrintAuditResult {
  const moduleWidthMm = Number((spec.printedWidthMm / Math.max(1, spec.moduleCount)).toFixed(3));
  const minModuleMm = spec.kind === 'qr' ? 0.25 : 0.264;
  const minQuietZoneMm = Number((spec.kind === 'qr' ? moduleWidthMm * 4 : moduleWidthMm * 9).toFixed(2));
  const lumFg = relativeLuminanceFromHex(spec.foregroundHex);
  const lumBg = relativeLuminanceFromHex(spec.backgroundHex);
  const contrastRatio =
    lumFg !== null && lumBg !== null
      ? Number(((Math.max(lumFg, lumBg) + 0.05) / (Math.min(lumFg, lumBg) + 0.05)).toFixed(2))
      : 0;

  const issues: string[] = [];
  if (moduleWidthMm < minModuleMm) {
    issues.push(`Module width ${String(moduleWidthMm)} mm is below ${String(minModuleMm)} mm minimum for reliable paper scanning.`);
  }
  if (spec.quietZoneMm < minQuietZoneMm) {
    issues.push(`Quiet zone ${String(spec.quietZoneMm)} mm is narrower than required ${String(minQuietZoneMm)} mm.`);
  }
  if (lumFg === null || lumBg === null) {
    issues.push('Invalid hex colour specified for foreground or background.');
  } else {
    if (lumFg >= lumBg) {
      issues.push('Inverted light-on-dark barcode polarity fails many retail/laser scanners — print dark bars on a light background.');
    }
    if (contrastRatio < 4.5) {
      issues.push(`Foreground/background contrast ${String(contrastRatio)}:1 is below 4.5:1 scan threshold.`);
    }
  }

  return {
    passed: issues.length === 0,
    moduleWidthMm,
    minQuietZoneMm,
    contrastRatio,
    issues,
  };
}

export type ColourBlindMode = 'protanopia' | 'deuteranopia' | 'tritanopia';

const CVD_MATRICES: Readonly<Record<ColourBlindMode, readonly number[]>> = {
  protanopia: [0.567, 0.433, 0, 0.558, 0.442, 0, 0, 0.242, 0.758],
  deuteranopia: [0.625, 0.375, 0, 0.7, 0.3, 0, 0, 0.3, 0.7],
  tritanopia: [0.95, 0.05, 0, 0, 0.433, 0.567, 0, 0.475, 0.525],
};

export function simulateColourBlindnessRgba(
  rgba: Uint8ClampedArray,
  mode: ColourBlindMode,
): Uint8ClampedArray {
  const m = CVD_MATRICES[mode];
  const out = new Uint8ClampedArray(rgba.length);
  for (let i = 0; i < rgba.length; i += 4) {
    const r = rgba[i] ?? 0;
    const g = rgba[i + 1] ?? 0;
    const b = rgba[i + 2] ?? 0;
    out[i] = Math.min(255, Math.max(0, Math.round(r * (m[0] ?? 1) + g * (m[1] ?? 0) + b * (m[2] ?? 0))));
    out[i + 1] = Math.min(255, Math.max(0, Math.round(r * (m[3] ?? 0) + g * (m[4] ?? 1) + b * (m[5] ?? 0))));
    out[i + 2] = Math.min(255, Math.max(0, Math.round(r * (m[6] ?? 0) + g * (m[7] ?? 0) + b * (m[8] ?? 1))));
    out[i + 3] = rgba[i + 3] ?? 255;
  }
  return out;
}

export type ClientMockupPreset = 'desk-a4' | 'book-cover' | 'wall-poster' | 'phone-screen';

export async function exportClientMockupPreviewPdf(
  sourceBuffer: ArrayBuffer,
  preset: ClientMockupPreset,
  outputBaseName = 'client-mockup',
): Promise<OutputArtifact> {
  const srcDoc = await PDFDocument.load(new Uint8Array(sourceBuffer), { ignoreEncryption: true, updateMetadata: false });
  const outDoc = await PDFDocument.create();
  const font = await outDoc.embedFont(StandardFonts.HelveticaBold);
  const page = outDoc.addPage([PageSizes.A4[1], PageSizes.A4[0]]);
  const { width, height } = page.getSize();

  const bg =
    preset === 'desk-a4'
      ? rgb(0.92, 0.91, 0.88)
      : preset === 'wall-poster'
        ? rgb(0.94, 0.95, 0.97)
        : preset === 'book-cover'
          ? rgb(0.14, 0.16, 0.24)
          : rgb(0.08, 0.1, 0.18);
  page.drawRectangle({ x: 0, y: 0, width, height, color: bg });

  const firstSrc = srcDoc.getPages()[0];
  if (firstSrc !== undefined) {
    ensurePageContents(firstSrc);
    const emb = await outDoc.embedPage(firstSrc);
    const maxW = preset === 'phone-screen' ? 210 : preset === 'book-cover' ? 280 : 340;
    const maxH = height - 130;
    const fitScale = Math.min(maxW / Math.max(1, emb.width), maxH / Math.max(1, emb.height));
    const frameW = emb.width * fitScale;
    const frameH = emb.height * fitScale;
    const fx = (width - frameW) / 2;
    const fy = (height - frameH) / 2 - 10;

    page.drawRectangle({ x: fx + 8, y: fy - 8, width: frameW, height: frameH, color: rgb(0, 0, 0), opacity: 0.18 });
    if (preset === 'phone-screen') {
      page.drawRectangle({ x: fx - 12, y: fy - 24, width: frameW + 24, height: frameH + 48, color: rgb(0.06, 0.07, 0.1), borderColor: rgb(0.35, 0.4, 0.5), borderWidth: 1.5 });
    } else if (preset === 'book-cover') {
      page.drawRectangle({ x: fx - 16, y: fy, width: 16, height: frameH, color: rgb(0.24, 0.22, 0.35) });
    } else if (preset === 'wall-poster') {
      page.drawRectangle({ x: fx - 14, y: fy - 14, width: frameW + 28, height: frameH + 28, color: rgb(1, 1, 1), borderColor: rgb(0.15, 0.15, 0.18), borderWidth: 6 });
    }
    page.drawRectangle({ x: fx, y: fy, width: frameW, height: frameH, color: rgb(1, 1, 1) });
    page.drawPage(emb, { x: fx, y: fy, width: frameW, height: frameH });
  }

  const labelColor = preset === 'book-cover' || preset === 'phone-screen' ? rgb(0.95, 0.96, 1) : rgb(0.15, 0.18, 0.26);
  page.drawText(`Client Approval Mockup — ${preset.toUpperCase()} (${getLocalIsoDate()})`, {
    x: 36,
    y: height - 34,
    size: 11,
    font,
    color: labelColor,
  });

  const saved = await outDoc.save({ useObjectStreams: true });
  return {
    fileName: sanitizeFileName(`${outputBaseName.replace(/\.pdf$/i, '')}-${preset}`, '.pdf'),
    mimeType: 'application/pdf',
    byteLength: saved.byteLength,
    buffer: toIndependentBuffer(saved),
  };
}

export type SocialPresetKind = 'instagram-carousel' | 'instagram-story' | 'linkedin-carousel';

export const SOCIAL_PRESET_SPECS: Readonly<
  Record<SocialPresetKind, { readonly pxW: number; readonly pxH: number; readonly safeMarginPx: number }>
> = {
  'instagram-carousel': { pxW: 1080, pxH: 1350, safeMarginPx: 72 },
  'instagram-story': { pxW: 1080, pxH: 1920, safeMarginPx: 140 },
  'linkedin-carousel': { pxW: 1080, pxH: 1080, safeMarginPx: 64 },
};

export async function exportSocialMediaPresetPdf(
  sourceBuffer: ArrayBuffer,
  preset: SocialPresetKind,
  showSafeGuides = true,
  outputBaseName = 'social-export',
): Promise<OutputArtifact> {
  const spec = SOCIAL_PRESET_SPECS[preset];
  const ptScale = 0.5;
  const pageW = spec.pxW * ptScale;
  const pageH = spec.pxH * ptScale;
  const safeM = spec.safeMarginPx * ptScale;

  const srcDoc = await PDFDocument.load(new Uint8Array(sourceBuffer), { ignoreEncryption: true, updateMetadata: false });
  const outDoc = await PDFDocument.create();

  for (const srcPage of srcDoc.getPages()) {
    ensurePageContents(srcPage);
    const emb = await outDoc.embedPage(srcPage);
    const outPage = outDoc.addPage([pageW, pageH]);
    outPage.drawRectangle({ x: 0, y: 0, width: pageW, height: pageH, color: rgb(1, 1, 1) });
    const innerW = pageW - safeM * 2;
    const innerH = pageH - safeM * 2;
    const scale = Math.min(innerW / Math.max(1, emb.width), innerH / Math.max(1, emb.height));
    const drawW = emb.width * scale;
    const drawH = emb.height * scale;
    outPage.drawPage(emb, {
      x: (pageW - drawW) / 2,
      y: (pageH - drawH) / 2,
      width: drawW,
      height: drawH,
    });
    if (showSafeGuides) {
      outPage.drawRectangle({
        x: safeM,
        y: safeM,
        width: innerW,
        height: innerH,
        borderColor: rgb(0.41, 0.21, 0.87),
        borderWidth: 0.75,
        borderDashArray: [4, 3],
      });
    }
  }

  const saved = await outDoc.save({ useObjectStreams: true });
  return {
    fileName: sanitizeFileName(`${outputBaseName.replace(/\.pdf$/i, '')}-${preset}`, '.pdf'),
    mimeType: 'application/pdf',
    byteLength: saved.byteLength,
    buffer: toIndependentBuffer(saved),
  };
}

export interface BrochureFoldSpec {
  readonly foldType: 'tri-fold' | 'z-fold';
  readonly sheetWidthMm: number;
  readonly panelWidthsMm: readonly [number, number, number];
  readonly isRtlArabic: boolean;
}

export interface BrochureFoldAuditResult {
  readonly passed: boolean;
  readonly foldPositionsMm: readonly [number, number];
  readonly panelOrderLabels: readonly [string, string, string];
  readonly warnings: readonly string[];
}

export function auditBrochureFoldLayout(spec: BrochureFoldSpec): BrochureFoldAuditResult {
  const [p1, p2, p3] = spec.panelWidthsMm;
  const sum = Number((p1 + p2 + p3).toFixed(1));
  const warnings: string[] = [];

  if (Math.abs(sum - spec.sheetWidthMm) > 1.5) {
    warnings.push(`Panel widths sum to ${String(sum)} mm instead of sheet width ${String(spec.sheetWidthMm)} mm.`);
  }

  if (spec.foldType === 'tri-fold') {
    const insideFlap = spec.isRtlArabic ? p3 : p1;
    const outerCover = spec.isRtlArabic ? p1 : p3;
    const diff = Number((outerCover - insideFlap).toFixed(1));
    if (diff < 1.5 || diff > 4) {
      warnings.push(
        `Tri-fold roll-in flap should be 2–3 mm narrower than the front cover (currently ${String(diff)} mm difference) so it folds cleanly without buckling.`,
      );
    }
  } else {
    const maxSpread = Math.max(p1, p2, p3) - Math.min(p1, p2, p3);
    if (maxSpread > 1.5) {
      warnings.push(`Z-fold panels should be equal width (currently ${String(Number(maxSpread.toFixed(1)))} mm spread).`);
    }
  }

  const panelOrderLabels: readonly [string, string, string] = spec.isRtlArabic
    ? ['الغلاف الأمامي (يسار الفرخ)', 'الغلاف الخلفي (وسط)', 'اللسان الداخلي (يمين الفرخ)']
    : ['Inside Flap (Left)', 'Back Cover (Center)', 'Front Cover (Right)'];

  return {
    passed: warnings.length === 0,
    foldPositionsMm: [Number(p1.toFixed(1)), Number((p1 + p2).toFixed(1))],
    panelOrderLabels,
    warnings,
  };
}

export interface ColourPageQuoteReport {
  readonly totalPages: number;
  readonly colourPages: readonly number[];
  readonly grayscalePages: readonly number[];
  readonly estimatedTotalCost: number;
  readonly currency: string;
}

export function isRgbaFrameChromatic(
  rgba: Uint8ClampedArray,
  chromaThreshold = 14,
  minChromaticPixels = 20,
): boolean {
  let chromatic = 0;
  for (let i = 0; i < rgba.length; i += 4) {
    if ((rgba[i + 3] ?? 255) < 16) continue;
    const r = rgba[i] ?? 255;
    const g = rgba[i + 1] ?? 255;
    const b = rgba[i + 2] ?? 255;
    const span = Math.max(r, g, b) - Math.min(r, g, b);
    if (span > chromaThreshold) {
      chromatic += 1;
      if (chromatic >= minChromaticPixels) return true;
    }
  }
  return false;
}

export function computeColourVsGrayscalePrintQuote(
  pageFrames: readonly Uint8ClampedArray[],
  colourPricePerPage: number,
  bwPricePerPage: number,
  currency = 'OMR',
): ColourPageQuoteReport {
  const colourPages: number[] = [];
  const grayscalePages: number[] = [];
  pageFrames.forEach((rgba, idx) => {
    if (isRgbaFrameChromatic(rgba)) colourPages.push(idx + 1);
    else grayscalePages.push(idx + 1);
  });
  const estimatedTotalCost = Number(
    (colourPages.length * colourPricePerPage + grayscalePages.length * bwPricePerPage).toFixed(3),
  );
  return {
    totalPages: pageFrames.length,
    colourPages,
    grayscalePages,
    estimatedTotalCost,
    currency,
  };
}

export interface BookSpineSpec {
  readonly pageCount: number;
  readonly paperCaliperMm: number;
  readonly trimWidthMm: number;
  readonly trimHeightMm: number;
  readonly bleedMm: number;
  readonly binding: 'paperback' | 'hardcover';
  readonly isRtlArabic: boolean;
}

export interface BookSpineTemplateResult {
  readonly spineWidthMm: number;
  readonly totalSheetWidthMm: number;
  readonly totalSheetHeightMm: number;
  readonly templatePdf: OutputArtifact;
}

export function computeBookSpineDimensionsMm(spec: BookSpineSpec): {
  readonly spineWidthMm: number;
  readonly totalSheetWidthMm: number;
  readonly totalSheetHeightMm: number;
} {
  const leafCount = Math.ceil(Math.max(2, spec.pageCount) / 2);
  const boardAllowanceMm = spec.binding === 'hardcover' ? 4.0 : 0.6;
  const spineWidthMm = Number((leafCount * spec.paperCaliperMm + boardAllowanceMm).toFixed(2));
  const totalSheetWidthMm = Number((spec.trimWidthMm * 2 + spineWidthMm + spec.bleedMm * 2).toFixed(2));
  const totalSheetHeightMm = Number((spec.trimHeightMm + spec.bleedMm * 2).toFixed(2));
  return { spineWidthMm, totalSheetWidthMm, totalSheetHeightMm };
}

export async function generateBookSpineCoverTemplatePdf(
  spec: BookSpineSpec,
  outputBaseName = 'book-cover-template',
): Promise<BookSpineTemplateResult> {
  const dims = computeBookSpineDimensionsMm(spec);
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.HelveticaBold);
  const wPt = dims.totalSheetWidthMm * MM_TO_PT;
  const hPt = dims.totalSheetHeightMm * MM_TO_PT;
  const bleedPt = spec.bleedMm * MM_TO_PT;
  const trimWPt = spec.trimWidthMm * MM_TO_PT;
  const trimHPt = spec.trimHeightMm * MM_TO_PT;
  const spinePt = dims.spineWidthMm * MM_TO_PT;

  const page = doc.addPage([wPt, hPt]);
  page.drawRectangle({ x: 0, y: 0, width: wPt, height: hPt, color: rgb(0.97, 0.96, 1) });
  page.drawRectangle({
    x: bleedPt,
    y: bleedPt,
    width: trimWPt * 2 + spinePt,
    height: trimHPt,
    color: rgb(1, 1, 1),
    borderColor: rgb(0.15, 0.18, 0.35),
    borderWidth: 1,
  });
  const spineX = bleedPt + trimWPt;
  page.drawRectangle({
    x: spineX,
    y: bleedPt,
    width: spinePt,
    height: trimHPt,
    color: rgb(0.92, 0.89, 1),
    borderColor: rgb(0.41, 0.21, 0.87),
    borderWidth: 0.8,
  });

  const leftLabel = spec.isRtlArabic ? 'FRONT COVER (ARABIC RTL)' : 'BACK COVER';
  const rightLabel = spec.isRtlArabic ? 'BACK COVER' : 'FRONT COVER';
  page.drawText(leftLabel, { x: bleedPt + 24, y: hPt / 2, size: 12, font, color: rgb(0.2, 0.22, 0.35) });
  page.drawText(rightLabel, { x: spineX + spinePt + 24, y: hPt / 2, size: 12, font, color: rgb(0.2, 0.22, 0.35) });
  page.drawText(
    `Spine: ${String(dims.spineWidthMm)} mm | Total: ${String(dims.totalSheetWidthMm)} x ${String(dims.totalSheetHeightMm)} mm (Bleed ${String(spec.bleedMm)} mm)`,
    { x: bleedPt + 12, y: bleedPt + 12, size: 9, font, color: rgb(0.35, 0.2, 0.72) },
  );

  const saved = await doc.save({ useObjectStreams: true });
  return {
    ...dims,
    templatePdf: {
      fileName: sanitizeFileName(`${outputBaseName.replace(/\.pdf$/i, '')}-${String(dims.spineWidthMm)}mm`, '.pdf'),
      mimeType: 'application/pdf',
      byteLength: saved.byteLength,
      buffer: toIndependentBuffer(saved),
    },
  };
}
