import {
  PDFArray,
  PDFDict,
  PDFHexString,
  PDFName,
  PDFNumber,
  PDFRef,
  PDFString,
  type PDFDocument,
} from 'pdf-lib';

export interface OutlineEntrySpec {
  readonly title: string;
  readonly targetPageIndex: number;
}

export interface PageLabelRangeSpec {
  readonly startPageIndex: number; // 0-based
  readonly style: 'D' | 'r' | 'R' | 'a' | 'A' | 'none';
  readonly prefix?: string;
  readonly startNumber?: number;
}

export function attachRootOutlines(doc: PDFDocument, entries: readonly OutlineEntrySpec[]): void {
  const context = doc.context;
  const pages = doc.getPages();
  const validEntries = entries.filter(
    (entry) => entry.targetPageIndex >= 0 && entry.targetPageIndex < pages.length,
  );
  if (validEntries.length === 0) {
    doc.catalog.delete(PDFName.of('Outlines'));
    return;
  }

  const outlinesDict = context.obj({
    Type: PDFName.of('Outlines'),
    Count: PDFNumber.of(validEntries.length),
  });
  const outlinesRef = context.register(outlinesDict);

  const itemRefs: PDFRef[] = [];
  const itemDicts: PDFDict[] = [];

  for (const entry of validEntries) {
    const targetPage = pages[entry.targetPageIndex];
    if (targetPage === undefined) continue;

    const dest = PDFArray.withContext(context);
    dest.push(targetPage.ref);
    dest.push(PDFName.of('Fit'));

    const itemDict = context.obj({
      Title: PDFHexString.fromText(entry.title),
      Parent: outlinesRef,
      Dest: dest,
    });
    const itemRef = context.register(itemDict);
    itemRefs.push(itemRef);
    itemDicts.push(itemDict);
  }

  if (itemRefs.length === 0) return;

  for (let i = 0; i < itemDicts.length; i += 1) {
    const current = itemDicts[i];
    if (current === undefined) continue;
    const prevRef = itemRefs[i - 1];
    const nextRef = itemRefs[i + 1];
    if (prevRef !== undefined) current.set(PDFName.of('Prev'), prevRef);
    if (nextRef !== undefined) current.set(PDFName.of('Next'), nextRef);
  }

  const firstRef = itemRefs[0];
  const lastRef = itemRefs[itemRefs.length - 1];
  if (firstRef !== undefined && lastRef !== undefined) {
    outlinesDict.set(PDFName.of('First'), firstRef);
    outlinesDict.set(PDFName.of('Last'), lastRef);
    doc.catalog.set(PDFName.of('Outlines'), outlinesRef);
  }
}

/**
 * B3: Extracts existing top-level bookmarks from a PDF so the Bookmarks Editor
 * loads and edits them instead of replacing them with a blank list.
 */
export function extractRootOutlines(doc: PDFDocument): readonly OutlineEntrySpec[] {
  const outlines = doc.catalog.lookupMaybe(PDFName.of('Outlines'), PDFDict);
  if (outlines === undefined) return [];

  const pages = doc.getPages();
  const pageIndexByRef = new Map<string, number>();
  pages.forEach((p, idx) => {
    pageIndexByRef.set(p.ref.toString(), idx);
  });

  const results: OutlineEntrySpec[] = [];
  const visited = new Set<string>();
  let currRef = outlines.get(PDFName.of('First'));

  while (currRef !== undefined && results.length < 200) {
    const key = currRef.toString();
    if (visited.has(key)) break;
    visited.add(key);

    const item = doc.context.lookupMaybe(currRef, PDFDict);
    if (item === undefined) break;

    const titleObj = item.get(PDFName.of('Title'));
    const title =
      titleObj instanceof PDFHexString || titleObj instanceof PDFString
        ? titleObj.decodeText().trim()
        : '';

    let targetPageIndex = 0;
    const destObj = item.lookupMaybe(PDFName.of('Dest'), PDFArray);
    if (destObj !== undefined && destObj.size() > 0) {
      const firstDest = destObj.get(0);
      if (firstDest instanceof PDFRef) {
        targetPageIndex = pageIndexByRef.get(firstDest.toString()) ?? 0;
      }
    } else {
      const actionDict = item.lookupMaybe(PDFName.of('A'), PDFDict);
      const dArr = actionDict?.lookupMaybe(PDFName.of('D'), PDFArray);
      if (dArr !== undefined && dArr.size() > 0) {
        const ref0 = dArr.get(0);
        if (ref0 instanceof PDFRef) {
          targetPageIndex = pageIndexByRef.get(ref0.toString()) ?? 0;
        }
      }
    }

    if (title.length > 0) {
      results.push({ title, targetPageIndex });
    }
    currRef = item.get(PDFName.of('Next'));
  }

  return results;
}

/**
 * L13: Writes a standard PDF /PageLabels number tree into doc.catalog
 * so viewers (Acrobat, Preview, Chrome, Firefox) show i, ii, iii then 1, 2, 3 in the page box!
 */
export function attachPageLabels(doc: PDFDocument, ranges: readonly PageLabelRangeSpec[]): void {
  if (ranges.length === 0) return;

  const sorted = [...ranges].sort((a, b) => a.startPageIndex - b.startPageIndex);
  const nums = PDFArray.withContext(doc.context);

  for (const r of sorted) {
    nums.push(PDFNumber.of(Math.max(0, r.startPageIndex)));
    const labelDict = doc.context.obj({
      Type: PDFName.of('PageLabel'),
    });
    if (r.style !== 'none') {
      labelDict.set(PDFName.of('S'), PDFName.of(r.style));
    }
    if (r.prefix !== undefined && r.prefix.length > 0) {
      labelDict.set(PDFName.of('P'), PDFHexString.fromText(r.prefix));
    }
    if (r.startNumber !== undefined && r.startNumber >= 1) {
      labelDict.set(PDFName.of('St'), PDFNumber.of(r.startNumber));
    }
    nums.push(labelDict);
  }

  const pageLabelsDict = doc.context.obj({ Nums: nums });
  doc.catalog.set(PDFName.of('PageLabels'), pageLabelsDict);
}

export function remapOutlinePageRef(
  doc: PDFDocument,
  oldPageRef: PDFRef,
  newPageRef: PDFRef,
): void {
  const outlines = doc.catalog.lookupMaybe(PDFName.of('Outlines'), PDFDict);
  if (outlines === undefined) return;

  const oldTag = oldPageRef.toString();
  const stack: PDFDict[] = [];
  const visited = new Set<string>();

  const pushChain = (firstObj: unknown): void => {
    let curr = firstObj;
    let safety = 0;
    while (curr !== undefined && safety < 500) {
      safety += 1;
      if (curr instanceof PDFRef) {
        const key = curr.toString();
        if (visited.has(key)) break;
        visited.add(key);
        const dict = doc.context.lookupMaybe(curr, PDFDict);
        if (dict === undefined) break;
        stack.push(dict);
        curr = dict.get(PDFName.of('Next'));
      } else {
        break;
      }
    }
  };

  pushChain(outlines.get(PDFName.of('First')));

  while (stack.length > 0) {
    const item = stack.pop();
    if (item === undefined) continue;
    const destArr = item.lookupMaybe(PDFName.of('Dest'), PDFArray);
    if (destArr !== undefined && destArr.size() > 0 && destArr.get(0)?.toString() === oldTag) {
      destArr.set(0, newPageRef);
    }
    const actionDict = item.lookupMaybe(PDFName.of('A'), PDFDict);
    const dArr = actionDict?.lookupMaybe(PDFName.of('D'), PDFArray);
    if (dArr !== undefined && dArr.size() > 0 && dArr.get(0)?.toString() === oldTag) {
      dArr.set(0, newPageRef);
    }
    const childFirst = item.get(PDFName.of('First'));
    if (childFirst !== undefined) pushChain(childFirst);
  }
}
