import { PdfToolboxDomainError } from '../../errors';
import type { DocumentId, OutputArtifact } from '../../types';
import type { CampusToolOperation } from '../../types.campus';
import { areaOf } from '../office/boxes';
import { readOfficePages } from '../office/officeReader';
import { writeTable } from '../office/officeTable';
import { writePptx, type Slide } from '../office/pptxWriter';
import { textBoxesOf } from '../office/slideText';
import type { ProgressCallback } from '../structural/structuralEngine';

/**
 * PDF to PowerPoint (.pptx): one slide for each page. The words become text boxes that can be
 * edited, pictures that nothing is drawn over become pictures that can be moved, and everything
 * else (colors, lines, drawings) is the background of the slide, so that it looks as before.
 */

/** With more pictures than this on one page they are tiles or icons, and stay in the background. */
const MOST_PICTURES = 24;

export async function executePdfToPowerPoint(
  op: Extract<CampusToolOperation, { readonly tool: 'pdf-to-powerpoint' }>,
  sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>,
  onProgress: ProgressCallback,
): Promise<{ readonly artifacts: readonly OutputArtifact[]; readonly extractedText: string }> {
  const buf = sourceBuffers[op.documentId];
  if (buf === undefined) throw new PdfToolboxDomainError('UNKNOWN_PROCESSING_ERROR', `Missing document: ${op.documentId}`);
  onProgress(5, 'reading-text');
  const slides: Slide[] = [];
  const preview: string[] = [];
  await readOfficePages(buf, (page, count) => {
    const { art, artist, width, height } = page;
    if (art === null || artist === null) throw new PdfToolboxDomainError('CORRUPTED_PDF_STRUCTURE', 'The pages of this file cannot be drawn. The file is damaged or was not fully downloaded.');
    const wholePage = width * height;
    // The words behind a scan are part of its picture already; written again they would stand double.
    const scan = art.hiddenLetters > art.seenLetters;
    const free = art.pictures.filter((p) => p.free && areaOf(p.box) > 60 && areaOf(p.box) < wholePage * 0.9);
    const lifted = free.length > MOST_PICTURES ? [] : free.flatMap((p) => { const picture = artist.picture(p); return picture === null ? [] : [{ index: p.index, box: p.box, picture }]; });
    const tables = page.tables.map((table) => { const { sides } = writeTable(table, page); return { table, sides: table.rtl ? [...sides].reverse() : sides }; });
    const texts = scan ? [] : textBoxesOf(page, page.items, tables);
    slides.push({ width, height, background: artist.background(new Set(lifted.map((p) => p.index))), pictures: lifted, texts });
    preview.push(`--- ${String(page.index + 1)} ---\n${texts.map((t) => t.paragraphs.map((p) => p.runs.map((r) => r.text).join('')).join('\n')).join('\n')}`);
    onProgress(5 + Math.round(((page.index + 1) / Math.max(1, count)) * 88), 'building-slides');
  });
  const bytes = writePptx(slides, op.outputFileName.replace(/\.pptx$/i, ''));
  onProgress(100, 'done');
  return {
    extractedText: preview.join('\n\n').slice(0, 20_000),
    artifacts: [{ fileName: op.outputFileName, mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', byteLength: bytes.byteLength, buffer: bytes.slice().buffer }],
  };
}
