import type { DocumentId } from './types';
import type { RedactionBox } from './types.campus';
import type { PersonalDataKind } from './utils/personalData';

/** After redacting: which pages became pictures and which kept their text. Pages count from 1. */
export interface RedactionPages {
  readonly picturePages: readonly number[];
  readonly textPages: readonly number[];
  readonly removedBookmarks: number;
}

/** What the redaction check can find inside a PDF that looks redacted. */
export type RedactionLeakKind =
  | 'covered-text'
  | 'covered-picture'
  | 'unapplied-mark'
  | 'hidden-layer'
  | 'invisible-text'
  | 'outside-page'
  | 'older-version'
  | 'comments'
  | 'hidden-field'
  | 'attachments'
  | 'file-details';

/** danger: someone can read what was meant to be hidden. review: only the owner can say. */
export type RedactionLeakLevel = 'danger' | 'review';

export type RedactionCoverLook = 'black' | 'white' | 'colour' | 'picture';

export interface RedactionLeak {
  readonly id: string;
  readonly kind: RedactionLeakKind;
  readonly level: RedactionLeakLevel;
  /** null for things that belong to the whole file. */
  readonly pageIndex: number | null;
  readonly box: RedactionBox | null;
  /** Letters and digits found. The text itself is shown only when the person asks for it. */
  readonly letters: number;
  readonly text: string;
  readonly personal: readonly PersonalDataKind[];
  /** Comments, attachments or earlier versions: how many. */
  readonly count: number;
  readonly cover: RedactionCoverLook | null;
  /** The cover lets some of the text show, so removing needs a black box as well. */
  readonly needsBlackBox: boolean;
  /** Where exactly the letters stand, line by line. On a cropped page they can lie outside 0–1. */
  readonly places: readonly RedactionBox[];
  /** Deleting letters is not enough here, so the page has to become a picture. */
  readonly asPicture: boolean;
  /** 1-based pages where the same text can be seen without any cover. */
  readonly alsoVisibleOnPages: readonly number[];
}

export interface VisiblePersonalData {
  readonly kind: PersonalDataKind;
  readonly count: number;
  readonly pages: readonly number[];
}

export interface RedactionCheckReport {
  readonly pageCount: number;
  readonly leaks: readonly RedactionLeak[];
  readonly visiblePersonal: readonly VisiblePersonalData[];
  /** 1-based pages that are only a picture: words inside a picture cannot be read by this check. */
  readonly pictureOnlyPages: readonly number[];
  /** 1-based pages with a picture large enough to hold words. Only text recognition can read those. */
  readonly pagesWithPictures: readonly number[];
  /** What can be read on each page. It stays on the device and is never part of a saved report. */
  readonly pageTexts: readonly string[];
  /** 1-based pages that could not be read. */
  readonly unreadablePages: readonly number[];
  readonly hasSignature: boolean;
}

export interface RedactionCheckResult {
  readonly mode: 'check' | 'remove' | 'read-pictures';
  /** The file as it is now: the one that was checked, or the new copy after removing. */
  readonly report: RedactionCheckReport;
  /** After removing: how many findings were taken out, and which pages (1-based) became pictures. */
  readonly removedCount: number;
  readonly picturePages: readonly number[];
  /** Pages where only the hidden parts were deleted and the rest is still text. */
  readonly textPages: readonly number[];
  /** 1-based pages where the removed text is also written in plain sight. Only the person can decide about those. */
  readonly stillVisibleOnPages: readonly number[];
}

export type RedactionCheckOperation = {
  readonly tool: 'check-redaction';
  readonly documentId: DocumentId;
  readonly mode: 'check' | 'remove' | 'read-pictures';
  /** mode 'remove': the findings to take out of the file. */
  readonly leaks: readonly RedactionLeak[];
  readonly dpi: 150 | 200;
  readonly outputFileName: string;
  /** mode 'read-pictures': which pages (1-based), and whether the language files may be fetched once. */
  readonly pages?: readonly number[];
  readonly allowDownload?: boolean;
};
