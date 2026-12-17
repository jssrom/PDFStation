import { PDFDict, PDFDocument, PDFName } from 'pdf-lib';
import { extractRootOutlines } from '../engines/structural/outlineBuilder';
import type {
  DocumentId,
  InspectionWarningCode,
  PdfInspectionReport,
  PdfMetadata,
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

  const tokenSet = new Set<ScriptToken>();
  for (const token of RAW_UNCONDITIONAL_SCRIPT_TOKENS) {
    if (containsBytePattern(bytes, token)) {
      tokenSet.add(token);
    }
  }
  // Only flag raw /OpenAction if raw JS/Launch is also present (avoids false positives on benign "open at page 1")
  if (
    containsBytePattern(bytes, '/OpenAction') &&
    (containsBytePattern(bytes, '/JS') ||
      containsBytePattern(bytes, '/JavaScript') ||
      containsBytePattern(bytes, '/Launch'))
  ) {
    tokenSet.add('/OpenAction');
  }

  const hasEncryptDict = containsBytePattern(bytes, '/Encrypt');
  let pageCount = 0;
  let isEncrypted = hasEncryptDict;
  let isCorrupted = false;
  let hasFormFields = false;
  let metadata: PdfMetadata = createEmptyMetadata();
  let existingBookmarks: readonly { readonly title: string; readonly pageNumber: number }[] = [];

  try {
    const pdfDoc = await PDFDocument.load(bytes, {
      ignoreEncryption: true,
      updateMetadata: false,
      throwOnInvalidObject: false,
    });

    isEncrypted = pdfDoc.isEncrypted || hasEncryptDict;
    pageCount = pdfDoc.getPageCount();
    existingBookmarks = extractRootOutlines(pdfDoc).map((b) => ({ title: b.title, pageNumber: b.targetPageIndex + 1 }));

    // Check Catalog /OpenAction semantically: arrays like [pageRef /Fit] or /S /GoTo are benign navigation!
    const openActionDict = pdfDoc.catalog.lookupMaybe(PDFName.of('OpenAction'), PDFDict);
    if (openActionDict !== undefined) {
      const subtype = openActionDict.get(PDFName.of('S'));
      const subtypeName = subtype instanceof PDFName ? subtype.decodeText() : '';
      if (DANGEROUS_ACTION_SUBTYPES.has(subtypeName) || openActionDict.has(PDFName.of('JS'))) {
        tokenSet.add('/OpenAction');
      }
    }

    for (const [, obj] of pdfDoc.context.enumerateIndirectObjects()) {
      if (!(obj instanceof PDFDict)) continue;

      const typeVal = obj.get(PDFName.of('Type'));
      if (typeVal instanceof PDFName && typeVal.decodeText() === 'Sig') {
        hasDigitalSignature = true;
        sigCount = Math.max(sigCount, 1);
      }

      for (const [keyObj, valObj] of obj.entries()) {
        const keyName = `/${keyObj.decodeText()}`;
        const mappedKey = DANGEROUS_DICT_KEYS.get(keyName);
        if (mappedKey !== undefined) tokenSet.add(mappedKey);
        if (valObj instanceof PDFName) {
          const valName = `/${valObj.decodeText()}`;
          const mappedVal = DANGEROUS_DICT_KEYS.get(valName);
          if (mappedVal !== undefined) tokenSet.add(mappedVal);
        }
      }
    }

    try {
      hasFormFields = pdfDoc.getForm().getFields().length > 0;
    } catch {
      hasFormFields = containsBytePattern(bytes, '/AcroForm');
    }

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
    isCorrupted = true;
  }

  const detectedScriptTokens = Array.from(tokenSet);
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
    hasFormFields,
    metadata,
    warnings,
    ...(existingBookmarks.length > 0 ? { existingBookmarks } : {}),
  };
}
