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
  | 'layout'
  /** Arabic words in another font than the rest of the file. */
  | 'font'
  /** Numbers written as 123 in a file that uses ١٢٣, or the other way round. */
  | 'digits'
  /** A spelling mistake, such as "إستخدام" or "هذة". */
  | 'spelling'
  /** An English comma, semicolon or question mark in an Arabic sentence. */
  | 'marks'
  /** Letters that are not joined, or run from left to right, or boxes instead of letters. */
  | 'broken'
  /** Arabic that was written as Western text: "ãÍãÏ". */
  | 'garbled'
  /** "2026-2020": years that count down when they are read as a number. */
  | 'range';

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
  | 'lone-bracket'
  /** The file does not have the letters that would be needed in this font. */
  | 'no-letters'
  /** The new words are wider than the old ones, and their lines are full. */
  | 'no-space';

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
  /** For words that are written anew: what they change from and to, and how many of all can be changed. */
  readonly change?: { readonly from: string; readonly to: string; readonly can: number; readonly all: number; /** The word is also right, in a rarer meaning. Never ticked together with others. */ readonly doubtful?: boolean };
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

/** One sign of a font, and where it stands: for letters of size 1, from the left end of its shape and above the line. */
export interface ShapeSign {
  /** The font in the file, such as "12 0 R", and the number of the sign in it. */
  readonly font: string;
  readonly code: string;
  /** What reading the file gives for it. */
  readonly text: string;
  /** What it really is, when the file says something else: a shaped letter (ﺗ), or a wrong one. */
  readonly plain?: string;
  readonly x: number;
  readonly y: number;
  /** How far the pen moves after it. */
  readonly width: number;
}
export interface LetterShape {
  readonly signs: readonly ShapeSign[];
  readonly width: number;
  readonly count: number;
  /** The letters it was seen between, two by two. */
  readonly near: string;
  /** Where its ink is: left, bottom, right, top. */
  readonly ink: readonly [number, number, number, number] | null;
}
/** All letters that a file has in one font and one weight. */
export interface FaceLetters {
  readonly family: string;
  readonly bold: boolean;
  readonly italic: boolean;
  readonly fonts: readonly string[];
  /** By letter and form, such as "ب|first". */
  readonly shapes: Readonly<Record<string, readonly LetterShape[]>>;
  /** Where a vowel mark stands on a letter. */
  readonly raises: Readonly<Record<string, readonly [number, number]>>;
}

/** What a file has to write words with, found once for the whole file. */
export interface FileLetters {
  readonly faces: readonly FaceLetters[];
  /** The font of most Arabic words, and the others that look different. */
  readonly mainFont: string;
  readonly otherFonts: readonly string[];
  /** The way in which most lines of the file write their numbers, or null when there is only one. */
  readonly digits: '123' | '١٢٣' | null;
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
  /** Only read when something can be written anew. It goes back with the operation, so that the file is read once. */
  readonly letters: FileLetters | null;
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
  /** Pages with ???? where words used to be. Nothing in the file says what they were. */
  readonly lostPages: readonly number[];
  /** What its text is written in: the letters are Arabic in all three. */
  readonly language: 'ar' | 'fa' | 'ur';
  /** The file does not say that it is Arabic, or that its pages run from right to left. */
  readonly needsMarking: boolean;
  readonly lean: DirectionLean;
  readonly hasSignature: boolean;
}

/** Something that stays as it was in the new file, and why. */
export interface DirectionLeft {
  /** What it is, or the kind of page when the page as a whole cannot be read. */
  readonly what: DirectionKind | 'picture' | 'lost';
  readonly why: DirectionReason
    /** The text of the page is stored in a way that cannot be changed safely. */
    | 'closed'
    /** It could have been put right, but was not ticked. */
    | 'not-ticked'
    /** The page came out different from what was planned, so it was put back. */
    | 'not-certain'
    | 'picture'
    | 'lost';
  readonly count: number;
  /** From 1. */
  readonly pages: readonly number[];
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
  readonly letters: FileLetters | null;
  /** Say in the file that it is Arabic and read from right to left. */
  readonly markFile: boolean;
  /** mode "fix": what the check found and this run does not touch. It comes back with the result, so that nothing is left out in silence. */
  readonly left?: readonly DirectionLeft[];
  /** The score of the file before the repair, to show beside the new one. */
  readonly scoreBefore?: number;
  readonly language?: 'ar' | 'fa' | 'ur';
  /** mode "preview": which page, counted from 0. */
  readonly pageIndex: number;
  readonly outputFileName: string;
}

export interface DirectionResult {
  readonly mode: DirectionOperation['mode'];
  readonly report: DirectionReport | null;
  /** How many of the chosen findings were put right. */
  readonly fixedCount: number;
  /** Words and lines among them that were written anew, with other letters. */
  readonly newWords: number;
  /** Pages (from 1) that came out different from what was planned, and were left as they were. */
  readonly unchangedPages: readonly number[];
  readonly left: readonly DirectionLeft[];
  readonly scoreBefore: number | null;
  /** mode "preview": PNG pictures. */
  readonly before: Uint8Array | null;
  readonly after: Uint8Array | null;
}
