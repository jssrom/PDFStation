import { openLocalPdfJsDocument } from '../rendering/pdfjsLoader';

export interface RatioBox {
  readonly pageIndex: number;
  readonly xRatio: number;
  readonly yRatio: number;
  readonly widthRatio: number;
  readonly heightRatio: number;
}

/**
 * Size, in points, of the original text under a box drawn on the page (the largest text it
 * touches), so a typo fix in a heading comes out at the heading's size instead of 12 pt.
 * Returns null when the box covers no text (a scan, or empty space).
 */
export async function detectTextSizeUnderBox(pdfBytes: ArrayBuffer, box: RatioBox): Promise<number | null> {
  const doc = await openLocalPdfJsDocument(new Uint8Array(pdfBytes));
  try {
    if (box.pageIndex < 0 || box.pageIndex >= doc.numPages) return null;
    const page = await doc.getPage(box.pageIndex + 1);
    try {
      const vp = page.getViewport({ scale: 1 });
      const tc = await page.getTextContent();
      const bx0 = box.xRatio * vp.width;
      const by0 = box.yRatio * vp.height;
      const bx1 = bx0 + box.widthRatio * vp.width;
      const by1 = by0 + box.heightRatio * vp.height;
      const sizes: number[] = [];
      for (const it of tc.items) {
        const s = (it.str ?? '').trim();
        const tr = it.transform;
        if (s.length === 0 || tr === undefined) continue;
        const size = Math.hypot(tr[2] ?? 0, tr[3] ?? 0);
        if (!(size > 0)) continue;
        const w = typeof it.width === 'number' && it.width > 0 ? it.width : s.length * size * 0.5;
        const tx = tr[4] ?? 0;
        const ty = tr[5] ?? 0;
        const [r0, r1, r2, r3] = vp.convertToViewportRectangle([tx, ty - size * 0.25, tx + w, ty + size * 0.8]);
        const ix = Math.min(bx1, Math.max(r0, r2)) - Math.max(bx0, Math.min(r0, r2));
        const iy = Math.min(by1, Math.max(r1, r3)) - Math.max(by0, Math.min(r1, r3));
        if (ix > 0 && iy > 0) sizes.push(size);
      }
      if (sizes.length === 0) return null;
      return Math.round(Math.max(...sizes) * 2) / 2;
    } finally {
      page.cleanup();
    }
  } finally {
    await doc.destroy();
  }
}
