import type { DocumentId } from './types';
import type { BookmarkNodeInput, FrontMatterStyle } from './types.campus';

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
    };
