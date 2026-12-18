import { unzipSync } from 'fflate';
import { PDFDocument, PageSizes } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { executeThesisWizard } from '@core/engines/student/studentAndBatchEngine';
import {
  buildFillInTheBlankQuestion,
  countWordsInString,
  executeBibTexReferences,
  formatCitation,
  parseBibTexAndRis,
} from '@core/engines/student/studentExpansionEngine';
import { executeTapToGrade } from '@core/engines/teacher/teacherEngine';
import {
  executeAnonymousMarking,
  executeExamRoomLabels,
  executePracticePaper,
  mergeGradeIntoRosterCsv,
  restoreNamesToAnonymousMarksCsv,
} from '@core/engines/teacher/teacherExpansionEngine';
import { asDocumentId } from '@core/types';

async function makeBasicPdf(pages = 2): Promise<ArrayBuffer> {
  const doc = await PDFDocument.create();
  for (let i = 0; i < pages; i += 1) {
    const p = doc.addPage(PageSizes.A4);
    p.drawText(`Sample page ${String(i + 1)}`, { x: 48, y: 740, size: 12 });
  }
  const bytes = await doc.save();
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

describe('Stage 6 Student & Teacher Expansion Suite (12 Features)', () => {
  it('Student 1: parses BibTeX & RIS and formats APA / IEEE citations offline', async () => {
    const bib = `@article{kindi2026,
      author = {Al-Kindi, M. and Al-Harthi, F.},
      title = {Local WebAssembly PDF Processing},
      journal = {Open Systems Journal},
      year = {2026},
      volume = {8},
      pages = {12--24}
    }`;
    const bibParsed = parseBibTexAndRis(bib);
    expect(bibParsed).toHaveLength(1);
    const first = bibParsed[0];
    expect(first).toBeDefined();
    if (first === undefined) return;
    const apa = formatCitation(first, 'apa', 'en', 1);
    const ieee = formatCitation(first, 'ieee', 'en', 1);
    expect(apa).toContain('Al-Kindi, M., & Al-Harthi, F. (2026).');
    expect(ieee).toContain('[1] M. Al-Kindi and F. Al-Harthi,');

    const ris = 'TY  - JOUR\nAU  - Smith, J.\nTI  - Offline PDF Tools\nPY  - 2025\nJO  - Web Review\nER  -';
    expect(parseBibTexAndRis(ris)).toHaveLength(1);

    const out = await executeBibTexReferences(
      { tool: 'bibtex-references', bibOrRisText: bib, style: 'apa', language: 'en', outputFileName: 'refs.pdf' },
      {},
      () => {},
    );
    expect(out.artifacts[0]?.byteLength).toBeGreaterThan(300);
  });

  it('Student 2, 3, 4: word counting, Bilingual Abstract in Thesis Wizard, and Fill-in-the-Blank quiz masking', async () => {
    expect(countWordsInString('Hello world — مرحباً بالعالم 2026')).toBe(5);
    const q = buildFillInTheBlankQuestion('Thermodynamics studies energy conservation laws');
    expect(q.prompt).toContain('____________');
    expect(q.answer).toBe('Thermodynamics');

    const id = asDocumentId('thesis-bi');
    const buf = await makeBasicPdf(2);
    const out = await executeThesisWizard(
      {
        tool: 'thesis-wizard',
        documentId: id,
        direction: 'ltr',
        template: 'classic',
        accentColorHex: '#0369a1',
        university: 'SQU',
        department: 'Engineering',
        title: 'Bilingual Study',
        studentName: 'Jalal',
        studentId: '101',
        supervisor: 'Dr.',
        dateText: '2026-12-17',
        includeDeclarationPage: false,
        declarationText: '',
        includeBilingualAbstract: true,
        abstractArabic: 'ملخص عربي تجريبي',
        abstractEnglish: 'Sample English abstract text.',
        includeTocPage: false,
        chapters: [],
        frontMatterStyle: 'roman',
        mainDigitStyle: 'western',
        outputFileName: 'thesis-bi.pdf',
      },
      { [id]: buf },
      () => {},
    );
    const loaded = await PDFDocument.load(new Uint8Array(out[0]?.buffer ?? new ArrayBuffer(0)));
    // Cover + Bilingual Abstract + 2 body pages = 4 pages
    expect(loaded.getPageCount()).toBe(4);
  });

  it('Teacher 1 & 2: Tap-to-Grade stamps Rubric Table and merges student score back into roster CSV', async () => {
    const merged = mergeGradeIntoRosterCsv('Name,ID\nAhmed,104201\nFatima,104202', '104202', '18/20', 'Midterm');
    expect(merged).toContain('Name,ID,Midterm');
    expect(merged).toContain('Fatima,104202,18/20');

    const id = asDocumentId('rubric-sub');
    const buf = await makeBasicPdf(1);
    const out = await executeTapToGrade(
      {
        tool: 'tap-to-grade',
        documentId: id,
        marks: [],
        rubricRows: [
          { id: 'r1', criterion: 'Analysis', selectedLevel: 'Excellent', pointsEarned: 10, pointsMax: 10 },
          { id: 'r2', criterion: 'Formatting', selectedLevel: 'Good', pointsEarned: 4, pointsMax: 5 },
        ],
        addSummaryPage: true,
        studentLabel: 'Fatima',
        studentIdForRoster: '104202',
        rosterCsvText: 'Name,ID\nAhmed,104201\nFatima,104202',
        rosterColumnName: 'Project',
        outputFileName: 'graded.pdf',
      },
      { [id]: buf },
      () => {},
    );
    expect(out).toHaveLength(2); // graded PDF + updated roster CSV
    expect(out[1]?.mimeType).toBe('text/csv');
    const csvDecoded = new TextDecoder().decode(new Uint8Array(out[1]?.buffer ?? new ArrayBuffer(0)));
    expect(csvDecoded).toContain('Fatima,104202,14/15');
  });

  it('Teacher 4, 5, 6: Anonymous Marking + Restore CSV, A3/A4 Practice Papers, and Exam Room Desk Labels + Seating Plan', async () => {
    const d1 = asDocumentId('sub1');
    const d2 = asDocumentId('sub2');
    const b1 = await makeBasicPdf(1);
    const b2 = await makeBasicPdf(1);

    const anonOut = await executeAnonymousMarking(
      {
        tool: 'anonymous-marking',
        documentIds: [d1, d2],
        fileNamesById: { [d1]: 'ahmed.pdf', [d2]: 'fatima.pdf' },
        codePrefix: 'BLIND',
        maskTopRatio: 0.02,
        maskHeightRatio: 0.08,
        outputZipName: 'anon.zip',
      },
      { [d1]: b1, [d2]: b2 },
      () => {},
    );
    expect(anonOut).toHaveLength(2);
    const entries = unzipSync(new Uint8Array(anonOut[0]?.buffer ?? new ArrayBuffer(0)));
    expect(Object.keys(entries)).toContain('BLIND-001.pdf');
    expect(Object.keys(entries)).not.toContain('anonymous_key_KEEP_PRIVATE.csv');
    expect(anonOut[1]?.fileName).toBe('anonymous_key_KEEP_PRIVATE.csv');

    const keyCsv = new TextDecoder().decode(new Uint8Array(anonOut[1]?.buffer ?? new ArrayBuffer(0)));
    const restored = restoreNamesToAnonymousMarksCsv(keyCsv, 'Code,Score\nBLIND-001,19/20\nBLIND-002,17/20');
    expect(restored).toContain('ahmed.pdf,19/20');
    expect(restored).toContain('fatima.pdf,17/20');

    const paperOut = await executePracticePaper(
      { tool: 'practice-paper', kind: 'millimeter-graph', paperSize: 'A3', pageCount: 2, title: 'Lab Graph', outputFileName: 'graph-a3.pdf' },
      () => {},
    );
    const paperDoc = await PDFDocument.load(new Uint8Array(paperOut[0]?.buffer ?? new ArrayBuffer(0)));
    expect(paperDoc.getPageCount()).toBe(2);
    expect(Math.round(paperDoc.getPage(0).getWidth())).toBe(Math.round(PageSizes.A3[0]));

    const labelsOut = await executeExamRoomLabels(
      {
        tool: 'exam-room-labels',
        rosterCsvText: 'Name,ID\nS1,101\nS2,102\nS3,103\nS4,104\nS5,105\nS6,106\nS7,107\nS8,108\nS9,109',
        roomName: 'Hall C',
        examTitle: 'Midterm',
        direction: 'ltr',
        includeSeatingPlan: true,
        seatsPerRow: 3,
        outputFileName: 'labels.pdf',
      },
      () => {},
    );
    const labelsDoc = await PDFDocument.load(new Uint8Array(labelsOut[0]?.buffer ?? new ArrayBuffer(0)));
    // 1 seating plan page + 2 pages of 8-up desk cards for 9 students = 3 pages
    expect(labelsDoc.getPageCount()).toBe(3);
  });
});
