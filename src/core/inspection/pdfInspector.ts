import { PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName, PDFRawStream, PDFString } from 'pdf-lib';
import { extractRootOutlines } from '../engines/structural/outlineBuilder';
import { getVisualPageGeometry } from '../utils/pageGeometry';
import { hasArabicText as findArabic, picturesInside } from './whatIsInside';
import type {
  DocumentId,
  InspectionWarningCode,
  PdfInspectionReport,
  PdfMetadata,
  PictureInFile,
} from '../types';

type ScriptToken = '/JS' | '/JavaScript' | '/OpenAction' | '/AA';

// Raw byte tokens that are unconditionally suspicious; /OpenAction is checked semantically below!
const RAW_UNCONDITIONAL_SCRIPT_TOKENS: readonly ScriptToken[] = ['/JS', '/JavaScript', '/AA'];

const DANGEROUS_ACTION_SUBTYPES = new Set([
  'JavaScript',
  'Launch',
  'SubmitForm',
  'GoToR',
  'ImportData',
]);

const DANGEROUS_DICT_KEYS: ReadonlyMap<string, ScriptToken> = new Map([
  ['/JS', '/JS'],
  ['/JavaScript', '/JavaScript'],
  ['/AA', '/AA'],
  ['/Launch', '/OpenAction'],
  ['/SubmitForm', '/OpenAction'],
  ['/GoToR', '/OpenAction'],
  ['/ImportData', '/OpenAction'],
  ['/XFA', '/JavaScript'],
  ['/RichMedia', '/JavaScript'],
]);

const LARGE_FILE_WARNING_BYTES = 50 * 1024 * 1024;
const SCAN_CHUNK_BYTES = 1024 * 1024;
const SCAN_OVERLAP_BYTES = 64;
const asciiEncoder = new TextEncoder();

function countBytePattern(haystack: Uint8Array, needleAscii: string): number {
  const needle = asciiEncoder.encode(needleAscii);
  if (needle.length === 0 || haystack.length < needle.length) return 0;

  let count = 0;
  const firstByte = needle[0];
  if (firstByte === undefined) return 0;

  let offset = 0;
  while (offset < haystack.length) {
    const end = Math.min(haystack.length, offset + SCAN_CHUNK_BYTES);
    const limit = end - needle.length;
    for (let i = offset; i <= limit; i += 1) {
      if (haystack[i] !== firstByte) continue;
      let matched = true;
      for (let j = 1; j < needle.length; j += 1) {
        if (haystack[i + j] !== needle[j]) { matched = false; break; }
      }
      if (matched) { count += 1; i += needle.length - 1; }
    }
    if (end >= haystack.length) break;
    offset = end - SCAN_OVERLAP_BYTES;
  }
  return count;
}

function containsBytePattern(haystack: Uint8Array, needleAscii: string): boolean {
  const needle = asciiEncoder.encode(needleAscii);
  if (needle.length === 0 || haystack.length < needle.length) return false;
  const firstByte = needle[0];
  if (firstByte === undefined) return false;

  const limit = haystack.length - needle.length;
  for (let i = 0; i <= limit; i += 1) {
    if (haystack[i] !== firstByte) continue;
    let matched = true;
    for (let j = 1; j < needle.length; j += 1) {
      if (haystack[i + j] !== needle[j]) { matched = false; break; }
    }
    if (matched) return true;
  }
  return false;
}

// A PDF name ends at whitespace or a delimiter, so "/AA" must not match inside "/AAAAAA+Cairo-Bold"
// (the subset-font prefix every Chrome and Skia PDF carries) or "/JS" inside "/JSFoo".
function isPdfNameTerminator(byte: number | undefined): boolean {
  if (byte === undefined) return true;
  return (
    byte === 0x00 || byte === 0x09 || byte === 0x0a || byte === 0x0c || byte === 0x0d || byte === 0x20 ||
    byte === 0x28 || byte === 0x29 || byte === 0x3c || byte === 0x3e || byte === 0x5b || byte === 0x5d ||
    byte === 0x7b || byte === 0x7d || byte === 0x2f || byte === 0x25
  );
}

export function containsPdfNameToken(haystack: Uint8Array, nameAscii: string): boolean {
  const needle = asciiEncoder.encode(nameAscii);
  if (needle.length === 0 || haystack.length < needle.length) return false;
  const firstByte = needle[0];
  if (firstByte === undefined) return false;
  const limit = haystack.length - needle.length;
  for (let i = 0; i <= limit; i += 1) {
    if (haystack[i] !== firstByte) continue;
    let matched = true;
    for (let j = 1; j < needle.length; j += 1) {
      if (haystack[i + j] !== needle[j]) { matched = false; break; }
    }
    if (matched && isPdfNameTerminator(haystack[i + needle.length])) return true;
  }
  return false;
}

function extractPdfVersionFromHeader(bytes: Uint8Array): string {
  const headerSlice = bytes.subarray(0, Math.min(64, bytes.byteLength));
  const headerText = new TextDecoder('ascii').decode(headerSlice);
  const match = /%PDF-(\d+\.\d+)/.exec(headerText);
  return match?.[1] ?? 'unknown';
}

function createEmptyMetadata(): PdfMetadata {
  return { title: null, author: null, subject: null, keywords: [], creator: null, producer: null, creationDate: null, modificationDate: null };
}

function formatOptionalDate(date: Date | undefined): string | null {
  if (date === undefined || Number.isNaN(date.getTime())) return null;
  return date.toISOString();
}

export async function inspectPdfBuffer(
  documentId: DocumentId,
  fileName: string,
  buffer: ArrayBuffer,
): Promise<PdfInspectionReport> {
  const bytes = new Uint8Array(buffer);
  const pdfVersion = extractPdfVersionFromHeader(bytes);

  let sigCount = countBytePattern(bytes, '/Type /Sig') + countBytePattern(bytes, '/Type/Sig');
  const hasByteRange = containsBytePattern(bytes, '/ByteRange');
  let hasDigitalSignature = sigCount > 0 || (hasByteRange && containsBytePattern(bytes, '/Sig'));

  const rawByteTokenSet = new Set<ScriptToken>();
  for (const token of RAW_UNCONDITIONAL_SCRIPT_TOKENS) {
    if (containsPdfNameToken(bytes, token)) {
      rawByteTokenSet.add(token);
    }
  }
  if (
    containsPdfNameToken(bytes, '/OpenAction') &&
    (containsPdfNameToken(bytes, '/JS') ||
      containsPdfNameToken(bytes, '/JavaScript') ||
      containsPdfNameToken(bytes, '/Launch'))
  ) {
    rawByteTokenSet.add('/OpenAction');
  }
  const confirmedTokenSet = new Set<ScriptToken>();
  const confirmedScriptObjects: string[] = [];
  let firstPageGeometryMm: PdfInspectionReport['firstPageGeometryMm'] = undefined;

  const hasEncryptDict = containsBytePattern(bytes, '/Encrypt');
  let pageCount = 0;
  let isEncrypted = hasEncryptDict;
  let isCorrupted = false;
  let hasFormFields = false;
  let estimatedHasTextLayer = true;
  let hasArabicText = false;
  let pictures: readonly PictureInFile[] = [];
  let metadata: PdfMetadata = createEmptyMetadata();
  let existingBookmarks: readonly { readonly title: string; readonly pageNumber: number }[] = [];
  const attachmentNames: string[] = [];

  try {
    const pdfDoc = await PDFDocument.load(bytes, {
      ignoreEncryption: true,
      updateMetadata: false,
      throwOnInvalidObject: false,
    });

    isEncrypted = pdfDoc.isEncrypted || hasEncryptDict;
    pageCount = pdfDoc.getPageCount();

    // Critical #5: Isolate every optional inspection check so a non-standard key
    // (such as LibreOffice's array /OpenAction [1 0 R /XYZ null null 0]) never marks a valid PDF corrupted.
    try {
      existingBookmarks = extractRootOutlines(pdfDoc).map((b) => ({ title: b.title, pageNumber: b.targetPageIndex + 1 }));
    } catch {
      existingBookmarks = [];
    }

    const parsedPages = pdfDoc.getPages();
    try {
      const firstPg = parsedPages[0];
      if (firstPg !== undefined) {
        const ptToMm = 25.4 / 72;
        const g0 = getVisualPageGeometry(firstPg);
        const trim0 = firstPg.getTrimBox();
        const swapped0 = g0.rotation === 90 || g0.rotation === 270;
        const w0Mm = Number(((swapped0 ? trim0.height : trim0.width) * ptToMm).toFixed(1));
        const h0Mm = Number(((swapped0 ? trim0.width : trim0.height) * ptToMm).toFixed(1));
        let mixedSizes = false;
        for (let piIdx = 1; piIdx < parsedPages.length; piIdx += 1) {
          const pg = parsedPages[piIdx];
          if (pg === undefined) continue;
          const g = getVisualPageGeometry(pg);
          const tr = pg.getTrimBox();
          const sw = g.rotation === 90 || g.rotation === 270;
          const wMm = Number(((sw ? tr.height : tr.width) * ptToMm).toFixed(1));
          const hMm = Number(((sw ? tr.width : tr.height) * ptToMm).toFixed(1));
          if (Math.abs(wMm - w0Mm) > 1.5 || Math.abs(hMm - h0Mm) > 1.5) {
            mixedSizes = true;
            break;
          }
        }
        firstPageGeometryMm = { widthMm: w0Mm, heightMm: h0Mm, rotation: g0.rotation, mixedSizes };
      }
    } catch {
      // Optional geometry check
    }

    // F12 + Critical #5: Accept both PDFDict actions and PDFArray destinations ([1 0 R /XYZ null null 0])
    try {
      const openActionRaw = pdfDoc.catalog.get(PDFName.of('OpenAction'));
      const openActionObj = openActionRaw !== undefined ? pdfDoc.context.lookup(openActionRaw) : undefined;
      if (openActionObj instanceof PDFDict) {
        const subtype = openActionObj.get(PDFName.of('S'));
        const subtypeName = subtype instanceof PDFName ? subtype.decodeText() : '';
        if (DANGEROUS_ACTION_SUBTYPES.has(subtypeName) || openActionObj.has(PDFName.of('JS'))) {
          confirmedTokenSet.add('/OpenAction');
          confirmedScriptObjects.push(`Catalog /OpenAction (/${subtypeName || 'JS'})`);
        }
      }
    } catch {
      // Ignore unusual /OpenAction shapes
    }

    try {
      for (const [ref, obj] of pdfDoc.context.enumerateIndirectObjects()) {
        if (!(obj instanceof PDFDict)) continue;

        const typeVal = obj.get(PDFName.of('Type'));
        if (typeVal instanceof PDFName && typeVal.decodeText() === 'Sig') {
          hasDigitalSignature = true;
          sigCount = Math.max(sigCount, 1);
        }

        for (const [keyObj, valObj] of obj.entries()) {
          const keyName = `/${keyObj.decodeText()}`;
          const mappedKey = DANGEROUS_DICT_KEYS.get(keyName);
          if (mappedKey !== undefined) {
            confirmedTokenSet.add(mappedKey);
            confirmedScriptObjects.push(`obj ${ref.toString()} (${keyName})`);
          }
          if (valObj instanceof PDFName) {
            const valName = `/${valObj.decodeText()}`;
            const mappedVal = DANGEROUS_DICT_KEYS.get(valName);
            if (mappedVal !== undefined) {
              confirmedTokenSet.add(mappedVal);
              confirmedScriptObjects.push(`obj ${ref.toString()} (${keyName} ${valName})`);
            }
          }
        }
      }
    } catch {
      // Ignore malformed indirect objects
    }

    try {
      const namesRaw = pdfDoc.catalog.get(PDFName.of('Names'));
      const namesDict = namesRaw !== undefined ? pdfDoc.context.lookup(namesRaw) : undefined;
      const efRaw = namesDict instanceof PDFDict ? namesDict.get(PDFName.of('EmbeddedFiles')) : undefined;
      const efTree = efRaw !== undefined ? pdfDoc.context.lookup(efRaw) : undefined;
      const collectNameTreeNames = (node: unknown, depth = 0): void => {
        if (!(node instanceof PDFDict) || depth > 8) return;
        const namesArrRaw = node.get(PDFName.of('Names'));
        const namesArr = namesArrRaw !== undefined ? pdfDoc.context.lookup(namesArrRaw) : undefined;
        if (namesArr instanceof PDFArray) {
          for (let ni = 0; ni < namesArr.size(); ni += 2) {
            const k = namesArr.get(ni);
            const nm = k instanceof PDFString || k instanceof PDFHexString ? k.decodeText().trim() : `attachment-${String(attachmentNames.length + 1)}`;
            if (nm.length > 0) attachmentNames.push(nm);
          }
        }
        const kidsArrRaw = node.get(PDFName.of('Kids'));
        const kidsArr = kidsArrRaw !== undefined ? pdfDoc.context.lookup(kidsArrRaw) : undefined;
        if (kidsArr instanceof PDFArray) {
          for (let ki = 0; ki < kidsArr.size(); ki += 1) {
            const kidRef = kidsArr.get(ki);
            collectNameTreeNames(pdfDoc.context.lookup(kidRef), depth + 1);
          }
        }
      };
      collectNameTreeNames(efTree);
    } catch {
      // Optional embedded-file tree inspection
    }

    try {
      let pagesWithTextEvidence = 0;
      const sampleLimit = Math.min(parsedPages.length, 15);
      for (let pIdx = 0; pIdx < parsedPages.length; pIdx += 1) {
        const pg = parsedPages[pIdx];
        if (pg === undefined) continue;
        if (pIdx < sampleLimit) {
          const resDict = pg.node.normalizedEntries().Resources;
          const fontRaw = resDict instanceof PDFDict ? resDict.get(PDFName.of('Font')) : undefined;
          const fontDict = fontRaw !== undefined ? pdfDoc.context.lookup(fontRaw) : undefined;
          let hasFont = fontDict instanceof PDFDict && fontDict.entries().length > 0;
          if (!hasFont && resDict instanceof PDFDict) {
            const xObjRaw = resDict.get(PDFName.of('XObject'));
            const xObjDict = xObjRaw !== undefined ? pdfDoc.context.lookup(xObjRaw) : undefined;
            if (xObjDict instanceof PDFDict) {
              for (const [, xRef] of xObjDict.entries()) {
                const xObj = pdfDoc.context.lookup(xRef);
                if (xObj instanceof PDFRawStream && xObj.dict.get(PDFName.of('Subtype')) === PDFName.of('Form')) {
                  const subResRaw = xObj.dict.get(PDFName.of('Resources'));
                  const subRes = subResRaw !== undefined ? pdfDoc.context.lookup(subResRaw) : undefined;
                  const subFontsRaw = subRes instanceof PDFDict ? subRes.get(PDFName.of('Font')) : undefined;
                  const subFonts = subFontsRaw !== undefined ? pdfDoc.context.lookup(subFontsRaw) : undefined;
                  if (subFonts instanceof PDFDict && subFonts.entries().length > 0) {
                    hasFont = true;
                    break;
                  }
                }
              }
            }
          }
          if (hasFont) {
            pagesWithTextEvidence += 1;
          }
        }
        const annotsRaw = pg.node.get(PDFName.of('Annots'));
        const annots = annotsRaw !== undefined ? pdfDoc.context.lookup(annotsRaw) : undefined;
        if (annots instanceof PDFArray) {
          for (let ai = 0; ai < annots.size(); ai += 1) {
            const aRef = annots.get(ai);
            const aDict = pdfDoc.context.lookup(aRef);
            if (aDict instanceof PDFDict && aDict.get(PDFName.of('Subtype')) === PDFName.of('FileAttachment')) {
              const tObj = aDict.get(PDFName.of('T'));
              const nm = tObj instanceof PDFString || tObj instanceof PDFHexString ? tObj.decodeText().trim() : `annotation-file-${String(attachmentNames.length + 1)}`;
              attachmentNames.push(nm);
            }
          }
        }
      }
      if (parsedPages.length > 0) estimatedHasTextLayer = pagesWithTextEvidence > 0;
    } catch {
      // Optional text-layer & attachment scan
    }

    try {
      if (!isEncrypted) { hasArabicText = findArabic(pdfDoc); pictures = picturesInside(pdfDoc); }
    } catch {
      // Without these the app only knows less about the file
    }

    try {
      hasFormFields = pdfDoc.getForm().getFields().length > 0;
    } catch {
      hasFormFields = containsBytePattern(bytes, '/AcroForm');
    }

    try {
      const rawKeywords = pdfDoc.getKeywords();
      const keywords =
        rawKeywords !== undefined && rawKeywords.trim().length > 0
          ? rawKeywords.split(/[,;]+/).map((k) => k.trim()).filter((k) => k.length > 0)
          : [];

      metadata = {
        title: pdfDoc.getTitle() ?? null,
        author: pdfDoc.getAuthor() ?? null,
        subject: pdfDoc.getSubject() ?? null,
        keywords,
        creator: pdfDoc.getCreator() ?? null,
        producer: pdfDoc.getProducer() ?? null,
        creationDate: formatOptionalDate(pdfDoc.getCreationDate()),
        modificationDate: formatOptionalDate(pdfDoc.getModificationDate()),
      };
    } catch {
      metadata = createEmptyMetadata();
    }
  } catch {
    isCorrupted = true;
  }
  // A download that was cut off still opens, but with no pages in it.
  if (pageCount === 0 && !isEncrypted) isCorrupted = true;
  if (pageCount === 0) estimatedHasTextLayer = false;

  // F12: Separate confirmed parsed-object scripts from unverified raw byte matches.
  // If parsing failed (isCorrupted), fall back conservatively to raw byte matches.
  const confirmedScriptTokens = Array.from(confirmedTokenSet);
  const unverifiedScriptByteTokens = Array.from(rawByteTokenSet).filter((t) => !confirmedTokenSet.has(t));
  const detectedScriptTokens = isCorrupted ? Array.from(new Set([...confirmedScriptTokens, ...unverifiedScriptByteTokens])) : confirmedScriptTokens;
  const hasEmbeddedScripts = detectedScriptTokens.length > 0;

  const warnings: InspectionWarningCode[] = [];
  if (hasDigitalSignature) warnings.push('DIGITAL_SIGNATURE_PRESENT');
  if (hasEmbeddedScripts) warnings.push('EMBEDDED_SCRIPTS_DETECTED');
  if (buffer.byteLength >= LARGE_FILE_WARNING_BYTES) warnings.push('LARGE_FILE_OPFS_RECOMMENDED');
  if (isCorrupted) warnings.push('PARTIAL_CORRUPTION_DETECTED');
  if (isEncrypted) warnings.push('ENCRYPTED_DOCUMENT');

  return {
    documentId,
    fileName,
    fileSizeBytes: buffer.byteLength,
    pageCount,
    pdfVersion,
    isEncrypted,
    isCorrupted,
    hasDigitalSignature,
    signatureFieldCount: Math.max(sigCount, hasDigitalSignature ? 1 : 0),
    hasEmbeddedScripts,
    detectedScriptTokens,
    confirmedScriptTokens,
    ...(confirmedScriptObjects.length > 0 ? { confirmedScriptObjects: confirmedScriptObjects.slice(0, 12) } : {}),
    ...(unverifiedScriptByteTokens.length > 0 ? { unverifiedScriptByteTokens } : {}),
    hasFormFields,
    estimatedHasTextLayer,
    hasArabicText,
    pictures,
    ...(attachmentNames.length > 0 ? { attachmentCount: attachmentNames.length, attachmentNames: attachmentNames.slice(0, 20) } : { attachmentCount: 0 }),
    ...(firstPageGeometryMm !== undefined ? { firstPageGeometryMm } : {}),
    metadata,
    warnings,
    ...(existingBookmarks.length > 0 ? { existingBookmarks } : {}),
  };
}
