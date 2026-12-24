/** Places on a page, in points from the top left of the page as people see it. */
export interface Box { readonly x0: number; readonly y0: number; readonly x1: number; readonly y1: number }

export const widthOf = (b: Box): number => Math.max(0, b.x1 - b.x0);
export const heightOf = (b: Box): number => Math.max(0, b.y1 - b.y0);
export const areaOf = (b: Box): number => widthOf(b) * heightOf(b);
export const shared = (a0: number, a1: number, b0: number, b1: number): number => Math.max(0, Math.min(a1, b1) - Math.max(a0, b0));
export const sharedArea = (a: Box, b: Box): number => shared(a.x0, a.x1, b.x0, b.x1) * shared(a.y0, a.y1, b.y0, b.y1);
export const touches = (a: Box, b: Box, room = 0): boolean => a.x0 - room <= b.x1 && a.x1 + room >= b.x0 && a.y0 - room <= b.y1 && a.y1 + room >= b.y0;
export const middleIn = (inner: Box, outer: Box): boolean => {
  const [x, y] = [(inner.x0 + inner.x1) / 2, (inner.y0 + inner.y1) / 2];
  return x > outer.x0 && x < outer.x1 && y > outer.y0 && y < outer.y1;
};
export const crop = (a: Box, b: Box): Box => ({ x0: Math.max(a.x0, b.x0), y0: Math.max(a.y0, b.y0), x1: Math.min(a.x1, b.x1), y1: Math.min(a.y1, b.y1) });
export const around = (boxes: readonly Box[]): Box => ({
  x0: Math.min(...boxes.map((b) => b.x0)), y0: Math.min(...boxes.map((b) => b.y0)),
  x1: Math.max(...boxes.map((b) => b.x1)), y1: Math.max(...boxes.map((b) => b.y1)),
});
export const middleValue = (values: readonly number[]): number => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0;
