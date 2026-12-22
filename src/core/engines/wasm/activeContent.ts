import type { PDFDocument, PDFObject as MuPdfObject } from 'mupdf';
import type { MuPdfDocument } from './wasmLoader';

/** Actions that run code, start a program, open another file or send data somewhere. */
const UNSAFE_ACTIONS: ReadonlySet<string> = new Set([
  'JavaScript',
  'Launch',
  'SubmitForm',
  'ImportData',
  'GoToR',
  'GoToE',
  'Rendition',
  'RichMediaExecute',
]);
const UNSAFE_ADDRESS_RX = /^\s*(?:javascript|vbscript|file|data):/i;
const ACTION_KEYS = ['A', 'PA', 'OpenAction', 'Next'] as const;
/** Annotations that only exist to play or run something. */
const ACTIVE_ANNOTATIONS: ReadonlySet<string> = new Set(['RichMedia', 'Movie', 'Screen', 'Sound', '3D']);
/** Reviewers' notes: an icon or marker whose text and author name sit in the file. */
const COMMENT_ANNOTATIONS: ReadonlySet<string> = new Set(['Text', 'Popup', 'Caret']);

const nameOf = (obj: MuPdfObject, key: string): string => {
  const value = obj.get(key);
  return value.isName() ? value.asName() : '';
};

function isUnsafeAction(action: MuPdfObject): boolean {
  if (action.isArray()) {
    for (let i = 0; i < action.length; i += 1) if (isUnsafeAction(action.get(i))) return true;
    return false;
  }
  if (!action.isDictionary()) return false;
  if (UNSAFE_ACTIONS.has(nameOf(action, 'S')) || !action.get('JS').isNull()) return true;
  const address = action.get('URI');
  return address.isString() && UNSAFE_ADDRESS_RX.test(address.asString());
}

function cleanObject(obj: MuPdfObject, depth: number): void {
  if (depth > 40) return;
  if (obj.isArray()) {
    for (let i = 0; i < obj.length; i += 1) {
      const item = obj.get(i);
      if (!item.isIndirect()) cleanObject(item, depth + 1);
    }
    return;
  }
  if (!obj.isDictionary()) return;
  obj.delete('AA');
  for (const key of ACTION_KEYS) if (isUnsafeAction(obj.get(key))) obj.delete(key);
  const keys: string[] = [];
  obj.forEach((value, key) => {
    if (typeof key === 'string' && !value.isIndirect()) keys.push(key);
  });
  for (const key of keys) cleanObject(obj.get(key), depth + 1);
}

/** The app's own MuPDF type lists only what most tools use; this file needs the full one. */
const full = (doc: MuPdfDocument): PDFDocument => doc as unknown as PDFDocument;

function dropAnnotations(doc: PDFDocument, shouldDrop: (subtype: string, annot: MuPdfObject) => boolean): void {
  for (let p = 0; p < doc.countPages(); p += 1) {
    const annots = doc.findPage(p).get('Annots');
    if (!annots.isArray()) continue;
    for (let i = annots.length - 1; i >= 0; i -= 1) {
      const annot = annots.get(i);
      if (annot.isDictionary() && shouldDrop(nameOf(annot, 'Subtype'), annot)) annots.delete(i);
    }
  }
}

/**
 * Removes everything that can run or start something: scripts (document, page, form field, link),
 * links that open programs or other files, form submission, and embedded players.
 * Ordinary web links and links inside the document stay.
 */
export function removeActiveContent(muDoc: MuPdfDocument): void {
  const doc = full(muDoc);
  const root = doc.getTrailer().get('Root');
  if (root.isDictionary()) {
    const names = root.get('Names');
    if (names.isDictionary()) names.delete('JavaScript');
    const form = root.get('AcroForm');
    if (form.isDictionary()) {
      form.delete('XFA');
      form.delete('CO');
    }
  }
  const total = doc.countObjects();
  for (let i = 1; i < total; i += 1) {
    const obj = doc.newIndirect(i).resolve();
    if (!obj.isNull()) cleanObject(obj, 0);
  }
  dropAnnotations(doc, (subtype, annot) =>
    ACTIVE_ANNOTATIONS.has(subtype) || (subtype === 'Link' && annot.get('A').isNull() && annot.get('Dest').isNull()));
}

/**
 * Removes comments together with their authors' names and dates. What a reader sees on the page
 * (typed text, stamps, drawn signatures, highlights) becomes part of the page.
 */
export function removeComments(doc: MuPdfDocument, alsoAttachments: boolean): void {
  dropAnnotations(full(doc), (subtype) => COMMENT_ANNOTATIONS.has(subtype) || (alsoAttachments && subtype === 'FileAttachment'));
  doc.bake(true, false);
}
