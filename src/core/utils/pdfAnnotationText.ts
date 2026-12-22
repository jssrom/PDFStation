import {
  PDFArray,
  PDFDict,
  PDFHexString,
  PDFName,
  PDFRawStream,
  PDFRef,
  PDFString,
  decodePDFRawStream,
  type PDFDocument,
  type PDFObject,
} from 'pdf-lib';
import type { RedactionBox } from '../types.campus';
import { matchedTermsInText } from './arabicSearchIndex';

/**
 * Text that is not part of the page itself: comments and their authors, form field values, web and
 * e-mail addresses behind links. A text search over the page misses all of it, so "redact this name"
 * has to look here as well.
 */
export type HiddenTextKind = 'comment' | 'form-field' | 'link';

export interface HiddenTextMatch {
  readonly kind: HiddenTextKind;
  readonly pageIndex: number;
  readonly annotIndex: number;
  readonly term: string;
  readonly text: string;
  /** Drawn on the page (form boxes, text notes), so it needs a black box, not just removal. */
  readonly visible: boolean;
  readonly box: RedactionBox;
}

const N = (name: string): PDFName => PDFName.of(name);
/** Entries that lead away from the annotation (to its page, parent, replies) or hold only drawing. */
const SKIPPED_KEYS: ReadonlySet<string> = new Set(['/P', '/Parent', '/Popup', '/IRT', '/AP', '/Dest', '/OC', '/Kids', '/NM', '/DA', '/M', '/CreationDate', '/BS', '/MK']);
/** Annotations whose text is painted on the page. */
const PAINTED_SUBTYPES: ReadonlySet<string> = new Set(['/Widget', '/FreeText', '/Stamp', '/Redact']);

function collectStrings(value: PDFObject | undefined, doc: PDFDocument, out: string[], seen: Set<unknown>, depth: number): void {
  const obj = value instanceof PDFRef ? doc.context.lookup(value) : value;
  if (obj === undefined || depth > 6 || seen.has(obj)) return;
  if (obj instanceof PDFString || obj instanceof PDFHexString) {
    let text: string;
    try {
      text = obj.decodeText();
    } catch {
      text = obj.asString();
    }
    out.push(text);
    if (text.includes('%')) {
      try {
        out.push(decodeURIComponent(text));
      } catch {
        // Not a web address; the plain text above is enough.
      }
    }
    return;
  }
  if (obj instanceof PDFArray) {
    seen.add(obj);
    for (let i = 0; i < obj.size(); i += 1) collectStrings(obj.get(i), doc, out, seen, depth + 1);
    return;
  }
  if (obj instanceof PDFRawStream) {
    // Long comments and scripts can be stored as a stream.
    seen.add(obj);
    try {
      const bytes = decodePDFRawStream(obj).decode();
      if (bytes.length < 200_000) out.push(new TextDecoder(bytes[0] === 0xfe && bytes[1] === 0xff ? 'utf-16be' : 'utf-8').decode(bytes));
    } catch {
      // Unreadable stream: nothing to search.
    }
    return;
  }
  if (obj instanceof PDFDict) {
    seen.add(obj);
    for (const [key, item] of obj.entries()) {
      if (!SKIPPED_KEYS.has(key.toString())) collectStrings(item, doc, out, seen, depth + 1);
    }
  }
}

function stringsOfAnnotation(annot: PDFDict, doc: PDFDocument): readonly string[] {
  const out: string[] = [];
  collectStrings(annot, doc, out, new Set(), 0);
  // A form box takes its name and value from its parents.
  let parent = annot.lookup(N('Parent'));
  for (let hops = 0; parent instanceof PDFDict && annot.get(N('Subtype')) === N('Widget') && hops < 12; hops += 1) {
    collectStrings(parent, doc, out, new Set(), 0);
    parent = parent.lookup(N('Parent'));
  }
  return out.map((s) => s.trim()).filter((s) => s.length > 0);
}

/** The text of some entries of an annotation, such as its note ("/Contents") or its author ("/T"). */
export function annotationStrings(annot: PDFDict, doc: PDFDocument, keys: readonly string[]): readonly string[] {
  const out: string[] = [];
  for (const key of keys) {
    let holder: PDFObject | undefined = annot;
    // A form box can take its value from its parent.
    for (let hops = 0; holder instanceof PDFDict && hops < 12; hops += 1) {
      const value: PDFObject | undefined = holder.get(N(key.slice(1)));
      if (value !== undefined) { collectStrings(value, doc, out, new Set(), 0); break; }
      if (key !== '/V') break;
      holder = holder.lookup(N('Parent'));
    }
  }
  return out.map((s) => s.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim()).filter((s) => s.length > 0);
}

/** The annotation's rectangle as page ratios from the top left, with the page's rotation applied. */
function boxOfAnnotation(annot: PDFDict, doc: PDFDocument, pageIndex: number): RedactionBox {
  const page = doc.getPage(pageIndex);
  const crop = page.getCropBox();
  const rect = annot.lookupMaybe(N('Rect'), PDFArray);
  const nums = rect !== undefined && rect.size() === 4 ? rect.asRectangle() : { x: crop.x, y: crop.y, width: 1, height: 1 };
  const w = Math.max(1, crop.width);
  const h = Math.max(1, crop.height);
  const x0 = (nums.x - crop.x) / w;
  const x1 = (nums.x + nums.width - crop.x) / w;
  const top = 1 - (nums.y + nums.height - crop.y) / h;
  const bottom = 1 - (nums.y - crop.y) / h;
  const turn = ((page.getRotation().angle % 360) + 360) % 360;
  const [l, t, r, b] =
    turn === 90 ? [1 - bottom, x0, 1 - top, x1]
    : turn === 180 ? [1 - x1, 1 - bottom, 1 - x0, 1 - top]
    : turn === 270 ? [top, 1 - x1, bottom, 1 - x0]
    : [x0, top, x1, bottom];
  const clamp = (v: number): number => Math.min(1, Math.max(0, v));
  const xRatio = Math.min(0.995, clamp(Math.min(l, r)));
  const yRatio = Math.min(0.995, clamp(Math.min(t, b)));
  return {
    pageIndex,
    xRatio,
    yRatio,
    widthRatio: Math.max(0.005, clamp(Math.max(l, r)) - xRatio),
    heightRatio: Math.max(0.005, clamp(Math.max(t, b)) - yRatio),
  };
}

/** Finds the search terms in comments, form fields and link addresses, page by page. */
export function findHiddenTextMatches(doc: PDFDocument, rawTerms: readonly string[], caseSensitive: boolean): readonly HiddenTextMatch[] {
  const matches: HiddenTextMatch[] = [];
  doc.getPages().forEach((page, pageIndex) => {
    const annots = page.node.lookup(N('Annots'));
    if (!(annots instanceof PDFArray)) return;
    for (let i = 0; i < annots.size(); i += 1) {
      const annot = annots.lookup(i);
      if (!(annot instanceof PDFDict)) continue;
      const subtype = annot.get(N('Subtype'))?.toString() ?? '';
      const kind: HiddenTextKind = subtype === '/Widget' ? 'form-field' : subtype === '/Link' ? 'link' : 'comment';
      const seenTerms = new Set<string>();
      for (const text of stringsOfAnnotation(annot, doc)) {
        for (const term of matchedTermsInText(text, rawTerms, caseSensitive)) {
          if (seenTerms.has(term)) continue;
          seenTerms.add(term);
          matches.push({
            kind,
            pageIndex,
            annotIndex: i,
            term,
            text: text.length > 90 ? `${text.slice(0, 87)}…` : text,
            visible: PAINTED_SUBTYPES.has(subtype),
            box: boxOfAnnotation(annot, doc, pageIndex),
          });
        }
      }
    }
  });
  return matches;
}

/** Takes annotations off their pages, with their pop-up windows and the replies' links back to them. */
export function removeAnnotations(doc: PDFDocument, byPage: ReadonlyMap<number, ReadonlySet<number>>): void {
  for (const [pageIndex, indexes] of byPage) {
    const annots = doc.getPage(pageIndex).node.lookup(N('Annots'));
    if (!(annots instanceof PDFArray)) continue;
    const gone = new Set<PDFObject>();
    for (const i of indexes) {
      const item = annots.get(i);
      gone.add(item);
      const popup = annots.lookupMaybe(i, PDFDict)?.get(N('Popup'));
      if (popup !== undefined) gone.add(popup);
    }
    for (let i = annots.size() - 1; i >= 0; i -= 1) {
      const annot = annots.lookup(i);
      if (gone.has(annots.get(i))) {
        annots.remove(i);
      } else if (annot instanceof PDFDict) {
        const parent = annot.get(N('Parent'));
        const repliesTo = annot.get(N('IRT'));
        if (annot.get(N('Subtype')) === N('Popup') && parent !== undefined && gone.has(parent)) annots.remove(i);
        else if (repliesTo !== undefined && gone.has(repliesTo)) annot.delete(N('IRT'));
      }
    }
  }
}

/** Removes files attached to pages (paper-clip icons). Their content cannot be searched. Returns how many. */
export function removeFileAttachmentAnnotations(doc: PDFDocument): number {
  let removed = 0;
  for (const page of doc.getPages()) {
    const annots = page.node.lookup(N('Annots'));
    if (!(annots instanceof PDFArray)) continue;
    for (let i = annots.size() - 1; i >= 0; i -= 1) {
      const annot = annots.lookup(i);
      if (annot instanceof PDFDict && annot.get(N('Subtype')) === N('FileAttachment')) {
        annots.remove(i);
        removed += 1;
      }
    }
  }
  return removed;
}
