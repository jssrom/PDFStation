import { PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName, PDFNumber, PDFRawStream, PDFString, decodePDFRawStream, type PDFObject } from 'pdf-lib';
import { PdfToolboxDomainError } from '../errors';
import type { RedactionBox } from '../types.campus';
import type { RedactionCheckReport, RedactionCoverLook, RedactionLeak, RedactionLeakKind, VisiblePersonalData } from '../types.redaction';
import { findPersonalData, personalDataKinds, type PersonalDataKind } from '../utils/personalData';
import { annotationStrings } from '../utils/pdfAnnotationText';
import { comparable } from '../utils/sameWords';
import { loadMuPdfWasm } from '../engines/wasm/wasmLoader';
import { countLetters, scanPageCovers, type MuScanPage, type MuScanRuntime, type PageCoverScan } from './pageCoverScan';

interface MuAnnotation {
  getType(): string;
  getRect(): readonly number[];
  hasQuadPoints(): boolean;
  getQuadPoints(): readonly (readonly number[])[];
}
interface MuCheckPage extends MuScanPage {
  getAnnotations(): readonly MuAnnotation[];
}
interface MuCheckDocument {
  countPages(): number;
  loadPage(index: number): MuCheckPage;
  needsPassword(): boolean;
  countLayers(): number;
  isLayerVisible(layer: number): boolean;
  setLayerVisible(layer: number, visible: boolean): void;
  destroy(): void;
}
interface MuCheckRuntime extends MuScanRuntime {
  readonly PDFDocument: { openDocument(bytes: Uint8Array, magic: string): MuCheckDocument };
}

type Rect = readonly [number, number, number, number];
type Progress = (percent: number, stage: string) => void;

const N = (name: string): PDFName => PDFName.of(name);
/** Personal data worth pointing out when it is in plain sight. A bare number could be anything. */
const VISIBLE_KINDS: readonly PersonalDataKind[] = ['email', 'iban', 'national-id', 'phone', 'card'];
const MAX_OLDER_VERSIONS = 6;

function boxOf(rect: Rect, pageIndex: number, width: number, height: number): RedactionBox {
  const clamp = (v: number): number => Math.min(1, Math.max(0, v));
  const xRatio = Math.min(0.998, clamp(rect[0] / width));
  const yRatio = Math.min(0.998, clamp(rect[1] / height));
  return {
    pageIndex, xRatio, yRatio,
    widthRatio: Math.max(0.002, clamp(rect[2] / width) - xRatio),
    heightRatio: Math.max(0.002, clamp(rect[3] / height) - yRatio),
  };
}

type LeakDraft = Partial<RedactionLeak> & Pick<RedactionLeak, 'kind' | 'level'>;
function makeLeak(id: string, draft: LeakDraft): RedactionLeak {
  const text = draft.text ?? '';
  return {
    id, pageIndex: null, box: null, letters: countLetters(text), personal: personalDataKinds(text), count: 1,
    cover: null, needsBlackBox: false, places: [], asPicture: false, alsoVisibleOnPages: [], ...draft, text,
  };
}

/** The words of the first text that the second one lacks, counting repeats. */
function wordsMissingFrom(text: string, other: string): readonly string[] {
  const left = new Map<string, number>();
  for (const w of other.split(/\s+/).map(comparable)) left.set(w, (left.get(w) ?? 0) + 1);
  return text.split(/\s+/).filter((w) => {
    const key = comparable(w);
    const n = left.get(key) ?? 0;
    if (n > 0) left.set(key, n - 1);
    return key.length > 0 && n === 0;
  });
}

function pageText(page: MuCheckPage): string {
  let out = '';
  const st = page.toStructuredText('preserve-whitespace');
  try {
    st.walk({ onChar: (c: string, _at: unknown, font: { destroy(): void }) => { out += c; font.destroy(); }, endLine: () => { out += '\n'; } });
  } finally {
    st.destroy();
  }
  return out;
}

/** Marks drawn with a redaction tool whose last step ("Apply") was never done. */
function readRedactionMarks(page: MuCheckPage): readonly Rect[] {
  const [ox = 0, oy = 0] = page.getBounds();
  const marks: Rect[] = [];
  for (const annot of page.getAnnotations()) {
    if (annot.getType() !== 'Redact') continue;
    const quads = annot.hasQuadPoints() ? annot.getQuadPoints() : [];
    const shapes = quads.length > 0 ? quads : [annot.getRect()];
    for (const s of shapes) {
      const xs = s.filter((_, i) => i % 2 === 0);
      const ys = s.filter((_, i) => i % 2 === 1);
      marks.push([Math.min(...xs) - ox, Math.min(...ys) - oy, Math.max(...xs) - ox, Math.max(...ys) - oy]);
    }
  }
  return marks;
}

function textInside(page: MuCheckPage, rect: Rect): string {
  const [ox = 0, oy = 0] = page.getBounds();
  let out = '';
  let line = '';
  const st = page.toStructuredText('preserve-whitespace');
  try {
    st.walk({
      onChar: (c: string, _at: unknown, font: { destroy(): void }, _size: number, q: readonly number[]) => {
        const x = ((q[0] ?? 0) + (q[2] ?? 0) + (q[4] ?? 0) + (q[6] ?? 0)) / 4 - ox;
        const y = ((q[1] ?? 0) + (q[3] ?? 0) + (q[5] ?? 0) + (q[7] ?? 0)) / 4 - oy;
        if (x >= rect[0] && x <= rect[2] && y >= rect[1] && y <= rect[3]) line += c;
        font.destroy();
      },
      endLine: () => { if (line.trim().length > 0) out += `${line.trim()}\n`; line = ''; },
    });
  } finally {
    st.destroy();
  }
  return out.trim();
}

/** Earlier versions kept inside the file: each save that only added to the end leaves the one before it readable. */
function olderVersionEnds(bytes: Uint8Array): readonly number[] {
  const ends: number[] = [];
  for (let i = 0; i + 4 < bytes.length; i += 1) {
    if (bytes[i] === 0x25 && bytes[i + 1] === 0x25 && bytes[i + 2] === 0x45 && bytes[i + 3] === 0x4f && bytes[i + 4] === 0x46) ends.push(i + 5);
  }
  return ends.slice(0, -1);
}

function readWholeText(mupdf: MuCheckRuntime, bytes: Uint8Array): string | null {
  let doc: MuCheckDocument | null = null;
  try {
    doc = mupdf.PDFDocument.openDocument(bytes, 'application/pdf');
    if (doc.needsPassword()) return null;
    const parts: string[] = [];
    for (let i = 0; i < doc.countPages(); i += 1) {
      const page = doc.loadPage(i);
      try { parts.push(pageText(page)); } finally { page.destroy(); }
    }
    return parts.length > 0 ? parts.join('\n') : null;
  } catch {
    return null; // Not a complete version (a file arranged for fast web view has a marker near its start).
  } finally {
    doc?.destroy();
  }
}

function decodeText(value: PDFObject | undefined): string {
  if (!(value instanceof PDFString) && !(value instanceof PDFHexString)) return '';
  try { return value.decodeText().trim(); } catch { return value.asString().trim(); }
}

/** Title, author, company and the like, from both places a PDF keeps them. */
function readFileDetails(doc: PDFDocument): readonly string[] {
  const values = new Set<string>();
  const info = doc.context.lookup(doc.context.trailerInfo.Info);
  if (info instanceof PDFDict) {
    const machine = new Set(['/Producer', '/Creator', '/CreationDate', '/ModDate', '/Trapped', '/PTEX.Fullbanner']);
    for (const [key, raw] of info.entries()) {
      if (machine.has(key.toString())) continue;
      const text = decodeText(raw instanceof PDFString || raw instanceof PDFHexString ? raw : doc.context.lookup(raw));
      if (countLetters(text) > 1) values.add(text);
    }
  }
  const xmp = doc.catalog.lookup(N('Metadata'));
  if (xmp instanceof PDFRawStream) {
    try {
      const xml = new TextDecoder('utf-8').decode(decodePDFRawStream(xmp).decode());
      for (const tag of ['dc:title', 'dc:creator', 'dc:description', 'dc:subject', 'pdf:Keywords', 'photoshop:AuthorsPosition', 'pdfx:Company']) {
        for (const m of xml.matchAll(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`, 'g'))) {
          for (const item of (m[1] ?? '').split(/<[^>]*>/)) {
            const text = item.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&').trim();
            if (countLetters(text) > 1) values.add(text);
          }
        }
      }
    } catch { /* unreadable details */ }
  }
  return [...values].filter((v) => !/^(?:untitled|anonymous|unspecified|D:\d{8}.*)$/i.test(v));
}

function readAttachments(doc: PDFDocument): readonly string[] {
  const names: string[] = [];
  const nameOf = (spec: PDFObject | undefined): void => {
    if (!(spec instanceof PDFDict)) return;
    names.push(decodeText(spec.lookup(N('UF'))) || decodeText(spec.lookup(N('F'))) || '?');
  };
  const root = doc.catalog.lookup(N('Names'));
  const queue: unknown[] = [root instanceof PDFDict ? root.lookup(N('EmbeddedFiles')) : undefined];
  const seen = new Set<unknown>();
  while (queue.length > 0) {
    const node = queue.shift();
    if (!(node instanceof PDFDict) || seen.has(node)) continue;
    seen.add(node);
    const pairs = node.lookup(N('Names'));
    if (pairs instanceof PDFArray) for (let i = 1; i < pairs.size(); i += 2) nameOf(pairs.lookup(i));
    const kids = node.lookup(N('Kids'));
    if (kids instanceof PDFArray) for (let i = 0; i < kids.size(); i += 1) queue.push(kids.lookup(i));
  }
  for (const { annot } of annotationsOf(doc)) if (annot.get(N('Subtype')) === N('FileAttachment')) nameOf(annot.lookup(N('FS')));
  return names;
}

function annotationsOf(doc: PDFDocument): readonly { readonly annot: PDFDict; readonly pageIndex: number; readonly position: number }[] {
  const out: { annot: PDFDict; pageIndex: number; position: number }[] = [];
  doc.getPages().forEach((page, pageIndex) => {
    const annots = page.node.lookup(N('Annots'));
    if (!(annots instanceof PDFArray)) return;
    for (let i = 0; i < annots.size(); i += 1) {
      const annot = annots.lookup(i);
      if (annot instanceof PDFDict) out.push({ annot, pageIndex, position: i });
    }
  });
  return out;
}

/** Comments, unseen form boxes and marks that were never applied, page by page, as positions in the page's list of annotations. */
export function positionsToRemove(doc: PDFDocument, what: { readonly comments: boolean; readonly hiddenFields: boolean; readonly marks: boolean }): ReadonlyMap<number, ReadonlySet<number>> {
  const out = new Map<number, Set<number>>();
  for (const { annot, pageIndex, position } of annotationsOf(doc)) {
    const subtype = annot.get(N('Subtype'))?.toString() ?? '';
    const isComment = !NOT_COMMENTS.has(subtype);
    if ((isComment && what.comments) || (subtype === '/Redact' && what.marks) || (subtype === '/Widget' && what.hiddenFields && isUnseen(annot))) {
      out.set(pageIndex, (out.get(pageIndex) ?? new Set<number>()).add(position));
    }
  }
  return out;
}

const isUnseen = (annot: PDFDict): boolean => {
  const flags = annot.lookup(N('F'));
  return flags instanceof PDFNumber && (flags.asNumber() & (2 | 32)) !== 0;
};

const NOT_COMMENTS: ReadonlySet<string> = new Set(['/Link', '/Widget', '/FreeText', '/Redact', '/FileAttachment', '/PrinterMark', '/TrapNet', '/Watermark']);

/** Checks a finished PDF for things that were meant to be hidden but can still be read. Nothing is changed. */
export async function checkRedaction(buffer: ArrayBuffer, onProgress: Progress = () => { /* optional */ }): Promise<RedactionCheckReport> {
  const bytes = new Uint8Array(buffer);
  const mupdf = (await loadMuPdfWasm()) as unknown as MuCheckRuntime;
  const doc = mupdf.PDFDocument.openDocument(bytes.slice(), 'application/pdf');
  const leaks: RedactionLeak[] = [];
  const scans: { readonly visible: string; readonly text: string }[] = [];
  const pictureOnlyPages: number[] = [];
  const pagesWithPictures: number[] = [];
  const unreadablePages: number[] = [];
  const visibleHits = new Map<PersonalDataKind, { count: number; pages: Set<number> }>();
  let pageCount: number;

  try {
    if (doc.needsPassword()) throw new PdfToolboxDomainError('ENCRYPTED_PDF_REQUIRES_PASSWORD', 'This PDF needs its password first.');
    pageCount = doc.countPages();
    if (pageCount === 0) throw new PdfToolboxDomainError('CORRUPTED_PDF_STRUCTURE', 'No readable pages.');
    const hiddenLayers: number[] = [];
    for (let i = 0; i < doc.countLayers(); i += 1) if (!doc.isLayerVisible(i)) hiddenLayers.push(i);

    for (let i = 0; i < pageCount; i += 1) {
      const page = doc.loadPage(i);
      try {
        const scan = scanPageCovers(mupdf, page);
        leaks.push(...leaksOfPage(scan, page, i));
        scans.push({ visible: scan.visibleText, text: hiddenLayers.length > 0 ? pageText(page) : '' });
        if (scan.isPicture && scan.visibleLetters < 10) pictureOnlyPages.push(i + 1);
        if (scan.hasPicture) pagesWithPictures.push(i + 1);
        for (const hit of findPersonalData(scan.visibleText)) {
          if (!VISIBLE_KINDS.includes(hit.kind)) continue;
          const entry = visibleHits.get(hit.kind) ?? { count: 0, pages: new Set<number>() };
          entry.count += 1;
          entry.pages.add(i + 1);
          visibleHits.set(hit.kind, entry);
        }
      } catch (error) {
        if (error instanceof PdfToolboxDomainError) throw error;
        // One damaged page must not hide what the others contain, and it must not count as clean.
        unreadablePages.push(i + 1);
        scans.push({ visible: '', text: '' });
      } finally {
        page.destroy();
      }
      onProgress(5 + Math.round(((i + 1) / pageCount) * 75), 'checking-pages');
    }

    if (hiddenLayers.length > 0) {
      for (const layer of hiddenLayers) doc.setLayerVisible(layer, true);
      for (let i = 0; i < pageCount; i += 1) {
        const page = doc.loadPage(i);
        try {
          const text = wordsMissingFrom(pageText(page), scans[i]?.text ?? '').join(' ');
          if (countLetters(text) >= 2) leaks.push(makeLeak(`p${String(i + 1)}-layer`, { kind: 'hidden-layer', level: 'danger', pageIndex: i, text, asPicture: true }));
        } finally {
          page.destroy();
        }
      }
    }
  } finally {
    doc.destroy();
  }

  onProgress(85, 'checking-file');
  leaks.push(...(await leaksOfFile(mupdf, bytes)));
  onProgress(98, 'checking-file');

  const visiblePersonal: VisiblePersonalData[] = [...visibleHits].map(([kind, v]) => ({ kind, count: v.count, pages: [...v.pages] }));
  const comparableVisible = scans.map((s) => comparable(s.visible));
  return {
    pageCount,
    leaks: leaks.map((leak) => ({ ...leak, alsoVisibleOnPages: findVisibleCopies(leak, comparableVisible) })),
    visiblePersonal, pictureOnlyPages, pagesWithPictures, unreadablePages,
    pageTexts: scans.map((s) => s.visible),
    hasSignature: /\/ByteRange/.test(new TextDecoder('latin1').decode(bytes)),
  };
}

const HIDDEN_ON_PURPOSE: ReadonlySet<RedactionLeakKind> = new Set(['covered-text', 'unapplied-mark']);

/** The same name or number, covered here but in plain sight on another page. */
function findVisibleCopies(leak: RedactionLeak, visible: readonly string[]): readonly number[] {
  if (!HIDDEN_ON_PURPOSE.has(leak.kind)) return [];
  const pieces = leak.text.split('\n').map(comparable).filter((p) => p.length >= 5 && p.length <= 60);
  if (pieces.length === 0) return [];
  const pages: number[] = [];
  visible.forEach((text, i) => {
    // A mark that was never applied leaves its own text in sight; that is already the finding.
    if (leak.kind === 'unapplied-mark' && leak.pageIndex === i) return;
    if (pieces.some((p) => text.includes(p))) pages.push(i + 1);
  });
  return pages;
}

function leaksOfPage(scan: PageCoverScan, page: MuCheckPage, pageIndex: number): readonly RedactionLeak[] {
  const out: RedactionLeak[] = [];
  const id = (what: string, n: number): string => `p${String(pageIndex + 1)}-${what}-${String(n + 1)}`;
  const box = (rect: Rect): RedactionBox => boxOf(rect, pageIndex, scan.width, scan.height);
  const exact = ([x0, y0, x1, y1]: Rect): RedactionBox => ({
    pageIndex, xRatio: x0 / scan.width, yRatio: y0 / scan.height, widthRatio: (x1 - x0) / scan.width, heightRatio: (y1 - y0) / scan.height,
  });

  readRedactionMarks(page).forEach((rect, i) => {
    out.push(makeLeak(id('mark', i), { kind: 'unapplied-mark', level: 'danger', pageIndex, box: box(rect), text: textInside(page, rect), needsBlackBox: true, places: [box(rect)] }));
  });
  scan.hidden.forEach((h, i) => {
    if (h.reason === 'covered') {
      out.push(makeLeak(id('text', i), { kind: 'covered-text', level: 'danger', pageIndex, box: box(h.rect), text: h.text, cover: h.look, places: h.parts.map(exact),
        // A cover that is only a comment can be deleted, so the place turns black for real.
        needsBlackBox: h.showsThrough || (h.byAnnotation && h.look !== 'white'),
        asPicture: h.hasLabel,
      }));
    } else {
      out.push(makeLeak(id('unseen', i), { kind: h.reason === 'invisible' ? 'invisible-text' : 'outside-page', level: 'review', pageIndex, box: h.reason === 'outside' ? null : box(h.rect), text: h.text, places: h.parts.map(exact), asPicture: h.hasLabel }));
    }
  });
  scan.coveredPictures.forEach((c, i) => {
    const look: RedactionCoverLook = c.look;
    out.push(makeLeak(id('picture', i), { kind: 'covered-picture', level: 'danger', pageIndex, box: box(c.rect), cover: look, needsBlackBox: look === 'black', asPicture: true }));
  });
  return out;
}

async function leaksOfFile(mupdf: MuCheckRuntime, bytes: Uint8Array): Promise<readonly RedactionLeak[]> {
  const out: RedactionLeak[] = [];

  const ends = olderVersionEnds(bytes);
  if (ends.length > 0) {
    const now = readWholeText(mupdf, bytes.slice()) ?? '';
    const removed = new Set<string>();
    let versions = 0;
    for (const end of ends.slice(-MAX_OLDER_VERSIONS)) {
      const before = readWholeText(mupdf, bytes.slice(0, end));
      if (before === null) continue;
      const gone = wordsMissingFrom(before, now);
      if (countLetters(gone.join('')) < 2) continue;
      versions += 1;
      for (const w of gone) removed.add(w);
    }
    if (versions > 0) out.push(makeLeak('file-versions', { kind: 'older-version', level: 'danger', count: versions, text: [...removed].join(' ') }));
  }

  let doc: PDFDocument;
  try {
    doc = await PDFDocument.load(bytes.slice(), { updateMetadata: false, throwOnInvalidObject: false });
  } catch {
    return out;
  }

  const comments: { readonly pageIndex: number; readonly text: string }[] = [];
  const hiddenFields: { readonly pageIndex: number; readonly text: string }[] = [];
  for (const { annot, pageIndex } of annotationsOf(doc)) {
    const subtype = annot.get(N('Subtype'))?.toString() ?? '';
    const text = annotationStrings(annot, doc, subtype === '/Widget' ? ['/V'] : ['/Contents', '/RC', '/Subj', '/T']).join(' ');
    if (countLetters(text) < 2) continue;
    if (subtype === '/Widget') { if (isUnseen(annot)) hiddenFields.push({ pageIndex, text }); }
    else if (!NOT_COMMENTS.has(subtype) && subtype !== '/Popup') comments.push({ pageIndex, text });
  }
  const joined = (list: readonly { readonly text: string }[]): string => [...new Set(list.map((c) => c.text))].join('\n');
  if (comments.length > 0) out.push(makeLeak('file-comments', { kind: 'comments', level: 'review', count: comments.length, text: joined(comments) }));
  if (hiddenFields.length > 0) out.push(makeLeak('file-fields', { kind: 'hidden-field', level: 'danger', count: hiddenFields.length, text: joined(hiddenFields) }));

  const attachments = readAttachments(doc);
  if (attachments.length > 0) out.push(makeLeak('file-attachments', { kind: 'attachments', level: 'review', count: attachments.length, text: attachments.join('\n') }));
  const details = readFileDetails(doc);
  if (details.length > 0) out.push(makeLeak('file-details', { kind: 'file-details', level: 'review', count: details.length, text: details.join('\n') }));
  return out;
}
