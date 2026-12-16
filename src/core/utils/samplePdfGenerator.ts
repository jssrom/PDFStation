import { PDFDocument, PDFName, PDFString, PageSizes, StandardFonts, rgb } from 'pdf-lib';

export async function generateBuiltInSamplePdf(): Promise<File> {
  const doc = await PDFDocument.create();
  doc.setTitle('CS301 Algorithms — Lecture & Lab Sample');
  doc.setAuthor('PDFToolbox-WASM Campus Demo');
  doc.setSubject('Sample document for testing local WebAssembly tools');
  doc.setKeywords(['algorithms', 'campus', 'pdf', 'wasm']);

  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);

  const p1 = doc.addPage(PageSizes.A4);
  p1.drawRectangle({ x: 36, y: 36, width: 523, height: 770, borderColor: rgb(0.1, 0.35, 0.65), borderWidth: 1.5 });
  p1.drawText('PDFToolbox-WASM — Campus & Everyday Demo', { x: 90, y: 660, size: 18, font: bold, color: rgb(0.08, 0.2, 0.4) });
  p1.drawText('Test Merge, Split, N-up, Invert, Booklet, QR, Stamps, Preflight & Redaction offline.', { x: 64, y: 615, size: 11, font, color: rgb(0.25, 0.3, 0.38) });

  const p2 = doc.addPage([720, 405]);
  p2.drawRectangle({ x: 0, y: 0, width: 720, height: 405, color: rgb(0.06, 0.09, 0.16) });
  p2.drawText('Lecture 04: Big-O Complexity & Graph Search', { x: 48, y: 330, size: 22, font: bold, color: rgb(0.95, 0.97, 1) });
  p2.drawText('- Breadth-First Search (BFS): O(V + E) using a FIFO Queue', { x: 56, y: 265, size: 14, font, color: rgb(0.75, 0.88, 1) });
  p2.drawText('- Dijkstra Shortest Path: O((V + E) log V) with Binary Heap', { x: 56, y: 225, size: 14, font, color: rgb(0.75, 0.88, 1) });

  const p3 = doc.addPage(PageSizes.A4);
  p3.drawText('Lab 02 Benchmark Table', { x: 56, y: 770, size: 16, font: bold });
  const rows: readonly (readonly [string, string, string])[] = [
    ['Algorithm', 'Nodes', 'Time_ms'],
    ['BFS', '10000', '12.4'],
    ['DFS', '10000', '9.8'],
    ['Dijkstra', '10000', '28.1'],
  ];
  rows.forEach((row, idx) => {
    const y = 720 - idx * 28;
    p3.drawText(row[0], { x: 60, y, size: 12, font: idx === 0 ? bold : font });
    p3.drawText(row[1], { x: 220, y, size: 12, font: idx === 0 ? bold : font });
    p3.drawText(row[2], { x: 360, y, size: 12, font: idx === 0 ? bold : font });
  });

  const annotRef = doc.context.register(
    doc.context.obj({
      Type: PDFName.of('Annot'),
      Subtype: PDFName.of('Highlight'),
      Rect: [56, 630, 420, 650],
      Contents: PDFString.of('Important exam benchmark table'),
    }),
  );
  p3.node.set(PDFName.of('Annots'), doc.context.obj([annotRef]));

  doc.addPage(PageSizes.A4);

  const bytes = await doc.save({ useObjectStreams: true });
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return new File([copy.buffer], 'campus-sample-4pages.pdf', { type: 'application/pdf' });
}
