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
