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
  readonly children?: readonly OutlineEntrySpec[];
}

export interface PageLabelRangeSpec {
  readonly startPageIndex: number; // 0-based
  readonly style: 'D' | 'r' | 'R' | 'a' | 'A' | 'none';
  readonly prefix?: string;
  readonly startNumber?: number;
}

function attachOutlineLevel(
  doc: PDFDocument,
  parentRef: PDFRef,
  entries: readonly OutlineEntrySpec[],
): { readonly firstRef: PDFRef | null; readonly lastRef: PDFRef | null; readonly totalVisibleCount: number } {
  const context = doc.context;
  const pages = doc.getPages();
  const validEntries = entries.filter(
    (entry) => entry.targetPageIndex >= 0 && entry.targetPageIndex < pages.length,
  );
  if (validEntries.length === 0) {
    return { firstRef: null, lastRef: null, totalVisibleCount: 0 };
  }

  const itemRefs: PDFRef[] = [];
  const itemDicts: PDFDict[] = [];
  let totalVisibleCount = 0;

  for (const entry of validEntries) {
    const targetPage = pages[entry.targetPageIndex];
    if (targetPage === undefined) continue;

    const dest = PDFArray.withContext(context);
    dest.push(targetPage.ref);
    dest.push(PDFName.of('Fit'));

    const itemDict = context.obj({
      Title: PDFHexString.fromText(entry.title),
      Parent: parentRef,
      Dest: dest,
    });
    const itemRef = context.register(itemDict);
    totalVisibleCount += 1;

    if (entry.children !== undefined && entry.children.length > 0) {
      const childRes = attachOutlineLevel(doc, itemRef, entry.children);
      if (childRes.firstRef !== null && childRes.lastRef !== null) {
        itemDict.set(PDFName.of('First'), childRes.firstRef);
        itemDict.set(PDFName.of('Last'), childRes.lastRef);
        itemDict.set(PDFName.of('Count'), PDFNumber.of(childRes.totalVisibleCount));
        totalVisibleCount += childRes.totalVisibleCount;
      }
    }

    itemRefs.push(itemRef);
    itemDicts.push(itemDict);
  }

  for (let i = 0; i < itemDicts.length; i += 1) {
    const current = itemDicts[i];
    if (current === undefined) continue;
    const prevRef = itemRefs[i - 1];
    const nextRef = itemRefs[i + 1];
    if (prevRef !== undefined) current.set(PDFName.of('Prev'), prevRef);
    if (nextRef !== undefined) current.set(PDFName.of('Next'), nextRef);
  }

  return {
    firstRef: itemRefs[0] ?? null,
    lastRef: itemRefs[itemRefs.length - 1] ?? null,
    totalVisibleCount,
  };
}

export function attachRootOutlines(doc: PDFDocument, entries: readonly OutlineEntrySpec[]): void {
  const context = doc.context;
  const outlinesDict = context.obj({
    Type: PDFName.of('Outlines'),
    Count: PDFNumber.of(0),
  });
  const outlinesRef = context.register(outlinesDict);
  const res = attachOutlineLevel(doc, outlinesRef, entries);
  if (res.firstRef === null || res.lastRef === null) {
    doc.catalog.delete(PDFName.of('Outlines'));
    return;
  }
  outlinesDict.set(PDFName.of('First'), res.firstRef);
  outlinesDict.set(PDFName.of('Last'), res.lastRef);
  outlinesDict.set(PDFName.of('Count'), PDFNumber.of(res.totalVisibleCount));
  doc.catalog.set(PDFName.of('Outlines'), outlinesRef);
}

function buildNamedDestPageMap(
  doc: PDFDocument,
  pageIndexByRef: ReadonlyMap<string, number>,
): ReadonlyMap<string, number> {
  const map = new Map<string, number>();

  const recordDestValue = (name: string, valObj: unknown): void => {
    const resolved = valObj instanceof PDFRef ? doc.context.lookup(valObj) : valObj;
    let arr: PDFArray | undefined;
    if (resolved instanceof PDFArray) {
      arr = resolved;
    } else if (resolved instanceof PDFDict) {
      const dRaw = resolved.get(PDFName.of('D'));
      const dVal = dRaw !== undefined ? doc.context.lookup(dRaw) : undefined;
      if (dVal instanceof PDFArray) arr = dVal;
    }
    if (arr !== undefined && arr.size() > 0) {
      const first = arr.get(0);
      if (first instanceof PDFRef) {
        const idx = pageIndexByRef.get(first.toString());
        if (idx !== undefined) map.set(name, idx);
      }
    }
  };

  try {
    const destsRaw = doc.catalog.get(PDFName.of('Dests'));
    const destsDict = destsRaw !== undefined ? doc.context.lookup(destsRaw) : undefined;
    if (destsDict instanceof PDFDict) {
      for (const [k, v] of destsDict.entries()) {
        recordDestValue(k.decodeText(), v);
      }
    }
  } catch {
    // Ignore malformed /Dests
  }

  try {
    const namesRaw = doc.catalog.get(PDFName.of('Names'));
    const namesDict = namesRaw !== undefined ? doc.context.lookup(namesRaw) : undefined;
    const destTreeRaw = namesDict instanceof PDFDict ? namesDict.get(PDFName.of('Dests')) : undefined;
    const destTree = destTreeRaw !== undefined ? doc.context.lookup(destTreeRaw) : undefined;
    const walkTree = (node: unknown, depth = 0): void => {
      if (!(node instanceof PDFDict) || depth > 12 || map.size > 4000) return;
      const arrRaw = node.get(PDFName.of('Names'));
      const arr = arrRaw !== undefined ? doc.context.lookup(arrRaw) : undefined;
      if (arr instanceof PDFArray) {
        for (let i = 0; i + 1 < arr.size(); i += 2) {
          const kObj = arr.get(i);
          const vObj = arr.get(i + 1);
          const keyStr =
            kObj instanceof PDFString || kObj instanceof PDFHexString
              ? kObj.decodeText()
              : kObj instanceof PDFName
                ? kObj.decodeText()
                : '';
          if (keyStr.length > 0) recordDestValue(keyStr, vObj);
        }
      }
      const kidsRaw = node.get(PDFName.of('Kids'));
      const kids = kidsRaw !== undefined ? doc.context.lookup(kidsRaw) : undefined;
      if (kids instanceof PDFArray) {
        for (let i = 0; i < kids.size(); i += 1) {
          const kidRef = kids.get(i);
          walkTree(kidRef !== undefined ? doc.context.lookup(kidRef) : undefined, depth + 1);
        }
      }
    };
    walkTree(destTree);
  } catch {
    // Ignore malformed /Names /Dests
  }

  return map;
}

function resolveDestRawToPage(
  doc: PDFDocument,
  rawDest: unknown,
  pageIndexByRef: ReadonlyMap<string, number>,
  namedDestMap: ReadonlyMap<string, number>,
): number | null {
  if (rawDest === undefined) return null;
  const resolved = rawDest instanceof PDFRef ? doc.context.lookup(rawDest) : rawDest;
  if (resolved instanceof PDFArray && resolved.size() > 0) {
    const first = resolved.get(0);
    if (first instanceof PDFRef) {
      return pageIndexByRef.get(first.toString()) ?? 0;
    }
    if (first instanceof PDFNumber) {
      return Math.max(0, Math.floor(first.asNumber()));
    }
    return 0;
  }
  if (resolved instanceof PDFString || resolved instanceof PDFHexString) {
    return namedDestMap.get(resolved.decodeText()) ?? 0;
  }
  if (resolved instanceof PDFName) {
    return namedDestMap.get(resolved.decodeText()) ?? 0;
  }
  return null;
}

function resolveOutlineTargetPage(
  doc: PDFDocument,
  item: PDFDict,
  pageIndexByRef: ReadonlyMap<string, number>,
  namedDestMap: ReadonlyMap<string, number>,
): number {
  const fromDest = resolveDestRawToPage(doc, item.get(PDFName.of('Dest')), pageIndexByRef, namedDestMap);
  if (fromDest !== null) return fromDest;

  const actionRaw = item.get(PDFName.of('A'));
  const actionObj = actionRaw !== undefined ? doc.context.lookup(actionRaw) : undefined;
  if (actionObj instanceof PDFDict) {
    const fromActionD = resolveDestRawToPage(doc, actionObj.get(PDFName.of('D')), pageIndexByRef, namedDestMap);
    if (fromActionD !== null) return fromActionD;
  }
  return 0;
}

function extractOutlineSiblingChain(
  doc: PDFDocument,
  firstRef: unknown,
  pageIndexByRef: ReadonlyMap<string, number>,
  namedDestMap: ReadonlyMap<string, number>,
  visited: Set<string>,
  depth: number,
  maxNodes: { count: number },
): readonly OutlineEntrySpec[] {
  if (depth > 10) return [];
  const results: OutlineEntrySpec[] = [];
  let currRef = firstRef;

  while (currRef !== undefined && maxNodes.count < 2000) {
    const key = currRef instanceof PDFRef ? currRef.toString() : `inline-${String(maxNodes.count)}`;
    if (visited.has(key)) break;
    visited.add(key);

    const looked = currRef instanceof PDFRef ? doc.context.lookup(currRef) : currRef;
    const item = looked instanceof PDFDict ? looked : undefined;
    if (item === undefined) break;

    maxNodes.count += 1;
    const titleObj = item.get(PDFName.of('Title'));
    const title =
      titleObj instanceof PDFHexString || titleObj instanceof PDFString
        ? titleObj.decodeText().trim()
        : '';
    const targetPageIndex = resolveOutlineTargetPage(doc, item, pageIndexByRef, namedDestMap);
    const childFirst = item.get(PDFName.of('First'));
    const children =
      childFirst !== undefined
        ? extractOutlineSiblingChain(doc, childFirst, pageIndexByRef, namedDestMap, visited, depth + 1, maxNodes)
        : [];

    if (title.length > 0) {
      results.push({
        title,
        targetPageIndex,
        ...(children.length > 0 ? { children } : {}),
      });
    }
    currRef = item.get(PDFName.of('Next'));
  }

  return results;
}

export function extractRootOutlines(doc: PDFDocument): readonly OutlineEntrySpec[] {
  const outlines = doc.catalog.lookupMaybe(PDFName.of('Outlines'), PDFDict);
  if (outlines === undefined) return [];

  const pages = doc.getPages();
  const pageIndexByRef = new Map<string, number>();
  pages.forEach((p, idx) => {
    pageIndexByRef.set(p.ref.toString(), idx);
  });

  const namedDestMap = buildNamedDestPageMap(doc, pageIndexByRef);
  const visited = new Set<string>();
  return extractOutlineSiblingChain(doc, outlines.get(PDFName.of('First')), pageIndexByRef, namedDestMap, visited, 0, { count: 0 });
}

export function remapOutlineTree(
  entries: readonly OutlineEntrySpec[],
  pageMap: ReadonlyMap<number, number>,
): readonly OutlineEntrySpec[] {
  const out: OutlineEntrySpec[] = [];
  for (const entry of entries) {
    const mappedChildren =
      entry.children !== undefined && entry.children.length > 0
        ? remapOutlineTree(entry.children, pageMap)
        : [];
    const mappedIdx = pageMap.get(entry.targetPageIndex);
    if (mappedIdx !== undefined) {
      out.push({
        title: entry.title,
        targetPageIndex: mappedIdx,
        ...(mappedChildren.length > 0 ? { children: mappedChildren } : {}),
      });
    } else if (mappedChildren.length > 0) {
      out.push(...mappedChildren);
    }
  }
  return out;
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
    while (curr !== undefined && safety < 2000) {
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
    const destRaw = item.get(PDFName.of('Dest'));
    const destObj = destRaw !== undefined ? doc.context.lookup(destRaw) : undefined;
    if (destObj instanceof PDFArray && destObj.size() > 0 && destObj.get(0).toString() === oldTag) {
      destObj.set(0, newPageRef);
    }
    const actionRaw = item.get(PDFName.of('A'));
    const actionObj = actionRaw !== undefined ? doc.context.lookup(actionRaw) : undefined;
    if (actionObj instanceof PDFDict) {
      const dRaw = actionObj.get(PDFName.of('D'));
      const dObj = dRaw !== undefined ? doc.context.lookup(dRaw) : undefined;
      if (dObj instanceof PDFArray && dObj.size() > 0 && dObj.get(0).toString() === oldTag) {
        dObj.set(0, newPageRef);
      }
    }
    const childFirst = item.get(PDFName.of('First'));
    if (childFirst !== undefined) pushChain(childFirst);
  }
}
