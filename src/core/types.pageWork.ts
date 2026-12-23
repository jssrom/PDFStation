import type { DocumentId } from './types';

/** A place on a page as people see it: parts of its width and height, from the top left. */
export interface PageBox {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

export interface PageWord extends PageBox { readonly text: string }

/** One line of text. The words are in reading order. */
export interface PageTextLine extends PageBox {
  readonly rtl: boolean;
  readonly words: readonly PageWord[];
}

/** Highlight & Comment */
export type MarkKind = 'highlight' | 'underline' | 'strikeout' | 'note';

export interface PageMark {
  readonly id: string;
  readonly pageIndex: number;
  readonly kind: MarkKind;
  /** #RRGGBB */
  readonly color: string;
  /** One box per line of text. A note has one box, whose top left corner is its place. */
  readonly boxes: readonly PageBox[];
  readonly comment: string;
}

/** A comment or highlight that is already in the file. */
export interface ExistingMark {
  /** Its object in the file, such as "12 0 R". */
  readonly ref: string;
  readonly pageIndex: number;
  readonly kind: 'highlight' | 'underline' | 'strikeout' | 'note' | 'other';
  readonly box: PageBox;
  readonly text: string;
  readonly author: string;
}

export interface MarkPdfOperation {
  readonly tool: 'mark-pdf';
  readonly documentId: DocumentId;
  /** "read" returns the words of one page and the marks already in the file; "make" writes the new file. */
  readonly mode: 'read' | 'make';
  readonly pageIndex: number;
  readonly marks: readonly PageMark[];
  readonly removeRefs: readonly string[];
  readonly author: string;
  readonly outputFileName: string;
}

/** Make a Fillable Form */
export type FormFieldKind = 'text' | 'long-text' | 'date' | 'checkbox' | 'choice';

export interface FormFieldPlan {
  readonly id: string;
  readonly pageIndex: number;
  readonly kind: FormFieldKind;
  readonly box: PageBox;
  readonly label: string;
  /** For "choice": what can be picked. */
  readonly options: readonly string[];
  readonly required: boolean;
  /** Typed text starts at the right. */
  readonly rtl: boolean;
  /** Draw a thin frame, for a place where the page shows nothing yet. */
  readonly framed: boolean;
}

export interface MakeFormOperation {
  readonly tool: 'make-form';
  readonly documentId: DocumentId;
  /** "read" looks for the empty places of the pages; "make" writes the form. */
  readonly mode: 'read' | 'make';
  readonly fields: readonly FormFieldPlan[];
  readonly outputFileName: string;
}

/** Fix a Scan in One Tap */
export interface FixScanOperation {
  readonly tool: 'fix-scan';
  readonly documentId: DocumentId;
  /** Adds the words in Arabic and English, so they can be searched and copied. */
  readonly readText: boolean;
  /** The person agreed to fetch the language files once. */
  readonly allowDownload: boolean;
  readonly whitePaper: boolean;
  readonly dropBlankPages: boolean;
  readonly arabicFontBytes?: ArrayBuffer;
  readonly outputFileName: string;
}

/** What was done to which pages, counted from 1. */
export interface ScanSummary {
  readonly straightened: readonly number[];
  readonly turned: readonly number[];
  /** Pages with real text, which are better left as they are. */
  readonly untouched: readonly number[];
}

export interface PageWorkResult {
  readonly scan?: ScanSummary;
  readonly lines?: readonly PageTextLine[];
  readonly existing?: readonly ExistingMark[];
  readonly fields?: readonly FormFieldPlan[];
  /** Names of fields that the file has already. */
  readonly existingFields?: number;
}
