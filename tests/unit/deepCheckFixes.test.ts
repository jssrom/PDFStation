import fs from 'node:fs';
import path from 'node:path';
import { PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName, PDFRawStream, PDFStream, PDFString, StandardFonts, decodePDFRawStream } from 'pdf-lib';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { executePdfToWord } from '@core/engines/campus/pdfToWordEngine';
import { executeShareSafePreset } from '@core/engines/campus/reviewPrivacyEngine';
import { executeWasmOperation } from '@core/engines/wasm/wasmEngine';
import { executeSecurityOperation } from '@core/engines/wasm/securityEngine';
import { normalizeToToolboxError } from '@core/errors';
import { inspectPdfBuffer } from '@core/inspection/pdfInspector';
import { NEVER_FROM_LINK, SETTING_CHOICES, SETTING_RANGES, hasPersonalSettings, resetPersonalSettings } from '@core/state/linkRules';
import { INITIAL_CAMPUS, INITIAL_DESIGNER, INITIAL_EVERYDAY, INITIAL_OPTIONS, INITIAL_STAGE5, INITIAL_STAGE6 } from '@core/state/workspaceDefaults';
import type { DocumentId, ToolOperation } from '@core/types';
import { getErrorFixActions } from '@core/utils/errorFixActions';
import { localizeToolboxError } from '@core/utils/errorLocalizer';
import { EMPTY_PERSONAL_PROFILE, fillFromProfile, loadPersonalProfile, savePersonalProfile } from '@core/utils/personalProfileStore';
import { decodeSettingsFromLink, encodeSettingsForLink } from '@core/utils/settingsLink';
import { keepOwnSettings } from '@core/utils/toolSettingsStore';

/** Audit of December 2026: one test for each problem found (removed pages are in noHiddenLeftovers.test.ts). */
const id = 'doc' as DocumentId;
const N = (s: string): PDFName => PDFName.of(s);
const noop = (): void => { /* progress is not tested here */ };
const toBuffer = (bytes: Uint8Array): ArrayBuffer => { const c = new Uint8Array(bytes.byteLength); c.set(bytes); return c.buffer; };
const root = path.resolve(__dirname, '../..');
const read = (file: string): string => fs.readFileSync(path.join(root, file), 'utf8');
const fixture = (file: string): ArrayBuffer => toBuffer(fs.readFileSync(path.join(root, 'tests/fixtures', file)));

describe('damaged and cut-off files', () => {
  const cut = (): ArrayBuffer => fixture('arabic/chrome-exam-notice.pdf').slice(0, 9000);
  const profile = { preset: 'web', targetDpi: 96, jpegQuality: 0.6, stripMetadata: true, keepOriginalIfLarger: true } as const;
  const operations: readonly ToolOperation[] = [
    { tool: 'compress', documentId: id, profile: profile as unknown as Extract<ToolOperation, { tool: 'compress' }>['profile'], outputFileName: 'o.pdf' },
    { tool: 'flatten', documentId: id, flattenForms: true, flattenAnnotations: true, removeScripts: true, outputFileName: 'o.pdf' },
  ];

  it.each(operations)('$tool reports a cut-off file instead of giving a blank one', async (operation) => {
    const error = await executeWasmOperation(operation, { [id]: cut() }, noop).then(() => null, (e: unknown) => normalizeToToolboxError(e));
    expect(error?.code).toBe('CORRUPTED_PDF_STRUCTURE');
  });

  it('refuses to lock a cut-off file', async () => {
    const operation = { tool: 'encrypt', documentId: id, userPassword: 'x', ownerPassword: 'y', permissions: INITIAL_OPTIONS.permissions, outputFileName: 'o.pdf' } as unknown as ToolOperation;
    const error = await executeSecurityOperation(operation as never, { [id]: cut() }).then(() => null, (e: unknown) => normalizeToToolboxError(e));
    expect(error?.code).toBe('CORRUPTED_PDF_STRUCTURE');
  });

  it('marks it as damaged when it is added', async () => {
    const report = await inspectPdfBuffer(id, 'cut.pdf', cut());
    expect(report.pageCount).toBe(0);
    expect(report.isCorrupted).toBe(true);
    expect(report.estimatedHasTextLayer).toBe(false);
  });

  it('explains it in both languages and offers a repair', () => {
    const error = normalizeToToolboxError(new Error('Failed to parse PDF document (line:0 col:0 offset=0): No PDF header found'));
    expect(error.code).toBe('CORRUPTED_PDF_STRUCTURE');
    expect(localizeToolboxError(error, 'ar')).toContain('لم يكتمل تنزيله');
    expect(localizeToolboxError(error, 'en')).toContain('not fully downloaded');
    expect(getErrorFixActions('compress', 'x', error.code).map((a) => a.targetTool)).toEqual(['repair-pdf']);
  });
});

describe('no internet', () => {
  it.each(['Failed to fetch', 'Load failed', 'NetworkError when attempting to fetch resource.'])('"%s" blames the connection, not the file', (message) => {
    const error = normalizeToToolboxError(new TypeError(message));
    expect(error.code).toBe('NETWORK_UNAVAILABLE');
    expect(localizeToolboxError(error, 'ar')).toContain('لا يوجد اتصال بالإنترنت');
    expect(getErrorFixActions('offline-ocr', message, error.code)).toEqual([]);
  });

  it('lets the service worker reach every OCR address the page may reach', () => {
    const paths = [...read('vite.config.ts').matchAll(/'(https:\/\/cdn\.jsdelivr\.net\/gh\/[^']+)'/g)].map((m) => m[1] ?? '');
    expect(paths.length).toBe(2);
    const connect = /connect-src[^"]*/.exec(read('public/sw-worker-csp.js'))?.[0].split(/\s+/) ?? [];
    for (const p of paths) expect(connect).toContain(p);
  });
});

/** Everything readable in the file: strings, names and decoded streams. */
function allTextOf(doc: PDFDocument): string {
  return doc.context.enumerateIndirectObjects().map(([, obj]) => {
    if (obj instanceof PDFRawStream) {
      try { return `${obj.dict.toString()} ${new TextDecoder('latin1').decode(decodePDFRawStream(obj).decode())}`; } catch { return obj.dict.toString(); }
    }
    return obj instanceof PDFStream ? obj.dict.toString() : obj.toString().replace(/<([0-9A-Fa-f]{4,})>/g, (_, hex: string) => PDFHexString.of(hex).decodeText());
  }).join('\n');
}

async function buildActivePdf(): Promise<ArrayBuffer> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  doc.addPage([400, 400]).drawText('Visible page text', { x: 40, y: 340, size: 20, font });
  doc.addPage([400, 400]);
  const [page, second] = doc.getPages();
  if (page === undefined || second === undefined) throw new Error('setup');
  const js = (code: string): object => ({ S: 'JavaScript', JS: PDFString.of(code) });
  const annot = (o: object): PDFDict => doc.context.obj({ Type: 'Annot', ...o } as never) as unknown as PDFDict;
  page.node.set(N('Annots'), doc.context.obj([
    annot({ Subtype: 'Text', Rect: [10, 10, 30, 30], Contents: PDFString.of('COMMENTSECRET'), T: PDFString.of('REVIEWERNAME') }),
    annot({ Subtype: 'Link', Rect: [40, 10, 90, 30], A: { S: 'Launch', F: PDFString.of('PROGRAMFILE') } }),
    annot({ Subtype: 'Link', Rect: [100, 10, 140, 30], A: { S: 'URI', URI: PDFString.of('https://example.org/ok'), Next: js('NEXTJS') } }),
    annot({ Subtype: 'Link', Rect: [150, 10, 190, 30], A: { S: 'URI', URI: PDFString.of('javascript:URIJS') } }),
    annot({ Subtype: 'Link', Rect: [200, 10, 240, 30], Dest: [second.ref, 'Fit'] }),
    annot({ Subtype: 'Highlight', Rect: [40, 335, 200, 360], QuadPoints: [40, 360, 200, 360, 40, 335, 200, 335], C: [1, 1, 0], Contents: PDFString.of('HLSECRET'), T: PDFString.of('REVIEWERNAME') }),
    annot({ Subtype: 'Widget', FT: 'Tx', T: PDFString.of('field'), Rect: [40, 260, 240, 280], AA: { K: js('FIELDJS') }, A: js('BUTTONJS') }),
  ]));
  page.node.set(N('AA'), doc.context.obj({ O: js('PAGEJS') } as never));
  doc.catalog.set(N('OpenAction'), doc.context.obj(js('OPENJS') as never));
  doc.catalog.set(N('Names'), doc.context.obj({ JavaScript: { Names: [PDFString.of('a'), js('DOCJS')] } } as never));
  return toBuffer(await doc.save());
}
const SCRIPTS = ['PROGRAMFILE', 'NEXTJS', 'URIJS', 'FIELDJS', 'BUTTONJS', 'PAGEJS', 'OPENJS', 'DOCJS'];
const COMMENTS = ['COMMENTSECRET', 'REVIEWERNAME', 'HLSECRET'];

describe('active content and comments', () => {
  it('flatten with "remove scripts" removes every script and program link, and keeps normal links', async () => {
    const before = allTextOf(await PDFDocument.load(await buildActivePdf()));
    for (const word of [...SCRIPTS, ...COMMENTS]) expect(before).toContain(word);
    const out = await executeWasmOperation({ tool: 'flatten', documentId: id, flattenForms: false, flattenAnnotations: false, removeScripts: true, outputFileName: 'o.pdf' }, { [id]: await buildActivePdf() }, noop);
    const doc = await PDFDocument.load(out.artifacts[0]?.buffer ?? new ArrayBuffer(0));
    const text = allTextOf(doc);
    for (const word of SCRIPTS) expect(text).not.toContain(word);
    expect(text).toContain('https://example.org/ok');
    const links = (doc.getPage(0).node.lookup(N('Annots'), PDFArray).asArray()).map((r) => doc.context.lookup(r, PDFDict)).filter((a) => a.get(N('Subtype')) === N('Link'));
    expect(links).toHaveLength(2);
  });

  it('the share-safe copy also loses comments and reviewers’ names', async () => {
    const [artifact] = await executeShareSafePreset(
      { tool: 'share-safe-preset', documentId: id, watermarkText: '', ownerPassword: 'owner', stripAttachments: true, outputFileName: 'o.pdf' } as unknown as Parameters<typeof executeShareSafePreset>[0],
      { [id]: await buildActivePdf() },
      noop,
    );
    // The copy is locked against editing, so open it the way a reader does before looking inside.
    const mupdf = await import('mupdf');
    const opened = mupdf.PDFDocument.openDocument(artifact?.buffer ?? new ArrayBuffer(0), 'application/pdf').asPDF();
    if (opened === null) throw new Error('not a PDF');
    const text = allTextOf(await PDFDocument.load(opened.saveToBuffer('decrypt,decompress').asUint8Array()));
    for (const word of [...SCRIPTS, ...COMMENTS]) expect(text).not.toContain(word);
    expect(text).toContain('https://example.org/ok');
  });
});

describe('settings links', () => {
  const DEFAULTS = { o: INITIAL_OPTIONS, c: INITIAL_CAMPUS, e: INITIAL_EVERYDAY, s5: INITIAL_STAGE5, s6: INITIAL_STAGE6, d: INITIAL_DESIGNER };
  const encode = (o: object): string => btoa(JSON.stringify(o)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

  it('cannot agree to a download or switch off a protection', () => {
    const link = encode({ c: { ocrAllowDownload: true, shareStripAttachments: false, targetStripMetadata: false }, e: { photoOcrAllowDownload: true }, o: { removeScripts: false }, s6: { feedbackHandoffConfirmed: true } });
    expect(decodeSettingsFromLink(link, DEFAULTS)).toEqual({});
    const own = { ...DEFAULTS, c: { ...INITIAL_CAMPUS, ocrAllowDownload: true } };
    expect(encodeSettingsForLink(own, DEFAULTS)).toBeNull();
  });

  it('never carries a typed university, department or course', () => {
    const own = { ...DEFAULTS, c: { ...INITIAL_CAMPUS, coverUniversity: 'SQU', coverDepartment: 'Physics', coverCourse: 'PHYS1' }, s5: { ...INITIAL_STAGE5, coursePackSemester: 'Fall' } };
    expect(encodeSettingsForLink(own, DEFAULTS)).toBeNull();
    expect(decodeSettingsFromLink(encode({ c: { coverUniversity: 'Fake' } }), DEFAULTS)).toEqual({});
  });

  it('drops numbers and choices the app itself would not offer', () => {
    expect(decodeSettingsFromLink(encode({ c: { nupSlidesPerPage: 100000, cropPaddingPt: 1e9, ocrDpi: 9999, scannerFilter: 'toString' }, o: { marginMm: -4 } }), DEFAULTS)).toEqual({});
    expect(decodeSettingsFromLink(encode({ c: { nupSlidesPerPage: 6, scannerFilter: 'bw-crisp' } }), DEFAULTS)).toEqual({ c: { nupSlidesPerPage: 6, scannerFilter: 'bw-crisp' } });
  });

  it('every default fits its own rule, and the consent switches exist', () => {
    const all: Readonly<Record<string, unknown>> = Object.assign({}, ...Object.values(DEFAULTS)) as Record<string, unknown>;
    for (const [key, choices] of Object.entries(SETTING_CHOICES)) expect(choices as readonly unknown[], key).toContain(all[key]);
    for (const [key, range] of Object.entries(SETTING_RANGES)) {
      expect(all[key], key).toBeGreaterThanOrEqual(range[0]);
      expect(all[key], key).toBeLessThanOrEqual(range[1]);
    }
    for (const key of NEVER_FROM_LINK) expect(typeof all[key], key).toBe('boolean');
  });

  it('does not overwrite the settings saved on this device', () => {
    const own = { ocrDpi: 150, compressionPreset: 'print' } as const;
    expect(keepOwnSettings({ ocrDpi: 200, compressionPreset: 'print' }, own, { ocrDpi: 200 })).toEqual(own);
    // Changed by hand after opening the link: that is the user's own choice again.
    expect(keepOwnSettings({ ocrDpi: 200, targetSizeMb: 5 }, own, { targetSizeMb: 3 })).toEqual({ ...own, ocrDpi: 200, targetSizeMb: 5 });
  });
});

describe('Clear all', () => {
  const groups: readonly (readonly [string, object])[] = [['options', INITIAL_OPTIONS], ['campus', INITIAL_CAMPUS], ['everyday', INITIAL_EVERYDAY], ['stage5', INITIAL_STAGE5], ['stage6', INITIAL_STAGE6], ['designer', INITIAL_DESIGNER]];

  it.each(groups)('empties every text field, list and drawing in %s, whatever is added later', (_name, initial) => {
    const typed: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(initial)) {
      if (typeof value === 'string' && !(key in SETTING_CHOICES)) typed[key] = 'Typed by Aisha';
      else if (Array.isArray(value)) typed[key] = [{ id: 'x', text: 'Typed by Aisha' }];
      else typed[key] = value;
    }
    expect(hasPersonalSettings(typed, initial)).toBe(true);
    const cleared = resetPersonalSettings(typed, initial);
    expect(cleared).toEqual(initial);
    expect(hasPersonalSettings(cleared, initial)).toBe(false);
  });

  it('keeps switches and choices', () => {
    const cleared = resetPersonalSettings({ ...INITIAL_CAMPUS, nupSlidesPerPage: 6, nupIncludeNotes: false, coverUniversity: 'SQU' }, INITIAL_CAMPUS);
    expect(cleared).toEqual({ ...INITIAL_CAMPUS, nupSlidesPerPage: 6, nupIncludeNotes: false });
  });
});

describe('saved profile', () => {
  afterEach(() => { vi.unstubAllGlobals(); });

  it('fills fields that still show the built-in example, and follows corrections', () => {
    expect(fillFromProfile('University Name', 'University Name', '', 'SQU')).toBe('SQU');
    expect(fillFromProfile('A', '', 'A', 'Aisha')).toBe('Aisha');
    expect(fillFromProfile('Typed by hand', 'University Name', '', 'SQU')).toBe('Typed by hand');
    expect(fillFromProfile('SQU', 'University Name', 'SQU', '')).toBe('University Name');
  });

  it('keeps its end date when the app is only opened again', () => {
    const store = new Map<string, string>();
    vi.stubGlobal('window', { localStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v); }, removeItem: (k: string) => { store.delete(k); } } });
    const day = 86_400_000;
    savePersonalProfile({ ...EMPTY_PERSONAL_PROFILE, enabled: true, fullName: 'Aisha', retentionDays: 7 }, 0);
    savePersonalProfile(loadPersonalProfile(6 * day), 6 * day);
    expect(loadPersonalProfile(6 * day).expiresAtMs).toBe(7 * day);
    savePersonalProfile({ ...loadPersonalProfile(6 * day), fullName: 'Aisha S' }, 6 * day);
    expect(loadPersonalProfile(6 * day).expiresAtMs).toBe(13 * day);
  });
});

describe('PDF to Word', () => {
  it('starts Arabic paragraphs at the right and reads two columns one after the other', async () => {
    const { artifacts, extractedText } = await executePdfToWord({ tool: 'pdf-to-word', documentId: id, outputFileName: 'o.docx' }, { [id]: fixture('arabic/chrome-two-columns.pdf') }, noop);
    const { unzipSync, strFromU8 } = await import('fflate');
    const xml = strFromU8(unzipSync(new Uint8Array(artifacts[0]?.buffer ?? new ArrayBuffer(0)))['word/document.xml'] ?? new Uint8Array());
    expect(xml).toContain('<w:bidi/>');
    // In a right-to-left paragraph "right" means the far end, which is the left side of the page.
    expect(xml).not.toContain('<w:bidi/><w:jc w:val="right"/>');
    const order = ['دراسة عن رياح الساحل في عُمان', 'أولا تتغير الرياح', 'أشهر الصيف.', 'ثانيا يغير الموسم', 'المحطة\tالسرعة\tالشهر'].map((s) => extractedText.indexOf(s));
    expect(order.every((at) => at >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    // Words in the middle of the page used to appear twice, and a line's last letter came loose.
    expect(extractedText).toContain('سنتين في أربع محطات');
    expect(extractedText).toContain('المتوسطات النهائية للدراسة.');
  });
});

describe('Latin words written with the built-in Arabic font', () => {
  it('leave no gap after "fi", "fl" and "ff"', async () => {
    const fontkit = (await import('@pdf-lib/fontkit')).default;
    const { drawBiDiText, measureBiDiTextWidth } = await import('@core/utils/bidiPdfDraw');
    const doc = await PDFDocument.create();
    doc.registerFontkit(fontkit);
    const font = await doc.embedFont(fs.readFileSync(path.join(root, 'public/fonts/DejaVuSans-ArabicLatin.ttf')), { subset: false, features: { liga: true } });
    const page = doc.addPage([600, 200]);
    drawBiDiText(page, 'certificate offline', { x: 20, y: 100, size: 40, font });
    const lib = await import('pdfjs-dist/legacy/build/pdf.mjs');
    const pdf = await lib.getDocument({ data: await doc.save(), useWorkerFetch: false, isEvalSupported: false }).promise;
    const items = (await (await pdf.getPage(1)).getTextContent()).items as readonly { readonly str: string; readonly width: number; readonly transform: readonly number[] }[];
    expect(items.map((i) => i.str).join('')).toBe('certificate offline');
    const end = Math.max(...items.map((i) => (i.transform[4] ?? 0) + i.width));
    // Each letter as wide as the font says: before the fix the joined glyphs were 1000 units wide.
    const letters = Array.from('certificate offline').reduce((n, ch) => n + font.widthOfTextAtSize(ch, 40), 0);
    expect(end - 20).toBeCloseTo(letters, 0);
    expect(measureBiDiTextWidth('certificate offline', font, 40)).toBeCloseTo(letters, 0);
    await pdf.destroy();
  });
});

describe('page and browser wiring', () => {
  const app = read('src/App.tsx');

  it('loads dropped files in one place only', () => {
    const handler = app.slice(app.indexOf('const handleDrop = '), app.indexOf('const handleDrop = ') + 250);
    expect(handler).not.toContain('ingestFiles');
    expect(app).toContain("window.addEventListener('drop', onDropWindow)");
  });

  it('keeps the auto-clear countdown running while the page redraws', () => {
    expect(app).toContain('clearWorkspaceRef.current()');
    expect(app).toContain('}, [autoClearMinutes]);');
  });
});
