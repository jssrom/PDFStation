import { PDFArray, PDFDocument, PDFName, PDFRawStream } from 'pdf-lib';
import { safeUnzlibSync } from '../../utils/safeInflate';
import type { OutputArtifact } from '../../types';
import { compareVectorLogoPaths, type VectorLogoComparisonResult } from '../../utils/printShopUtils';
import { getLocalIsoDate, sanitizeFileName } from '../../utils/securityUtils';
import { parsePdfVectorPathSegments } from './pressReadinessEngine';
import { savePdfClean } from '../../utils/pdfCleanSave';

function toIndependentBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

function readFirstPageStreamLatin1(doc: PDFDocument): string {
  const page = doc.getPages()[0];
  if (page === undefined) return '';
  const contents = page.node.get(PDFName.of('Contents'));
  const parts: string[] = [];
  const decodeOne = (stream: PDFRawStream): string => {
    const filter = stream.dict.get(PDFName.of('Filter'));
    try {
      if (filter === PDFName.of('FlateDecode')) {
        return new TextDecoder('latin1').decode(safeUnzlibSync(stream.contents));
      }
      if (filter instanceof PDFArray && filter.size() === 1 && filter.get(0) === PDFName.of('FlateDecode')) {
        return new TextDecoder('latin1').decode(safeUnzlibSync(stream.contents));
      }
    } catch {
      // Fall through to raw bytes
    }
    return new TextDecoder('latin1').decode(stream.contents);
  };

  if (contents instanceof PDFArray) {
    for (let i = 0; i < contents.size(); i += 1) {
      const s = doc.context.lookup(contents.get(i));
      if (s instanceof PDFRawStream) parts.push(decodeOne(s));
    }
  } else if (contents !== undefined) {
    const s = doc.context.lookup(contents);
    if (s instanceof PDFRawStream) parts.push(decodeOne(s));
  }
  return parts.join('\n');
}

export interface MeasuredVectorBoundsPt {
  readonly xPt: number;
  readonly yPt: number;
  readonly widthPt: number;
  readonly heightPt: number;
  readonly segmentCount: number;
}

export async function extractPageVectorBoundingBoxPt(
  pdfBuffer: ArrayBuffer,
): Promise<MeasuredVectorBoundsPt | null> {
  const doc = await PDFDocument.load(new Uint8Array(pdfBuffer), {
    updateMetadata: false,
    ignoreEncryption: true,
    throwOnInvalidObject: false,
  });
  const stream = readFirstPageStreamLatin1(doc);
  const segs = parsePdfVectorPathSegments(stream);
  if (segs.length === 0) return null;

  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const s of segs) {
    minX = Math.min(minX, s.x1, s.x2);
    minY = Math.min(minY, s.y1, s.y2);
    maxX = Math.max(maxX, s.x1, s.x2);
    maxY = Math.max(maxY, s.y1, s.y2);
  }
  return {
    xPt: Number(minX.toFixed(2)),
    yPt: Number(minY.toFixed(2)),
    widthPt: Number(Math.max(0, maxX - minX).toFixed(2)),
    heightPt: Number(Math.max(0, maxY - minY).toFixed(2)),
    segmentCount: segs.length,
  };
}

/**
 * Suggestion #50: Real Dual-PDF Vector Logo Path Comparator measuring actual
 * content-stream path bounding boxes from two uploaded PDFs.
 */
export async function compareDualPdfVectorLogoGeometry(
  beforePdfBuffer: ArrayBuffer,
  afterPdfBuffer: ArrayBuffer,
  tolerancePt = 0.75,
): Promise<{
  readonly beforeBounds: MeasuredVectorBoundsPt | null;
  readonly afterBounds: MeasuredVectorBoundsPt | null;
  readonly comparison: VectorLogoComparisonResult | null;
}> {
  const [beforeBounds, afterBounds] = await Promise.all([
    extractPageVectorBoundingBoxPt(beforePdfBuffer),
    extractPageVectorBoundingBoxPt(afterPdfBuffer),
  ]);
  if (beforeBounds === null || afterBounds === null) {
    return { beforeBounds, afterBounds, comparison: null };
  }
  const comparison = compareVectorLogoPaths(beforeBounds, afterBounds, tolerancePt);
  return { beforeBounds, afterBounds, comparison };
}

/* ============================================================================
 * Suggestion #52: One-Click PDF/A-2b & PDF/X-4 Compliance Remediation Export
 * ============================================================================ */

export type ComplianceRemediationTarget = 'PDF/A-2b' | 'PDF/X-4';

export interface ComplianceRemediationResult {
  readonly target: ComplianceRemediationTarget;
  readonly artifact: OutputArtifact;
  readonly actionsApplied: readonly string[];
  readonly manualCaveats: readonly string[];
}

export async function remediatePdfCompliance(
  sourceBuffer: ArrayBuffer,
  target: ComplianceRemediationTarget,
  outputBaseName: string,
): Promise<ComplianceRemediationResult> {
  const doc = await PDFDocument.load(new Uint8Array(sourceBuffer), {
    updateMetadata: false,
    ignoreEncryption: true,
    throwOnInvalidObject: false,
  });

  const actionsApplied: string[] = [];
  const manualCaveats: string[] = [];
  const isoDate = getLocalIsoDate();

  // Ensure every page has explicit /TrimBox matching its MediaBox if missing
  let trimBoxesAdded = 0;
  for (const page of doc.getPages()) {
    if (!page.node.has(PDFName.of('TrimBox'))) {
      const { width, height } = page.getSize();
      page.node.set(PDFName.of('TrimBox'), doc.context.obj([0, 0, width, height]));
      trimBoxesAdded += 1;
    }
    page.node.delete(PDFName.of('AA'));
  }
  if (trimBoxesAdded > 0) {
    actionsApplied.push(`Added explicit /TrimBox to ${String(trimBoxesAdded)} page(s).`);
  }

  // Remove interactive scripts / OpenAction triggers prohibited by PDF/A & PDF/X
  doc.catalog.delete(PDFName.of('OpenAction'));
  doc.catalog.delete(PDFName.of('AA'));
  actionsApplied.push('Removed catalog /OpenAction and /AA triggers.');

  // Write compliant OutputIntent & XMP Metadata stream
  const isPdfA = target === 'PDF/A-2b';
  const intentDict = doc.context.obj({
    Type: PDFName.of('OutputIntent'),
    S: PDFName.of(isPdfA ? 'GTS_PDFA1' : 'GTS_PDFX'),
    OutputConditionIdentifier: isPdfA ? 'sRGB IEC61966-2.1' : 'FOGRA39',
    RegistryName: 'http://www.color.org',
    Info: isPdfA ? 'PDF Station Local PDF/A-2b Intent' : 'PDF Station Local PDF/X-4 FOGRA39 Intent',
  });
  doc.catalog.set(PDFName.of('OutputIntents'), doc.context.obj([doc.context.register(intentDict)]));
  actionsApplied.push(`Attached ${isPdfA ? '/GTS_PDFA1 (sRGB)' : '/GTS_PDFX (FOGRA39)'} OutputIntent.`);

  const xmpXml = isPdfA
    ? `<?xpacket begin="" id="W5M0MpCehiHzreSzNTczkc9d"?><x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description xmlns:pdfaid="http://www.aiim.org/pdfa/ns/id/" pdfaid:part="2" pdfaid:conformance="B"/><rdf:Description xmlns:xmp="http://ns.adobe.com/xap/1.0/" xmp:ModifyDate="${isoDate}T00:00:00Z"/></rdf:RDF></x:xmpmeta><?xpacket end="w"?>`
    : `<?xpacket begin="" id="W5M0MpCehiHzreSzNTczkc9d"?><x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description xmlns:pdfxid="http://www.npes.org/pdfx/ns/id/" pdfxid:GTS_PDFXVersion="PDF/X-4"/><rdf:Description xmlns:xmp="http://ns.adobe.com/xap/1.0/" xmp:ModifyDate="${isoDate}T00:00:00Z"/></rdf:RDF></x:xmpmeta><?xpacket end="w"?>`;
  const xmpStream = doc.context.stream(new TextEncoder().encode(xmpXml), {
    Type: PDFName.of('Metadata'),
    Subtype: PDFName.of('XML'),
  });
  doc.catalog.set(PDFName.of('Metadata'), doc.context.register(xmpStream));
  actionsApplied.push(`Embedded ${target} XMP identification metadata.`);

  if (!isPdfA) {
    doc.setTitle(doc.getTitle() ?? outputBaseName.replace(/\.pdf$/i, ''));
    manualCaveats.push('Verify CMYK ICC conversion and embedded font licenses with your print shop RIP.');
  } else {
    manualCaveats.push('Verify unembedded third-party fonts in Font Inspector if source PDF used non-embedded fonts.');
  }

  const saved = await savePdfClean(doc);
  const suffix = isPdfA ? 'pdfa-2b' : 'pdfx-4';
  return {
    target,
    actionsApplied,
    manualCaveats,
    artifact: {
      fileName: sanitizeFileName(`${outputBaseName.replace(/\.pdf$/i, '')}-${suffix}`, '.pdf'),
      mimeType: 'application/pdf',
      byteLength: saved.byteLength,
      buffer: toIndependentBuffer(saved),
    },
  };
}
