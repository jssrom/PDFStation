import type { DocumentId, PaperSize } from './types';

export type NupSlidesPerPage = 2 | 4 | 6;
export type NotePagePattern = 'blank' | 'ruled' | 'grid' | 'dot-grid';
export type NoteInsertMode = 'after-each' | 'every-n' | 'at-end';
export type FrontMatterStyle = 'roman' | 'arabic-abjad';
export type SignaturePlacement = 'bottom-start' | 'bottom-center' | 'bottom-end';
export type ScannerFilter = 'original' | 'bw-crisp' | 'high-contrast' | 'whiteboard-clean';
export type OcrLanguage = 'ara' | 'eng' | 'ara+eng' | 'fas+eng' | 'urd+eng';

export interface BookmarkNodeInput {
  readonly id: string;
  readonly title: string;
  readonly pageNumber: number;
}

export interface RedactionBox {
  readonly pageIndex: number;
  readonly xRatio: number;
  readonly yRatio: number;
  readonly widthRatio: number;
  readonly heightRatio: number;
}

export interface ScannerImageFrame {
  readonly id: string;
  readonly fileName: string;
  readonly mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
  readonly buffer: ArrayBuffer;
  readonly filter: ScannerFilter;
  readonly cropInsetRatio: number;
}

export type PipelineStepKind =
  | 'normalize-a4'
  | 'auto-crop'
  | 'remove-blank-pages'
  | 'mixed-numbering'
  | 'wipe-metadata'
  | 'compress-balanced'
  | 'compress-target-5mb'
  | 'flatten-sanitize';

export interface SavedPipeline {
  readonly id: string;
  readonly name: string;
  readonly steps: readonly PipelineStepKind[];
}

export interface PreflightIssue {
  readonly severity: 'pass' | 'warn' | 'fail';
  readonly code:
    | 'PAGE_SIZES_UNIFORM'
    | 'MIXED_PAGE_SIZES'
    | 'LOW_DPI_IMAGES'
    | 'IMAGES_PRINT_READY'
    | 'UNEMBEDDED_FONTS'
    | 'FONTS_OK'
    | 'ENCRYPTED_OR_SIGNED'
    | 'FILE_SIZE_OK'
    | 'FILE_TOO_LARGE'
    | 'FILENAME_SAFE'
    | 'FILENAME_WARN'
    | 'PDFA_DETECTED'
    | 'PDFA_MISSING'
    | 'PAGE_NOT_A4';
  readonly message: string;
  readonly details?: string;
}

export interface PreflightReport {
  readonly pageCount: number;
  readonly uniquePageSizes: readonly string[];
  readonly lowDpiImageCount: number;
  readonly unembeddedFontCount: number;
  readonly issues: readonly PreflightIssue[];
  readonly readyForPrint: boolean;
}

export interface VisualDiffPageSummary {
  readonly pageNumber: number;
  readonly diffPercent: number;
  readonly status: 'identical' | 'changed' | 'added' | 'removed';
  readonly largestClusterPixels?: number;
  readonly changedTextSnippets?: readonly string[];
}

export interface VisualDiffReport {
  readonly docAPages: number;
  readonly docBPages: number;
  readonly changedPageCount: number;
  readonly pages: readonly VisualDiffPageSummary[];
  readonly changedPages?: readonly number[];
  readonly referencesMissingAlert?: boolean;
  readonly referencesAlertNote?: string;
}

export type CampusToolOperation =
  | {
      readonly tool: 'nup-handout';
      readonly documentId: DocumentId;
      readonly slidesPerPage: NupSlidesPerPage;
      readonly includeNotesLines: boolean;
      readonly orientation: 'portrait' | 'landscape';
      readonly rtlOrder?: boolean;
      readonly includeSlideNumbers?: boolean;
      readonly trimHeaderPercent?: number;
      readonly deduplicateRevealSlides?: boolean;
      readonly outputFileName: string;
    }
  | {
      readonly tool: 'invert-dark-slides';
      readonly documentId: DocumentId;
      readonly autoDetectOnlyDark: boolean;
      readonly dpi: 110 | 150 | 200;
      readonly outputFileName: string;
    }
  | {
      readonly tool: 'auto-crop';
      readonly documentId: DocumentId;
      readonly paddingPt: number;
      readonly whiteThreshold: number;
      readonly uniformCropAllPages?: boolean;
      readonly outputFileName: string;
    }
  | {
      readonly tool: 'insert-note-pages';
      readonly documentId: DocumentId;
      readonly pattern: NotePagePattern;
      readonly mode: NoteInsertMode;
      readonly interval: number;
      readonly outputFileName: string;
    }
  | {
      readonly tool: 'extract-annotated';
      readonly documentId: DocumentId;
      readonly outputFileName: string;
    }
  | {
      readonly tool: 'normalize-pages';
      readonly documentId: DocumentId;
      readonly targetSize: Exclude<PaperSize, 'FIT'>;
      readonly orientation: 'portrait' | 'landscape' | 'auto';
      readonly marginMm: number;
      readonly outputFileName: string;
    }
  | {
      readonly tool: 'compress-target-size';
      readonly documentId: DocumentId;
      readonly targetMaxBytes: number;
      readonly stripMetadata: boolean;
      readonly includeArchiveCopy?: boolean;
      readonly autoSplitOnCapMiss?: boolean;
      readonly outputFileName: string;
    }
  | {
      readonly tool: 'academic-cover';
      readonly documentId?: DocumentId;
      readonly direction: 'rtl' | 'ltr';
      readonly university: string;
      readonly department: string;
      readonly course: string;
      readonly title: string;
      readonly studentName: string;
      readonly studentId: string;
      readonly instructor: string;
      readonly dateText: string;
      readonly template?: 'classic' | 'modern' | 'calligraphic';
      readonly accentColorHex?: string;
      readonly arabicFontBytes?: ArrayBuffer;
      readonly logoBytes?: ArrayBuffer;
      readonly logoMimeType?: 'image/png' | 'image/jpeg';
      readonly outputFileName: string;
    }
  | {
      readonly tool: 'edit-bookmarks';
      readonly documentId: DocumentId;
      readonly bookmarks: readonly BookmarkNodeInput[];
      readonly outputFileName: string;
    }
  | {
      readonly tool: 'mixed-numbering';
      readonly documentId: DocumentId;
      readonly skipFirstPages: number;
      readonly frontMatterEndPage: number;
      readonly frontMatterStyle: FrontMatterStyle;
      readonly mainDigitStyle: 'arabic-indic' | 'western';
      readonly arabicFontBytes?: ArrayBuffer;
      readonly outputFileName: string;
    }
  | {
      readonly tool: 'sign-handwritten';
      readonly documentId: DocumentId;
      readonly signaturePngBytes: ArrayBuffer;
      readonly pageNumber: number;
      readonly placement: SignaturePlacement;
      readonly widthPt: number;
      readonly includeDateStamp: boolean;
      readonly isRtl?: boolean;
      readonly outputFileName: string;
    }
  | {
      readonly tool: 'arabic-text-fixer';
      readonly documentId: DocumentId;
      readonly reverseVisualRtlRuns: boolean;
      readonly outputFormat: 'txt' | 'md';
      readonly outputFileName: string;
    }
  | {
      readonly tool: 'offline-ocr';
      readonly documentId: DocumentId;
      readonly language: OcrLanguage;
      readonly dpi: 150 | 200;
      readonly allowRemoteModelDownload?: boolean;
      /** 'best': larger, more accurate language models (one-time download, then offline). */
      readonly modelQuality?: 'standard' | 'best';
      readonly arabicFontBytes?: ArrayBuffer;
      readonly outputFileName: string;
    }
  | {
      readonly tool: 'camera-scanner';
      readonly frames: readonly ScannerImageFrame[];
      readonly paperSize: PaperSize;
      readonly outputFileName: string;
    }
  | {
      readonly tool: 'remove-blank-pages';
      readonly documentId: DocumentId;
      readonly whiteRatioThreshold: number;
      readonly outputFileName: string;
    }
  | {
      readonly tool: 'extract-images';
      readonly documentId: DocumentId;
      readonly outputBaseName: string;
    }
  | {
      readonly tool: 'extract-tables-csv';
      readonly documentId: DocumentId;
      /** Left out by older saved steps, which made CSV. */
      readonly format?: 'xlsx' | 'csv';
      readonly outputFileName: string;
    }
  | {
      readonly tool: 'pdf-to-powerpoint';
      readonly documentId: DocumentId;
      readonly outputFileName: string;
    }
  | {
      readonly tool: 'pdf-to-word';
      readonly documentId: DocumentId;
      readonly outputFileName: string;
    }
  | {
      readonly tool: 'markdown-to-pdf';
      readonly markdown: string;
      readonly direction: 'rtl' | 'ltr';
      readonly paperSize: Exclude<PaperSize, 'FIT'>;
      readonly arabicFontBytes?: ArrayBuffer;
      readonly outputFileName: string;
    }
  | {
      readonly tool: 'visual-diff';
      readonly documentAId: DocumentId;
      readonly documentBId: DocumentId;
      readonly outputFileName: string;
    }
  | {
      readonly tool: 'true-redaction';
      readonly documentId: DocumentId;
      readonly boxes: readonly RedactionBox[];
      readonly dpi: 150 | 200;
      /** true: delete only what is under the boxes. false: turn those pages into pictures. Left out by blind marking. */
      readonly keepText?: boolean;
      readonly outputFileName: string;
    }
  | {
      readonly tool: 'print-preflight';
      readonly documentId: DocumentId;
    }
  | {
      readonly tool: 'strip-header-footer';
      readonly documentId: DocumentId;
      readonly topMm: number;
      readonly bottomMm: number;
      readonly leftMm: number;
      readonly rightMm: number;
      readonly whiteoutInsteadOfCrop: boolean;
      readonly outputFileName: string;
    }
  | {
      readonly tool: 'share-safe-preset';
      readonly documentId: DocumentId;
      readonly watermarkText: string;
      readonly ownerPassword: string;
      readonly stripAttachments?: boolean;
      /** Look for text hidden under boxes, on switched-off layers and outside the page, and delete it. */
      readonly removeHidden?: boolean;
      readonly arabicFontBytes?: ArrayBuffer;
      readonly outputFileName: string;
    }
  | {
      readonly tool: 'run-pipeline';
      readonly documentId: DocumentId;
      readonly steps: readonly PipelineStepKind[];
      readonly outputFileName: string;
    };
