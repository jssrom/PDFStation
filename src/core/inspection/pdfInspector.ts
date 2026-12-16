import { PDFDocument } from 'pdf-lib';
import type {
  DocumentId,
  InspectionWarningCode,
  PdfInspectionReport,
  PdfMetadata,
} from '../types';

type ScriptToken = '/JS' | '/JavaScript' | '/OpenAction' | '/AA';

const SCRIPT_TOKENS: readonly ScriptToken[] = ['/JS', '/JavaScript', '/OpenAction', '/AA'];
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
        if (haystack[i + j] !== needle[j]) {
          matched = false;
          break;
        }
      }
      if (matched) {
        count += 1;
        i += needle.length - 1;
      }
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
      if (haystack[i + j] !== needle[j]) {
        matched = false;
        break;
      }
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
  return {
    title: null,
    author: null,
    subject: null,
    keywords: [],
    creator: null,
    producer: null,
    creationDate: null,
    modificationDate: null,
  };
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

  const sigCount = countBytePattern(bytes, '/Type /Sig') + countBytePattern(bytes, '/Type/Sig');
  const hasByteRange = containsBytePattern(bytes, '/ByteRange');
  const hasDigitalSignature =
    sigCount > 0 || (hasByteRange && containsBytePattern(bytes, '/Sig'));

  const detectedScriptTokens: ScriptToken[] = [];
  for (const token of SCRIPT_TOKENS) {
    if (containsBytePattern(bytes, token)) {
      detectedScriptTokens.push(token);
    }
  }

  const hasEmbeddedScripts = detectedScriptTokens.length > 0;
  const hasEncryptDict = containsBytePattern(bytes, '/Encrypt');

  const warnings: InspectionWarningCode[] = [];
  if (hasDigitalSignature) warnings.push('DIGITAL_SIGNATURE_PRESENT');
  if (hasEmbeddedScripts) warnings.push('EMBEDDED_SCRIPTS_DETECTED');
  if (buffer.byteLength >= LARGE_FILE_WARNING_BYTES) {
    warnings.push('LARGE_FILE_OPFS_RECOMMENDED');
  }

  let pageCount = 0;
  let isEncrypted = hasEncryptDict;
  let isCorrupted = false;
  let hasFormFields = false;
  let metadata: PdfMetadata = createEmptyMetadata();

  try {
    const pdfDoc = await PDFDocument.load(bytes, {
      ignoreEncryption: true,
      updateMetadata: false,
      throwOnInvalidObject: false,
    });

    isEncrypted = pdfDoc.isEncrypted || hasEncryptDict;
    pageCount = pdfDoc.getPageCount();

    try {
      hasFormFields = pdfDoc.getForm().getFields().length > 0;
    } catch {
      hasFormFields = containsBytePattern(bytes, '/AcroForm');
    }

    const rawKeywords = pdfDoc.getKeywords();
    const keywords =
      rawKeywords !== undefined && rawKeywords.trim().length > 0
        ? rawKeywords
            .split(/[,;]+/)
            .map((k) => k.trim())
            .filter((k) => k.length > 0)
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
    warnings.push('PARTIAL_CORRUPTION_DETECTED');
  }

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
  };
}
