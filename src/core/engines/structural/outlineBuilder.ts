import {
  PDFArray,
  PDFHexString,
  PDFName,
  PDFNumber,
  type PDFDict,
  type PDFDocument,
  type PDFRef,
} from 'pdf-lib';

export interface OutlineEntrySpec {
  readonly title: string;
  readonly targetPageIndex: number;
}

export function attachRootOutlines(doc: PDFDocument, entries: readonly OutlineEntrySpec[]): void {
  if (entries.length === 0) return;

  const context = doc.context;
  const pages = doc.getPages();
  const validEntries = entries.filter(
    (entry) => entry.targetPageIndex >= 0 && entry.targetPageIndex < pages.length,
  );
  if (validEntries.length === 0) return;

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
