import type { DocumentId } from './types';
import type { PageBox } from './types.pageWork';

/** Fix Arabic Direction: what can be wrong with Arabic text on a page. */
export type DirectionKind =
  /** The line was laid out from left to right: the full stop, English words and numbers stand on the wrong side. */
  | 'order'
  /** The text starts at the left edge. */
  | 'side'
  /** The same for the text inside the cells of a table. */
  | 'cells'
  /** The bullet or number of a list item stands on the left. */
  | 'bullet'
  /** ")Word(" instead of "(Word)". */
  | 'brackets'
  /** %, + or - on the wrong side of its number. */
  | 'sign'
  /** The first column of an Arabic table is on the left. */
  | 'table'
  /** The page was designed from the left: its pictures, boxes and columns can change sides. */
  | 'layout';

/** Why something that was found is left to the person. */
export type DirectionReason =
  /** What the writer meant decides, so it starts without a tick. */
  | 'your-choice'
  /** Something else stands where the text would go. */
  | 'no-room'
  /** A line, a frame or a picture belongs to the text and cannot move with it. */
  | 'drawing'
  /** The same piece of the file is used in several places. */
  | 'repeated'
  /** The columns are not equally wide on both sides, so the lines of the table would have to move. */
  | 'uneven-columns'
  /** A lone bracket would face the wrong way. */
  | 'lone-bracket';

export interface DirectionFinding {
  readonly id: string;
  readonly pageIndex: number;
  readonly kinds: readonly DirectionKind[];
  /** The words in the order they should be read. */
  readonly text: string;
  readonly box: PageBox;
  /** fix: done unless the person unticks it. choice: done if the person ticks it. look: only shown. */
  readonly level: 'fix' | 'choice' | 'look';
  readonly reason: DirectionReason | null;
}

/** How the Arabic lines of a page or a file stand: what most of them do helps to judge a single line. */
export interface DirectionLean {
  readonly left: number;
  readonly right: number;
  /** Lines whose full stop or bullet stands on the wrong side, and on the right side. */
  readonly wrongEnds: number;
  readonly rightEnds: number;
  /** On which side of its number % stands. A file that always writes it on one side means it. */
  readonly percentLeft: number;
  readonly percentRight: number;
  /** Tables whose first column certainly is on the left, and on the right. */
  readonly tablesLeft: number;
  readonly tablesRight: number;
}

export interface DirectionReport {
  readonly pageCount: number;
  /** Pages with Arabic text, counted from 1 like every list of pages below. */
  readonly arabicPages: readonly number[];
  readonly findings: readonly DirectionFinding[];
  /** Pages that write numbers in the way the rest of the file does not, or in both ways. Empty when there is one way. */
  readonly otherDigits: { readonly style: '123' | '١٢٣'; readonly pages: readonly number[] } | null;
  /** Arabic fonts beside the main one that do not look like part of the design. */
  readonly extraFonts: readonly { readonly name: string; readonly pages: readonly number[] }[];
  readonly mainFont: string | null;
  /** Fonts that are not inside the file, so another computer may show other letters. */
  readonly missingFonts: readonly string[];
  /** Slides with letters under 12 points. */
  readonly smallTextPages: readonly number[];
  /** Pages without Arabic in a file that is mostly Arabic. */
  readonly englishPages: readonly number[];
  readonly commentPages: readonly number[];
  /** Pages that are pictures, such as scans: their words cannot be moved. */
  readonly picturePages: readonly number[];
  /** Pages whose text could be read but not changed safely. */
  readonly closedPages: readonly number[];
  /** The file does not say that it is Arabic, or that its pages run from right to left. */
  readonly needsMarking: boolean;
  readonly lean: DirectionLean;
  readonly hasSignature: boolean;
}

export interface DirectionOperation {
  readonly tool: 'fix-arabic-direction';
  readonly documentId: DocumentId;
  /** check: only look. preview: pictures of one page, before and after. fix: write the new file. */
  readonly mode: 'check' | 'preview' | 'fix';
  /** The findings to put right. */
  readonly ids: readonly string[];
  /** From the report of the check, so that only the pages concerned have to be read again. */
  readonly lean: DirectionLean | null;
  /** Say in the file that it is Arabic and read from right to left. */
  readonly markFile: boolean;
  /** mode "preview": which page, counted from 0. */
  readonly pageIndex: number;
  readonly outputFileName: string;
}

export interface DirectionResult {
  readonly mode: DirectionOperation['mode'];
  readonly report: DirectionReport | null;
  /** How many of the chosen findings were put right. */
  readonly fixedCount: number;
  /** Pages (from 1) that came out different from what was planned, and were left as they were. */
  readonly unchangedPages: readonly number[];
  /** mode "preview": PNG pictures. */
  readonly before: Uint8Array | null;
  readonly after: Uint8Array | null;
}
