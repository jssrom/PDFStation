import { PDFName, degrees, type PDFPage, type Rotation } from 'pdf-lib';

export interface VisualPageGeometry {
  readonly boxX: number;
  readonly boxY: number;
  readonly boxW: number;
  readonly boxH: number;
  readonly rotation: 0 | 90 | 180 | 270;
  readonly visualWidth: number;
  readonly visualHeight: number;
}

export interface PdfDrawTransform {
  readonly x: number;
  readonly y: number;
  readonly rotate: Rotation;
}

export function getVisualPageGeometry(page: PDFPage): VisualPageGeometry {
  const box = page.getCropBox();
  const rawAngle = ((page.getRotation().angle % 360) + 360) % 360;
  const rotation: 0 | 90 | 180 | 270 =
    rawAngle === 90 ? 90 : rawAngle === 180 ? 180 : rawAngle === 270 ? 270 : 0;

  const swapped = rotation === 90 || rotation === 270;
  return {
    boxX: box.x,
    boxY: box.y,
    boxW: box.width,
    boxH: box.height,
    rotation,
    visualWidth: swapped ? box.height : box.width,
    visualHeight: swapped ? box.width : box.height,
  };
}

/**
 * Converts a point in visual screen space (vx from left, vy from bottom, both in points)
 * into unrotated PDF page coordinate space accounting for CropBox origin and /Rotate.
 *
 * Verified for all 4 PDF clockwise rotations:
 * - 0°:   (boxX + vx,        boxY + vy)
 * - 90°:  (boxX + boxW - vy, boxY + vx)         [visual bottom-left -> unrotated bottom-right]
 * - 180°: (boxX + boxW - vx, boxY + boxH - vy)  [visual bottom-left -> unrotated top-right]
 * - 270°: (boxX + vy,        boxY + boxH - vx)  [visual bottom-left -> unrotated top-left]
 */
export function visualToPdfCoords(
  geom: VisualPageGeometry,
  vx: number,
  vy: number,
  extraAngleDeg = 0,
): PdfDrawTransform {
  const rot = geom.rotation;
  const normalizedAngle = (((rot + extraAngleDeg) % 360) + 360) % 360;
  const finalRotate = degrees(normalizedAngle);

  if (rot === 90) {
    return {
      x: geom.boxX + geom.boxW - vy,
      y: geom.boxY + vx,
      rotate: finalRotate,
    };
  }
  if (rot === 180) {
    return {
      x: geom.boxX + geom.boxW - vx,
      y: geom.boxY + geom.boxH - vy,
      rotate: finalRotate,
    };
  }
  if (rot === 270) {
    return {
      x: geom.boxX + vy,
      y: geom.boxY + geom.boxH - vx,
      rotate: finalRotate,
    };
  }

  return {
    x: geom.boxX + vx,
    y: geom.boxY + vy,
    rotate: finalRotate,
  };
}

export function resolveHorizontalVisualX(
  visualWidth: number,
  itemWidth: number,
  margin: number,
  alignment: 'start' | 'center' | 'end',
  isRtl: boolean,
): number {
  if (alignment === 'center') {
    return (visualWidth - itemWidth) / 2;
  }
  const onLeft = (alignment === 'start' && !isRtl) || (alignment === 'end' && isRtl);
  return onLeft ? margin : Math.max(margin, visualWidth - itemWidth - margin);
}

/**
 * pdf-lib refuses to embed a page that has no /Contents (a truly blank page, as made by
 * addPage() or some scanners). Give such a page an empty content stream first.
 */
export function ensurePageContents(page: PDFPage): void {
  if (page.node.Contents() !== undefined) return;
  const empty = page.doc.context.register(page.doc.context.stream(''));
  page.node.set(PDFName.of('Contents'), empty);
}

/** The opposite of visualToPdfCoords: where a point of the file stands on the page as people see it. */
export function pdfToVisualCoords(geom: VisualPageGeometry, x: number, y: number): { readonly vx: number; readonly vy: number } {
  if (geom.rotation === 90) return { vx: y - geom.boxY, vy: geom.boxX + geom.boxW - x };
  if (geom.rotation === 180) return { vx: geom.boxX + geom.boxW - x, vy: geom.boxY + geom.boxH - y };
  if (geom.rotation === 270) return { vx: geom.boxY + geom.boxH - y, vy: x - geom.boxX };
  return { vx: x - geom.boxX, vy: y - geom.boxY };
}
