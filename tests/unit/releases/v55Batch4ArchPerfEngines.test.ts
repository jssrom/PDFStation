import fs from 'node:fs';
import path from 'node:path';
import { PDFDocument, PDFName, PageSizes } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { getNativeOsBridgeStatus } from '@core/desktop/nativeOsBridge';
import * as examsDomain from '@core/domains/exams';
import * as formsDomain from '@core/domains/forms';
import * as ocrDomain from '@core/domains/ocr';
import * as prepressDomain from '@core/domains/prepress';
import { applyShadowRemovalAndWhitenRgba, estimateScanSkewAngleDeg } from '@core/engines/campus/canvasTransforms';
import {
  compareDualPdfVectorLogoGeometry,
  remediatePdfCompliance,
} from '@core/engines/designer/complianceRemediationEngine';
import { isMuPdfWasmLoaded } from '@core/engines/wasm/wasmLoader';
import { processInBoundedPageWindows } from '@core/memory/streamingWindow';
import { createZeroCopyOpfsHandoffDescriptor, deduplicateTransferables } from '@core/memory/transferables';
import { asDocumentId } from '@core/types';
import {
  getSessionArabicVectorFont,
  loadOnDemandLocalArabicFontBytes,
  setSessionArabicVectorFont,
} from '@core/utils/localArabicFontLoader';
import { executeParallelPageChunks } from '@core/workers/workerPool';
import { getDomainLocale, verifyDomainLocaleKeyParity } from '@i18n/domains';

const REPO_ROOT = path.resolve(__dirname, '../../..');

describe('v5.5.0 Batch 4 Architecture, Performance, WASM & Engines (#37–#42, #44, #49–#52, #57, #64)', () => {
  it('#37–#41: verifies lazy persona panels, 100% lazy worker imports, i18n domain parity, domain barrels & deferred MuPDF WASM', () => {
    const tpSrc = fs.readFileSync(path.join(REPO_ROOT, 'src/ui/components/ToolPanel.tsx'), 'utf8');
    expect(tpSrc).toContain("lazy(() => import('./TeacherToolPanels')");
    expect(tpSrc).toContain("lazy(() => import('./DesignerToolPanels')");
    expect(tpSrc).toContain('<Suspense');

    const workerSrc = fs.readFileSync(path.join(REPO_ROOT, 'src/core/workers/pdf.worker.ts'), 'utf8');
    expect(workerSrc).not.toContain('import { executeStructuralOperation }');
    expect(workerSrc).not.toContain('import { inspectPdfBuffer }');

    const parity = verifyDomainLocaleKeyParity();
    expect(parity.valid).toBe(true);
    expect(getDomainLocale('ar').ux.stepAddFile).toBe('أضف الملف');

    expect(typeof formsDomain.executePortalLegalCleanroomExport).toBe('function');
    expect(typeof examsDomain.generateVivaBriefPair).toBe('function');
    expect(typeof prepressDomain.remediatePdfCompliance).toBe('function');
    expect(typeof ocrDomain.splitLogicalOcrEmissionTokens).toBe('function');

    expect(isMuPdfWasmLoaded()).toBe(false);
  });

  it('#42, #44, #49, #57: bounded streaming page windows, zero-copy transfer dedup, local Arabic font cache & parallel page chunks', async () => {
    let closedCount = 0;
    const winRes = await processInBoundedPageWindows({ totalItems: 25, windowSize: 10, mobileMemoryCapMb: 128 }, async (i, track) => {
      track({ close: () => { closedCount += 1; } });
      return Promise.resolve(i * 2);
    });
    expect(winRes.results).toHaveLength(25);
    expect(winRes.metrics.windowsExecuted).toBe(3);
    expect(winRes.metrics.closedBitmapCount).toBe(25);
    expect(closedCount).toBe(25);
    expect(winRes.metrics.recommendedOpfsSpill).toBe(true);

    const ab = new ArrayBuffer(16);
    expect(deduplicateTransferables([ab, ab])).toHaveLength(1);
    expect(createZeroCopyOpfsHandoffDescriptor(asDocumentId('d1'), 'd1.pdf', 30_000_000).transferMode).toBe('opfs-zero-copy');

    const sampleFont = new Uint8Array([0, 1, 0, 0, 10, 20, 30, 40]).buffer;
    setSessionArabicVectorFont(sampleFont);
    expect(getSessionArabicVectorFont()?.byteLength).toBe(8);
    const loaded = await loadOnDemandLocalArabicFontBytes();
    expect(loaded.source).toBe('session-ttf');
    setSessionArabicVectorFont(null);

    const par = await executeParallelPageChunks({ totalPages: 12, concurrency: 3 }, async (idx) => Promise.resolve(idx + 1));
    expect(par).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
  });

  it('#50, #51, #52, #64: real dual-PDF vector path comparator, Tauri OS bridge commands, PDF/A-2b & PDF/X-4 remediation & deskew/shadow cleanup', async () => {
    const mkVecPdf = async (x: number, y: number): Promise<ArrayBuffer> => {
      const d = await PDFDocument.create();
      const p = d.addPage(PageSizes.A4);
      const cs = d.context.register(d.context.flateStream(`${String(x)} ${String(y)} 120 60 re S\n`));
      p.node.set(PDFName.of('Contents'), cs);
      const b = await d.save();
      const c = new Uint8Array(b.byteLength);
      c.set(b);
      return c.buffer;
    };
    const [b1, b2] = await Promise.all([mkVecPdf(20, 20), mkVecPdf(22, 20)]);
    const dual = await compareDualPdfVectorLogoGeometry(b1, b2, 0.75);
    expect(dual.beforeBounds?.widthPt).toBe(120);
    expect(dual.comparison?.dxPt).toBe(2);
    expect(dual.comparison?.withinTolerance).toBe(false);

    const rustSrc = fs.readFileSync(path.join(REPO_ROOT, 'src-tauri/src/lib.rs'), 'utf8');
    expect(rustSrc).toContain('fn rotate_pages_files_action');
    expect(rustSrc).toContain('fn receive_android_shared_batch');
    expect(rustSrc).toContain('fn cleanup_protected_temp_files');
    expect(getNativeOsBridgeStatus().runtime).toBe('web-pwa');

    const remPdfA = await remediatePdfCompliance(b1, 'PDF/A-2b', 'thesis.pdf');
    const aDoc = await PDFDocument.load(new Uint8Array(remPdfA.artifact.buffer));
    expect(aDoc.catalog.has(PDFName.of('OutputIntents'))).toBe(true);
    expect(aDoc.catalog.has(PDFName.of('Metadata'))).toBe(true);
    expect(aDoc.getPage(0).node.has(PDFName.of('TrimBox'))).toBe(true);

    const remPdfX = await remediatePdfCompliance(b1, 'PDF/X-4', 'brochure.pdf');
    expect(remPdfX.artifact.fileName).toContain('pdfx-4');

    const w = 32;
    const h = 32;
    const rgba = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        const i = (y * w + x) * 4;
        const isText = y === 16 && x >= 4 && x <= 28;
        const val = isText ? 25 : 195;
        rgba[i] = val;
        rgba[i + 1] = val;
        rgba[i + 2] = val;
        rgba[i + 3] = 255;
      }
    }
    const skew = estimateScanSkewAngleDeg(rgba, w, h);
    expect(Math.abs(skew)).toBeLessThanOrEqual(1);
    const cleaned = applyShadowRemovalAndWhitenRgba(rgba, w, h, 0.9);
    expect(cleaned[0]).toBe(255);
    expect(cleaned[(16 * w + 16) * 4]).toBeLessThan(80);
  });
});
