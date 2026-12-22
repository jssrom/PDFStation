import type { PdfToolboxError, PdfToolboxErrorCode } from './types';

export class PdfToolboxDomainError extends Error {
  public readonly code: PdfToolboxErrorCode;
  public readonly details?: string;

  public constructor(code: PdfToolboxErrorCode, message: string, details?: string) {
    super(message);
    this.name = 'PdfToolboxDomainError';
    this.code = code;
    if (details !== undefined) {
      this.details = details;
    }
  }

  public toPayload(): PdfToolboxError {
    return {
      code: this.code,
      message: this.message,
      ...(this.details !== undefined ? { details: this.details } : {}),
    };
  }
}

export function normalizeToToolboxError(error: unknown): PdfToolboxError {
  if (error instanceof PdfToolboxDomainError) {
    return error.toPayload();
  }
  if (error instanceof Error) {
    // pdf-lib says "Encrypted"; MuPDF and pdf.js say "password" or "encrypted".
    if (/encrypt|password/i.test(error.message)) {
      return {
        code: 'ENCRYPTED_PDF_REQUIRES_PASSWORD',
        message: 'Document is encrypted and requires a password.',
      };
    }
    // What pdf-lib and MuPDF say about files that are damaged, cut off or not PDFs at all.
    if (/no pdf header|failed to parse pdf|cannot (?:find|parse|recognize|open)|invalid (?:object|xref)|xref|trailer|startxref|no objects found|format error/i.test(error.message)) {
      return { code: 'CORRUPTED_PDF_STRUCTURE', message: error.message };
    }
    // The browser's words for "no internet" (Chrome, Safari, Firefox).
    if (/failed to fetch|load failed|networkerror|network error|err_internet/i.test(error.message)) {
      return { code: 'NETWORK_UNAVAILABLE', message: error.message };
    }
    return {
      code: 'UNKNOWN_PROCESSING_ERROR',
      message: error.message,
    };
  }
  return {
    code: 'UNKNOWN_PROCESSING_ERROR',
    message: 'Unexpected processing failure.',
  };
}
