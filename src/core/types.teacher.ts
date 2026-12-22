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

export type QuestionDifficulty = 'easy' | 'medium' | 'hard';

export interface SavedBankQuestion {
  readonly id: string;
  readonly topic: string;
  readonly difficulty: QuestionDifficulty;
  readonly points: number;
  readonly promptText: string;
  readonly answerKey: string;
  readonly blockGroupId?: string; // Teacher 16: lock passage/diagram + follow-up questions together when shuffling
}

export type AccessibleVariantKind = 'large-type' | 'extra-spacing' | 'high-contrast';

export type MinistryPlanKind = 'weekly-plan' | 'lesson-plan';

export interface MinistryPlanRow {
  readonly id: string;
  readonly dayOrPhase: string;
  readonly topic: string;
  readonly objectives: string;
  readonly activities: string;
  readonly assessment: string;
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
      readonly excludedMatchIndices?: readonly number[];
      readonly dpi: 150 | 200;
      /** Delete only the matches and keep the rest of each page as text. */
      readonly keepText?: boolean;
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
      readonly rotatedPageStrategy?: 'require-review' | 'dual-edge'; // F01: halt or mask rotated name edges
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
    }
  // Stage 6 Teacher 1: Question Bank Exam Builder (real shuffled question order A & B + Answer Key!)
  | {
      readonly tool: 'question-bank-exam';
      readonly questions: readonly SavedBankQuestion[];
      readonly examTitle: string;
      readonly courseCode: string;
      readonly direction: 'rtl' | 'ltr';
      readonly includeVersionB: boolean;
      readonly arabicFontBytes?: ArrayBuffer;
      readonly outputBaseName: string;
    }
  // Stage 6 Teacher 3: Department Grade Report PDF (mean, pass rate, grade distribution bar chart)
  | {
      readonly tool: 'grade-report-pdf';
      readonly marksCsvText: string;
      readonly courseTitle: string;
      readonly passThresholdPercent: number;
      readonly maxScore: number;
      readonly scoreColumnIndex?: number; // F13: explicit 0-based score column override
      readonly missingPolicy?: 'exclude-missing' | 'count-as-zero'; // F14: explicit missing/absent policy
      readonly outputFileName: string;
    }
  // Stage 6 Teacher 4: Attendance from Scanned Sign-In Sheets (ink density detection per signature row)
  | {
      readonly tool: 'attendance-from-scan';
      readonly documentId: DocumentId;
      readonly rosterCsvText: string;
      readonly rowsPerPage: number;
      readonly direction: 'rtl' | 'ltr';
      readonly outputBaseName: string;
    }
  // Stage 6 Teacher 5: Report-Card Mail-Merge Letters (one personalized PDF per student in ZIP)
  | {
      readonly tool: 'report-card-merge';
      readonly studentsCsvText: string; // Name,ID,Mark,Comment
      readonly schoolName: string;
      readonly termLabel: string;
      readonly language: 'ar' | 'en';
      readonly introTemplate: string;
      readonly arabicFontBytes?: ArrayBuffer;
      readonly outputZipName: string;
    }
  // Stage 6 Teacher 6: Ministry of Education Weekly & Lesson-Plan Templates
  | {
      readonly tool: 'ministry-plan-template';
      readonly planKind: MinistryPlanKind;
      readonly language: 'ar' | 'en';
      readonly schoolName: string;
      readonly teacherName: string;
      readonly subjectName: string;
      readonly gradeLevel: string;
      readonly unitOrWeekTitle: string;
      readonly rows: readonly MinistryPlanRow[];
      readonly homeworkNote: string;
      readonly arabicFontBytes?: ArrayBuffer;
      readonly outputFileName: string;
    }
  // v5 Stage 5 — Teacher 15: OMR Completed Bubble Sheet Reader + Ambiguous Bubble Review
  | {
      readonly tool: 'omr-bubble-reader';
      readonly documentId: DocumentId;
      readonly questionCount: number;
      readonly choicesPerQuestion: 4 | 5;
      readonly answerKeyText: string; // e.g. "A,C,B,D" or "1:A, 2:C"
      readonly outputBaseName: string;
    }
  // v5 Stage 5 — Teacher 17: Cross-Teacher Rubric Moderation Comparator
  | {
      readonly tool: 'moderate-rubric-grading';
      readonly markerACsv: string; // Code,Criterion,Score
      readonly markerBCsv: string; // Code,Criterion,Score
      readonly tolerancePoints: number;
      readonly resolutionStrategy: 'average' | 'higher' | 'flag-only';
      readonly outputBaseName: string;
    }
  // v5 Stage 5 — Teacher 18: Return Feedback Privately (Anonymous Codes -> Named Student PDFs)
  | {
      readonly tool: 'private-feedback-return';
      readonly documentIds: readonly DocumentId[];
      readonly fileNamesById: Readonly<Record<DocumentId, string>>;
      readonly mappingCsvText: string; // Code,Original Student Name/File
      readonly feedbackNote: string;
      readonly excludedCodes?: readonly string[]; // F06: deliberately excluded unmatched codes
      readonly arabicFontBytes?: ArrayBuffer;
      readonly outputZipName: string;
    }
  // v5 Stage 5 — Teacher 19: Check Scanned Split Before Grading (vs Attendance & Expected Pages)
  | {
      readonly tool: 'verify-scanned-split';
      readonly documentId: DocumentId;
      readonly expectedSubmissionsCount: number;
      readonly expectedPagesPerPaper: number;
      readonly codePrefix: string;
      readonly outputBaseName: string;
    }
  // v5 Stage 5 — Teacher 20: Accessible Exam Variants (Large-Type, Extra-Spacing, High-Contrast)
  | {
      readonly tool: 'accessible-exam-variants';
      readonly questions: readonly SavedBankQuestion[];
      readonly examTitle: string;
      readonly courseCode: string;
      readonly direction: 'rtl' | 'ltr';
      readonly variants: readonly AccessibleVariantKind[];
      readonly arabicFontBytes?: ArrayBuffer;
      readonly outputBaseName: string;
    };
