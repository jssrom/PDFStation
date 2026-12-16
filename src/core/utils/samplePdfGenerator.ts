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
