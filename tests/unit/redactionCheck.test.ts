import fs from 'node:fs';
import path from 'node:path';
import { PDFDict, PDFDocument, PDFHexString, PDFRawStream, PDFString, decodePDFRawStream, degrees } from 'pdf-lib';
import { unzipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { checkRedaction } from '@core/inspection/redactionCheck';
import { executeShareSafe } from '@core/inspection/shareSafe';
import { executeRedactionCheck, planRemoval } from '@core/inspection/redactionCleanup';
import { executeTrueRedaction } from '@core/engines/campus/reviewPrivacyEngine';
import { executeAnonymousMarking } from '@core/engines/teacher/teacherExpansionEngine';
import { executeStructuralOperation } from '@core/engines/structural/structuralEngine';
import type { DocumentId } from '@core/types';
import type { RedactionCheckReport, RedactionLeak, RedactionLeakKind } from '@core/types.redaction';
import { findPersonalData, personalDataKinds } from '@core/utils/personalData';
import { buildRedactionReportText, verdictOf } from '@core/utils/redactionReportText';
import { suggestToolsForFiles } from '@ui/components/FileStartPanel';

/** The made-up files come from tests/fixtures/redaction/make_fixtures.py. */
const DIR = path.resolve(__dirname, '../fixtures/redaction');
const id = 'doc' as DocumentId;
const noop = (): void => { /* progress is not tested here */ };
const toBuffer = (bytes: Uint8Array): ArrayBuffer => { const c = new Uint8Array(bytes.byteLength); c.set(bytes); return c.buffer; };
const load = (name: string): ArrayBuffer => toBuffer(fs.readFileSync(path.join(DIR, `${name}.pdf`)));
const summary = (r: RedactionCheckReport): readonly string[] => r.leaks.map((l) => `${l.kind}:${l.text.replace(/\s+/g, ' ')}`);
const only = (r: RedactionCheckReport, kind: RedactionLeakKind): readonly RedactionLeak[] => r.leaks.filter((l) => l.kind === kind);

const NAME = 'Salim Example';
const IBAN = 'OM81 0330 0000 0012 3456 789';

/** Everything written in the file, shown or not, read without the checker's help. */
async function rawText(buffer: ArrayBuffer): Promise<string> {
  const doc = await PDFDocument.load(buffer.slice(0), { updateMetadata: false });
  let out = '';
  for (const [, obj] of doc.context.enumerateIndirectObjects()) {
    if (obj instanceof PDFRawStream) {
      try { out += new TextDecoder('latin1').decode(decodePDFRawStream(obj).decode()); } catch { /* a picture */ }
    }
    if (obj instanceof PDFDict) for (const [, v] of obj.entries()) if (v instanceof PDFString || v instanceof PDFHexString) out += ` ${v.decodeText()}`;
  }
  // Letters of one run may be written one by one, so they are put together again.
  for (const run of out.matchAll(/\[([^\]]*)\]\s*TJ|<[0-9A-Fa-f]+>/g)) {
    out += ' ';
    for (const m of run[0].matchAll(/<([0-9A-Fa-f]*)>|\(((?:\\.|[^\\)])*)\)/g)) out += m[1] === undefined ? (m[2] ?? '') : Buffer.from(m[1], 'hex').toString('latin1');
  }
  return out;
}

const remove = (source: ArrayBuffer, leaks: readonly RedactionLeak[]) =>
  executeRedactionCheck({ tool: 'check-redaction', documentId: id, mode: 'remove', leaks, dpi: 150, outputFileName: 'out.pdf' }, { [id]: source }, noop);

describe('text that can still be read', () => {
  it.each([
    ['leak-black-box', [`covered-text:${NAME}`, `covered-text:${IBAN}`]],
    ['leak-box-with-label', [`covered-text:${NAME}`]],
    ['leak-black-highlight', [`covered-text:${NAME}`]],
    ['leak-white-box', ['covered-text:+968 9123 4567']],
    ['leak-pen-strokes', [`covered-text:${NAME}`]],
    ['leak-see-through-box', [`covered-text:${NAME}`]],
    ['leak-mark-not-applied', [`unapplied-mark:${NAME}`]],
    ['leak-hidden-layer', ['hidden-layer:Agreed price 48500 rials']],
    ['leak-older-version', [`older-version:${NAME}`]],
    ['leak-box-on-scan', ['covered-picture:']],
    ['leak-box-on-photo', ['covered-picture:']],
  ])('%s', async (file, expected) => {
    const report = await checkRedaction(load(file));
    expect(summary(report)).toEqual(expected);
    expect(verdictOf(report)).toBe('danger');
  });

  it('reads Arabic under a box in the right order', async () => {
    const report = await checkRedaction(load('leak-arabic-boxes'));
    expect(report.leaks).toHaveLength(2);
    expect(report.leaks[0]?.text).toContain('يسر عمادة القبول والتسجيل أن تعلن جدول الاختبارات النهائية');
    expect(report.leaks[1]?.personal).toEqual(['email']);
  });

  it('tells the text layer of a scan apart from the name painted over in it', async () => {
    const report = await checkRedaction(load('leak-scan-text-layer'));
    expect(only(report, 'covered-text').map((l) => l.text)).toEqual([NAME]);
    expect(only(report, 'invisible-text')[0]?.level).toBe('review');
    expect(only(report, 'invisible-text')[0]?.text).not.toContain(NAME);
  });

  it('finds what was cropped away, and what belongs to the whole file', async () => {
    const cropped = await checkRedaction(load('leak-cropped'));
    expect(only(cropped, 'outside-page')[0]?.text).toContain(IBAN);
    const extras = await checkRedaction(load('leak-file-extras'));
    expect(extras.leaks.map((l) => l.kind)).toEqual(['comments', 'attachments', 'file-details']);
    expect(verdictOf(extras)).toBe('review');
  });

  it('works on a page that is shown sideways', async () => {
    const doc = await PDFDocument.load(load('leak-black-box'));
    doc.getPage(1).setRotation(degrees(90));
    const report = await checkRedaction(toBuffer(await doc.save()));
    expect(only(report, 'covered-text').map((l) => l.text)).toEqual([NAME, IBAN]);
    // The name is near the top left of the upright page, so near the top right of the turned one.
    const box = report.leaks[0]?.box;
    expect((box?.xRatio ?? 0) + (box?.widthRatio ?? 0)).toBeGreaterThan(0.55);
    expect(box?.yRatio ?? 1).toBeLessThan(0.3);
  });

  it('says where the same text is in plain sight', async () => {
    const report = await checkRedaction(load('leak-black-box'));
    expect(report.leaks.map((l) => l.alsoVisibleOnPages)).toEqual([[1], [1]]);
    expect(report.visiblePersonal).toEqual([{ kind: 'iban', count: 1, pages: [1] }, { kind: 'phone', count: 2, pages: [1, 2] }]);
  });
});

describe('files with nothing to report', () => {
  it.each(['clean-real-redaction', 'clean-highlighter', 'clean-designed-page', 'clean-slide-with-photo'])('%s', async (file) => {
    const report = await checkRedaction(load(file));
    expect(summary(report)).toEqual([]);
    expect(verdictOf(report)).toBe('clean');
  });

  it('a searchable scan is only something to look at', async () => {
    const report = await checkRedaction(load('clean-searchable-scan'));
    expect(report.leaks.map((l) => [l.kind, l.level])).toEqual([['invisible-text', 'review']]);
  });

  it.each(fs.readdirSync(path.resolve(DIR, '../arabic')).filter((f) => f.endsWith('.pdf')))('no false alarm in %s', async (file) => {
    const report = await checkRedaction(toBuffer(fs.readFileSync(path.resolve(DIR, '../arabic', file))));
    expect(report.leaks.filter((l) => l.pageIndex !== null)).toEqual([]);
    expect(report.unreadablePages).toEqual([]);
  });
});

describe('removing for good', () => {
  const files = fs.readdirSync(DIR).filter((f) => f.startsWith('leak-') && f.endsWith('.pdf')).map((f) => f.replace('.pdf', ''));
  it.each(files)('%s has nothing left', async (file) => {
    const source = load(file);
    const before = await checkRedaction(source.slice(0));
    const { artifacts, check } = await remove(source, before.leaks);
    expect(check.report.leaks).toEqual([]);
    const text = await rawText(artifacts[0]?.buffer ?? new ArrayBuffer(0));
    for (const leak of before.leaks) {
      if (leak.alsoVisibleOnPages.length > 0) continue;
      for (const line of leak.text.split('\n')) if (line.length > 6 && !/[\u0600-\u06FF]/.test(line)) expect(text).not.toContain(line);
    }
  });

  it('deletes only the hidden letters and leaves the rest of the page as real text', async () => {
    const source = load('leak-black-box');
    const { leaks } = await checkRedaction(source.slice(0));
    const { check, artifacts } = await remove(source, leaks);
    expect(check.picturePages).toEqual([]);
    expect(check.textPages).toEqual([2]);
    expect(check.stillVisibleOnPages).toEqual([1]);
    const text = await rawText(artifacts[0]?.buffer ?? new ArrayBuffer(0));
    expect(text).toContain('Contract page 1');
    expect(text).toContain('Contract page 2');
    expect(text.split(NAME)).toHaveLength(2); // once, on page 1, where it was never covered
  });

  it('turns a page into a picture only where deleting letters is not enough', async () => {
    const pages = async (file: string): Promise<readonly number[]> => {
      const source = load(file);
      return (await remove(source, (await checkRedaction(source.slice(0))).leaks)).check.picturePages;
    };
    expect(await pages('leak-box-on-scan')).toEqual([1]); // the picture under the box is whole
    expect(await pages('leak-box-with-label')).toEqual([1]); // the label on the box has to stay readable
    expect(await pages('leak-scan-text-layer')).toEqual([]); // the name is already black in the picture
    expect(await pages('leak-white-box')).toEqual([]);
    const mark = await checkRedaction(load('leak-mark-not-applied'));
    expect(planRemoval(mark.leaks).boxes).toHaveLength(1);
  });

  it('keeps what was left unticked, and says so', async () => {
    const source = load('leak-file-extras');
    const { leaks } = await checkRedaction(source.slice(0));
    const { check } = await remove(source, leaks.filter((l) => l.kind !== 'comments'));
    expect(check.report.leaks.map((l) => l.kind)).toEqual(['comments']);
  });

  it('refuses to run with nothing chosen', async () => {
    await expect(remove(load('leak-black-box'), [])).rejects.toMatchObject({ code: 'EMPTY_PAGE_SELECTION' });
  });
});

describe('layers that are switched off', () => {
  it('stay off when pages are taken out of the file', async () => {
    const artifacts = await executeStructuralOperation(
      { tool: 'split', documentId: id, mode: { kind: 'ranges', expression: '1' }, outputAsZip: false, outputBaseName: 'part' },
      { [id]: load('leak-hidden-layer') },
      noop,
    );
    const pdf = artifacts.find((a) => a.mimeType === 'application/pdf');
    const report = await checkRedaction(pdf?.buffer ?? new ArrayBuffer(0));
    // Still inside and still hidden: without the fix the price would simply be shown on the page.
    expect(summary(report)).toEqual(['hidden-layer:Agreed price 48500 rials']);
  });
});

describe('Share-safe copy', () => {
  const share = (file: string, more: object = {}) =>
    executeShareSafe({ tool: 'share-safe-preset', documentId: id, watermarkText: '', ownerPassword: 'owner', outputFileName: 'o.pdf', ...more }, { [id]: load(file) }, noop);
  const leftIn = async (artifacts: readonly { readonly buffer: ArrayBuffer }[]): Promise<readonly string[]> => summary(await checkRedaction(artifacts[0]?.buffer.slice(0) ?? new ArrayBuffer(0)));

  it.each(['leak-black-box', 'leak-hidden-layer', 'leak-cropped', 'leak-mark-not-applied', 'leak-pen-strokes', 'leak-box-on-scan', 'leak-older-version', 'leak-file-extras'])('%s: nothing hidden is sent along', async (file) => {
    const { artifacts, check } = await share(file);
    expect(await leftIn(artifacts)).toEqual([]);
    expect(check?.report.leaks).toEqual([]);
  });

  it('says so when there was nothing to remove, and mentions the text layer of a scan', async () => {
    expect((await share('clean-real-redaction')).check?.removedCount).toBe(0);
    const scan = await share('clean-searchable-scan');
    expect(scan.check?.report.leaks.map((l) => l.kind)).toEqual(['invisible-text']);
  });

  it('can be told not to look', async () => {
    const { artifacts, check } = await share('leak-black-box', { removeHidden: false });
    expect(check).toBeUndefined();
    expect((await leftIn(artifacts)).length).toBe(2);
  });
});

describe('PDF Station’s own hiding tools pass the check', () => {
  const run = async (artifacts: readonly { readonly buffer: ArrayBuffer }[]): Promise<RedactionCheckReport> => checkRedaction(artifacts[0]?.buffer.slice(0) ?? new ArrayBuffer(0));

  it('drawing boxes', async () => {
    const boxes = [{ pageIndex: 0, xRatio: 0.18, yRatio: 0.32, widthRatio: 0.4, heightRatio: 0.06 }];
    const report = await run(await executeTrueRedaction({ tool: 'true-redaction', documentId: id, boxes, dpi: 150, outputFileName: 'o.pdf' }, { [id]: load('leak-white-box') }, noop));
    expect(summary(report)).toEqual([]);
  });

  it('blind marking', async () => {
    const zip = await executeAnonymousMarking(
      { tool: 'anonymous-marking', documentIds: [id], fileNamesById: { [id]: 'salim.pdf' }, codePrefix: 'X', maskTopRatio: 0.3, maskHeightRatio: 0.12, outputZipName: 'o.zip' },
      { [id]: load('clean-searchable-scan') }, noop,
    );
    const files = unzipSync(new Uint8Array(zip.find((a) => a.fileName.endsWith('.zip'))?.buffer ?? new ArrayBuffer(0)));
    const paper = Object.entries(files).find(([name]) => name.endsWith('.pdf'))?.[1];
    const buffer = toBuffer(paper ?? new Uint8Array());
    expect(summary(await checkRedaction(buffer.slice(0)))).not.toContainEqual(expect.stringContaining(NAME));
    expect(await rawText(buffer)).not.toContain(NAME);
  });
});

describe('personal numbers', () => {
  it.each([
    ['write to salim@example.com', 'email'],
    ['OM810330000000123456789', 'iban'],
    ['AE07 0331 2345 6789 0123 456', 'iban'],
    ['٠٠٩٦٨ ٩١٢٣ ٤٥٦٧', 'phone'],
    ['+971 50 123 4567', 'phone'],
    ['0501234567', 'phone'],
    ['784-1990-1234567-1', 'national-id'],
    ['٢٩٠٠١٠١٠١٢٣٤', 'national-id'],
    ['4111 1111 1111 1111', 'card'],
    ['العدد ١٢٣٤٥٦٧', 'number'],
  ] as const)('%s', (text, kind) => {
    expect(personalDataKinds(text)).toEqual([kind]);
  });

  it('leaves ordinary text alone', () => {
    expect(findPersonalData('Room 214, 21 December 2026, 25.500 OMR, page 3 of 12')).toEqual([]);
  });
});

describe('the report', () => {
  it.each([true, false])('never contains the hidden text (Arabic: %s)', async (isAr) => {
    const text = buildRedactionReportText('contract.pdf', await checkRedaction(load('leak-black-box')), isAr);
    expect(text).toContain('23');
    expect(text).not.toContain('Salim');
    expect(text).not.toContain('OM81');
  });

  it('is suggested for a file whose name says it was redacted', () => {
    const file = (fileName: string) => ({ fileName, fileSizeBytes: 10, isEncrypted: false, hasDigitalSignature: false, hasFormFields: false, estimatedHasTextLayer: true }) as unknown as Parameters<typeof suggestToolsForFiles>[0][number];
    expect(suggestToolsForFiles([file('contract_redacted.pdf')]).map((s) => s.tool)).toContain('check-redaction');
    expect(suggestToolsForFiles([file('contract.pdf')]).map((s) => s.tool)).not.toContain('check-redaction');
  });
});
