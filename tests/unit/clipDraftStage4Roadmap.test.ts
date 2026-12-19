import { PDFDocument } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { generateVivaBriefPair } from '@core/engines/roadmap/roadmapStage4Engine';
import {
  analyzeCohortAssessmentLoad,
  auditCourseReaderPermissions,
  buildLabReportAuditExport,
  drawBlindModerationSample,
  exportModerationSampleAuditCsv,
  parseAssessmentScheduleCsv,
  parseModerationScriptsCsv,
  summarizeRevisedSubmissionTracker,
} from '@core/utils/roadmapStage4Utils';

describe('Clip + Draft Stage 4 Roadmap Suite — University Lecturers (#11–#16)', () => {
  it('#11 Moderate a sample: draws a repeatable blind sample across bands and includes every boundary-adjacent script', () => {
    const csv = [
      'Code,Score',
      'S01,35', 'S02,41', 'S03,49', 'S04,50', 'S05,55', 'S06,59',
      'S07,65', 'S08,71', 'S09,75', 'S10,80', 'S11,92',
    ].join('\n');
    const scripts = parseModerationScriptsCsv(csv);
    const run1 = drawBlindModerationSample(scripts, { seed: 'FALL2026', perBandTarget: 1, boundaryMargin: 2 });
    const run2 = drawBlindModerationSample(scripts, { seed: 'FALL2026', perBandTarget: 1, boundaryMargin: 2 });

    // Repeatable with identical seed
    expect(run1.selected.map((s) => s.code)).toEqual(run2.selected.map((s) => s.code));
    // Every script within ±2 of 50/60/70/80 MUST be included (S03=49, S04=50, S06=59, S08=71, S10=80)
    const boundaryCodes = run1.selected.filter((s) => s.selectionReason === 'boundary-adjacent').map((s) => s.code);
    expect(boundaryCodes).toEqual(['S03', 'S04', 'S06', 'S08', 'S10']);
    const auditCsv = exportModerationSampleAuditCsv(run1);
    expect(auditCsv).toContain('Seed=FALL2026');
  });

  it('#12 Audit a lab report: tags missing units, uncertainty, and calibration evidence and exports page-linked comments by criterion', () => {
    const res = buildLabReportAuditExport('MECH210 Lab 3', [
      { id: '1', pageNumber1: 4, criterion: 'missing-units', observationText: 'Pressure column lacks kPa' },
      { id: '2', pageNumber1: 2, criterion: 'missing-uncertainty', observationText: 'No ± error bars on Fig 1' },
      { id: '3', pageNumber1: 5, criterion: 'missing-calibration', observationText: 'Thermocouple calibration date omitted' },
    ]);
    expect(res.totalTags).toBe(3);
    expect(res.countsByCriterion['missing-units']).toBe(1);
    expect(res.countsByCriterion['missing-uncertainty']).toBe(1);
    expect(res.countsByCriterion['missing-calibration']).toBe(1);
    expect(res.markdownReport).toContain('## Missing / Incorrect Units');
    expect(res.csvReport).toContain('Missing Calibration Evidence,5');
  });

  it('#13 Build a viva brief: generates a Private Examiner PDF and a Clean Candidate PDF excluding private notes', async () => {
    const pair = await generateVivaBriefPair({
      thesisTitle: 'Heat Transfer Optimization',
      candidateLabel: 'Candidate 09',
      items: [
        {
          pageNumber1: 14,
          passageExcerpt: 'Steady-state assumption holds for thin fins.',
          question: 'When does the 1D fin approximation fail?',
          privateExaminerNote: 'SECRET_EXAMINER_HINT_BIOT_01',
        },
      ],
      direction: 'ltr',
    });

    const examDoc = await PDFDocument.load(new Uint8Array(pair.examinerArtifact.buffer));
    const candDoc = await PDFDocument.load(new Uint8Array(pair.candidateArtifact.buffer));
    expect(examDoc.getPageCount()).toBe(1);
    expect(candDoc.getPageCount()).toBe(1);
    expect(pair.examinerArtifact.fileName).toContain('examiner');
    expect(pair.candidateArtifact.fileName).toContain('candidate');

    const candRaw = new TextDecoder('latin1').decode(new Uint8Array(pair.candidateArtifact.buffer));
    expect(candRaw).not.toContain('SECRET_EXAMINER_HINT_BIOT_01');
  });

  it('#14 Track revised submissions: pairs resubmissions with earlier feedback and summarizes addressed vs unresolved', () => {
    const open = summarizeRevisedSubmissionTracker([
      { id: 'r1', pageNumber1: 3, earlierFeedbackNote: 'Add units', changedPassageExcerpt: 'Added kPa', status: 'addressed', assessorComment: 'Good' },
      { id: 'r2', pageNumber1: 7, earlierFeedbackNote: 'Explain bias', changedPassageExcerpt: 'Unchanged', status: 'unresolved', assessorComment: 'Still missing' },
    ]);
    expect(open.addressedCount).toBe(1);
    expect(open.unresolvedCount).toBe(1);
    expect(open.readyToApprove).toBe(false);
    expect(open.csvReport).toContain('unresolved');
  });

  it('#15 Check assessment load: clusters multi-module deadlines by cohort and flags overload windows', () => {
    const csv = [
      'Module,Cohort,Assessment,DueDate,Weight',
      'MECH301,Year3,Lab 1,2026-10-14,15',
      'MECH304,Year3,Midterm,2026-10-16,25',
      'MECH308,Year3,Project,2026-10-18,15',
      'MECH301,Year3,Final Report,2026-11-20,20',
    ].join('\n');
    const load = analyzeCohortAssessmentLoad(parseAssessmentScheduleCsv(csv), 7, 2, 40);
    expect(load.cohorts).toEqual(['Year3']);
    expect(load.flaggedClusters).toHaveLength(1);
    expect(load.flaggedClusters[0]?.totalWeightPercent).toBe(55);
    expect(load.flaggedClusters[0]?.entries).toHaveLength(3);
  });

  it('#16 Trace a course reader: flags missing, expired, and expiring-soon permissions before term assembly', () => {
    const audit = auditCourseReaderPermissions(
      [
        { id: 'e1', title: 'Ch1.pdf', sourceCitation: 'Book A', reusePermission: 'CLA Licence #12', expiryDateIso: '2027-06-30' },
        { id: 'e2', title: 'Ch2.pdf', sourceCitation: 'Book B', reusePermission: 'Publisher Grant', expiryDateIso: '2026-08-01' },
        { id: 'e3', title: 'Ch3.pdf', sourceCitation: 'Book C', reusePermission: '', expiryDateIso: '2027-01-01' },
        { id: 'e4', title: 'Ch4.pdf', sourceCitation: 'Book D', reusePermission: 'CC-BY 4.0', expiryDateIso: '2026-09-20' },
      ],
      '2026-09-01',
    );
    expect(audit.readyToAssemble).toBe(false);
    expect(audit.validCount).toBe(1);
    expect(audit.expiredCount).toBe(1);
    expect(audit.missingCount).toBe(1);
    expect(audit.expiringSoonCount).toBe(1);
  });
});
