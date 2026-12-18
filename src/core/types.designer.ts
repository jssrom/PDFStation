import type { DocumentId, SupportedImageMime } from './types';
import type { RedactionBox } from './types.campus';

export type StepRepeatSheetSize = 'A4' | 'SRA3';
export type SoftProofProfile = 'fogra39' | 'swop-v2' | 'uncoated-fogra29';
export type PdfXStandard = 'PDF/X-1a' | 'PDF/X-4';
export type SeparationPlate = 'C' | 'M' | 'Y' | 'K';

export interface PortfolioImageItem {
  readonly id: string;
  readonly fileName: string;
  readonly mimeType: SupportedImageMime;
  readonly buffer: ArrayBuffer;
  readonly caption: string;
}

export type DesignerToolOperation =
  // Designer 1 (v3): Bleed & Crop Marks
  | {
      readonly tool: 'bleed-crop-marks';
      readonly documentId: DocumentId;
      readonly bleedMm: number;
      readonly markLengthMm: number;
      readonly includeRegistrationMarks: boolean;
      readonly bleedFillMode?: 'white' | 'extend-edge';
      readonly outputFileName: string;
    }
  // Designer 2 (v3): Colour Preflight
  | {
      readonly tool: 'color-preflight';
      readonly documentId: DocumentId;
      readonly outputBaseName: string;
    }
  // Designer 3 (v3): Font Inspector
  | {
      readonly tool: 'font-inspector';
      readonly documentId: DocumentId;
      readonly outputBaseName: string;
    }
  // Designer 4 (v3): Export to SVG & Transparent PNG
  | {
      readonly tool: 'export-svg-png';
      readonly documentId: DocumentId;
      readonly format: 'svg' | 'transparent-png';
      readonly dpi: 150 | 300;
      readonly pageRangeExpr: string;
      readonly outputBaseName: string;
    }
  // Designer 5 (v3): Step-and-Repeat Imposition
  | {
      readonly tool: 'step-and-repeat';
      readonly documentId: DocumentId;
      readonly sourcePageNumber: number;
      readonly sheetSize: StepRepeatSheetSize;
      readonly gapMm: number;
      readonly drawCropMarks: boolean;
      readonly outputFileName: string;
    }
  // Designer 6 (v3): Page Colour Palette Extractor
  | {
      readonly tool: 'extract-palette';
      readonly documentId: DocumentId;
      readonly pageNumber: number;
      readonly maxColors: number;
      readonly outputBaseName: string;
    }
  // === Stage 7 Pro Prepress & Designer Print Studio (10 new tools + Booklet Creep above) ===
  // 1. Ink Coverage Check (Total Area Coverage > 300% heat map)
  | {
      readonly tool: 'ink-coverage-check';
      readonly documentId: DocumentId;
      readonly maxTacPercent: number; // default 300%
      readonly outputFileName: string;
    }
  // 2. CMYK Soft Proof Simulation (FOGRA39 / SWOP / Uncoated)
  | {
      readonly tool: 'cmyk-soft-proof';
      readonly documentId: DocumentId;
      readonly profile: SoftProofProfile;
      readonly simulatePaperWhite: boolean;
      readonly dpi: 110 | 150;
      readonly outputFileName: string;
    }
  // 3. Low-Resolution PPI Overlay Map (< 300 PPI flagged in red)
  | {
      readonly tool: 'low-res-map';
      readonly documentId: DocumentId;
      readonly minPpi: number; // default 300
      readonly outputBaseName: string;
    }
  // 4. Rich Black & Overprint Check
  | {
      readonly tool: 'rich-black-overprint';
      readonly documentId: DocumentId;
      readonly maxSmallTextPt?: number;
      readonly outputBaseName: string;
    }
  // 5. PDF/X-1a & PDF/X-4 Standards Preflight
  | {
      readonly tool: 'pdfx-preflight';
      readonly documentId: DocumentId;
      readonly targetStandard: PdfXStandard;
      readonly outputBaseName: string;
    }
  // 6. Transparency & Blend-Mode Report
  | {
      readonly tool: 'transparency-report';
      readonly documentId: DocumentId;
      readonly outputBaseName: string;
    }
  // 7. Grid & Guides Overlay (margins, columns, gutter, baseline grid)
  | {
      readonly tool: 'grid-guides-overlay';
      readonly documentId: DocumentId;
      readonly marginMm: number;
      readonly columns: number;
      readonly gutterMm: number;
      readonly baselinePt: number;
      readonly outputFileName: string;
    }
  // 8. Portfolio Builder (captioned grid PDF from images or PDF pages)
  | {
      readonly tool: 'portfolio-builder';
      readonly documentId?: DocumentId;
      readonly images?: readonly PortfolioImageItem[];
      readonly title: string;
      readonly subtitle: string;
      readonly columns: 2 | 3;
      readonly orientation: 'landscape' | 'portrait';
      readonly outputFileName: string;
    }
  // 10. Client Proof Sheet (thumbnails + crop marks + CMYK colour bar + Approval Sign-Off box)
  | {
      readonly tool: 'client-proof-sheet';
      readonly documentId: DocumentId;
      readonly clientName: string;
      readonly projectTitle: string;
      readonly jobCode: string;
      readonly outputFileName: string;
    }
  // 11. Export Facing Spreads (side-by-side facing pages as PNG/JPG ZIP or Spreads PDF)
  | {
      readonly tool: 'export-spreads';
      readonly documentId: DocumentId;
      readonly rtlReadingOrder: boolean;
      readonly firstPageSoloCover: boolean;
      readonly outputMode: 'images-zip' | 'spreads-pdf';
      readonly dpi: 150 | 200;
      readonly outputBaseName: string;
    }
  // === v5 Stage 6 — Designers Pro Suite (Items 21–31) ===
  // 21. Visual Page Box Inspector (MediaBox, CropBox, TrimBox, BleedBox + multipage inconsistency check)
  | {
      readonly tool: 'page-box-inspector';
      readonly documentId: DocumentId;
      readonly outputBaseName: string;
    }
  // 22. Actual Bleed Coverage Checker (samples pixels outside TrimBox on all 4 edges)
  | {
      readonly tool: 'bleed-coverage-check';
      readonly documentId: DocumentId;
      readonly bleedBandMm: number; // default 3 mm
      readonly outputBaseName: string;
    }
  // 24. Plate Separations Preview (C/M/Y/K plates + Spot ink list + simulation notice)
  | {
      readonly tool: 'plate-separations';
      readonly documentId: DocumentId;
      readonly plates: readonly SeparationPlate[];
      readonly pageNumber: number; // 1-based
      readonly outputBaseName: string;
    }
  // 26. Hairline Thin-Line Finder (flags vector strokes below threshold pt)
  | {
      readonly tool: 'hairline-finder';
      readonly documentId: DocumentId;
      readonly minStrokePt: number; // e.g. 0.25 pt
      readonly outputBaseName: string;
    }
  // 27. Translated Layout Comparator (Arabic vs English editions — image anchors, margins, overflow)
  | {
      readonly tool: 'translated-layout-check';
      readonly documentAId: DocumentId;
      readonly documentBId: DocumentId;
      readonly outputBaseName: string;
    }
  // 28. Extract Reusable Vector Region as SVG (cropped box + raster/font dependency audit)
  | {
      readonly tool: 'extract-vector-region';
      readonly documentId: DocumentId;
      readonly regionBox: RedactionBox;
      readonly outputBaseName: string;
    }
  // 30. Typography & Arabic Glyph Audit (group by family/size, flag isolated styles & Arabic coverage)
  | {
      readonly tool: 'typography-audit';
      readonly documentId: DocumentId;
      readonly outputBaseName: string;
    }
  // 31. Print Handoff Package (Approved PDF + Job Ticket JSON/PDF + Proof Image + Trim/Ink/Warnings ZIP)
  | {
      readonly tool: 'print-handoff-package';
      readonly documentId: DocumentId;
      readonly fileName: string;
      readonly jobName: string;
      readonly clientName: string;
      readonly pressStock: string;
      readonly outputZipName: string;
    };
