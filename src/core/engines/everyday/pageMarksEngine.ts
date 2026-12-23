import { PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName, PDFNumber, PDFRef, PDFString, type PDFPage } from 'pdf-lib';
import { PdfToolboxDomainError } from '../../errors';
import type { DocumentId, OutputArtifact } from '../../types';
import type { ExistingMark, MarkPdfOperation, PageBox, PageMark, PageWorkResult } from '../../types.pageWork';
import { getVisualPageGeometry, pdfToVisualCoords, visualToPdfCoords, type VisualPageGeometry } from '../../utils/pageGeometry';
import { savePdfClean } from '../../utils/pdfCleanSave';
import { loadMuPdfWasm } from '../wasm/wasmLoader';
import { readTextLines, type MuLayoutPage } from './pageLayoutReader';

type Progress = (percent: number, stage: string) => void;
type Sources = Readonly<Record<DocumentId, ArrayBuffer>>;

const N = (name: string): PDFName => PDFName.of(name);
const num = (v: number): string => (Math.round(v * 1000) / 1000).toString();
const NOTE_SIZE = 18;

const KINDS: Readonly<Record<string, ExistingMark['kind']>> = {
  '/Highlight': 'highlight', '/Underline': 'underline', '/Squiggly': 'underline', '/StrikeOut': 'strikeout', '/Text': 'note',
  '/FreeText': 'other', '/Ink': 'other', '/Line': 'other', '/Square': 'other', '/Circle': 'other', '/Polygon': 'other', '/PolyLine': 'other', '/Caret': 'other', '/Stamp': 'other',
};

function sourceOf(sources: Sources, id: DocumentId): Uint8Array {
  const buffer = sources[id];
  if (buffer === undefined) throw new PdfToolboxDomainError('CORRUPTED_PDF_STRUCTURE', 'The file is no longer open.');
  return new Uint8Array(buffer);
}

const textOf = (dict: PDFDict, key: string): string => {
  const value = dict.lookup(N(key));
  return value instanceof PDFString || value instanceof PDFHexString ? value.decodeText() : '';
};

/** The comments and highlights that the file has already. Links and form fields are not marks. */
function readExisting(doc: PDFDocument): readonly ExistingMark[] {
  const out: ExistingMark[] = [];
  doc.getPages().forEach((page, pageIndex) => {
    const annots = page.node.Annots();
    const geom = getVisualPageGeometry(page);
    for (let i = 0; i < (annots?.size() ?? 0); i += 1) {
      const raw = annots?.get(i);
      const dict = annots?.lookupMaybe(i, PDFDict);
      const kind = dict === undefined ? undefined : KINDS[String(dict.get(N('Subtype')))];
      // Replies go with the comment they answer.
      if (!(raw instanceof PDFRef) || dict === undefined || kind === undefined || dict.has(N('IRT'))) continue;
      const rect = dict.lookupMaybe(N('Rect'), PDFArray)?.asArray().map((v) => (v instanceof PDFNumber ? v.asNumber() : 0)) ?? [];
      const [x0 = 0, y0 = 0, x1 = 0, y1 = 0] = rect;
      const [a, b] = [pdfToVisualCoords(geom, x0, y0), pdfToVisualCoords(geom, x1, y1)];
      const [left, right, low, high] = [Math.min(a.vx, b.vx), Math.max(a.vx, b.vx), Math.min(a.vy, b.vy), Math.max(a.vy, b.vy)];
      out.push({
        ref: raw.toString(), pageIndex, kind, text: textOf(dict, 'Contents'), author: textOf(dict, 'T'),
        box: { x: left / geom.visualWidth, y: 1 - high / geom.visualHeight, w: (right - left) / geom.visualWidth, h: (high - low) / geom.visualHeight },
      });
    }
  });
  return out;
}

async function readPage(bytes: Uint8Array, pageIndex: number): Promise<PageWorkResult> {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false, ignoreEncryption: true, throwOnInvalidObject: false });
  const mupdf = await loadMuPdfWasm();
  const opened = mupdf.PDFDocument.openDocument(bytes, 'application/pdf');
  try {
    const page = opened.loadPage(pageIndex) as unknown as MuLayoutPage;
    try {
      const lines = readTextLines(page).map(({ rtl, words, x, y, w, h }) => ({ rtl, words, x, y, w, h }));
      return { lines, existing: readExisting(doc) };
    } finally {
      page.destroy();
    }
  } finally {
    opened.destroy();
  }
}

type Corner = readonly [number, number];
/** The corners of a box as people see it, in the coordinates of the file: top left, top right, bottom left, bottom right. */
function cornersOf(geom: VisualPageGeometry, box: PageBox): readonly [Corner, Corner, Corner, Corner] {
  const at = (x: number, y: number): Corner => {
    const p = visualToPdfCoords(geom, x * geom.visualWidth, (1 - y) * geom.visualHeight);
    return [p.x, p.y];
  };
  return [at(box.x, box.y), at(box.x + box.w, box.y), at(box.x, box.y + box.h), at(box.x + box.w, box.y + box.h)];
}

const between = (a: Corner, b: Corner, t: number): Corner => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
const point = (c: Corner): string => `${num(c[0])} ${num(c[1])}`;

function rgbOf(color: string): readonly [number, number, number] {
  const hex = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(color);
  return hex === null ? [1, 0.84, 0.2] : [parseInt(hex[1] ?? '', 16) / 255, parseInt(hex[2] ?? '', 16) / 255, parseInt(hex[3] ?? '', 16) / 255];
}

/** How the mark looks. Every reader shows this the same way. */
function drawMark(mark: PageMark, quads: readonly (readonly [Corner, Corner, Corner, Corner])[], color: string): string {
  if (mark.kind === 'highlight') {
    return ['/Blend gs', `${color} rg`, ...quads.map(([tl, tr, bl, br]) => `${point(tl)} m ${point(tr)} l ${point(br)} l ${point(bl)} l h f`)].join('\n');
  }
  if (mark.kind === 'note') {
    const [tl, tr, bl, br] = quads[0] ?? [[0, 0], [0, 0], [0, 0], [0, 0]];
    const p = (x: number, y: number): string => point(between(between(tl, tr, x), between(bl, br, x), y));
    // A speech bubble with three lines of writing.
    return [
      `${color} rg 0.25 0.22 0.35 RG 0.9 w 1 j`,
      `${p(0.06, 0.08)} m ${p(0.94, 0.08)} l ${p(0.94, 0.74)} l ${p(0.45, 0.74)} l ${p(0.24, 0.95)} l ${p(0.24, 0.74)} l ${p(0.06, 0.74)} l h B`,
      `${p(0.22, 0.27)} m ${p(0.78, 0.27)} l ${p(0.22, 0.42)} m ${p(0.78, 0.42)} l ${p(0.22, 0.57)} m ${p(0.58, 0.57)} l S`,
    ].join('\n');
  }
  const place = mark.kind === 'underline' ? 0.94 : 0.55;
  return [`${color} RG`, ...quads.map(([tl, tr, bl, br]) => {
    const height = Math.hypot(bl[0] - tl[0], bl[1] - tl[1]);
    return `${num(Math.max(0.6, height * 0.07))} w ${point(between(tl, bl, place))} m ${point(between(tr, br, place))} l S`;
  })].join('\n');
}

const SUBTYPES: Readonly<Record<PageMark['kind'], string>> = { highlight: 'Highlight', underline: 'Underline', strikeout: 'StrikeOut', note: 'Text' };

function addMark(doc: PDFDocument, page: PDFPage, mark: PageMark, author: string): void {
  const geom = getVisualPageGeometry(page);
  const first = mark.boxes[0];
  if (first === undefined) return;
  const boxes: readonly PageBox[] = mark.kind === 'note'
    ? [{ x: Math.min(first.x, 1 - NOTE_SIZE / geom.visualWidth), y: Math.min(first.y, 1 - NOTE_SIZE / geom.visualHeight), w: NOTE_SIZE / geom.visualWidth, h: NOTE_SIZE / geom.visualHeight }]
    : mark.boxes;
  const quads = boxes.map((b) => cornersOf(geom, b));
  const xs = quads.flat().map((c) => c[0]);
  const ys = quads.flat().map((c) => c[1]);
  const rect = [Math.min(...xs) - 1, Math.min(...ys) - 1, Math.max(...xs) + 1, Math.max(...ys) + 1];
  const rgb = rgbOf(mark.color);
  const { context } = doc;
  const look = context.flateStream(drawMark(mark, quads, rgb.map(num).join(' ')), {
    Type: 'XObject', Subtype: 'Form', FormType: 1, BBox: rect,
    // "Multiply" keeps the letters under a highlight black.
    Resources: { ExtGState: { Blend: { Type: 'ExtGState', BM: 'Multiply', CA: 1, ca: 1 } } },
    Group: { S: 'Transparency', Type: 'Group' },
  });
  const annot = context.obj({
    Type: 'Annot', Subtype: SUBTYPES[mark.kind], Rect: rect, C: [...rgb], F: 4,
    P: page.ref, AP: { N: context.register(look) },
    M: PDFString.fromDate(new Date()), NM: PDFString.of(`pdfstation-${mark.id}`),
    ...(mark.kind === 'note' ? { Name: 'Comment', Open: false } : { QuadPoints: quads.flatMap((q) => q.flatMap((c) => [...c])) }),
  });
  if (mark.comment.trim() !== '') annot.set(N('Contents'), PDFHexString.fromText(mark.comment.trim()));
  if (author.trim() !== '') annot.set(N('T'), PDFHexString.fromText(author.trim()));
  page.node.addAnnot(context.register(annot));
}

/** Takes marks out, with their pop-up windows and the replies to them. */
function removeMarks(doc: PDFDocument, refs: ReadonlySet<string>): number {
  let removed = 0;
  for (const page of doc.getPages()) {
    const annots = page.node.Annots();
    if (annots === undefined) continue;
    const gone = new Set(refs);
    // A reply can answer another reply, so go round until nothing new turns up.
    for (let before = -1; before !== gone.size;) {
      before = gone.size;
      for (let i = 0; i < annots.size(); i += 1) {
        const dict = annots.lookupMaybe(i, PDFDict);
        const answers = dict?.get(N('IRT')) ?? (dict?.get(N('Subtype')) === N('Popup') ? dict.get(N('Parent')) : undefined);
        if (answers instanceof PDFRef && gone.has(answers.toString())) gone.add(String(annots.get(i)));
      }
    }
    for (let i = annots.size() - 1; i >= 0; i -= 1) {
      if (!gone.has(String(annots.get(i)))) continue;
      if (refs.has(String(annots.get(i)))) removed += 1;
      annots.remove(i);
    }
  }
  return removed;
}

export async function executeMarkPdf(op: MarkPdfOperation, sources: Sources, onProgress: Progress): Promise<{ readonly artifacts: readonly OutputArtifact[]; readonly pageWork?: PageWorkResult }> {
  const bytes = sourceOf(sources, op.documentId);
  if (op.mode === 'read') return { artifacts: [], pageWork: await readPage(bytes, op.pageIndex) };

  onProgress(20, 'adding-marks');
  const doc = await PDFDocument.load(bytes, { updateMetadata: false });
  if (op.removeRefs.length > 0) removeMarks(doc, new Set(op.removeRefs));
  const pages = doc.getPages();
  for (const mark of op.marks) {
    const page = pages[mark.pageIndex];
    if (page !== undefined) addMark(doc, page, mark, op.author);
  }
  onProgress(80, 'saving');
  const saved = await savePdfClean(doc);
  onProgress(100, 'done');
  return { artifacts: [{ fileName: op.outputFileName, mimeType: 'application/pdf', byteLength: saved.byteLength, buffer: saved.slice().buffer }] };
}
