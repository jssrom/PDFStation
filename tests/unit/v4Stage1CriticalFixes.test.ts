import { describe, expect, it } from 'vitest';
import { alignDraftPagesWithText, computeTextJaccardSimilarity } from '@core/engines/campus/reviewPrivacyEngine';
import { formatCitation, parseBibTexAndRis } from '@core/engines/student/studentExpansionEngine';
import { mergeGradeIntoRosterCsv } from '@core/engines/teacher/teacherExpansionEngine';
import { PdfToolboxDomainError } from '@core/errors';

describe('v4.0 Stage 1 Critical Fixes Suite (Critical 1–7)', () => {
  it('C3: Marks Back to Roster preserves earlier marks across multiple students and rejects unknown IDs', () => {
    const initial = 'Name,ID\nAhmed,104201\nFatima,104202\nSalim,104203';
    const afterFirst = mergeGradeIntoRosterCsv(initial, '104201', '18', 'Midterm');
    const afterSecond = mergeGradeIntoRosterCsv(afterFirst, '104202', '15.5', 'Midterm');

    expect(afterSecond).toContain('Ahmed,104201,18');
    expect(afterSecond).toContain('Fatima,104202,15.5');
    expect(afterSecond).toContain('Salim,104203,');

    expect(() => mergeGradeIntoRosterCsv(afterSecond, '999999', '10', 'Midterm')).toThrow(PdfToolboxDomainError);
  });

  it('C4: parses single-line BibTeX + mixed RIS without swallowing entries, and formats compliant APA 7th & IEEE', () => {
    const mixed = [
      'TY  - JOUR',
      'AU  - Al-Harthi, Fatima',
      'AU  - Smith, John',
      'TI  - Local PDF Verification',
      'PY  - 2025',
      'JO  - Systems Review',
      'VL  - 14',
      'IS  - 2',
      'SP  - 102',
      'EP  - 118',
      'ER  -',
      '@misc{web1, title={Web page without author}, year={2026}}',
      '@article{many2026, author={A1, F1 and A2, F2 and A3, F3 and A4, F4 and A5, F5 and A6, F6 and A7, F7}, title={Seven Authors Study}, journal={IEEE Trans}, year={2026}, volume={9}, number={3}, pages={1--9}}',
    ].join('\n');

    const parsed = parseBibTexAndRis(mixed);
    expect(parsed).toHaveLength(3);

    const apa1 = formatCitation(parsed[0] as NonNullable<typeof parsed[0]>, 'apa', 'en', 1);
    expect(apa1).toBe('Al-Harthi, F., & Smith, J. (2025). Local PDF Verification. Systems Review, 14(2), 102-118.');

    const apaNoAuthor = formatCitation(parsed[1] as NonNullable<typeof parsed[1]>, 'apa', 'en', 2);
    expect(apaNoAuthor).toBe('Web page without author. (2026).');

    const ieeeMany = formatCitation(parsed[2] as NonNullable<typeof parsed[2]>, 'ieee', 'en', 3);
    expect(ieeeMany).toContain('[3] F1. A1 et al., "Seven Authors Study," IEEE Trans, vol. 9, no. 3, pp. 1-9, 2026.');
  });

  it('C6: Visual Diff aligns shifted pages cleanly when a new page is inserted after page 1', () => {
    const textsA = [
      'Chapter 1 Introduction to WebAssembly PDF engines and privacy architecture',
      'Chapter 2 Arabic bidirectional text shaping and glyph layout in PDF',
      'Chapter 3 Print shop bleed marks and CMYK preflight verification',
      'Chapter 4 Conclusion and future offline milestones',
    ];
    const textsB = [
      textsA[0] ?? '',
      'NEW INSERTED ABSTRACT PAGE summarizing the entire 2026 study',
      textsA[1] ?? '',
      textsA[2] ?? '',
      textsA[3] ?? '',
    ];
    const dummyFpsA = textsA.map(() => new Uint8Array(16));
    const dummyFpsB = textsB.map(() => new Uint8Array(16));

    expect(computeTextJaccardSimilarity(textsA[1] ?? '', textsB[2] ?? '')).toBe(1);
    const plan = alignDraftPagesWithText(textsA, textsB, dummyFpsA, dummyFpsB);
    expect(plan).toEqual([
      { kind: 'pair', idxA: 0, idxB: 0 },
      { kind: 'added', idxB: 1 },
      { kind: 'pair', idxA: 1, idxB: 2 },
      { kind: 'pair', idxA: 2, idxB: 3 },
      { kind: 'pair', idxA: 3, idxB: 4 },
    ]);
  });
});
