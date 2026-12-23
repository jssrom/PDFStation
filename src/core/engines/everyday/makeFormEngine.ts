import { PDFDocument, PDFHexString, PDFName, TextAlignment, rgb, type Color } from 'pdf-lib';
import { PdfToolboxDomainError } from '../../errors';
import type { DocumentId, OutputArtifact } from '../../types';
import type { FormFieldPlan, MakeFormOperation, PageWorkResult } from '../../types.pageWork';
import { ensurePageContents, getVisualPageGeometry, visualToPdfCoords } from '../../utils/pageGeometry';
import { savePdfClean } from '../../utils/pdfCleanSave';
import { assertHasPages, loadMuPdfWasm } from '../wasm/wasmLoader';
import { findFormFields } from './formFieldFinder';
import { readFormDrawing, readTextLines, type MuLayoutPage, type MuLayoutRuntime } from './pageLayoutReader';

type Progress = (percent: number, stage: string) => void;
type Sources = Readonly<Record<DocumentId, ArrayBuffer>>;

const MOST_FIELDS = 1500;

async function findFields(bytes: Uint8Array, onProgress: Progress): Promise<PageWorkResult> {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false, ignoreEncryption: true, throwOnInvalidObject: false });
  const existingFields = doc.getForm().getFields().length;
  const mupdf = await loadMuPdfWasm();
  const opened = mupdf.PDFDocument.openDocument(bytes, 'application/pdf');
  try {
    assertHasPages(opened);
    const fields: FormFieldPlan[] = [];
    const count = opened.countPages();
    for (let i = 0; i < count && fields.length < MOST_FIELDS; i += 1) {
      const page = opened.loadPage(i) as unknown as MuLayoutPage;
      try {
        fields.push(...findFormFields(readTextLines(page), readFormDrawing(mupdf as unknown as MuLayoutRuntime, page), i));
      } finally {
        page.destroy();
      }
      onProgress(Math.round(((i + 1) / count) * 100), 'looking-for-fields');
    }
    return { fields: fields.slice(0, MOST_FIELDS), existingFields };
  } finally {
    opened.destroy();
  }
}

/** A name that is not taken. Points would make groups of fields, so they are left out. */
function freeName(label: string, fallback: string, taken: Set<string>): string {
  const base = label.replace(/\./g, ' ').replace(/\s+/g, ' ').trim() || fallback;
  let name = base;
  for (let n = 2; taken.has(name); n += 1) name = `${base} ${String(n)}`;
  taken.add(name);
  return name;
}

export async function executeMakeForm(op: MakeFormOperation, sources: Sources, onProgress: Progress): Promise<{ readonly artifacts: readonly OutputArtifact[]; readonly pageWork?: PageWorkResult }> {
  const buffer = sources[op.documentId];
  if (buffer === undefined) throw new PdfToolboxDomainError('CORRUPTED_PDF_STRUCTURE', 'The file is no longer open.');
  const bytes = new Uint8Array(buffer);
  if (op.mode === 'read') return { artifacts: [], pageWork: await findFields(bytes, onProgress) };

  onProgress(15, 'adding-fields');
  const doc = await PDFDocument.load(bytes, { updateMetadata: false });
  const form = doc.getForm();
  const pages = doc.getPages();
  const taken = new Set(form.getFields().map((f) => f.getName().split('.')[0] ?? ''));
  op.fields.forEach((plan, i) => {
    const page = pages[plan.pageIndex];
    if (page === undefined) return;
    ensurePageContents(page);
    const geom = getVisualPageGeometry(page);
    const width = Math.max(6, plan.box.w * geom.visualWidth);
    const height = Math.max(6, plan.box.h * geom.visualHeight);
    const corner = visualToPdfCoords(geom, plan.box.x * geom.visualWidth, (1 - plan.box.y - plan.box.h) * geom.visualHeight);
    const place = {
      x: corner.x, y: corner.y, rotate: corner.rotate, width, height,
      // Without this, pdf-lib paints every field white and hides the line under it.
      backgroundColor: undefined as unknown as Color,
      borderWidth: plan.framed ? 0.75 : 0,
      borderColor: plan.framed ? rgb(0.45, 0.45, 0.55) : (undefined as unknown as Color),
    };
    const name = freeName(plan.label, `Field ${String(i + 1)}`, taken);
    const field = (() => {
      if (plan.kind === 'checkbox') {
        const box = form.createCheckBox(name);
        box.addToPage(page, place);
        return box;
      }
      if (plan.kind === 'choice') {
        const list = form.createDropdown(name);
        list.addOptions([...new Set(plan.options.map((o) => o.trim()).filter((o) => o !== ''))]);
        list.addToPage(page, place);
        return list;
      }
      const text = form.createTextField(name);
      if (plan.kind === 'long-text') text.enableMultiline();
      if (plan.rtl) text.setAlignment(TextAlignment.Right);
      text.addToPage(page, place);
      // Letters as big as the line allows, but a long answer in a big box starts at a normal size.
      text.setFontSize(plan.kind === 'long-text' ? 11 : Math.min(12, Math.max(7, Math.round(height * 0.68))));
      return text;
    })();
    if (plan.required) field.enableRequired();
    // Read aloud by screen readers, and shown when the mouse rests on the field.
    if (plan.label.trim() !== '') field.acroField.dict.set(PDFName.of('TU'), PDFHexString.fromText(plan.label.trim()));
  });
  onProgress(80, 'saving');
  const saved = await savePdfClean(doc);
  onProgress(100, 'done');
  return { artifacts: [{ fileName: op.outputFileName, mimeType: 'application/pdf', byteLength: saved.byteLength, buffer: saved.slice().buffer }] };
}
