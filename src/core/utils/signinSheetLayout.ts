/**
 * Shared table geometry constants for Sign-In Sheet generation and Scanned Attendance detection (F20).
 * Keeps generated PDF boxes and raster sampling windows strictly synchronized in points.
 */
export const SIGNIN_SHEET_LAYOUT = {
  marginPt: 42,
  headerYBaselineFromTopPt: 106,
  headerBoxTopFromTopPt: 100, // height - (height - 106 + 6) = 100 pt
  firstRowTopFromTopPt: 126, // headerBoxTopFromTopPt + rowHeightPt (26)
  rowHeightPt: 26,
  numColWidthPt: 36,
  idColWidthPt: 100,
  sigColWidthPt: 140,
  defaultRowsPerPage: 24,
  borderInsetXPt: 2,
  borderInsetYPt: 1.5,
} as const;

export function getSignatureCellBoundsRatio(
  pageWidthPt: number,
  pageHeightPt: number,
  rowIndex0Based: number,
  direction: 'rtl' | 'ltr',
): { readonly x0: number; readonly y0: number; readonly x1: number; readonly y1: number } {
  const {
    marginPt,
    firstRowTopFromTopPt,
    rowHeightPt,
    sigColWidthPt,
    borderInsetXPt,
    borderInsetYPt,
  } = SIGNIN_SHEET_LAYOUT;
  const safeW = Math.max(1, pageWidthPt);
  const safeH = Math.max(1, pageHeightPt);

  const x0Pt =
    direction === 'rtl'
      ? marginPt + borderInsetXPt
      : safeW - marginPt - sigColWidthPt + borderInsetXPt;
  const x1Pt =
    direction === 'rtl'
      ? marginPt + sigColWidthPt - borderInsetXPt
      : safeW - marginPt - borderInsetXPt;

  const y0Pt = firstRowTopFromTopPt + rowIndex0Based * rowHeightPt + borderInsetYPt;
  const y1Pt = firstRowTopFromTopPt + (rowIndex0Based + 1) * rowHeightPt - borderInsetYPt;

  return {
    x0: Math.max(0, Math.min(1, x0Pt / safeW)),
    y0: Math.max(0, Math.min(1, y0Pt / safeH)),
    x1: Math.max(0, Math.min(1, x1Pt / safeW)),
    y1: Math.max(0, Math.min(1, y1Pt / safeH)),
  };
}
