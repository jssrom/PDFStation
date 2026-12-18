import type { DocumentId } from './types';
import type { BookmarkNodeInput, FrontMatterStyle, RedactionBox } from './types.campus';

export interface GlossaryTermEntry {
  readonly id: string;
  readonly arabicTerm: string;
  readonly englishTerm: string;
  readonly symbol: string;
  readonly pageRef: string;
}

export interface OcclusionMaskBox extends RedactionBox {
  readonly label: string;
}

export interface ThesisFormatRules {
  readonly minMarginMm: number;
  readonly minFontSizePt: number;
  readonly maxFontSizePt: number;
  readonly minLineSpacingRatio: number;
  readonly strictMode?: boolean;
  readonly regulationName?: string;
  readonly regulationVersion?: string;
  readonly effectiveDateIso?: string;
  readonly marginToleranceMm?: number;
  readonly fontTolerancePt?: number;
  readonly lineSpacingTolerance?: number;
}

export type BrowserBatchAction = 'compress-balanced' | 'wipe-metadata' | 'flatten-sanitize' | 'rename-only';

export type Stage5ToolOperation =
  // Normal User 9: Multi-file Browser Batch -> ZIP
  | {
      readonly tool: 'browser-batch';
      readonly documentIds: readonly DocumentId[];
      readonly fileNamesById: Readonly<Record<DocumentId, string>>;
      readonly action: BrowserBatchAction;
      readonly namePattern: string; // e.g. "{name}-clean"
      readonly outputZipName: string;
    }
  // Student 6: Collate One-Sided Scans (Fronts + Backs)
  | {
      readonly tool: 'collate-duplex';
      readonly frontsDocumentId: DocumentId;
      readonly backsDocumentId: DocumentId;
      readonly reverseBacks: boolean;
      readonly outputFileName: string;
    }
  // Student 7: Group Project Merge with Member Divider Pages + Continuous Numbering
  | {
      readonly tool: 'group-project-merge';
      readonly members: readonly {
        readonly documentId: DocumentId;
        readonly memberName: string;
        readonly sectionTitle: string;
      }[];
      readonly projectTitle: string;
      readonly addContinuousNumbers: boolean;
      readonly arabicFontBytes?: ArrayBuffer;
      readonly outputFileName: string;
    }
  // Student 5: Highlights to Study Notes (Markdown + Anki CSV Flashcards)
  | {
      readonly tool: 'highlights-to-notes';
      readonly documentId: DocumentId;
      readonly outputBaseName: string;
    }
  // Student 3: Moodle / Blackboard Submission Checker
  | {
      readonly tool: 'lms-submission-check';
      readonly documentId: DocumentId;
      readonly fileName: string;
      readonly maxSizeMb: number;
      readonly requireA4: boolean;
    }
  // Student 1 & 2: Thesis-Ready Wizard (Cover + Declaration + Auto-TOC + Mixed Numbering + PageLabels + Bookmarks)
  | {
      readonly tool: 'thesis-wizard';
      readonly documentId: DocumentId;
      readonly direction: 'rtl' | 'ltr';
      readonly template: 'classic' | 'modern' | 'calligraphic';
      readonly accentColorHex: string;
      readonly university: string;
      readonly department: string;
      readonly title: string;
      readonly studentName: string;
      readonly studentId: string;
      readonly supervisor: string;
      readonly dateText: string;
      readonly includeDeclarationPage: boolean;
      readonly declarationText: string;
      readonly includeBilingualAbstract?: boolean;
      readonly abstractArabic?: string;
      readonly abstractEnglish?: string;
      readonly includeTocPage: boolean;
      readonly chapters: readonly BookmarkNodeInput[];
      readonly frontMatterStyle: FrontMatterStyle;
      readonly mainDigitStyle: 'arabic-indic' | 'western';
      readonly arabicFontBytes?: ArrayBuffer;
      readonly outputFileName: string;
    }
  // Student Expansion 1: Offline References from BibTeX (.bib) or RIS (.ris)
  | {
      readonly tool: 'bibtex-references';
      readonly documentId?: DocumentId;
      readonly bibOrRisText: string;
      readonly style: 'apa' | 'ieee';
      readonly language: 'en' | 'ar';
      readonly arabicFontBytes?: ArrayBuffer;
      readonly outputFileName: string;
    }
  // Student Expansion 2: Chapter Word Count vs Limit (excluding cover & references)
  | {
      readonly tool: 'chapter-word-count';
      readonly documentId: DocumentId;
      readonly wordLimitPerChapter: number;
      readonly excludeCoverPages: number;
      readonly excludeLastPages: number;
      readonly outputBaseName: string;
    }
  // Student Expansion 4: Quiz Yourself from Highlights (fill-in-the-blank PDF + Answer Key on last page)
  | {
      readonly tool: 'highlights-to-quiz';
      readonly documentId: DocumentId;
      readonly title: string;
      readonly arabicFontBytes?: ArrayBuffer;
      readonly outputFileName: string;
    }
  // Stage 6 Student 1: Citation Cross-Check (in-text vs Reference List)
  | {
      readonly tool: 'citation-crosscheck';
      readonly documentId: DocumentId;
      readonly outputBaseName: string;
    }
  // Stage 6 Student 2: Thesis Format Checker (margins, font sizes, line spacing vs university rules)
  | {
      readonly tool: 'thesis-format-check';
      readonly documentId: DocumentId;
      readonly rules: ThesisFormatRules;
      readonly outputBaseName: string;
    }
  // Stage 6 Student 3: Cheat-Sheet Builder (crop boxes across pages -> single A4 revision sheet)
  | {
      readonly tool: 'cheat-sheet-builder';
      readonly documentId: DocumentId;
      readonly boxes: readonly RedactionBox[];
      readonly columns: 2 | 3;
      readonly title: string;
      readonly outputFileName: string;
    }
  // Stage 6 Student 4: Course Pack Builder (semester lecture PDFs -> auto-titled dividers + TOC + bookmarks)
  | {
      readonly tool: 'course-pack-builder';
      readonly documentIds: readonly DocumentId[];
      readonly fileNamesById: Readonly<Record<DocumentId, string>>;
      readonly courseTitle: string;
      readonly semesterLabel: string;
      readonly arabicFontBytes?: ArrayBuffer;
      readonly outputFileName: string;
    }
  // Stage 6 Student 5: Clean Notebook Scans (remove ruled/grid lines & darken handwriting)
  | {
      readonly tool: 'clean-notebook-scans';
      readonly documentId: DocumentId;
      readonly removeColoredGrid: boolean;
      readonly darkenInkStrength: number; // 1..3
      readonly dpi: 150 | 200;
      readonly outputFileName: string;
    }
  // Stage 6 Student 6: Self-Test from Past Papers (mask answers -> practice PDF + original key ZIP)
  | {
      readonly tool: 'past-paper-selftest';
      readonly documentId: DocumentId;
      readonly answerBoxes: readonly RedactionBox[];
      readonly bundleAnswerKeyZip: boolean;
      readonly outputBaseName: string;
    }
  // v5 Stage 4 — Student 09: Source-Linked Highlight Citations
  | {
      readonly tool: 'source-linked-citations';
      readonly documentId: DocumentId;
      readonly contextChars: number; // surrounding quote chars
      readonly outputBaseName: string;
    }
  // v5 Stage 4 — Student 10: Image-Occlusion Lecture Revision Cards
  | {
      readonly tool: 'image-occlusion-cards';
      readonly documentId: DocumentId;
      readonly masks: readonly OcclusionMaskBox[];
      readonly deckTitle: string;
      readonly exportAnkiZip: boolean;
      readonly outputBaseName: string;
    }
  // v5 Stage 4 — Student 11: Thesis Consistency Check (Headings vs TOC vs Bookmarks)
  | {
      readonly tool: 'thesis-consistency-check';
      readonly documentId: DocumentId;
      readonly outputBaseName: string;
    }
  // v5 Stage 4 — Student 12: Arabic Technical Glossary Builder
  | {
      readonly tool: 'arabic-tech-glossary';
      readonly documentId?: DocumentId;
      readonly title: string;
      readonly entries: readonly GlossaryTermEntry[];
      readonly autoExtractFromPdf: boolean;
      readonly arabicFontBytes?: ArrayBuffer;
      readonly outputBaseName: string;
    }
  // v5 Stage 4 — Student 13: Reading Queue by Available Time (WPM packet)
  | {
      readonly tool: 'reading-queue-builder';
      readonly documentId: DocumentId;
      readonly wordsPerMinute: number;
      readonly targetMinutes: number;
      readonly startPage1: number;
      readonly excludeLastRefPages: number;
      readonly outputBaseName: string;
    }
  // v5 Stage 4 — Student 14: SHA-256 Submission Receipt & Verifier
  | {
      readonly tool: 'submission-receipt';
      readonly documentId: DocumentId;
      readonly fileName: string;
      readonly courseName: string;
      readonly maxSizeMb: number;
      readonly requireA4: boolean;
      readonly outputBaseName: string;
    };
