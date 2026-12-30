import fontkit from '../../utils/arabicFontkit';
import { zipSync, type Zippable } from 'fflate';
import { safeUnzlibSync } from '../../utils/safeInflate';
import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFRawStream,
  PDFString,
  PageSizes,
  StandardFonts,
  rgb,
  type PDFFont,
  type PDFImage,
} from 'pdf-lib';
import { PdfToolboxDomainError } from '../../errors';
import type { DocumentId, OutputArtifact } from '../../types';
import type {
  ErrandPresetKind,
  EverydayToolOperation,
  OfficialLetterKind,
  PassportPhotoSizeKind,
} from '../../types.everyday';
import { drawBiDiText, measureBiDiTextWidth } from '../../utils/bidiPdfDraw';
import {
  containsArabicScript,
  getLocalIsoDate,
  prepareArabicPdfText,
  sanitizeFileName,
  sanitizeForWinAnsi,
  sanitizeZipEntryName,
} from '../../utils/securityUtils';
import { executeTargetSizeCompress } from '../campus/academicEngine';
import { readPicture } from '../campus/readablePicture';
import { tidyOcrText } from '../campus/tidyOcrText';
import { prepareLocalOcrWorkerOptions } from '../campus/ocrAssetCache';
import { executeNormalizePages } from '../campus/studyEngine';
import { executeStructuralOperation, type ProgressCallback } from '../structural/structuralEngine';
import { executeGrayscalePdf } from './everydayEngine';
import { savePdfClean } from '../../utils/pdfCleanSave';

const MM_TO_PT = 72 / 25.4;

function toIndependentBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

function getBytes(sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>, docId: DocumentId): Uint8Array {
  const buf = sourceBuffers[docId];
  if (buf === undefined) throw new PdfToolboxDomainError('UNKNOWN_PROCESSING_ERROR', `Missing document: ${docId}`);
  return new Uint8Array(buf);
}

export interface ErrandPresetSpec {
  readonly id: ErrandPresetKind;
  readonly targetSizeMb: number;
  readonly grayscale: boolean;
  readonly stripMetadata: boolean;
  readonly summaryEn: string;
  readonly summaryAr: string;
}

export const ERRAND_PRESET_SPECS: Readonly<Record<ErrandPresetKind, ErrandPresetSpec>> = {
  'visa-application': {
    id: 'visa-application',
    targetSizeMb: 2,
    grayscale: false,
    stripMetadata: true,
    summaryEn: 'A4 uniform pages + compressed under 2 MB + metadata wiped',
    summaryAr: 'توحيد مقاس A4 + ضغط تحت 2 MB + مسح البيانات الوصفية',
  },
  'ministry-portal': {
    id: 'ministry-portal',
    targetSizeMb: 2,
    grayscale: true,
    stripMetadata: true,
    summaryEn: 'A4 uniform pages + black & white (150 DPI) + compressed under 2 MB + metadata wiped',
    summaryAr: 'توحيد مقاس A4 + أبيض وأسود (150 DPI) + ضغط تحت 2 MB + مسح البيانات الوصفية',
  },
  'university-admission': {
    id: 'university-admission',
    targetSizeMb: 5,
    grayscale: false,
    stripMetadata: true,
    summaryEn: 'A4 uniform pages + compressed under 5 MB + metadata wiped',
    summaryAr: 'توحيد مقاس A4 + ضغط تحت 5 MB + مسح البيانات الوصفية',
  },
};

/**
 * Normal User 2: Ready-made Errand Presets chaining Normalize A4, optional Grayscale,
 * Target-Size Compress, and Metadata Wipe in one click.
 */
export async function executeErrandPreset(
  op: Extract<EverydayToolOperation, { readonly tool: 'errand-presets' }>,
  sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>,
  onProgress: ProgressCallback,
): Promise<{ readonly artifacts: readonly OutputArtifact[]; readonly extractedText: string }> {
  const spec = ERRAND_PRESET_SPECS[op.preset];
  const docId = op.documentId;
  let currentBuf = toIndependentBuffer(getBytes(sourceBuffers, docId));

  // Step 1: Normalize to A4
  onProgress(15, 'normalizing-a4');
  const normArtifacts = await executeNormalizePages(
    { tool: 'normalize-pages', documentId: docId, targetSize: 'A4', orientation: 'portrait', marginMm: 6, outputFileName: op.outputFileName },
    { [docId]: currentBuf },
    () => {},
  );
  if (normArtifacts[0] !== undefined) currentBuf = normArtifacts[0].buffer;

  // Step 2: Optional Grayscale (Ministry Portal preset)
  if (spec.grayscale) {
    onProgress(40, 'converting-grayscale');
    const grayArtifacts = await executeGrayscalePdf(
      { tool: 'grayscale-pdf', documentId: docId, dpi: 150, outputFileName: op.outputFileName },
      { [docId]: currentBuf },
      () => {},
    );
    if (grayArtifacts[0] !== undefined) currentBuf = grayArtifacts[0].buffer;
  }

  // Step 3: Target-size compress if larger than preset limit
  const limitBytes = Math.round(spec.targetSizeMb * 1_000_000 * 0.97);
  if (currentBuf.byteLength > limitBytes) {
    onProgress(65, 'compressing-to-portal-limit');
    const compRes = await executeTargetSizeCompress(
      { tool: 'compress-target-size', documentId: docId, targetMaxBytes: Math.round(spec.targetSizeMb * 1_000_000), stripMetadata: true, outputFileName: op.outputFileName },
      { [docId]: currentBuf },
      () => {},
    );
    if (compRes.artifacts[0] !== undefined) currentBuf = compRes.artifacts[0].buffer;
  } else if (spec.stripMetadata) {
    onProgress(80, 'wiping-metadata');
    const metaArtifacts = await executeStructuralOperation(
      { tool: 'metadata', documentId: docId, mode: 'wipe-all', outputFileName: op.outputFileName },
      { [docId]: currentBuf },
      () => {},
    );
    if (metaArtifacts[0] !== undefined) currentBuf = metaArtifacts[0].buffer;
  }

  onProgress(100, 'done');
  return {
    extractedText: `Preset applied (${op.preset}): ${spec.summaryEn}. Final size: ${(currentBuf.byteLength / 1_000_000).toFixed(2)} MB.`,
    artifacts: [
      {
        fileName: op.outputFileName,
        mimeType: 'application/pdf',
        byteLength: currentBuf.byteLength,
        buffer: currentBuf,
      },
    ],
  };
}

export const PASSPORT_PHOTO_DIMENSIONS_MM: Readonly<Record<PassportPhotoSizeKind, { readonly wMm: number; readonly hMm: number; readonly label: string }>> = {
  '40x60mm': { wMm: 40, hMm: 60, label: '4×6 cm (GCC / Gulf)' },
  '35x45mm': { wMm: 35, hMm: 45, label: '3.5×4.5 cm (ICAO / Schengen / UK)' },
  '51x51mm': { wMm: 50.8, hMm: 50.8, label: '2×2 in (US / Visa)' },
};

async function embedPhotoAsPngOrJpg(
  doc: PDFDocument,
  buffer: ArrayBuffer,
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp',
): Promise<PDFImage> {
  if (mimeType === 'image/jpeg') return await doc.embedJpg(new Uint8Array(buffer));
  if (mimeType === 'image/png') return await doc.embedPng(new Uint8Array(buffer));
  // WebP -> PNG via OffscreenCanvas in browser workers
  if (typeof OffscreenCanvas !== 'undefined' && typeof createImageBitmap === 'function') {
    const bmp = await createImageBitmap(new Blob([buffer], { type: mimeType }));
    const canvas = new OffscreenCanvas(bmp.width, bmp.height);
    const ctx = canvas.getContext('2d');
    if (ctx !== null) ctx.drawImage(bmp, 0, 0);
    bmp.close();
    const blob = await canvas.convertToBlob({ type: 'image/png' });
    return await doc.embedPng(new Uint8Array(await blob.arrayBuffer()));
  }
  throw new PdfToolboxDomainError('UNKNOWN_PROCESSING_ERROR', 'WebP conversion requires a browser canvas. Please use JPG or PNG.');
}

/**
 * Normal User 3: Passport & ID Photo Sheets — tiles a photo at exact physical dimensions
 * (4×6 cm, 3.5×4.5 cm, or 2×2 in) on an A4 sheet ready for 100% print scale with cut guides.
 */
export async function executePassportPhotoSheet(
  op: Extract<EverydayToolOperation, { readonly tool: 'passport-photo-sheet' }>,
  onProgress: ProgressCallback,
): Promise<{ readonly artifacts: readonly OutputArtifact[]; readonly extractedText: string }> {
  onProgress(15, 'preparing-passport-sheet');
  const spec = PASSPORT_PHOTO_DIMENSIONS_MM[op.photoSize];
  const doc = await PDFDocument.create();
  const emb = await embedPhotoAsPngOrJpg(doc, op.photoBuffer, op.photoMimeType);
  const page = doc.addPage(PageSizes.A4);
  const { width, height } = page.getSize();

  const photoW = spec.wMm * MM_TO_PT;
  const photoH = spec.hMm * MM_TO_PT;
  const margin = 12 * MM_TO_PT;
  const gap = 5 * MM_TO_PT;

  const cols = Math.max(1, Math.floor((width - margin * 2 + gap) / (photoW + gap)));
  const rows = Math.max(1, Math.floor((height - margin * 2 + gap) / (photoH + gap)));
  const maxFit = cols * rows;
  const count = op.copiesCount > 0 ? Math.min(maxFit, op.copiesCount) : maxFit;

  const totalGridW = cols * photoW + (cols - 1) * gap;
  const startX = (width - totalGridW) / 2;
  const startY = height - margin - photoH;

  // Aspect-preserving centered fit inside exact photo box (no stretching!)
  const imgRatio = emb.width / Math.max(1, emb.height);
  const boxRatio = photoW / photoH;
  const drawW = imgRatio > boxRatio ? photoW : photoH * imgRatio;
  const drawH = imgRatio > boxRatio ? photoW / imgRatio : photoH;

  let placed = 0;
  for (let r = 0; r < rows && placed < count; r += 1) {
    for (let c = 0; c < cols && placed < count; c += 1) {
      const boxX = startX + c * (photoW + gap);
      const boxY = startY - r * (photoH + gap);

      page.drawRectangle({ x: boxX, y: boxY, width: photoW, height: photoH, color: rgb(1, 1, 1) });
      page.drawImage(emb, {
        x: boxX + (photoW - drawW) / 2,
        y: boxY + (photoH - drawH) / 2,
        width: drawW,
        height: drawH,
      });

      if (op.drawCutGuides) {
        page.drawRectangle({
          x: boxX,
          y: boxY,
          width: photoW,
          height: photoH,
          borderColor: rgb(0.45, 0.5, 0.58),
          borderWidth: 0.6,
          borderDashArray: [3, 3],
        });
      }
      placed += 1;
    }
  }

  const font = await doc.embedFont(StandardFonts.Helvetica);
  page.drawText(`Passport Photo Sheet: ${spec.label} (${String(placed)} photos) — Print at 100% Actual Size on A4`, {
    x: margin,
    y: 16,
    size: 8.5,
    font,
    color: rgb(0.35, 0.4, 0.48),
  });

  const saved = await savePdfClean(doc);
  onProgress(100, 'done');
  return {
    extractedText: `Placed ${String(placed)} photos (${spec.label}) on A4. Print at 100% scale ("Actual Size").`,
    artifacts: [{ fileName: op.outputFileName, mimeType: 'application/pdf', byteLength: saved.byteLength, buffer: toIndependentBuffer(saved) }],
  };
}

function getLetterCopy(
  kind: OfficialLetterKind,
  lang: 'ar' | 'en',
  op: Extract<EverydayToolOperation, { readonly tool: 'letter-templates' }>,
): { readonly subject: string; readonly greeting: string; readonly paragraphs: readonly string[]; readonly closing: string } {
  const rec = op.recipientName.trim() || (lang === 'ar' ? 'مدير الموارد البشرية المحترم' : 'Human Resources Manager');
  const org = op.organizationName.trim() || (lang === 'ar' ? 'المؤسسة / الجهة' : 'Organization');
  const name = op.senderName.trim() || (lang === 'ar' ? 'اسم مقدم الطلب' : 'Applicant Name');
  const idStr = op.senderIdNumber.trim();
  const role = op.senderJobTitle.trim();
  const extra = op.detailsText.trim();

  if (lang === 'ar') {
    const subjects: Record<OfficialLetterKind, string> = {
      'salary-certificate': 'الموضوع: طلب شهادة راتب',
      'leave-request': 'الموضوع: طلب إجازة',
      'no-objection': 'الموضوع: طلب شهادة عدم ممانعة (NOC)',
    };
    const bodies: Record<OfficialLetterKind, string> = {
      'salary-certificate': `أرجو منكم التكرم بإصدار شهادة راتب حديثة لي (${name}${idStr ? `، الرقم الوظيفي/المدني: ${idStr}` : ''}${role ? `، المسمى الوظيفي: ${role}` : ''}) لتقديمها للجهة المختصة.`,
      'leave-request': `أرجو منكم التكرم بالموافقة على منحي إجازة من عملي (${name}${idStr ? `، الرقم الوظيفي: ${idStr}` : ''}${role ? `، الوظيفة: ${role}` : ''}) وفق التفاصيل الموضحة أدناه.`,
      'no-objection': `أرجو منكم التكرم بإصدار رسالة عدم ممانعة باسمي (${name}${idStr ? `، الرقم: ${idStr}` : ''}${role ? `، المسمى: ${role}` : ''}) لاستكمال الإجراءات المطلوبة.`,
    };
    return {
      subject: subjects[kind],
      greeting: `الفاضل / ${rec} — ${org}، السلام عليكم ورحمة الله وبركاته،`,
      paragraphs: [bodies[kind], ...(extra.length > 0 ? [extra] : []), 'وتفضلوا بقبول فائق الاحترام والتقدير.'],
      closing: `مقدم الطلب: ${name}`,
    };
  }

  const subjectsEn: Record<OfficialLetterKind, string> = {
    'salary-certificate': 'Subject: Request for Salary Certificate',
    'leave-request': 'Subject: Formal Leave Request',
    'no-objection': 'Subject: Request for No-Objection Certificate (NOC)',
  };
  const bodiesEn: Record<OfficialLetterKind, string> = {
    'salary-certificate': `I kindly request an official salary certificate confirming my employment details (${name}${idStr ? `, ID: ${idStr}` : ''}${role ? `, Position: ${role}` : ''}) for official submission.`,
    'leave-request': `I am writing to formally request leave from my duties (${name}${idStr ? `, ID: ${idStr}` : ''}${role ? `, Position: ${role}` : ''}) as detailed below.`,
    'no-objection': `I kindly request a No-Objection Certificate (NOC) issued in my name (${name}${idStr ? `, ID: ${idStr}` : ''}${role ? `, Position: ${role}` : ''}) for the purpose noted below.`,
  };
  return {
    subject: subjectsEn[kind],
    greeting: `Dear ${rec}, ${org},`,
    paragraphs: [bodiesEn[kind], ...(extra.length > 0 ? [extra] : []), 'Thank you for your prompt assistance.'],
    closing: `Sincerely, ${name}`,
  };
}

/**
 * Normal User 4: Bilingual Official Letter Templates (Salary Certificate, Leave Request, NOC)
 * with optional saved handwritten signature PNG and Gulf round official stamp!
 */
export async function executeLetterTemplate(
  op: Extract<EverydayToolOperation, { readonly tool: 'letter-templates' }>,
  onProgress: ProgressCallback,
): Promise<readonly OutputArtifact[]> {
  onProgress(15, 'building-official-letter');
  const copy = getLetterCopy(op.templateKind, op.language, op);
  const allText = [copy.subject, copy.greeting, ...copy.paragraphs, copy.closing].join(' ');
  const hasArabic = containsArabicScript(allText);
  const hasFont = op.arabicFontBytes !== undefined && op.arabicFontBytes.byteLength > 0;
  if (hasArabic && !hasFont) {
    throw new PdfToolboxDomainError(
      'ARABIC_FONT_REQUIRED',
      'Arabic letter text requires an Arabic TTF/OTF font file.',
    );
  }

  const doc = await PDFDocument.create();
  let regular: PDFFont;
  let bold: PDFFont;
  if (op.arabicFontBytes !== undefined && op.arabicFontBytes.byteLength > 0) {
    doc.registerFontkit(fontkit);
    regular = await doc.embedFont(new Uint8Array(op.arabicFontBytes), {
      subset: false,
      features: { liga: true, rlig: true, calt: true, mark: true, mkmk: true },
    });
    bold = regular;
  } else {
    regular = await doc.embedFont(StandardFonts.Helvetica);
    bold = await doc.embedFont(StandardFonts.HelveticaBold);
  }

  const page = doc.addPage(PageSizes.A4);
  const { width, height } = page.getSize();
  const margin = 56;
  const maxW = width - margin * 2;
  const isRtl = op.language === 'ar' && hasFont;
  const dir: 'rtl' | 'ltr' = isRtl ? 'rtl' : 'ltr';
  const fmt = (t: string): string => (hasFont ? prepareArabicPdfText(t) : sanitizeForWinAnsi(t));

  // Header accent band
  page.drawRectangle({ x: 0, y: height - 18, width, height: 18, color: rgb(0.01, 0.41, 0.63) });

  const dateStr = fmt(`${op.language === 'ar' ? 'التاريخ:' : 'Date:'} ${op.dateText.trim() || getLocalIsoDate()}`);
  const dw = measureBiDiTextWidth(dateStr, regular, 10.5, dir);
  drawBiDiText(page, dateStr, { x: isRtl ? margin : width - margin - dw, y: height - 56, size: 10.5, font: regular, color: rgb(0.32, 0.38, 0.46), baseDir: dir });

  const subjStr = fmt(copy.subject);
  const sw = measureBiDiTextWidth(subjStr, bold, 16, dir);
  drawBiDiText(page, subjStr, { x: isRtl ? Math.max(margin, width - margin - sw) : margin, y: height - 96, size: 16, font: bold, color: rgb(0.06, 0.18, 0.38), baseDir: dir });
  page.drawLine({ start: { x: margin, y: height - 108 }, end: { x: width - margin, y: height - 108 }, thickness: 0.8, color: rgb(0.76, 0.82, 0.9) });

  let y = height - 142;
  const drawWrapped = (raw: string, font: PDFFont, size: number, gapAfter: number): void => {
    const safe = fmt(raw);
    const words = safe.split(/\s+/).filter((w) => w.length > 0);
    let cur = '';
    const emit = (line: string): void => {
      if (line.length === 0 || y < 140) return;
      const lw = measureBiDiTextWidth(line, font, size, dir);
      drawBiDiText(page, line, { x: isRtl ? Math.max(margin, width - margin - lw) : margin, y, size, font, color: rgb(0.12, 0.16, 0.24), baseDir: dir });
      y -= size * 1.6;
    };
    for (const w of words) {
      const cand = cur.length === 0 ? w : `${cur} ${w}`;
      if (measureBiDiTextWidth(cand, font, size, dir) <= maxW) cur = cand;
      else { emit(cur); cur = w; }
    }
    emit(cur);
    y -= gapAfter;
  };

  drawWrapped(copy.greeting, bold, 12, 10);
  for (const para of copy.paragraphs) {
    drawWrapped(para, regular, 11.5, 10);
  }

  y = Math.min(y - 12, 260);
  drawWrapped(copy.closing, bold, 12, 6);

  // Optional saved handwritten signature PNG
  if (op.signaturePngBytes !== undefined && op.signaturePngBytes.byteLength > 0) {
    try {
      const sigImg = await doc.embedPng(new Uint8Array(op.signaturePngBytes));
      const sigW = 130;
      const sigH = Math.min(64, (sigImg.height / Math.max(1, sigImg.width)) * sigW);
      page.drawImage(sigImg, { x: isRtl ? width - margin - sigW : margin, y: Math.max(76, y - sigH), width: sigW, height: sigH });
    } catch { /* ignore non-PNG signature */ }
  }

  // Optional Gulf-style round official stamp
  if (op.includeOfficialStamp) {
    const cx = isRtl ? margin + 52 : width - margin - 52;
    const cy = Math.max(110, y - 24);
    const stampCol = rgb(0.05, 0.25, 0.58);
    page.drawCircle({ x: cx, y: cy, size: 38, borderColor: stampCol, borderWidth: 1.8 });
    page.drawCircle({ x: cx, y: cy, size: 32, borderColor: stampCol, borderWidth: 0.7 });
    const stampLabel = fmt(op.language === 'ar' ? 'معتمد' : 'OFFICIAL');
    const slw = measureBiDiTextWidth(stampLabel, bold, 10, dir);
    drawBiDiText(page, stampLabel, { x: cx - slw / 2, y: cy + 2, size: 10, font: bold, color: stampCol, baseDir: dir });
    const dt = sanitizeForWinAnsi(op.dateText.trim() || getLocalIsoDate());
    const dtw = regular.widthOfTextAtSize(dt, 7.5);
    page.drawText(dt, { x: cx - dtw / 2, y: cy - 11, size: 7.5, font: regular, color: stampCol });
  }

  const saved = await savePdfClean(doc);
  onProgress(100, 'done');
  return [{ fileName: op.outputFileName, mimeType: 'application/pdf', byteLength: saved.byteLength, buffer: toIndependentBuffer(saved) }];
}

/**
 * Normal User 5: Quick Copy Text from a Photo (OCR directly on JPG/PNG/WebP without making a PDF first).
 */
export async function executePhotoToText(
  op: Extract<EverydayToolOperation, { readonly tool: 'photo-to-text' }>,
  onProgress: ProgressCallback,
): Promise<{ readonly artifacts: readonly OutputArtifact[]; readonly extractedText: string }> {
  onProgress(10, 'loading-ocr-for-photo');
  const prepared = await prepareLocalOcrWorkerOptions(op.language, op.allowRemoteModelDownload === true);
  const { createWorker } = await import('tesseract.js');
  const worker = await createWorker(op.language, 1, {
    ...prepared.workerOptions,
    logger: (m: { readonly progress?: number }) => {
      if (typeof m.progress === 'number') onProgress(20 + Math.round(m.progress * 70), 'reading-photo-text');
    },
  });
  try {
    const { read } = await readPicture(new Uint8Array(op.photoBuffer), op.photoMimeType, async (picture) => (await worker.recognize(picture)).data, { turn: true });
    const text = tidyOcrText(read.text).trim();
    const txtBytes = new TextEncoder().encode(`\uFEFF${text}`);
    onProgress(100, 'done');
    return {
      extractedText: text || '(No text detected in this photo)',
      artifacts: [
        {
          fileName: sanitizeFileName(op.outputFileName, '.txt'),
          mimeType: 'text/plain',
          byteLength: txtBytes.byteLength,
          buffer: toIndependentBuffer(txtBytes),
        },
      ],
    };
  } finally {
    await worker.terminate();
    prepared.revokeBlobUrls();
  }
}

export interface ExtractedPdfAttachment {
  readonly fileName: string;
  readonly bytes: Uint8Array;
}

function collectEmbeddedFilesFromNameTree(doc: PDFDocument, node: PDFDict, out: ExtractedPdfAttachment[]): void {
  const namesArr = node.lookupMaybe(PDFName.of('Names'), PDFArray);
  if (namesArr !== undefined) {
    for (let i = 0; i + 1 < namesArr.size(); i += 2) {
      const nameObj = namesArr.get(i);
      const specDict = namesArr.lookupMaybe(i + 1, PDFDict);
      if (specDict === undefined) continue;
      const ufObj = specDict.get(PDFName.of('UF')) ?? specDict.get(PDFName.of('F')) ?? nameObj;
      const rawName =
        ufObj instanceof PDFString || ufObj instanceof PDFHexString
          ? ufObj.decodeText()
          : `attachment_${String(out.length + 1)}.bin`;
      const efDict = specDict.lookupMaybe(PDFName.of('EF'), PDFDict);
      const rawRef = efDict?.get(PDFName.of('UF')) ?? efDict?.get(PDFName.of('F'));
      const streamObj = rawRef !== undefined ? doc.context.lookup(rawRef) : undefined;
      if (!(streamObj instanceof PDFRawStream)) continue;
      let decoded = streamObj.contents;
      if (streamObj.dict.get(PDFName.of('Filter')) === PDFName.of('FlateDecode')) {
        try { decoded = safeUnzlibSync(streamObj.contents); } catch { decoded = streamObj.contents; }
      }
      out.push({ fileName: rawName, bytes: decoded });
    }
  }
  const kidsArr = node.lookupMaybe(PDFName.of('Kids'), PDFArray);
  if (kidsArr !== undefined) {
    for (let k = 0; k < kidsArr.size(); k += 1) {
      const child = kidsArr.lookupMaybe(k, PDFDict);
      if (child !== undefined) collectEmbeddedFilesFromNameTree(doc, child, out);
    }
  }
}

/**
 * Normal User 6: PDF Attachments Manager — lists/extracts embedded files inside a PDF,
 * or attaches supporting files (Excel, CSV, images, notes) directly inside the PDF!
 */
export async function executePdfAttachments(
  op: Extract<EverydayToolOperation, { readonly tool: 'pdf-attachments' }>,
  sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>,
  onProgress: ProgressCallback,
): Promise<{ readonly artifacts: readonly OutputArtifact[]; readonly extractedText: string }> {
  onProgress(15, 'loading-pdf-attachments');
  const doc = await PDFDocument.load(getBytes(sourceBuffers, op.documentId), { updateMetadata: false });

  if (op.mode === 'attach') {
    const toAdd = op.attachmentsToAdd ?? [];
    if (toAdd.length === 0) {
      throw new PdfToolboxDomainError('EMPTY_PAGE_SELECTION', 'Select at least one file to attach inside the PDF.');
    }
    for (let i = 0; i < toAdd.length; i += 1) {
      const item = toAdd[i];
      if (item === undefined) continue;
      await doc.attach(new Uint8Array(item.buffer), item.fileName, {
        mimeType: item.mimeType || 'application/octet-stream',
        description: `Attached locally via PDF Station (${item.fileName})`,
      });
      onProgress(20 + Math.round(((i + 1) / toAdd.length) * 70), 'embedding-attachments');
    }
    const saved = await savePdfClean(doc);
    onProgress(100, 'done');
    return {
      extractedText: `Attached ${String(toAdd.length)} file(s): ${toAdd.map((a) => a.fileName).join(', ')}`,
      artifacts: [{ fileName: op.outputFileName, mimeType: 'application/pdf', byteLength: saved.byteLength, buffer: toIndependentBuffer(saved) }],
    };
  }

  // Extract mode: walk /Catalog /Names /EmbeddedFiles
  const found: ExtractedPdfAttachment[] = [];
  const namesDict = doc.catalog.lookupMaybe(PDFName.of('Names'), PDFDict);
  const embeddedTree = namesDict?.lookupMaybe(PDFName.of('EmbeddedFiles'), PDFDict);
  if (embeddedTree !== undefined) {
    collectEmbeddedFilesFromNameTree(doc, embeddedTree, found);
  }

  if (found.length === 0) {
    throw new PdfToolboxDomainError('EMPTY_PAGE_SELECTION', 'No embedded file attachments were found inside this PDF.');
  }

  const zipInput: Zippable = {};
  const lines = [`# Embedded Attachments Found (${String(found.length)})`, ''];
  found.forEach((att, idx) => {
    const safeEntry = sanitizeZipEntryName(att.fileName || `attachment_${String(idx + 1)}.bin`);
    zipInput[safeEntry] = [att.bytes, { level: 0 }];
    lines.push(`- **${safeEntry}** (${String(att.bytes.byteLength)} bytes)`);
  });

  const zipBytes = zipSync(zipInput);
  onProgress(100, 'done');
  return {
    extractedText: lines.join('\n'),
    artifacts: [
      {
        fileName: sanitizeFileName(op.outputFileName, '.zip'),
        mimeType: 'application/zip',
        byteLength: zipBytes.byteLength,
        buffer: toIndependentBuffer(zipBytes),
      },
    ],
  };
}
