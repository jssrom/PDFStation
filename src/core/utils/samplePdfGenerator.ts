import { PDFDocument, PDFName, PDFString, PageSizes, StandardFonts, rgb } from 'pdf-lib';

export async function generateBuiltInSamplePdf(): Promise<File> {
  const doc = await PDFDocument.create();
  doc.setTitle('CS301 Algorithms — Lecture & Lab Sample');
  doc.setAuthor('PDFToolbox-WASM Campus Demo');
  doc.setSubject('Sample document for testing local WebAssembly tools');
  doc.setKeywords(['algorithms', 'campus', 'pdf', 'wasm']);

  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);

  // Page 1: Rich Academic Cover & Feature Checklist
  const p1 = doc.addPage(PageSizes.A4);
  p1.drawRectangle({ x: 0, y: 720, width: 595, height: 122, color: rgb(0.06, 0.14, 0.28) });
  p1.drawText('PDFToolbox-WASM — Interactive Sample PDF', {
    x: 48,
    y: 778,
    size: 20,
    font: bold,
    color: rgb(1, 1, 1),
  });
  p1.drawText('100% Local In-Browser Processing • Zero Uploads • Offline Ready', {
    x: 48,
    y: 748,
    size: 11,
    font,
    color: rgb(0.62, 0.84, 0.98),
  });
  p1.drawRectangle({
    x: 36,
    y: 44,
    width: 523,
    height: 650,
    borderColor: rgb(0.75, 0.8, 0.88),
    borderWidth: 1,
  });

  const bullets: readonly string[] = [
    'Page 1 (This Page): A4 Cover & Overview — test Watermark, Stamp, QR & Redaction.',
    'Page 2: Dark-Mode Widescreen Slide — test Dark-Slide Inverter, N-up & Normalize A4.',
    'Page 3: Lab Benchmark Table + Highlight Annotation — test CSV Export & Extract Highlighted.',
    'Page 4: Intentionally Blank Page — test Auto-Remove Blank Pages.',
  ];
  p1.drawText('What is inside this 4-page test document:', {
    x: 56,
    y: 645,
    size: 14,
    font: bold,
    color: rgb(0.08, 0.2, 0.4),
  });
  bullets.forEach((line, idx) => {
    p1.drawText(`•  ${line}`, {
      x: 56,
      y: 605 - idx * 34,
      size: 11,
      font,
      color: rgb(0.18, 0.22, 0.3),
    });
  });

  // Page 2: Dark-mode lecture slide
  const p2 = doc.addPage([720, 405]);
  p2.drawRectangle({ x: 0, y: 0, width: 720, height: 405, color: rgb(0.06, 0.09, 0.16) });
  p2.drawRectangle({ x: 0, y: 392, width: 720, height: 13, color: rgb(0.22, 0.74, 0.97) });
  p2.drawText('Lecture 04: Big-O Complexity & Graph Search', {
    x: 48,
    y: 330,
    size: 22,
    font: bold,
    color: rgb(0.95, 0.97, 1),
  });
  p2.drawText('- Breadth-First Search (BFS): O(V + E) using a FIFO Queue', {
    x: 56,
    y: 260,
    size: 14,
    font,
    color: rgb(0.75, 0.88, 1),
  });
  p2.drawText('- Depth-First Search (DFS): O(V + E) using Recursion or Stack', {
    x: 56,
    y: 220,
    size: 14,
    font,
    color: rgb(0.75, 0.88, 1),
  });
  p2.drawText('- Dijkstra Shortest Path: O((V + E) log V) with Binary Heap', {
    x: 56,
    y: 180,
    size: 14,
    font,
    color: rgb(0.75, 0.88, 1),
  });

  // Page 3: Lab benchmark table + visual highlight bar + real /Highlight annotation
  const p3 = doc.addPage(PageSizes.A4);
  p3.drawText('Lab 02 Benchmark Results Table', {
    x: 56,
    y: 770,
    size: 17,
    font: bold,
    color: rgb(0.08, 0.18, 0.36),
  });
  p3.drawRectangle({ x: 52, y: 710, width: 420, height: 26, color: rgb(0.92, 0.95, 0.99) });
  const rows: readonly (readonly [string, string, string])[] = [
    ['Algorithm', 'Nodes', 'Time_ms'],
    ['BFS', '10000', '12.4'],
    ['DFS', '10000', '9.8'],
    ['Dijkstra', '10000', '28.1'],
  ];
  rows.forEach((row, idx) => {
    const y = 718 - idx * 28;
    p3.drawText(row[0], { x: 60, y, size: 12, font: idx === 0 ? bold : font });
    p3.drawText(row[1], { x: 220, y, size: 12, font: idx === 0 ? bold : font });
    p3.drawText(row[2], { x: 360, y, size: 12, font: idx === 0 ? bold : font });
  });
  p3.drawRectangle({ x: 52, y: 572, width: 420, height: 22, color: rgb(1, 0.96, 0.65) });
  p3.drawText('Highlighted Note: Compare BFS vs Dijkstra runtime for exam review.', {
    x: 60,
    y: 579,
    size: 11,
    font: bold,
    color: rgb(0.25, 0.2, 0.02),
  });

  const annotRef = doc.context.register(
    doc.context.obj({
      Type: PDFName.of('Annot'),
      Subtype: PDFName.of('Highlight'),
      Rect: [52, 572, 472, 594],
      Contents: PDFString.of('Important exam benchmark table'),
    }),
  );
  p3.node.set(PDFName.of('Annots'), doc.context.obj([annotRef]));

  // Page 4: Intentionally blank page for Auto-Remove Blank Pages testing
  doc.addPage(PageSizes.A4);

  const bytes = await doc.save({ useObjectStreams: true });
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return new File([copy.buffer], 'campus-sample-4pages.pdf', { type: 'application/pdf' });
}


export interface ToolMatchedSampleBundle {
  readonly files: readonly File[];
  readonly expectedOutcomeEn: string;
  readonly expectedOutcomeAr: string;
}

/**
 * Ease of Use 46: Generates a sample matched to the active tool (a filled AcroForm for Flatten,
 * two drafts with an inserted page for Compare/Replace/Collate, a scan-like page for OCR, or the 4-page demo).
 */
export async function generateSampleForTool(tool: string): Promise<ToolMatchedSampleBundle> {
  if (tool === 'flatten') {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.HelveticaBold);
    const p = doc.addPage(PageSizes.A4);
    p.drawText('Editable Application Form (Sample for Flatten)', { x: 48, y: 770, size: 16, font, color: rgb(0.05, 0.2, 0.42) });
    const form = doc.getForm();
    const nameField = form.createTextField('ApplicantName');
    nameField.setText('Fatima Al-Harthi');
    nameField.addToPage(p, { x: 48, y: 700, width: 280, height: 28 });
    const check = form.createCheckBox('ApprovedBox');
    check.check();
    check.addToPage(p, { x: 48, y: 650, width: 20, height: 20 });
    const bytes = await doc.save();
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    return {
      files: [new File([copy.buffer], 'sample-filled-form.pdf', { type: 'application/pdf' })],
      expectedOutcomeEn: 'Loaded an editable form with filled answers — running Flatten locks them permanently.',
      expectedOutcomeAr: 'تم تحميل نموذج قابل للتعديل بإجابات معبّأة — التسطيح سيقفل الحقول بشكل دائم.',
    };
  }

  if (tool === 'visual-diff' || tool === 'replace-page' || tool === 'collate-duplex') {
    const makeDraft = async (title: string, extraPage: boolean): Promise<Uint8Array> => {
      const doc = await PDFDocument.create();
      const bold = await doc.embedFont(StandardFonts.HelveticaBold);
      const p1 = doc.addPage(PageSizes.A4);
      p1.drawText(`${title} — Page 1`, { x: 48, y: 760, size: 18, font: bold });
      p1.drawText('Shared introduction paragraph for comparison.', { x: 48, y: 720, size: 12, font: bold });
      if (extraPage) {
        const pIns = doc.addPage(PageSizes.A4);
        pIns.drawText('NEW INSERTED REVISION SUMMARY PAGE', { x: 48, y: 760, size: 18, font: bold, color: rgb(0.01, 0.41, 0.63) });
      }
      const p2 = doc.addPage(PageSizes.A4);
      p2.drawText(`${title} — Conclusion`, { x: 48, y: 760, size: 16, font: bold });
      return await doc.save();
    };
    const aBytes = await makeDraft('Draft A (Original)', false);
    const bBytes = await makeDraft('Draft B (Revised)', true);
    const aCopy = new Uint8Array(aBytes.byteLength); aCopy.set(aBytes);
    const bCopy = new Uint8Array(bBytes.byteLength); bCopy.set(bBytes);
    return {
      files: [
        new File([aCopy.buffer], 'draft-a-original.pdf', { type: 'application/pdf' }),
        new File([bCopy.buffer], 'draft-b-revised.pdf', { type: 'application/pdf' }),
      ],
      expectedOutcomeEn: 'Loaded Draft A (2 pages) & Draft B (3 pages with an inserted page) to test paired tools.',
      expectedOutcomeAr: 'تم تحميل المسودة أ (صفحتان) والمسودة ب (3 صفحات مع صفحة مضافة) لتجربة الأدوات المقترنة.',
    };
  }

  const defaultFile = await generateBuiltInSamplePdf();
  return {
    files: [defaultFile],
    expectedOutcomeEn: 'Loaded the 4-page sample PDF (cover, dark slide, table + highlight, blank page).',
    expectedOutcomeAr: 'تم تحميل الملف التجريبي (4 صفحات: غلاف، شريحة داكنة، جدول وتظليل، وصفحة فارغة).',
  };
}
