import fs from 'node:fs';
import path from 'node:path';
import type { PDFRef} from 'pdf-lib';
import { PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName, PDFNumber, PDFRawStream, PDFString, StandardFonts, decodePDFRawStream } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { executeStructuralOperation } from '@core/engines/structural/structuralEngine';
import { executeRedactBySearch, previewRedactBySearchMatches } from '@core/engines/teacher/teacherEngine';
import { copyPagesClean, savePdfClean } from '@core/utils/pdfCleanSave';
import type { DocumentId } from '@core/types';

/** Audit of December 2026: pages the user removed could still be read from the saved file. */
const id = 'doc' as DocumentId;
const N = (s: string): PDFName => PDFName.of(s);
const noop = (): void => { /* progress is not tested here */ };
const toBuffer = (bytes: Uint8Array): ArrayBuffer => { const c = new Uint8Array(bytes.byteLength); c.set(bytes); return c.buffer; };

const SECRET = 'Salary of SECRETNAME 99887766';

/** Page 1 is private; page 2 links to it and to page 3. */
async function buildLinkedDoc(options: { readonly named?: boolean } = {}): Promise<ArrayBuffer> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (const text of [SECRET, 'Contents page', 'Public chapter']) doc.addPage([400, 400]).drawText(text, { x: 40, y: 340, size: 14, font });
  const [p1, p2, p3] = doc.getPages();
  if (p1 === undefined || p2 === undefined || p3 === undefined) throw new Error('setup');
  const link = (dest: unknown, y: number): PDFRef =>
    doc.context.register(doc.context.obj({ Type: 'Annot', Subtype: 'Link', Rect: [40, y, 200, y + 20], Dest: dest as PDFArray }));
  const explicit = (ref: PDFRef): PDFArray => doc.context.obj([ref, N('Fit')]);
  if (options.named === true) {
    doc.catalog.set(N('Names'), doc.context.obj({ Dests: { Names: [PDFString.of('private'), explicit(p1.ref), PDFString.of('public'), explicit(p3.ref)] } }));
    p2.node.set(N('Annots'), doc.context.obj([link(PDFString.of('private'), 300), link(PDFString.of('public'), 260)]));
  } else {
    p2.node.set(N('Annots'), doc.context.obj([link(explicit(p1.ref), 300), link(explicit(p3.ref), 260)]));
  }
  return toBuffer(await doc.save());
}

/** Everything readable in the file, shown or not. */
async function everythingInside(buffer: ArrayBuffer): Promise<{ readonly text: string; readonly hiddenPages: number }> {
  const doc = await PDFDocument.load(buffer, { updateMetadata: false });
  const shown = new Set(doc.getPages().map((p) => p.ref));
  let text = '';
  let hiddenPages = 0;
  for (const [ref, obj] of doc.context.enumerateIndirectObjects()) {
    text += `${obj.toString()}\n`;
    if (obj instanceof PDFRawStream) {
      let content = '';
      try { content = new TextDecoder('latin1').decode(decodePDFRawStream(obj).decode()); } catch { /* a picture */ }
      text += content;
      for (const m of content.matchAll(/<([0-9A-Fa-f]+)>/g)) text += ` ${Buffer.from(m[1] ?? '', 'hex').toString('latin1')}`;
    }
    if (obj instanceof PDFDict) {
      if (obj.get(N('Type')) === N('Page') && !shown.has(ref)) hiddenPages += 1;
      for (const [, v] of obj.entries()) if (v instanceof PDFHexString || v instanceof PDFString) text += ` ${v.decodeText()}`;
    }
  }
  return { text, hiddenPages };
}

const linkTargets = async (buffer: ArrayBuffer): Promise<readonly (readonly [number, number])[]> => {
  const doc = await PDFDocument.load(buffer);
  const pages = doc.getPages();
  return pages.flatMap((p, i) => {
    const annots = p.node.lookupMaybe(N('Annots'), PDFArray);
    return Array.from({ length: annots?.size() ?? 0 }, (_, k) => {
      const dest = annots?.lookup(k, PDFDict).lookupMaybe(N('Dest'), PDFArray);
      return [i + 1, pages.findIndex((q) => q.ref === dest?.get(0)) + 1] as const;
    });
  });
};

const run = async (op: Parameters<typeof executeStructuralOperation>[0], buffer: ArrayBuffer): Promise<ArrayBuffer> => {
  const out = (await executeStructuralOperation(op, { [id]: buffer }, noop))[0];
  if (out === undefined) throw new Error('no output');
  return out.buffer;
};
const pageRefs = (indexes: readonly number[]) => indexes.map((i) => ({ documentId: id, sourcePageIndex: i, rotation: 0 as const }));

describe('removed pages are really gone', () => {
  it.each([[false], [true]])('Split keeps nothing of the other pages (named links: %s)', async (named) => {
    const out = await run({ tool: 'split', documentId: id, mode: { kind: 'ranges', expression: '2-3' }, outputAsZip: false, outputBaseName: 'x' }, await buildLinkedDoc({ named }));
    const inside = await everythingInside(out);
    expect(inside.hiddenPages).toBe(0);
    expect(inside.text).not.toContain('SECRETNAME');
    expect(inside.text).toContain('Public chapter');
    expect(await linkTargets(out)).toEqual([[1, 2]]); // the link to page 3 still works, the other is gone
  });

  it('Organize and Merge drop a removed page for good', async () => {
    const src = await buildLinkedDoc();
    for (const out of [
      await run({ tool: 'organize', documentId: id, pages: pageRefs([1, 2]), outputFileName: 'o.pdf' }, src),
      await run({ tool: 'merge', preserveOutline: true, pages: pageRefs([1, 2]), outputFileName: 'o.pdf' }, src),
    ]) {
      const inside = await everythingInside(out);
      expect(inside.hiddenPages).toBe(0);
      expect(inside.text).not.toContain('SECRETNAME');
    }
  });

  it.each([[false], [true]])('links still work after a merge, also when pages change order (named links: %s)', async (named) => {
    const src = await buildLinkedDoc({ named });
    const same = await run({ tool: 'merge', preserveOutline: true, pages: pageRefs([0, 1, 2]), outputFileName: 'o.pdf' }, src);
    expect(await linkTargets(same)).toEqual([[2, 1], [2, 3]]);
    const moved = await run({ tool: 'merge', preserveOutline: true, pages: pageRefs([2, 0, 1]), outputFileName: 'o.pdf' }, src);
    expect(await linkTargets(moved)).toEqual([[3, 2], [3, 1]]);
  });

  it('a page taken out with removePage() is not kept by a link', async () => {
    const doc = await PDFDocument.load(await buildLinkedDoc());
    doc.removePage(0);
    const inside = await everythingInside(toBuffer(await savePdfClean(doc)));
    expect(inside.hiddenPages).toBe(0);
    expect(inside.text).not.toContain('SECRETNAME');
  });

  it('form values typed on other pages do not come along', async () => {
    const doc = await PDFDocument.create();
    const pages = [doc.addPage([300, 300]), doc.addPage([300, 300])];
    const form = doc.getForm();
    pages.forEach((page, i) => {
      const field = form.createTextField(`form.page${String(i + 1)}.name`);
      field.setText(i === 0 ? 'SECRETNAME' : 'public value');
      field.addToPage(page, { x: 20, y: 200, width: 200, height: 24 });
    });
    const out = await run({ tool: 'split', documentId: id, mode: { kind: 'ranges', expression: '2' }, outputAsZip: false, outputBaseName: 'x' }, toBuffer(await doc.save()));
    expect((await everythingInside(out)).text).not.toContain('SECRETNAME');
    const kept = (await PDFDocument.load(out)).getForm().getFields();
    expect(kept.map((f) => f.getName())).toEqual(['form.page2.name']);
  });

  it('pictures of other pages in a shared list do not come along', async () => {
    const doc = await PDFDocument.create();
    const png = Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'));
    const [a, b] = [await doc.embedPng(png), await doc.embedPng(png)];
    const pages = [doc.addPage([200, 200]), doc.addPage([200, 200])];
    pages[0]?.drawImage(a);
    pages[1]?.drawImage(b);
    await doc.flush();
    const shared = doc.context.obj({});
    pages.forEach((p) => { p.node.lookup(N('Resources'), PDFDict).lookup(N('XObject'), PDFDict).entries().forEach(([k, v]) => { shared.set(k, v); }); });
    pages.forEach((p) => { p.node.set(N('Resources'), doc.context.obj({ XObject: shared })); });
    const src = await PDFDocument.load(await doc.save());
    const outDoc = await PDFDocument.create();
    for (const p of await copyPagesClean(outDoc, src, [1])) outDoc.addPage(p);
    const saved = await PDFDocument.load(await savePdfClean(outDoc));
    const images = saved.context.enumerateIndirectObjects().filter(([, o]) => o instanceof PDFRawStream && o.dict.get(N('Subtype')) === N('Image') && o.dict.has(N('SMask')));
    expect(images.length).toBeLessThanOrEqual(1);
    expect(saved.getPage(0).node.lookup(N('Resources'), PDFDict).lookup(N('XObject'), PDFDict).keys()).toHaveLength(1);
  });

  it('refuses to save a document with no pages instead of adding a blank one', async () => {
    await expect(savePdfClean(await PDFDocument.create())).rejects.toMatchObject({ code: 'CORRUPTED_PDF_STRUCTURE' });
  });

  it('every engine uses the clean copy and save', () => {
    const root = path.resolve(__dirname, '../../src/core');
    const files = fs.readdirSync(root, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.ts') && !f.endsWith('pdfCleanSave.ts') && !f.endsWith('samplePdfGenerator.ts'));
    const offenders = files.filter((f) => /\.copyPages\(|\.save\(\s*(?:\{|\))/.test(fs.readFileSync(path.join(root, f), 'utf8')));
    expect(offenders).toEqual([]);
  });
});

describe('redaction looks beyond the page text', () => {
  async function buildAnnotated(): Promise<ArrayBuffer> {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    doc.addPage([400, 400]).drawText('Letter about SECRETNAME', { x: 40, y: 340, size: 14, font });
    const second = doc.addPage([400, 400]);
    second.drawText('Ordinary second page with plain words', { x: 40, y: 340, size: 14, font });
    const annot = (spec: Record<string, unknown>): PDFRef => doc.context.register(doc.context.obj({ Type: 'Annot', ...spec } as never));
    const note = annot({ Subtype: 'Text', Rect: [40, 200, 60, 220], Contents: PDFHexString.fromText('Ask SECRETNAME'), T: PDFString.of('Reviewer') });
    const popup = annot({ Subtype: 'Popup', Rect: [60, 200, 160, 260], Parent: note });
    doc.context.lookup(note, PDFDict).set(N('Popup'), popup);
    const reply = annot({ Subtype: 'Text', Rect: [40, 170, 60, 190], Contents: PDFString.of('Done'), IRT: note });
    const mail = annot({ Subtype: 'Link', Rect: [40, 335, 200, 355], A: { S: 'URI', URI: PDFString.of('mailto:%53ECRETNAME@example.com') } });
    const web = annot({ Subtype: 'Link', Rect: [40, 300, 200, 320], A: { S: 'URI', URI: PDFString.of('https://example.com/') } });
    second.node.set(N('Annots'), doc.context.obj([note, popup, reply, mail, web]));
    const third = doc.addPage([400, 400]);
    third.drawText('Form page with some more words', { x: 40, y: 340, size: 14, font });
    const field = doc.getForm().createTextField('employee');
    field.setText('SECRETNAME');
    field.addToPage(third, { x: 40, y: 200, width: 200, height: 24 });
    return toBuffer(await doc.save());
  }
  const op = { tool: 'redact-by-search', documentId: id, patternsText: 'secretname', caseSensitive: false, dpi: 150, outputFileName: 'r.pdf' } as const;

  it('finds and removes the name in comments, links and form fields', async () => {
    const src = await buildAnnotated();
    const preview = await previewRedactBySearchMatches(src.slice(0), 'secretname', false);
    expect(preview.previews.map((p) => p.hiddenIn ?? 'page')).toEqual(['page', 'comment', 'link', 'form-field']);

    const r = await executeRedactBySearch(op, { [id]: src }, noop);
    const out = r.artifacts[0]?.buffer ?? new ArrayBuffer(0);
    const inside = await everythingInside(out);
    expect(inside.text).not.toMatch(/SECRETNAME|%53ECRETNAME/);
    expect(r.matchCount).toBe(4);
    expect(r.redactionReport.status).toBe('verified');
    // The page with the comment stays real text, and the harmless reply and link stay.
    expect(inside.text).toContain('Ordinary second page');
    expect(inside.text).toContain('https://example.com/');
    expect(inside.text).toContain('Done');
  });

  it('keeps an unticked comment and says the result is partial', async () => {
    const r = await executeRedactBySearch({ ...op, excludedMatchIndices: [1] }, { [id]: await buildAnnotated() }, noop);
    expect(r.redactionReport.status).toBe('partial');
    expect((await everythingInside(r.artifacts[0]?.buffer ?? new ArrayBuffer(0))).text).toContain('Ask SECRETNAME');
  });

  it('does not say "verified" when some pages are pictures', async () => {
    const doc = await PDFDocument.load(await buildAnnotated());
    doc.addPage([400, 400]).drawRectangle({ x: 10, y: 10, width: PDFNumber.of(50).asNumber(), height: 50 });
    const r = await executeRedactBySearch(op, { [id]: toBuffer(await doc.save()) }, noop);
    expect(r.redactionReport.status).toBe('partial');
    expect(r.redactionReport.warningNote).toContain('4');
  });
});
