import type { OcrLanguage } from './types.campus';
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
export type ErrandPresetKind = 'visa-application' | 'ministry-portal' | 'university-admission';
export type PassportPhotoSizeKind = '40x60mm' | '35x45mm' | '51x51mm';
export type OfficialLetterKind = 'salary-certificate' | 'leave-request' | 'no-objection';

export interface AttachmentUploadItem {
  readonly fileName: string;
  readonly mimeType: string;
  readonly buffer: ArrayBuffer;
}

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
  readonly taxText?: string;
}

export interface PacketChecklistSlot {
  readonly id: string;
  readonly label: string;
  readonly required: boolean;
  readonly assignedDocId: DocumentId | null;
}

export interface AcroFormFieldValue {
  readonly name: string;
  readonly kind: 'text' | 'checkbox' | 'dropdown' | 'radio';
  readonly value: string | boolean;
}

export interface ApprovedSignaturePlacement {
  readonly id: string;
  readonly pageIndex: number; // 0-based
  readonly xRatio: number;
  readonly yRatio: number;
  readonly matchedLabel: string;
  readonly approved: boolean;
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
      readonly vatRatePercent?: number;
      readonly vatMode?: 'exclusive' | 'inclusive';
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
      readonly trueKBlackOnly?: boolean;
      readonly outputFileName: string;
    }
  // 15. Booklet Maker (Saddle-Stitch Imposition)
  | {
      readonly tool: 'booklet-maker';
      readonly documentId: DocumentId;
      readonly rtlBinding: boolean;
      readonly creepMmPerSheet?: number;
      readonly lowInkProof?: boolean; // Designer 29: numbered fold-simulation low-ink proof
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
    }
  // Stage 5 Normal User 1: Offline Word (.docx), Excel (.xlsx), PowerPoint (.pptx) to PDF
  | {
      readonly tool: 'office-to-pdf';
      readonly fileName: string;
      readonly fileBuffer: ArrayBuffer;
      readonly arabicFontBytes?: ArrayBuffer;
      readonly outputFileName: string;
    }
  // Stage 5 Normal User 2: Ready-made Errand Presets (Visa, Ministry, University)
  | {
      readonly tool: 'errand-presets';
      readonly documentId: DocumentId;
      readonly preset: ErrandPresetKind;
      readonly outputFileName: string;
    }
  // Stage 5 Normal User 3: Passport & ID Photo Sheets (4x6 cm, 3.5x4.5 cm, 2x2 in on A4)
  | {
      readonly tool: 'passport-photo-sheet';
      readonly photoMimeType: 'image/jpeg' | 'image/png' | 'image/webp';
      readonly photoBuffer: ArrayBuffer;
      readonly photoSize: PassportPhotoSizeKind;
      readonly copiesCount: number; // 0 = fill whole A4 sheet
      readonly drawCutGuides: boolean;
      readonly outputFileName: string;
    }
  // Stage 5 Normal User 4: Bilingual Letter Templates (Salary, Leave, NOC + signature/stamp)
  | {
      readonly tool: 'letter-templates';
      readonly templateKind: OfficialLetterKind;
      readonly language: 'ar' | 'en';
      readonly recipientName: string;
      readonly organizationName: string;
      readonly senderName: string;
      readonly senderIdNumber: string;
      readonly senderJobTitle: string;
      readonly detailsText: string;
      readonly dateText: string;
      readonly includeOfficialStamp: boolean;
      readonly signaturePngBytes?: ArrayBuffer;
      readonly arabicFontBytes?: ArrayBuffer;
      readonly outputFileName: string;
    }
  // Stage 5 Normal User 5: Quick Copy Text from a Photo (OCR without creating a PDF)
  | {
      readonly tool: 'photo-to-text';
      readonly photoMimeType: 'image/jpeg' | 'image/png' | 'image/webp';
      readonly photoBuffer: ArrayBuffer;
      readonly language: OcrLanguage;
      readonly allowRemoteModelDownload?: boolean;
      readonly outputFileName: string;
    }
  // Stage 5 Normal User 6: PDF Attachments Manager (List/Extract or Embed files inside a PDF)
  | {
      readonly tool: 'pdf-attachments';
      readonly documentId: DocumentId;
      readonly mode: 'extract' | 'attach';
      readonly attachmentsToAdd?: readonly AttachmentUploadItem[];
      readonly outputFileName: string;
    }
  // v5 Stage 3 — Everyday 01: Application Packet Checklist Builder
  | {
      readonly tool: 'application-packet';
      readonly packetTitle: string;
      readonly slots: readonly PacketChecklistSlot[];
      readonly addBookmarks: boolean;
      readonly outputFileName: string;
    }
  // v5 Stage 3 — Everyday 02: Find Repeated / Duplicate Pages
  | {
      readonly tool: 'find-duplicate-pages';
      readonly documentIds: readonly DocumentId[];
      readonly fileNamesById: Readonly<Record<DocumentId, string>>;
      readonly mode: 'report-only' | 'remove-duplicates';
      readonly similarityThreshold: number; // 0.75..0.98
      readonly outputFileName: string;
    }
  // v5 Stage 3 — Everyday 03: Rescue Phone Photo (rectified 4-corner photo -> clean A4 PDF)
  | {
      readonly tool: 'rescue-phone-photo';
      readonly rectifiedImageBuffer: ArrayBuffer;
      readonly mimeType: 'image/jpeg' | 'image/png';
      readonly enhanceContrast: boolean;
      readonly outputFileName: string;
    }
  // v5 Stage 3 — Everyday 04: Split by Bookmarks (PDF outline -> named chapter PDFs ZIP)
  | {
      readonly tool: 'split-by-bookmarks';
      readonly documentId: DocumentId;
      readonly includeFrontMatter: boolean;
      readonly outputZipName: string;
    }
  // v5 Stage 3 — Everyday 05: Fill Real AcroForm Fields (editable, flattened, or both)
  | {
      readonly tool: 'fill-acroform';
      readonly documentId: DocumentId;
      readonly values: readonly AcroFormFieldValue[];
      readonly exportMode: 'editable' | 'flattened' | 'both-zip';
      readonly outputBaseName: string;
    }
  // v5 Stage 3 — Everyday 06: Smart Signature Lines (detect repeated lines & stamp approved placements)
  | {
      readonly tool: 'smart-signature-lines';
      readonly documentId: DocumentId;
      readonly mode: 'detect-only' | 'stamp-approved';
      readonly placements?: readonly ApprovedSignaturePlacement[];
      readonly signaturePngBytes?: ArrayBuffer;
      readonly includeDateStamp: boolean;
      readonly widthPt: number;
      readonly outputFileName: string;
    };
