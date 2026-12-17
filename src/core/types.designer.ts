import type { DocumentId } from './types';

export type StepRepeatSheetSize = 'A4' | 'SRA3';

export type DesignerToolOperation =
  // Designer 1: Bleed & Crop Marks (default 3 mm bleed + TrimBox/BleedBox + registration marks)
  | {
      readonly tool: 'bleed-crop-marks';
      readonly documentId: DocumentId;
      readonly bleedMm: number;
      readonly markLengthMm: number;
      readonly includeRegistrationMarks: boolean;
      readonly outputFileName: string;
    }
  // Designer 2: Colour Preflight (RGB / CMYK / Grayscale / Spot Separation per page)
  | {
      readonly tool: 'color-preflight';
      readonly documentId: DocumentId;
      readonly outputBaseName: string;
    }
  // Designer 3: Font Inspector (Embedded vs Not Embedded, Subset vs Full, Subtype)
  | {
      readonly tool: 'font-inspector';
      readonly documentId: DocumentId;
      readonly outputBaseName: string;
    }
  // Designer 4: Export to SVG (Figma/Illustrator) & Transparent PNG
  | {
      readonly tool: 'export-svg-png';
      readonly documentId: DocumentId;
      readonly format: 'svg' | 'transparent-png';
      readonly dpi: 150 | 300;
      readonly pageRangeExpr: string;
      readonly outputBaseName: string;
    }
  // Designer 5: Step-and-Repeat Imposition (tile card/label on A4 or SRA3 with crop marks)
  | {
      readonly tool: 'step-and-repeat';
      readonly documentId: DocumentId;
      readonly sourcePageNumber: number; // 1-based
      readonly sheetSize: StepRepeatSheetSize;
      readonly gapMm: number;
      readonly drawCropMarks: boolean;
      readonly outputFileName: string;
    }
  // Designer 6: Pull Colour Palette from a Page (Hex + RGB + % coverage + Swatch Card PDF + CSS)
  | {
      readonly tool: 'extract-palette';
      readonly documentId: DocumentId;
      readonly pageNumber: number; // 1-based
      readonly maxColors: number; // 4..12
      readonly outputBaseName: string;
    };
