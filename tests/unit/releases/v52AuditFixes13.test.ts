import fs from 'node:fs';
import path from 'node:path';
import { PDFDocument, PDFName, PageSizes, StandardFonts } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import {
  repairReversedArabicYears,
  runArabicRepairPipeline,
  stripInvisibleControlChars,
} from '@core/engines/arabic/arabicRepairPipeline';
import { OCR_CACHE_SHA256_HEADER } from '@core/engines/campus/ocrAssetCache';
import { detectMissingReferencesSection } from '@core/engines/campus/reviewPrivacyEngine';
import { purgeAllMetadataObjectsFromDoc } from '@core/engines/structural/structuralEngine';
import { analyzeThesisConsistency } from '@core/engines/student/thesisAndStudyAidsEngine';
import { inspectPdfBuffer } from '@core/inspection/pdfInspector';
import { asDocumentId } from '@core/types';
import { sanitizeDiagnosticText } from '@core/utils/issueReportUrl';
import { isUniversityLabModeActive, setUniversityLabModeActive } from '@core/utils/preferencesStore';
import { auditFiguresAndTablesCrossRefs } from '@core/utils/universityAcademicUtils';

const REPO_ROOT = path.resolve(__dirname, '../../..');

describe('v5.3.0 Deep Audit Remediation Suite (All 13 Findings)', () => {
  it('Fix 01: handles real Chromium/Skia Arabic Presentation Forms (NFKC), visual RTL heading order, U+3000 spaces & reversed Arabic years', () => {
    const realPdfPage22Visual = 'اﻟﺘﺤﻘﻖ\u3000وﻣﻠﻔﺎت\u3000اﻟﻤﺼﺎدر\n. 1↗\u3000اﻟﻤﻨﺸﻮر اﻟﻤﻮﻗﻊ';
    const refAudit = detectMissingReferencesSection(['المقدمة', realPdfPage22Visual], ['المقدمة']);
    expect(refAudit.referencesMissingAlert).toBe(true);
    expect(refAudit.draftARefPages).toEqual([2]);

    const presFormChapter = 'اﻟﻔﺼﻞ 1: اﻟﻤﻘﺪﻣﺔ';
    const consistency = analyzeThesisConsistency(
      [presFormChapter],
      [{ title: 'الفصل 1: المقدمة', pageNumber: 1 }],
    );
    expect(consistency.headingsFound).toHaveLength(1);
    expect(consistency.status).toBe('consistent');

    const figAudit = auditFiguresAndTablesCrossRefs([
      'ﻗﺎﺋﻤﺔ\u3000اﻟﺠﺪاول\nﺟﺪول 1: اﻟﻨﺘﺎﺋﺞ ....... 2',
      'ﺟﺪول 1: اﻟﻨﺘﺎﺋﺞ اﻟﺘﺠﺮﻳﺒﻴﺔ\nﻛﻤﺎ ﻳﻈﻬﺮ ﻓﻲ ﺟﺪول 1.',
    ]);
    expect(figAudit.captionsFound).toHaveLength(1);
    expect(figAudit.listEntriesFound).toHaveLength(1);
    expect(figAudit.clean).toBe(true);

    expect(stripInvisibleControlChars('مراجعة\u3000المشروع')).toBe('مراجعة المشروع');
    expect(repairReversedArabicYears('مراجعة المنتج ١٩ ديسمبر ٦٢٠٢')).toContain('٢٠٢٦');
    const repaired = runArabicRepairPipeline('٦٢٠٢\u3000ديسمبر');
    expect(repaired.repairedText).toContain('٢٠٢٦');
  });

  it('Fixes 02–07: wires orphaned engines, Form B balance comparison, parent peer-leak roster, press spec/font UI, and QuickViewer initialPage', () => {
    const everydaySrc = fs.readFileSync(path.join(REPO_ROOT, 'src/ui/components/EverydayToolPanels.tsx'), 'utf8');
    expect(everydaySrc).toContain('executeFamilyPacketsBundle');

    const studentSrc = fs.readFileSync(path.join(REPO_ROOT, 'src/ui/components/StudentToolPanels.tsx'), 'utf8');
    expect(studentSrc).toContain('executeWeeklyReadingPacket');

    const teacherSrc = fs.readFileSync(path.join(REPO_ROOT, 'src/ui/components/TeacherToolPanels.tsx'), 'utf8');
    expect(teacherSrc).toContain('qbFormBIds');
    expect(teacherSrc).toContain('otherClassStudentNames:');

    const designerSrc = fs.readFileSync(path.join(REPO_ROOT, 'src/ui/components/DesignerToolPanels.tsx'), 'utf8');
    expect(designerSrc).toContain('evaluatePrintShopSpec(');
    expect(designerSrc).toContain('mergeFontsWithLicenseRegistry(');
    expect(designerSrc).toContain('auditCandidateFontBufferForArabicSafety(');

    const viewerSrc = fs.readFileSync(path.join(REPO_ROOT, 'src/ui/components/QuickViewerModal.tsx'), 'utf8');
    expect(viewerSrc).toContain('readonly initialPage?: number;');

    const resultCardSrc = fs.readFileSync(path.join(REPO_ROOT, 'src/ui/components/ResultCard.tsx'), 'utf8');
    expect(resultCardSrc).toContain('onOpenQuickViewer(firstPdf.fileName, firstPdf.buffer, mk.pageNumber1)');
    expect(resultCardSrc).toContain('onOpenQuickViewer(diffArtifact.fileName, diffArtifact.buffer, p.pageNumber)');
  });

  it('Fix 08: detects text layers placed inside nested Form XObjects in pdfInspector', async () => {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const p = doc.addPage(PageSizes.A4);
    const formStream = doc.context.flateStream('BT /F1 12 Tf (Nested Text) Tj ET', {
      Type: PDFName.of('XObject'),
      Subtype: PDFName.of('Form'),
      BBox: [0, 0, 200, 50],
      Resources: doc.context.obj({ Font: doc.context.obj({ F1: font.ref }) }),
    });
    const formRef = doc.context.register(formStream);
    p.node.set(PDFName.of('Resources'), doc.context.obj({ XObject: doc.context.obj({ Fm0: formRef }) }));
    const bytes = await doc.save();
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);

    const report = await inspectPdfBuffer(asDocumentId('form-xobj-text'), 'nested.pdf', copy.buffer);
    expect(report.estimatedHasTextLayer).toBe(true);
  });

  it('Fixes 09–13: enforces OCR cache SHA-256 header, path-scoped CSP, all 6 Lab Mode guards, PII scrubbing & safe /PieceInfo metadata wipe', async () => {
    expect(OCR_CACHE_SHA256_HEADER).toBe('X-PDFStation-SHA256');

    const viteCfg = fs.readFileSync(path.join(REPO_ROOT, 'vite.config.ts'), 'utf8');
    expect(viteCfg).toContain('https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/');
    expect(viteCfg).toContain('https://cdn.jsdelivr.net/npm/tesseract.js-core@5.1.0/');
    expect(viteCfg).toContain('https://cdn.jsdelivr.net/gh/naptha/tessdata@f3b43dc/4.0.0/');

    const guardedFiles = [
      'src/core/utils/formLayoutStore.ts',
      'src/core/utils/pipelineStorage.ts',
      'src/core/utils/questionBankStore.ts',
      'src/core/memory/sessionRecovery.ts',
      'src/i18n/I18nProvider.tsx',
    ];
    for (const rel of guardedFiles) {
      const src = fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8');
      expect(src).toContain('isUniversityLabModeActive');
    }
    // v5.9: the sidebar no longer saves anything (open groups last for the visit only).
    expect(fs.readFileSync(path.join(REPO_ROOT, 'src/ui/components/ToolSidebar.tsx'), 'utf8')).not.toContain('localStorage');
    setUniversityLabModeActive(true);
    expect(isUniversityLabModeActive()).toBe(true);
    setUniversityLabModeActive(false);

    const scrubbed = sanitizeDiagnosticText('Failed for ahmed.user@uni.edu.om phone +968 9123 4567 ID 10428912 on secret.pdf');
    expect(scrubbed).toContain('[redacted-email]');
    expect(scrubbed).toContain('[redacted-phone]');
    expect(scrubbed).toContain('[redacted-id]');
    expect(scrubbed).toContain('[redacted-file]');
    expect(scrubbed).not.toContain('ahmed.user@uni.edu.om');
    expect(scrubbed).not.toContain('10428912');

    const doc = await PDFDocument.create();
    doc.addPage(PageSizes.A4);
    const xmpRef = doc.context.register(
      doc.context.flateStream('<x:xmpmeta>secret</x:xmpmeta>', {
        Type: PDFName.of('Metadata'),
        Subtype: PDFName.of('XML'),
      }),
    );
    const pieceRef = doc.context.register(doc.context.obj({ Illustrator: doc.context.obj({ LastModified: 'D:2026' }) }));
    const customXmlRef = doc.context.register(
      doc.context.flateStream('<invoice><total>100</total></invoice>', {
        Type: PDFName.of('EmbeddedFile'),
        Subtype: PDFName.of('XML'),
      }),
    );
    doc.catalog.set(PDFName.of('Metadata'), xmpRef);
    doc.catalog.set(PDFName.of('PieceInfo'), pieceRef);
    doc.catalog.set(PDFName.of('CustomInvoiceXml'), customXmlRef);

    purgeAllMetadataObjectsFromDoc(doc);
    expect(doc.catalog.has(PDFName.of('Metadata'))).toBe(false);
    expect(doc.catalog.has(PDFName.of('PieceInfo'))).toBe(false);
    expect(doc.context.lookup(xmpRef)).toBeUndefined();
    expect(doc.context.lookup(pieceRef)).toBeUndefined();
    expect(doc.context.lookup(customXmlRef)).toBeDefined();
  });
});
