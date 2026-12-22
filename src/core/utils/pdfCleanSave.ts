import type {
  PDFObject} from 'pdf-lib';
import {
  PDFArray,
  PDFDict,
  PDFHexString,
  PDFName,
  PDFNull,
  PDFObjectCopier,
  PDFPage,
  PDFPageLeaf,
  PDFRawStream,
  PDFRef,
  PDFStream,
  PDFString,
  decodePDFRawStream,
  type PDFDocument,
} from 'pdf-lib';
import { PdfToolboxDomainError } from '../errors';

/**
 * Copying and saving PDFs without leaving removed pages inside the file.
 *
 * pdf-lib's own copyPages() follows links. When a kept page links to a removed one (a contents page,
 * "back to page 1"), the removed page is copied too: it is not shown, but its text can be read from
 * the file. pdf-lib's save() also writes every object it holds, used or not.
 *
 * Every engine must use these two functions instead. tests/unit/noHiddenLeftovers.test.ts fails when
 * one calls copyPages() or save() directly.
 */

const N = (name: string): PDFName => PDFName.of(name);
const TYPE = N('Type');
const PAGE = N('Page');
const SUBTYPE = N('Subtype');
const WIDGET = N('Widget');
const LINK = N('Link');
const ANNOTS = N('Annots');
const DEST = N('Dest');
const KIDS = N('Kids');
const PARENT = N('Parent');

/** Lists where an entry can be taken out. Elsewhere the position matters, so null is written instead. */
const REMOVABLE_LISTS: ReadonlySet<PDFName> = new Set([ANNOTS, KIDS, N('K'), N('Fields')]);

function isPageDict(obj: unknown): boolean {
  return obj instanceof PDFPageLeaf || (obj instanceof PDFDict && obj.get(TYPE) === PAGE);
}

/** Finds a named link target ("chapter2") in the source document and returns its explicit form. */
function resolveNamedDestination(srcDoc: PDFDocument, name: PDFName | PDFString | PDFHexString): PDFArray | null {
  const wanted = name instanceof PDFName ? name.decodeText() : name.decodeText();
  const unwrap = (raw: PDFObject | undefined): PDFArray | null => {
    const value = raw instanceof PDFRef ? srcDoc.context.lookup(raw) : raw;
    if (value instanceof PDFArray) return value;
    if (value instanceof PDFDict) return value.lookupMaybe(N('D'), PDFArray) ?? null;
    return null;
  };

  const oldStyle = srcDoc.catalog.lookup(N('Dests'));
  if (oldStyle instanceof PDFDict) {
    const hit = unwrap(oldStyle.get(N(wanted)));
    if (hit !== null) return hit;
  }

  const names = srcDoc.catalog.lookup(N('Names'));
  const root = names instanceof PDFDict ? names.lookup(N('Dests')) : undefined;
  const queue: unknown[] = [root];
  const seen = new Set<unknown>();
  while (queue.length > 0) {
    const node = queue.shift();
    if (!(node instanceof PDFDict) || seen.has(node)) continue;
    seen.add(node);
    const pairs = node.lookup(N('Names'));
    if (pairs instanceof PDFArray) {
      for (let i = 0; i + 1 < pairs.size(); i += 2) {
        const key = pairs.lookup(i);
        if ((key instanceof PDFString || key instanceof PDFHexString) && key.decodeText() === wanted) return unwrap(pairs.get(i + 1));
      }
    }
    const kids = node.lookup(KIDS);
    if (kids instanceof PDFArray) for (let i = 0; i < kids.size(); i += 1) queue.push(kids.lookup(i));
  }
  return null;
}

/** Where a link inside the document goes: the holder dictionary, its key and the value. */
function internalTargetOf(annot: PDFDict): { readonly holder: PDFDict; readonly key: PDFName; readonly value: PDFObject } | null {
  const direct = annot.lookup(DEST);
  if (direct !== undefined && direct !== PDFNull) return { holder: annot, key: DEST, value: direct };
  const action = annot.lookup(N('A'));
  if (action instanceof PDFDict && action.get(N('S')) === N('GoTo')) {
    const value = action.lookup(N('D'));
    if (value !== undefined) return { holder: action, key: N('D'), value };
  }
  return null;
}

/**
 * Like outDoc.copyPages(srcDoc, indices), but links between copied pages keep working, links to pages
 * that were not copied are removed, and nothing from those pages comes along.
 */
export async function copyPagesClean(outDoc: PDFDocument, srcDoc: PDFDocument, indices: readonly number[]): Promise<PDFPage[]> {
  await srcDoc.flush();
  const srcPages = srcDoc.getPages();
  const copier = PDFObjectCopier.for(srcDoc.context, outDoc.context);
  // The copier remembers what it has copied. Telling it the answer for every page first is what stops
  // it from following links into pages that were not asked for.
  const known = (copier as unknown as { readonly traversedObjects: Map<PDFObject, PDFObject> }).traversedObjects;
  const newRefs = new Map<number, PDFRef>();
  const wanted = new Set(indices);
  srcPages.forEach((page, i) => {
    if (wanted.has(i)) {
      const ref = outDoc.context.nextRef();
      newRefs.set(i, ref);
      known.set(page.ref, ref);
    } else {
      known.set(page.ref, PDFNull);
    }
  });
  // Pages a file still holds but no longer shows.
  const shown = new Set(srcPages.map((p) => p.ref));
  for (const [ref, obj] of srcDoc.context.enumerateIndirectObjects()) {
    if (!shown.has(ref) && isPageDict(obj)) known.set(ref, PDFNull);
  }

  const used = new Set<number>();
  const out: PDFPage[] = [];
  for (const index of indices) {
    const srcPage = srcPages[index];
    if (srcPage === undefined) throw new PdfToolboxDomainError('INVALID_PAGE_RANGE', `Page ${String(index + 1)} does not exist.`);
    const node = copier.copy(srcPage.node);
    // Article threads chain to every other page, and the thread list itself is not copied.
    node.delete(N('B'));
    let ref = newRefs.get(index);
    if (ref !== undefined && !used.has(index)) {
      outDoc.context.assign(ref, node);
      used.add(index);
    } else {
      ref = outDoc.context.register(node); // the same page asked for twice
    }
    out.push(PDFPage.of(node, ref, outDoc));
  }

  const srcIndexByRef = new Map(srcPages.map((p, i) => [p.ref, i] as const));
  for (const page of out) {
    const annots = page.node.lookup(ANNOTS);
    if (!(annots instanceof PDFArray)) continue;
    for (let i = annots.size() - 1; i >= 0; i -= 1) {
      const annot = annots.lookup(i);
      if (!(annot instanceof PDFDict)) continue;
      const target = internalTargetOf(annot);
      if (target === null) continue;
      let alive: boolean;
      if (target.value instanceof PDFArray) {
        alive = target.value.size() > 0 && target.value.lookup(0) !== PDFNull && target.value.lookup(0) !== undefined;
      } else if (target.value instanceof PDFName || target.value instanceof PDFString || target.value instanceof PDFHexString) {
        // The list of names stays behind in the source file, so write the target out in full.
        const explicit = resolveNamedDestination(srcDoc, target.value);
        const srcRef = explicit?.get(0);
        const srcIndex = srcRef instanceof PDFRef ? srcIndexByRef.get(srcRef) : undefined;
        const newRef = srcIndex !== undefined ? newRefs.get(srcIndex) : undefined;
        alive = explicit !== null && newRef !== undefined;
        if (explicit !== null && newRef !== undefined) {
          const dest = PDFArray.withContext(outDoc.context);
          dest.push(newRef);
          for (let k = 1; k < explicit.size(); k += 1) dest.push(explicit.lookup(k)?.clone(outDoc.context) ?? PDFNull);
          target.holder.set(target.key, dest);
        }
      } else {
        alive = true;
      }
      if (alive) continue;
      if (annot.get(SUBTYPE) === LINK) annots.remove(i);
      else target.holder.delete(target.key);
    }
  }

  keepLayersSwitchedOff(outDoc, srcDoc, known);
  keepOnlyFieldsOnPages(outDoc, out);
  if (wanted.size < srcPages.length) for (const page of out) dropPicturesOfOtherPages(outDoc, page);
  return out;
}

/**
 * Which layers are switched off is written in the document, not on the page. Without that list every
 * layer of a copied page would be shown, also the ones its author had hidden.
 */
function keepLayersSwitchedOff(outDoc: PDFDocument, srcDoc: PDFDocument, copied: ReadonlyMap<PDFObject, PDFObject>): void {
  const srcProps = srcDoc.catalog.lookup(N('OCProperties'));
  const srcLayers = srcProps instanceof PDFDict ? srcProps.lookup(N('OCGs')) : undefined;
  if (!(srcProps instanceof PDFDict) || !(srcLayers instanceof PDFArray)) return;
  const srcState = srcProps.lookup(N('D'));
  const listed = (key: string): ReadonlySet<PDFObject> => {
    const list = srcState instanceof PDFDict ? srcState.lookup(N(key)) : undefined;
    return new Set(list instanceof PDFArray ? list.asArray() : []);
  };
  const on = listed('ON');
  const off = listed('OFF');
  const startsOff = srcState instanceof PDFDict && srcState.get(N('BaseState')) === N('OFF');

  const childDict = (parent: PDFDict, key: string): PDFDict => {
    const found = parent.lookup(N(key));
    if (found instanceof PDFDict) return found;
    const made = PDFDict.withContext(outDoc.context);
    parent.set(N(key), made);
    return made;
  };
  const childList = (parent: PDFDict, key: string): PDFArray => {
    const found = parent.lookup(N(key));
    if (found instanceof PDFArray) return found;
    const made = PDFArray.withContext(outDoc.context);
    parent.set(N(key), made);
    return made;
  };
  for (const layer of srcLayers.asArray()) {
    // Layers of pages that were not copied have no counterpart, and stay behind.
    const newRef = copied.get(layer);
    if (!(newRef instanceof PDFRef)) continue;
    const props = childDict(outDoc.catalog, 'OCProperties');
    const layers = childList(props, 'OCGs');
    if (layers.asArray().includes(newRef)) continue;
    layers.push(newRef);
    const state = childDict(props, 'D');
    childList(state, 'Order').push(newRef);
    if (off.has(layer) || (startsOff && !on.has(layer))) childList(state, 'OFF').push(newRef);
  }
}

/** The page's drawing instructions as text, or null when some part cannot be read. */
function readContentText(page: PDFPage): string | null {
  const contents = page.node.lookup(N('Contents'));
  const parts = contents instanceof PDFArray ? Array.from({ length: contents.size() }, (_, i) => contents.lookup(i)) : [contents];
  let text = '';
  for (const part of parts) {
    if (part === undefined || part === PDFNull) continue;
    if (!(part instanceof PDFRawStream)) return null;
    try {
      const bytes = decodePDFRawStream(part).decode();
      for (let i = 0; i < bytes.length; i += 8192) text += String.fromCharCode(...bytes.subarray(i, i + 8192));
    } catch {
      return null;
    }
    text += '\n';
  }
  return text;
}

/**
 * Some programs (FPDF and TCPDF, for example) give every page one shared list with the pictures of
 * the whole document. Keep only the ones this page draws.
 */
function dropPicturesOfOtherPages(outDoc: PDFDocument, page: PDFPage): void {
  const resources = page.node.lookup(N('Resources'));
  const xObjects = resources instanceof PDFDict ? resources.lookup(N('XObject')) : undefined;
  if (!(resources instanceof PDFDict) || !(xObjects instanceof PDFDict) || xObjects.keys().length === 0) return;
  const text = readContentText(page);
  if (text === null) return;
  const drawn = new Set<PDFName>();
  for (const m of text.matchAll(/\/([^\s/<>[\](){}%]+)\s+Do\b/g)) drawn.add(N(m[1] ?? ''));
  const unused = xObjects.keys().filter((key) => !drawn.has(key));
  if (unused.length === 0) return;
  // An old-style nested drawing without a list of its own borrows the page's, so leave that page alone.
  for (const key of drawn) {
    const form = xObjects.lookup(key);
    if (form instanceof PDFStream && form.dict.get(SUBTYPE) === N('Form') && form.dict.get(N('Resources')) === undefined) return;
  }
  const kept = PDFDict.withContext(outDoc.context);
  for (const [key, value] of xObjects.entries()) if (drawn.has(key)) kept.set(key, value);
  const own = PDFDict.withContext(outDoc.context);
  for (const [key, value] of resources.entries()) own.set(key, key === N('XObject') ? kept : value);
  page.node.set(N('Resources'), own);
}

/**
 * A form field points to its parent, and the parent to every other field of the form, with the values
 * typed on pages that were not copied. Keep only the branches that lead to a box on a copied page.
 */
function keepOnlyFieldsOnPages(outDoc: PDFDocument, pages: readonly PDFPage[]): void {
  const keep = new Set<PDFRef>();
  for (const page of pages) {
    const annots = page.node.lookup(ANNOTS);
    if (!(annots instanceof PDFArray)) continue;
    for (let i = 0; i < annots.size(); i += 1) {
      let ref: PDFObject | undefined = annots.get(i);
      while (ref instanceof PDFRef && !keep.has(ref)) {
        const dict: PDFObject | undefined = outDoc.context.lookup(ref);
        if (!(dict instanceof PDFDict)) break;
        if (dict.get(SUBTYPE) !== undefined && dict.get(SUBTYPE) !== WIDGET) break;
        keep.add(ref);
        ref = dict.get(PARENT);
      }
    }
  }
  for (const ref of keep) {
    const dict = outDoc.context.lookup(ref);
    const kids = dict instanceof PDFDict ? dict.lookup(KIDS) : undefined;
    if (!(kids instanceof PDFArray)) continue;
    for (let i = kids.size() - 1; i >= 0; i -= 1) {
      const kid = kids.get(i);
      if (kid instanceof PDFRef && !keep.has(kid)) kids.remove(i);
    }
  }
}

/**
 * Removes from the document everything that is not shown or used: pages taken out of the page list
 * (even when a link still points to them) and objects nothing refers to.
 */
export function dropLeftovers(doc: PDFDocument): void {
  const { context } = doc;
  // Read the page list itself: getPages() is remembered by pdf-lib and still has pages taken out with removePage().
  const shownPages = new Map<PDFRef, PDFPageLeaf>();
  doc.catalog.Pages().traverse((node, ref) => {
    if (node instanceof PDFPageLeaf) shownPages.set(ref, node);
  });
  const shown: ReadonlySet<PDFRef> = new Set(shownPages.keys());
  const isRemovedPage = (ref: PDFRef): boolean => !shown.has(ref) && isPageDict(context.lookup(ref));
  /** A form box or a reading-order entry that belongs to a removed page. */
  const belongsToRemovedPage = (ref: PDFRef): boolean => {
    const obj = context.lookup(ref);
    if (!(obj instanceof PDFDict) || shown.has(ref)) return false;
    const owner = obj.get(SUBTYPE) !== undefined ? obj.get(N('P')) : obj.get(N('Pg'));
    return owner instanceof PDFRef && isRemovedPage(owner);
  };
  const isGone = (value: PDFObject): boolean => value instanceof PDFRef && (isRemovedPage(value) || belongsToRemovedPage(value));

  // Links on shown pages that lead to a removed page would do nothing when clicked.
  for (const node of shownPages.values()) {
    const annots = node.lookup(ANNOTS);
    if (!(annots instanceof PDFArray)) continue;
    for (let i = annots.size() - 1; i >= 0; i -= 1) {
      const annot = annots.lookup(i);
      if (!(annot instanceof PDFDict) || annot.get(SUBTYPE) !== LINK) continue;
      const target = internalTargetOf(annot)?.value;
      const first = target instanceof PDFArray && target.size() > 0 ? target.get(0) : undefined;
      if (first !== undefined && isGone(first)) annots.remove(i);
    }
  }

  const reached = new Set<PDFRef>();
  const visited = new Set<PDFObject>();
  const stack: { readonly value: PDFObject; readonly listKey: PDFName | null }[] = [];
  const push = (value: PDFObject | undefined, listKey: PDFName | null = null): void => {
    if (value === undefined) return;
    if (value instanceof PDFRef) {
      if (reached.has(value)) return;
      reached.add(value);
      const target = context.lookup(value);
      if (target !== undefined) stack.push({ value: target, listKey });
    } else if (value instanceof PDFDict || value instanceof PDFArray || value instanceof PDFStream) {
      stack.push({ value, listKey });
    }
  };
  const { Root, Info, Encrypt, ID } = context.trailerInfo;
  for (const start of [Root, Info, Encrypt, ID]) push(start);

  for (let next = stack.pop(); next !== undefined; next = stack.pop()) {
    const { value, listKey } = next;
    if (visited.has(value)) continue;
    visited.add(value);
    if (value instanceof PDFArray) {
      for (let i = value.size() - 1; i >= 0; i -= 1) {
        const item = value.get(i);
        if (!isGone(item)) push(item);
        else if (listKey !== null && REMOVABLE_LISTS.has(listKey)) value.remove(i);
        else value.set(i, PDFNull);
      }
      continue;
    }
    const dict = value instanceof PDFStream ? value.dict : value instanceof PDFDict ? value : null;
    if (dict === null) continue;
    for (const [key, item] of dict.entries()) {
      if (isGone(item)) dict.delete(key);
      else push(item, key);
    }
  }

  for (const [ref] of context.enumerateIndirectObjects()) if (!reached.has(ref)) context.delete(ref);
}

/** Saves a PDF without hidden leftovers. A document with no pages is an error, never a blank file. */
export async function savePdfClean(doc: PDFDocument): Promise<Uint8Array> {
  if (doc.getPageCount() === 0) {
    throw new PdfToolboxDomainError('CORRUPTED_PDF_STRUCTURE', 'The document has no readable pages.');
  }
  await doc.flush();
  dropLeftovers(doc);
  return doc.save({ useObjectStreams: true });
}
