import { zipSync, type Zippable } from 'fflate';
import { PDFDocument } from 'pdf-lib';
import { PdfToolboxDomainError } from '../../errors';
import type { DocumentId, OutputArtifact } from '../../types';
import {
  auditFamilyPacketsForDuplicates,
  type FamilyMemberPacketSpec,
  type FamilyPacketAuditResult,
  type FamilyPacketDuplicateMatch,
} from '../../utils/familyPacketAudit';
import { sanitizeFileName, sanitizeZipEntryName } from '../../utils/securityUtils';
import { openMuPdfRasterSession } from '../raster/mupdfRasterizer';
import type { ProgressCallback } from '../structural/structuralEngine';
import { copyPagesClean, savePdfClean } from '../../utils/pdfCleanSave';

export {
  auditFamilyPacketsForDuplicates,
  type FamilyMemberPacketSpec,
  type FamilyPacketAuditResult,
  type FamilyPacketDuplicateMatch,
};

function toIndependentBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

export async function executeFamilyPacketsBundle(
  packets: readonly FamilyMemberPacketSpec[],
  sourceBuffers: Readonly<Record<DocumentId, ArrayBuffer>>,
  outputZipName: string,
  onProgress: ProgressCallback,
): Promise<{
  readonly artifacts: readonly OutputArtifact[];
  readonly audit: FamilyPacketAuditResult;
  readonly extractedText: string;
}> {
  const nonEmpty = packets.filter((p) => p.docIds.length > 0);
  if (nonEmpty.length === 0) {
    throw new PdfToolboxDomainError('EMPTY_PAGE_SELECTION', 'Assign at least one PDF to a family member packet first.');
  }

  onProgress(10, 'auditing-family-packets');
  const audit = await auditFamilyPacketsForDuplicates(nonEmpty, sourceBuffers);
  const zipInput: Zippable = {};
  const summaryLines: string[] = [
    `# Family Document Packets (${String(nonEmpty.length)} member(s))`,
    '',
  ];

  for (let i = 0; i < nonEmpty.length; i += 1) {
    const pkt = nonEmpty[i];
    if (pkt === undefined) continue;
    const outDoc = await PDFDocument.create();
    let totalPages = 0;
    for (const docId of pkt.docIds) {
      const buf = sourceBuffers[docId];
      if (buf === undefined) continue;
      const src = await PDFDocument.load(new Uint8Array(buf), { updateMetadata: false, ignoreEncryption: true });
      const copied = await copyPagesClean(outDoc, src, src.getPageIndices());
      for (const pg of copied) {
        outDoc.addPage(pg);
        totalPages += 1;
      }
    }
    const saved = await savePdfClean(outDoc);
    const safeMember = sanitizeZipEntryName(`${String(i + 1).padStart(2, '0')}_${pkt.memberName || pkt.memberId}_packet.pdf`);
    zipInput[safeMember] = [saved, { level: 0 }];
    summaryLines.push(
      `- **${pkt.memberName || pkt.memberId}**${pkt.nationalOrCivilId.trim().length > 0 ? ` (ID: ${pkt.nationalOrCivilId.trim()})` : ''}: ${String(pkt.docIds.length)} file(s), ${String(totalPages)} page(s) → \`${safeMember}\``,
    );
    onProgress(15 + Math.round(((i + 1) / nonEmpty.length) * 70), 'building-family-packets');
  }

  if (audit.hasDuplicates) {
    summaryLines.push('', '## ⚠ Duplicate Review Warnings');
    for (const dup of audit.duplicates) {
      summaryLines.push(`- ⚠ ${dup.detailEn}`);
    }
  } else {
    summaryLines.push('', '- ✓ No duplicate IDs or duplicate PDF files detected across family packets.');
  }

  const reportText = summaryLines.join('\n');
  zipInput['00_FAMILY_PACKETS_AUDIT.md'] = [new TextEncoder().encode(`\uFEFF${reportText}`), { level: 0 }];
  const zipBytes = zipSync(zipInput);
  onProgress(100, 'done');

  return {
    audit,
    extractedText: reportText,
    artifacts: [
      {
        fileName: sanitizeFileName(outputZipName, '.zip'),
        mimeType: 'application/zip',
        byteLength: zipBytes.byteLength,
        buffer: toIndependentBuffer(zipBytes),
      },
    ],
  };
}

export async function exportSinglePageQuickShare(
  sourceBuffer: ArrayBuffer,
  pageIndex0: number,
  format: 'pdf' | 'png',
  sourceFileName: string,
): Promise<{
  readonly artifact: OutputArtifact;
  readonly pageNumber1: number;
  readonly sourceFileName: string;
  readonly confirmLabelEn: string;
  readonly confirmLabelAr: string;
}> {
  const baseName = sourceFileName.replace(/\.pdf$/i, '');
  const pageNumber1 = pageIndex0 + 1;
  const confirmLabelEn = `Page ${String(pageNumber1)} from "${sourceFileName}" (${format.toUpperCase()})`;
  const confirmLabelAr = `صفحة ${String(pageNumber1)} من المستند «${sourceFileName}» (${format.toUpperCase()})`;

  if (format === 'pdf') {
    const srcDoc = await PDFDocument.load(new Uint8Array(sourceBuffer), { updateMetadata: false, ignoreEncryption: true });
    if (pageIndex0 < 0 || pageIndex0 >= srcDoc.getPageCount()) {
      throw new PdfToolboxDomainError('INVALID_PAGE_RANGE', `Page ${String(pageNumber1)} is out of bounds.`);
    }
    const outDoc = await PDFDocument.create();
    const [copied] = await copyPagesClean(outDoc, srcDoc, [pageIndex0]);
    if (copied !== undefined) outDoc.addPage(copied);
    const saved = await savePdfClean(outDoc);
    return {
      artifact: {
        fileName: sanitizeFileName(`${baseName}_p${String(pageNumber1)}`, '.pdf'),
        mimeType: 'application/pdf',
        byteLength: saved.byteLength,
        buffer: toIndependentBuffer(saved),
      },
      pageNumber1,
      sourceFileName,
      confirmLabelEn,
      confirmLabelAr,
    };
  }

  const session = await openMuPdfRasterSession(new Uint8Array(sourceBuffer));
  try {
    if (pageIndex0 < 0 || pageIndex0 >= session.numPages) {
      throw new PdfToolboxDomainError('INVALID_PAGE_RANGE', `Page ${String(pageNumber1)} is out of bounds.`);
    }
    const rendered = session.renderPageEncoded(pageIndex0, 200 / 72, 'image/png', 0.92, false);
    return {
      artifact: {
        fileName: sanitizeFileName(`${baseName}_p${String(pageNumber1)}`, '.png'),
        mimeType: 'image/png',
        byteLength: rendered.bytes.byteLength,
        buffer: toIndependentBuffer(rendered.bytes),
      },
      pageNumber1,
      sourceFileName,
      confirmLabelEn,
      confirmLabelAr,
    };
  } finally {
    session.destroy();
  }
}
