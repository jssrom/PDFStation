import { degrees, type PDFPage, type Rotation } from 'pdf-lib';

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
 * Also returns the matching rotation so text/stamps/images appear upright on rotated pages!
 */
export function visualToPdfCoords(
  geom: VisualPageGeometry,
  vx: number,
  vy: number,
  extraAngleDeg = 0,
): PdfDrawTransform {
  const rot = geom.rotation;
  const finalRotate = degrees((rot + extraAngleDeg) % 360);

  if (rot === 90) {
    // 90° CW: visual left->right maps to PDF top->bottom; visual bottom->top maps to PDF left->right
    return {
      x: geom.boxX + vy,
      y: geom.boxY + geom.boxH - vx,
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
      x: geom.boxX + geom.boxW - vy,
      y: geom.boxY + vx,
      rotate: finalRotate,
    };
  }

  return {
    x: geom.boxX + vx,
    y: geom.boxY + vy,
    rotate: finalRotate,
  };
}

/**
 * Resolves logical horizontal alignment ('start' | 'center' | 'end') into visual X
 * respecting document/UI direction (RTL puts 'start' on the right and 'end' on the left).
 */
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
