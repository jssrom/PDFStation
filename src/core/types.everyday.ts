import type { DocumentId } from './types';

export type QuickStampKind = 'true-copy' | 'paid' | 'approved' | 'draft' | 'urgent';
export type CornerPlacement = 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right' | 'center';
export type FillItemKind = 'text' | 'checkmark' | 'circle';

export interface FormFillOverlayItem {
  readonly id: string;
  readonly pageNumber: number; // 1-based
  readonly kind: FillItemKind;
  readonly text: string;
  readonly xRatio: number; // 0..1 from left
  readonly yRatio: number; // 0..1 from top
  readonly fontSize: number;
}

export type TypoFontFamily = 'sans' | 'serif' | 'mono';

export interface TypoPatchItem {
  readonly id: string;
  readonly pageNumber: number; // 1-based
  readonly xRatio: number; // 0..1 from left
  readonly yRatio: number; // 0..1 from top
  readonly widthRatio: number; // 0..1
  readonly heightRatio: number; // 0..1
  readonly replacementText: string;
  readonly fontSize: number;
  readonly fontFamily: TypoFontFamily;
}

export interface ReceiptEntryInput {
  readonly id: string;
  readonly fileName: string;
  readonly mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
  readonly buffer: ArrayBuffer;
  readonly storeName: string;
  readonly purchaseDate: string;
  readonly amountText: string;
}

export type EverydayToolOperation =
  // 6. ID Card Front & Back on single A4 page
  | {
      readonly tool: 'id-card-merge';
      readonly frontImage: {
        readonly mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
        readonly buffer: ArrayBuffer;
      };
      readonly backImage: {
        readonly mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
        readonly buffer: ArrayBuffer;
      };
      readonly realCardScale: boolean; // ISO/IEC 7810 ID-1 (85.6 x 53.98 mm)
      readonly drawCutGuides: boolean;
      readonly outputFileName: string;
    }
  // 7. Type & Fill Anywhere over any PDF
  | {
      readonly tool: 'type-and-fill';
      readonly documentId: DocumentId;
      readonly items: readonly FormFillOverlayItem[];
      readonly arabicFontBytes?: ArrayBuffer;
      readonly outputFileName: string;
    }
  // 8. Quick Stamps (True Copy, Paid, Approved, Draft, Urgent)
  | {
      readonly tool: 'quick-stamp';
      readonly documentId: DocumentId;
      readonly stampKind: QuickStampKind;
      readonly customLabel?: string;
      readonly placement: CornerPlacement;
      readonly customXRatio?: number;
      readonly customYRatio?: number;
      readonly applyToAllPages: boolean;
      readonly targetPageNumber: number; // 1-based
      readonly scale: number; // 0.7..1.6
      readonly sealStyle?: 'classic-box' | 'gulf-round-seal';
      readonly arabicFontBytes?: ArrayBuffer;
      readonly outputFileName: string;
    }
  // 9. Receipts Binder (Store + Date + Amount footer)
  | {
      readonly tool: 'receipts-binder';
      readonly receipts: readonly ReceiptEntryInput[];
      readonly includeSummaryCover: boolean;
      readonly exportSummaryCsv?: boolean;
      readonly arabicFontBytes?: ArrayBuffer;
      readonly outputFileName: string;
    }
  // 10. Offline QR Code Stamper
  | {
      readonly tool: 'qr-stamper';
      readonly documentId: DocumentId;
      readonly payload: string;
      readonly caption: string;
      readonly placement: Exclude<CornerPlacement, 'center'>;
      readonly sizeMm: number;
      readonly pageNumber: number; // 1-based, 0 = all pages
      readonly outputFileName: string;
    }
  // 12. Replace Single Page
  | {
      readonly tool: 'replace-page';
      readonly baseDocumentId: DocumentId;
      readonly replacementDocumentId: DocumentId;
      readonly targetPageNumber: number; // 1-based page in base doc to replace
      readonly replacementSourcePage: number; // 1-based page in replacement doc
      readonly outputFileName: string;
    }
  // 13. Reverse Page Order
  | {
      readonly tool: 'reverse-pages';
      readonly documentId: DocumentId;
      readonly outputFileName: string;
    }
  // 14. Grayscale Converter
  | {
      readonly tool: 'grayscale-pdf';
      readonly documentId: DocumentId;
      readonly dpi: 110 | 150 | 200;
      readonly outputFileName: string;
    }
  // 15. Booklet Maker (Saddle-Stitch Imposition)
  | {
      readonly tool: 'booklet-maker';
      readonly documentId: DocumentId;
      readonly rtlBinding: boolean;
      readonly outputFileName: string;
    }
  // 16. Strip Hyperlinks
  | {
      readonly tool: 'strip-hyperlinks';
      readonly documentId: DocumentId;
      readonly outputFileName: string;
    }
  // Normal User 2: Split PDF into size-bounded parts under N MB (with page ranges in filenames)
  | {
      readonly tool: 'split-by-size';
      readonly documentId: DocumentId;
      readonly maxPartSizeMb: number;
      readonly outputBaseName: string;
    }
  // Normal User 3: Repair Damaged PDF via MuPDF xref rebuild
  | {
      readonly tool: 'repair-pdf';
      readonly documentId: DocumentId;
      readonly outputFileName: string;
    }
  // Normal User 4: Auto-Straighten Sideways Pages by detecting text baseline orientation
  | {
      readonly tool: 'auto-straighten';
      readonly documentId: DocumentId;
      readonly outputFileName: string;
    }
  // Normal User 7: Fix a Typo in Place (white mask + closely matching font)
  | {
      readonly tool: 'fix-typo';
      readonly documentId: DocumentId;
      readonly patches: readonly TypoPatchItem[];
      readonly arabicFontBytes?: ArrayBuffer;
      readonly outputFileName: string;
    };
