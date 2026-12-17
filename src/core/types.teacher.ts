import type { DocumentId } from './types';

export interface GradeMarkItem {
  readonly id: string;
  readonly pageNumber: number; // 1-based
  readonly kind: 'tick' | 'cross' | 'score' | 'comment';
  readonly xRatio: number; // 0..1
  readonly yRatio: number; // 0..1
  readonly text: string;
  readonly pointsEarned?: number;
  readonly pointsMax?: number;
}

export interface RubricRowInput {
  readonly id: string;
  readonly criterion: string;
  readonly selectedLevel: string;
  readonly pointsEarned: number;
  readonly pointsMax: number;
}

export type PracticePaperKind = 'arabic-handwriting' | 'squared-math' | 'millimeter-graph';

export type Stage6ToolOperation =
  // Teacher 1: Exam Builder (merge Q+A, add Name/ID box to every page, generate Version A & B ZIP)
  | {
      readonly tool: 'exam-builder';
      readonly documentIds: readonly DocumentId[];
      readonly examTitle: string;
      readonly courseCode: string;
      readonly includeVersionB: boolean;
      readonly addStudentHeaderBox: boolean;
      readonly arabicFontBytes?: ArrayBuffer;
      readonly outputBaseName: string;
    }
  // Teacher 2: Personalize from Class List (CSV Name,ID -> stamped + QR-tagged PDF per student in ZIP)
  | {
      readonly tool: 'class-list-personalize';
      readonly documentId: DocumentId;
      readonly csvText: string;
      readonly includeQrCode: boolean;
      readonly arabicFontBytes?: ArrayBuffer;
      readonly outputZipName: string;
    }
  // Teacher 3: Tap-to-Grade Marks (tick, cross, score, comments + optional total score summary page)
  | {
      readonly tool: 'tap-to-grade';
      readonly documentId: DocumentId;
      readonly marks: readonly GradeMarkItem[];
      readonly addSummaryPage: boolean;
      readonly studentLabel: string;
      readonly studentIdForRoster?: string;
      readonly rubricRows?: readonly RubricRowInput[];
      readonly rosterCsvText?: string;
      readonly rosterColumnName?: string;
      readonly arabicFontBytes?: ArrayBuffer;
      readonly outputFileName: string;
    }
  // Teacher 4: Bubble Answer Sheet Generator (printable OMR sheet with QR Student ID box)
  | {
      readonly tool: 'bubble-answer-sheet';
      readonly examTitle: string;
      readonly questionCount: number; // 10..100
      readonly choicesPerQuestion: 4 | 5; // A-D or A-E
      readonly qrPayload: string;
      readonly arabicFontBytes?: ArrayBuffer;
      readonly outputFileName: string;
    }
  // Teacher 6: Accessible Large-Print Handout (A3 or 150% scaled pages + optional high contrast)
  | {
      readonly tool: 'accessible-handout';
      readonly documentId: DocumentId;
      readonly mode: 'a3-large-print' | 'zoom-150';
      readonly outputFileName: string;
    }
  // Teacher 7: Redact by Search (find text/regex across all pages & permanently black out via MuPDF rasterization)
  | {
      readonly tool: 'redact-by-search';
      readonly documentId: DocumentId;
      readonly patternsText: string; // newline-separated terms or /regex/
      readonly caseSensitive: boolean;
      readonly dpi: 150 | 200;
      readonly outputFileName: string;
    }
  // Teacher 8: Per-Page QR Codes (one link/text per line -> stamped onto corresponding handout page)
  | {
      readonly tool: 'per-page-qr';
      readonly documentId: DocumentId;
      readonly linksText: string; // newline-separated payloads
      readonly placement: 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';
      readonly sizeMm: number;
      readonly outputFileName: string;
    }
  // Teacher 9: Sign-In / Attendance Sheet Generator (CSV/lines -> Arabic or English printable table with signature column)
  | {
      readonly tool: 'signin-sheet-generator';
      readonly title: string;
      readonly dateText: string;
      readonly direction: 'rtl' | 'ltr';
      readonly rosterText: string; // CSV "Name,ID" or one name per line
      readonly arabicFontBytes?: ArrayBuffer;
      readonly outputFileName: string;
    }
  // Teacher 10: Split Scanned Submissions Stack (splits one big scanned PDF at blank separator sheets -> ZIP)
  | {
      readonly tool: 'split-submissions';
      readonly documentId: DocumentId;
      readonly dropSeparatorSheets: boolean;
      readonly outputBaseName: string;
    }
  // Teacher Expansion 4: Anonymous Marking (mask student name boxes with blind codes + private mapping CSV)
  | {
      readonly tool: 'anonymous-marking';
      readonly documentIds: readonly DocumentId[];
      readonly fileNamesById: Readonly<Record<DocumentId, string>>;
      readonly codePrefix: string;
      readonly maskTopRatio: number; // 0..0.4 from top of page 1
      readonly maskHeightRatio: number; // 0.04..0.2
      readonly outputZipName: string;
    }
  // Teacher Expansion 5: Practice Paper Generator (Arabic handwriting, squared maths, mm graph in A4/A3)
  | {
      readonly tool: 'practice-paper';
      readonly kind: PracticePaperKind;
      readonly paperSize: 'A4' | 'A3';
      readonly pageCount: number;
      readonly title: string;
      readonly arabicFontBytes?: ArrayBuffer;
      readonly outputFileName: string;
    }
  // Teacher Expansion 6: Exam Room Desk Labels & Seating Plan
  | {
      readonly tool: 'exam-room-labels';
      readonly rosterCsvText: string;
      readonly roomName: string;
      readonly examTitle: string;
      readonly direction: 'rtl' | 'ltr';
      readonly includeSeatingPlan: boolean;
      readonly seatsPerRow: number;
      readonly arabicFontBytes?: ArrayBuffer;
      readonly outputFileName: string;
    };
