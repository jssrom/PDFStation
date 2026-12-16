import type { DocumentId } from './types';

export interface PdfPermissions {
  readonly allowPrinting: boolean;
  readonly allowCopying: boolean;
  readonly allowModifying: boolean;
  readonly allowAnnotations: boolean;
}

export type SecurityOperation =
  | {
      readonly tool: 'encrypt';
      readonly documentId: DocumentId;
      readonly userPassword: string;
      readonly ownerPassword: string;
      readonly permissions: PdfPermissions;
      readonly outputFileName: string;
    }
  | {
      readonly tool: 'unlock';
      readonly documentId: DocumentId;
      readonly password: string;
      readonly outputFileName: string;
    };

export type WatermarkPosition = 'center' | 'diagonal' | 'top-start' | 'bottom-end';
export type PageNumberFormat = 'arabic-indic' | 'western';

export interface WatermarkAndNumberingOperation {
  readonly tool: 'watermark-and-number';
  readonly documentId: DocumentId;
  readonly arabicFontBytes: ArrayBuffer;
  readonly watermark?: {
    readonly text: string;
    readonly fontSize: number;
    readonly opacity: number;
    readonly position: WatermarkPosition;
    readonly colorRgb: readonly [number, number, number];
  };
  readonly pageNumbers?: {
    readonly startAt: number;
    readonly format: PageNumberFormat;
    readonly template: string;
    readonly fontSize: number;
    readonly marginBottomPt: number;
  };
  readonly outputFileName: string;
}

export interface DesktopBatchRequest {
  readonly inputDir: string;
  readonly outputDir: string;
  readonly recursive: boolean;
  readonly maxConcurrency: number;
  readonly operationKind: 'compress' | 'flatten' | 'wipe-metadata';
}

export interface DesktopBatchProgress {
  readonly totalFiles: number;
  readonly processedFiles: number;
  readonly failedFiles: readonly { readonly filePath: string; readonly reason: string }[];
}
