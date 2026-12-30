import type { DocumentId } from './types';
import type { PageBox } from './types.pageWork';

/** Edit Text: a paragraph is changed as a whole, and its lines are set again in the same place. */

/** Why a paragraph cannot be changed. */
export type ParagraphLock =
  /** The page is stored in a way that does not allow changing its text safely. */
  | 'closed'
  /** The file uses this part several times. */
  | 'repeated'
  /** Its letters have no names in the file, so nobody can tell what it says. */
  | 'unreadable';

export interface PageParagraph {
  readonly id: string;
  readonly text: string;
  readonly rtl: boolean;
  readonly box: PageBox;
  readonly lines: number;
  readonly font: string;
  readonly locked: ParagraphLock | null;
}

export interface ParagraphEdit { readonly pageIndex: number; readonly id: string; readonly text: string }

/** Why a change could not be made. */
export type EditProblem =
  /** There is no room for so much text, not even in smaller letters. */
  | 'too-long'
  /** A line is drawn under some of its words, and it would stay behind. */
  | 'underlined'
  /** The page did not come out as planned, so it was put back. */
  | 'not-certain'
  | ParagraphLock;

export interface EditOutcome {
  readonly pageIndex: number;
  readonly id: string;
  readonly problem: EditProblem | null;
  /** Words with a letter that the font of the file does not have. They are in the nearest font there is. */
  readonly otherFont: readonly string[];
  /** 1 when the letters kept their size. */
  readonly scale: number;
}

export interface EditTextOperation {
  readonly tool: 'edit-text';
  readonly documentId: DocumentId;
  /** read: the paragraphs of one page and its picture. preview: that page with the changes. write: the new file. */
  readonly mode: 'read' | 'preview' | 'write';
  readonly pageIndex: number;
  readonly edits: readonly ParagraphEdit[];
  readonly outputFileName: string;
}

export interface EditTextResult {
  readonly mode: EditTextOperation['mode'];
  readonly pageCount: number;
  readonly paragraphs: readonly PageParagraph[];
  readonly outcomes: readonly EditOutcome[];
  /** Where the paragraphs of the page are after the changes, by id. */
  readonly places: Readonly<Record<string, PageBox>>;
  readonly picture: Uint8Array | null;
  /** The page is a picture, such as a scan. */
  readonly isPicture: boolean;
}
