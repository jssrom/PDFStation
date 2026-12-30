import type { RedactionCheckResult, RedactionPages } from './types.redaction';
import type { DirectionResult } from './types.direction';
import type { EditTextResult } from './types.paragraph';
import type { PageWorkResult } from './types.pageWork';

export type DocumentId = string & { readonly __brand: 'DocumentId' };
export type JobId = string & { readonly __brand: 'JobId' };

export function asDocumentId(value: string): DocumentId {
  return value as DocumentId;
}

export function asJobId(value: string): JobId {
  return value as JobId;
}

export interface DeviceCapabilities {
  readonly isMobile: boolean;
  readonly isIOSSafari: boolean;
  readonly isIpad: boolean;
  readonly hardwareConcurrency: number;
  readonly maxWorkers: number;
  readonly maxRenderDpi: number;
  readonly supportsOPFS: boolean;
  readonly opfsThresholdBytes: number;
  readonly thumbnailCacheLimit: number;
}

export interface PdfMetadata {
  readonly title: string | null;
  readonly author: string | null;
  readonly subject: string | null;
  readonly keywords: readonly string[];
  readonly creator: string | null;
  readonly producer: string | null;
  readonly creationDate: string | null;
  readonly modificationDate: string | null;
}

export type InspectionWarningCode =
  | 'DIGITAL_SIGNATURE_PRESENT'
  | 'EMBEDDED_SCRIPTS_DETECTED'
  | 'ENCRYPTED_DOCUMENT'
  | 'PARTIAL_CORRUPTION_DETECTED'
  | 'LARGE_FILE_OPFS_RECOMMENDED';

export interface PictureInFile { readonly bytes: number; readonly width: number; readonly height: number }

export interface PdfInspectionReport {
  readonly documentId: DocumentId;
  readonly fileName: string;
  readonly fileSizeBytes: number;
  readonly pageCount: number;
  readonly pdfVersion: string;
  readonly isEncrypted: boolean;
  readonly isCorrupted: boolean;
  readonly hasDigitalSignature: boolean;
  readonly signatureFieldCount: number;
  readonly hasEmbeddedScripts: boolean;
  readonly detectedScriptTokens: readonly ('/JS' | '/JavaScript' | '/OpenAction' | '/AA')[];
  readonly confirmedScriptTokens?: readonly ('/JS' | '/JavaScript' | '/OpenAction' | '/AA')[];
  readonly confirmedScriptObjects?: readonly string[];
  readonly unverifiedScriptByteTokens?: readonly ('/JS' | '/JavaScript' | '/OpenAction' | '/AA')[];
  readonly hasFormFields: boolean;
  readonly estimatedHasTextLayer?: boolean;
  /** A font in the file draws Arabic letters. */
  readonly hasArabicText?: boolean;
  /** The pictures that Compress can make smaller, biggest first. */
  readonly pictures?: readonly PictureInFile[];
  readonly attachmentCount?: number;
  readonly attachmentNames?: readonly string[];
  readonly firstPageGeometryMm?: {
    readonly widthMm: number;
    readonly heightMm: number;
    readonly rotation: 0 | 90 | 180 | 270;
    readonly mixedSizes: boolean;
  };
  readonly metadata: PdfMetadata;
  readonly warnings: readonly InspectionWarningCode[];
  readonly existingBookmarks?: readonly { readonly title: string; readonly pageNumber: number }[];
}

export type PageRotation = 0 | 90 | 180 | 270;

export interface PageReference {
  readonly documentId: DocumentId;
  readonly sourcePageIndex: number;
  readonly rotation: PageRotation;
}

export type CompressionPreset = 'web' | 'balanced' | 'print';

export interface CompressionProfile {
  readonly preset: CompressionPreset;
  readonly targetDpi: 96 | 150 | 300;
  readonly jpegQuality: number;
  readonly stripMetadata: boolean;
  readonly keepOriginalIfLarger: boolean;
}

export type PaperSize = 'A4' | 'LETTER' | 'FIT';
export type PageOrientation = 'portrait' | 'landscape' | 'auto';
export type SupportedImageMime = 'image/jpeg' | 'image/png' | 'image/webp';

export interface ImageInputItem {
  readonly id: string;
  readonly fileName: string;
  readonly mimeType: SupportedImageMime;
  readonly buffer: ArrayBuffer;
  readonly rotation?: PageRotation;
}

export type SplitMode =
  | { readonly kind: 'ranges'; readonly expression: string }
  | { readonly kind: 'every-n'; readonly interval: number }
  | { readonly kind: 'extract-all' };

export type ToolOperation =
  | {
      readonly tool: 'merge';
      readonly pages: readonly PageReference[];
      readonly preserveOutline: boolean;
      readonly documentTitles?: Readonly<Record<DocumentId, string>>;
      readonly outputFileName: string;
    }
  | {
      readonly tool: 'split';
      readonly documentId: DocumentId;
      readonly mode: SplitMode;
      readonly outputAsZip: boolean;
      readonly outputBaseName: string;
    }
  | {
      readonly tool: 'organize';
      readonly documentId: DocumentId;
      readonly pages: readonly PageReference[];
      readonly outputFileName: string;
    }
  | {
      readonly tool: 'compress';
      readonly documentId: DocumentId;
      readonly profile: CompressionProfile;
      readonly outputFileName: string;
    }
  | {
      readonly tool: 'flatten';
      readonly documentId: DocumentId;
      readonly flattenForms: boolean;
      readonly flattenAnnotations: boolean;
      readonly removeScripts: boolean;
      readonly outputFileName: string;
    }
  | {
      readonly tool: 'metadata';
      readonly documentId: DocumentId;
      readonly mode: 'update' | 'wipe-all';
      readonly metadata?: Partial<PdfMetadata>;
      readonly outputFileName: string;
    }
  | {
      readonly tool: 'images-to-pdf';
      readonly images: readonly ImageInputItem[];
      readonly paperSize: PaperSize;
      readonly orientation: PageOrientation;
      readonly marginMm: number;
      readonly outputFileName: string;
    }
  | {
      readonly tool: 'pdf-to-images';
      readonly documentId: DocumentId;
      readonly format: 'image/png' | 'image/jpeg';
      readonly quality: number;
      readonly dpi: 72 | 150 | 300;
      readonly pageIndices?: readonly number[];
      readonly outputAsZip: boolean;
      readonly outputBaseName: string;
    };

export interface OutputArtifact {
  readonly fileName: string;
  readonly mimeType:
    | 'application/pdf'
    | 'application/zip'
    | 'image/png'
    | 'image/jpeg'
    | 'text/plain'
    | 'text/markdown'
    | 'text/csv'
    | 'image/svg+xml'
    | 'text/css'
    | 'text/calendar'
    | 'application/json'
    | 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
    | 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    | 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
  readonly byteLength: number;
  readonly buffer: ArrayBuffer;
}

export interface CompressionReport {
  readonly originalBytes: number;
  readonly compressedBytes: number;
  readonly savedBytes: number;
  readonly savedPercent: number;
  readonly keptOriginal: boolean;
  readonly reason: 'SAVED_SPACE' | 'NO_SIGNIFICANT_GAIN' | 'COMPRESSED_WAS_LARGER';
  readonly targetBytes?: number; // Exact user-requested decimal cap in bytes (F25)
  readonly internalTargetBytes?: number; // Internal compression stop margin
  readonly targetMet?: boolean;
}

export interface OperationResult {
  readonly jobId: JobId;
  readonly tool: string;
  readonly artifacts: readonly OutputArtifact[];
  readonly durationMs: number;
  readonly compressionReport?: CompressionReport;
  readonly extractedText?: string;
  readonly removedPages?: readonly number[];
  readonly strippedLinksCount?: number;
  readonly generatedOwnerPassword?: string;
  readonly ocrNetworkTelemetry?: {
    readonly servedFromLocalCache: boolean;
    readonly downloadedAssets: readonly string[];
    readonly downloadedBytes: number;
    readonly sourceLabel: string;
  };
  readonly redactionReport?: {
    readonly status: 'verified' | 'partial';
    readonly totalMatchedRegions: number;
    readonly missedTerms: readonly string[];
    readonly termStats: readonly {
      readonly term: string;
      readonly matchCount: number;
      readonly pages: readonly number[];
    }[];
    readonly pixelCoverageVerified: boolean;
    readonly damagedTextLayerDetected: boolean;
    readonly warningNote?: string;
  };
  readonly redactionCheck?: RedactionCheckResult;
  readonly pageWork?: PageWorkResult;
  readonly direction?: DirectionResult;
  readonly editText?: EditTextResult;
  readonly redactionPages?: RedactionPages;
  /** Words that text recognition read on pages with pictures. */
  readonly pictureTexts?: readonly { readonly page: number; readonly text: string }[];
  readonly preflightSummary?: {
    readonly pageCount: number;
    readonly uniquePageSizes: readonly string[];
    readonly lowDpiImageCount: number;
    readonly unembeddedFontCount: number;
    readonly readyForPrint: boolean;
    readonly issues: readonly {
      readonly severity: 'pass' | 'warn' | 'fail';
      readonly code: string;
      readonly message: string;
      readonly details?: string;
    }[];
  };
  readonly diffSummary?: {
    readonly docAPages: number;
    readonly docBPages: number;
    readonly changedPageCount: number;
    readonly changedPages?: readonly number[];
    readonly referencesMissingAlert?: boolean;
    readonly referencesAlertNote?: string;
    readonly pages: readonly {
      readonly pageNumber: number;
      readonly diffPercent: number;
      readonly status: 'identical' | 'changed' | 'added' | 'removed';
      readonly largestClusterPixels?: number;
      readonly changedTextSnippets?: readonly string[];
    }[];
  };
}

export type PdfToolboxErrorCode =
  | 'UNSUPPORTED_FILE_TYPE'
  | 'ENCRYPTED_PDF_REQUIRES_PASSWORD'
  | 'CORRUPTED_PDF_STRUCTURE'
  | 'INVALID_PAGE_RANGE'
  | 'EMPTY_PAGE_SELECTION'
  | 'MEMORY_LIMIT_EXCEEDED'
  | 'OPFS_NOT_AVAILABLE'
  | 'WASM_MODULE_LOAD_FAILED'
  | 'OCR_MODELS_NOT_INSTALLED'
  | 'ARABIC_FONT_REQUIRED'
  | 'ALREADY_UNLOCKED'
  | 'ZIP_LIMIT_EXCEEDED'
  | 'JOB_CANCELLED'
  | 'NO_TEXT_LAYER'
  | 'NETWORK_UNAVAILABLE'
  | 'UNKNOWN_PROCESSING_ERROR';

export interface PdfToolboxError {
  readonly code: PdfToolboxErrorCode;
  readonly message: string;
  readonly details?: string;
}

export type WorkerRequest =
  | {
      readonly type: 'INSPECT_PDF';
      readonly jobId: JobId;
      readonly documentId: DocumentId;
      readonly fileName: string;
      readonly buffer: ArrayBuffer;
    }
  | {
      readonly type: 'EXECUTE_OPERATION';
      readonly jobId: JobId;
      readonly operation: ToolOperation;
      readonly sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>;
    }
  | {
      readonly type: 'CANCEL_JOB';
      readonly jobId: JobId;
    };

export type WorkerResponse =
  | {
      readonly type: 'PROGRESS';
      readonly jobId: JobId;
      readonly percent: number;
      readonly stage: string;
    }
  | {
      readonly type: 'INSPECT_SUCCESS';
      readonly jobId: JobId;
      readonly report: PdfInspectionReport;
    }
  | {
      readonly type: 'OPERATION_SUCCESS';
      readonly jobId: JobId;
      readonly result: OperationResult;
    }
  | {
      readonly type: 'ERROR';
      readonly jobId: JobId;
      readonly error: PdfToolboxError;
    };
