import type { PdfJsTextItem } from '../../rendering/pdfjsLoader';
import { openLocalPdfJsDocument } from '../../rendering/pdfjsLoader';
import { createRobustTextSource, textLayerPenalty, type RobustTextSource } from '../arabic/robustPageText';
import { splitIntoReadingBlocks } from '../campus/columnLayout';
import { readFormDrawing, type FormDrawing, type MuLayoutPage, type MuLayoutRuntime } from '../everyday/pageLayoutReader';
import { loadMuPdfWasm } from '../wasm/wasmLoader';
import { middleIn } from './boxes';
import { PageArtist, type MuArtPage, type MuArtRuntime, type PageArt } from './pageArt';
import { findAlignedTables, findLinedTables, findRuledTables, type FoundTable } from './tableFinder';
import { isRtlText } from './textLines';
import { boxOfItem, looksByPlace, readLooks, type LookUp, type MuStylePage } from './textStyles';

/**
 * Reads the pages of a PDF for the Word, Excel and PowerPoint tools: words (with the Arabic-aware
 * reading), tables, pictures and drawings. Every place is counted on the page as people see it, so
 * a page that is stored lying down reads like any other.
 */

export interface OfficePage {
  readonly index: number;
  readonly width: number;
  readonly height: number;
  /** Words, with places counted from the bottom left as in a PDF. */
  readonly items: readonly PdfJsTextItem[];
  readonly tables: readonly FoundTable[];
  readonly lookOf: LookUp;
  /** Missing when MuPDF cannot open the file: then only the words are there. */
  readonly art: PageArt | null;
  readonly artist: PageArtist | null;
}

interface MuOfficePage extends MuArtPage, MuStylePage { getTransform(): readonly number[] }

/** Puts the words where people see them when the page is turned or cropped. */
export function placeItems(items: readonly PdfJsTextItem[], toPage: readonly number[], origin: readonly number[], height: number): readonly PdfJsTextItem[] {
  const [a = 1, b = 0, c = 0, d = -1, e = 0, f = 0] = toPage;
  const [ox = 0, oy = 0] = origin;
  const scale = Math.hypot(a, b) || 1;
  return items.flatMap((item) => {
    const tr = item.transform;
    if (tr === undefined || (item.str ?? '').length === 0) return [];
    // pdf.js fills the way from one column to the next with one long space.
    if ((item.str ?? '').trim().length === 0 && (item.width ?? 0) > Math.hypot(tr[2] ?? 0, tr[3] ?? 0) * 1.2) return [];
    const [p = 1, q = 0, r = 0, s = 1, x = 0, y = 0] = tr;
    // The y of MuPDF counts down from the top, so it is turned over again at the end.
    const transform = [
      p * a + q * c, -(p * b + q * d),
      r * a + s * c, -(r * b + s * d),
      x * a + y * c + e - ox, height - (x * b + y * d + f - oy),
    ];
    return [{ ...item, transform, ...(typeof item.width === 'number' ? { width: item.width * scale } : {}) }];
  });
}

/**
 * MuPDF's reading keeps joined Arabic letters in order ("مسقط وصلالة", where pdf.js has "وصاللة"),
 * so it is taken for every page with Arabic unless it is the more damaged of the two.
 */
async function bestItems(source: RobustTextSource, index: number, items: readonly PdfJsTextItem[]): Promise<readonly PdfJsTextItem[]> {
  const chosen = await source.pageItems(index, items);
  if (chosen.source === 'mupdf' || !items.some((it) => isRtlText(it.str ?? ''))) return chosen.items;
  const other = await source.mupdfItems(index);
  const letters = (list: readonly PdfJsTextItem[]): number => list.reduce((n, it) => n + (it.str ?? '').replace(/\s/g, '').length, 0);
  return other !== null && textLayerPenalty(other) <= textLayerPenalty(items) && letters(other) >= letters(items) * 0.9 ? other : chosen.items;
}

/** Tables drawn with lines first, then tables made only of words, block by block. */
function findTables(items: readonly PdfJsTextItem[], drawing: FormDrawing | null, height: number): readonly FoundTable[] {
  const ruled = drawing === null ? [] : findRuledTables(drawing, items);
  const outside = (tables: readonly FoundTable[], list: readonly PdfJsTextItem[]): readonly PdfJsTextItem[] => list.filter((it) => !tables.some((t) => middleIn(boxOfItem(it, height), t.box)));
  const across = drawing?.across.filter((r) => !ruled.some((t) => r.at > t.box.y0 - 3 && r.at < t.box.y1 + 3 && r.from > t.box.x0 - 3 && r.to < t.box.x1 + 3)) ?? [];
  const lined = findLinedTables(outside(ruled, items), across, height);
  const aligned = splitIntoReadingBlocks(outside([...ruled, ...lined], items)).flatMap((block) => findAlignedTables(block, across, height));
  return [...ruled, ...lined, ...aligned.filter((t) => !ruled.some((r) => middleIn(r.box, t.box) || middleIn(t.box, r.box)))].sort((a, b) => a.box.y0 - b.box.y0);
}

export async function readOfficePages(
  buffer: ArrayBuffer,
  onPage: (page: OfficePage, count: number) => void | Promise<void>,
  options: { /** Pictures and drawings are read too. */ readonly art: boolean } = { art: true },
): Promise<void> {
  const doc = await openLocalPdfJsDocument(new Uint8Array(buffer));
  const source = createRobustTextSource(buffer);
  const mupdf = await loadMuPdfWasm();
  let opened: { countPages(): number; loadPage(i: number): unknown; destroy(): void } | null = null;
  try {
    opened = mupdf.PDFDocument.openDocument(new Uint8Array(buffer).slice(), 'application/pdf');
    if (opened.countPages() !== doc.numPages) { opened.destroy(); opened = null; }
  } catch {
    opened = null;
  }
  try {
    for (let i = 0; i < doc.numPages; i += 1) {
      const page = await doc.getPage(i + 1);
      let muPage: MuOfficePage | null = null;
      let artist: PageArtist | null = null;
      try {
        const content = await page.getTextContent();
        const raw = await bestItems(source, i, content.items);
        const viewport = page.getViewport({ scale: 1 });
        muPage = opened === null ? null : (opened.loadPage(i) as MuOfficePage);
        if (muPage === null) {
          const items = placeItems(raw, [1, 0, 0, -1, 0, viewport.height], [0, 0], viewport.height);
          await onPage({ index: i, width: viewport.width, height: viewport.height, items, tables: findTables(items, null, viewport.height), lookOf: () => null, art: null, artist: null }, doc.numPages);
          continue;
        }
        artist = new PageArtist(mupdf as unknown as MuArtRuntime, muPage);
        const { width, height } = artist;
        const lookOf = looksByPlace(readLooks(muPage));
        const items = placeItems(raw, muPage.getTransform(), muPage.getBounds(), height).map((it) => {
          const look = lookOf(boxOfItem(it, height));
          return look === null ? it : { ...it, fontName: look.bold ? `${look.font} Bold` : look.font };
        });
        const drawing = readFormDrawing(mupdf as unknown as MuLayoutRuntime, muPage as unknown as MuLayoutPage);
        await onPage({ index: i, width, height, items, tables: findTables(items, drawing, height), lookOf, art: options.art ? artist.read() : null, artist }, doc.numPages);
      } finally {
        artist?.destroy();
        muPage?.destroy();
        page.cleanup();
      }
    }
  } finally {
    source.close();
    opened?.destroy();
    await doc.destroy();
  }
}
