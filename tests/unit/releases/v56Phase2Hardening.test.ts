import fs from 'node:fs';
import path from 'node:path';
import fontkit from '@pdf-lib/fontkit';
import { PDFDocument, PDFName, PDFNumber, PageSizes } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import {
  getPinnedTrainedDataUrl,
  PINNED_TESSDATA_COMMIT,
  SELF_HOSTED_OCR_PATHS,
} from '@core/engines/campus/ocrAssetCache';
import { drawLogicalInvisibleOcrLine, OCR_HIDDEN_FONT_FEATURES } from '@core/engines/campus/ocrEngine';
import {
  analyzeLocalizedPixelDiffClusters,
  computeNormalizedPageTextDiff,
} from '@core/engines/campus/reviewPrivacyEngine';
import { inspectPdfBuffer } from '@core/inspection/pdfInspector';
import { asDocumentId } from '@core/types';
import {
  computeDocumentPositionHash,
  loadSavedReadingPage,
  saveReadingPage,
} from '@core/utils/readingPositionStore';
import { OfflineGuard } from '@pwa/offlineGuard';

const REPO_ROOT = path.resolve(__dirname, '../../..');
const BUNDLED_FONT_PATH = path.join(REPO_ROOT, 'public/fonts/DejaVuSans-ArabicLatin.ttf');

describe('v5.6.0 Phase 2 — Inspector, Visual Diff Clusters, Logical OCR Layer, Security & LRU Reading Positions', () => {
  it('Critical #5: accepts LibreOffice PDFArray /OpenAction ([1 0 R /XYZ null null 0]) without falsely flagging isCorrupted', async () => {
    const doc = await PDFDocument.create();
    const pg = doc.addPage(PageSizes.A4);
    // Exact /OpenAction array structure emitted by LibreOffice 24.2
    doc.catalog.set(
      PDFName.of('OpenAction'),
      doc.context.obj([pg.ref, PDFName.of('XYZ'), null, null, PDFNumber.of(0)]),
    );
    const bytes = await doc.save({ useObjectStreams: false });
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);

    const report = await inspectPdfBuffer(asDocumentId('lo-1'), 'libreoffice-report.pdf', copy.buffer);
    expect(report.isCorrupted).toBe(false);
    expect(report.pageCount).toBe(1);
    expect(report.hasEmbeddedScripts).toBe(false);
    expect(report.warnings).not.toContain('CORRUPTED_OR_MALFORMED_STRUCTURE');
  });

  it('Critical #3: flags a tiny 0.02% localized exam-date / course-code edit as CHANGED via pixel clusters & text diff', () => {
    const w = 600;
    const h = 800; // 480,000 total pixels -> 48 pixels is 0.01% (< old 0.05% global threshold!)
    const mask = new Uint8Array(w * h);
    // Simulate a small 2-digit change cluster (8x6 px = 48 pixels)
    for (let y = 120; y < 126; y += 1) {
      for (let x = 200; x < 208; x += 1) {
        mask[y * w + x] = 1;
      }
    }
    const cluster = analyzeLocalizedPixelDiffClusters(mask, w, h);
    expect(cluster.largestClusterPixels).toBe(48);
    expect(cluster.hasMeaningfulChange).toBe(true);

    // Isolated 2-pixel anti-aliasing noise must stay ignored
    const noiseMask = new Uint8Array(w * h);
    noiseMask[10 * w + 10] = 1;
    noiseMask[200 * w + 300] = 1;
    expect(analyzeLocalizedPixelDiffClusters(noiseMask, w, h).hasMeaningfulChange).toBe(false);

    // Text diff catches exact date & course code edits
    const td = computeNormalizedPageTextDiff(
      'إشعار الاختبار النهائي COMP2101 بتاريخ 2026/12/21',
      'إشعار الاختبار النهائي COMP2102 بتاريخ 2026/12/28',
    );
    expect(td.hasTextChanges).toBe(true);
    expect(td.changedSnippets.some((s) => s.includes('COMP2101') && s.includes('COMP2102'))).toBe(true);
    expect(td.changedSnippets.some((s) => s.includes('2026/12/21') && s.includes('2026/12/28'))).toBe(true);
  });

  it('Critical #4 (v5.9): writes Arabic OCR lines as plain visual-order glyphs that readers return in logical order', async () => {
    const fontBytes = fs.readFileSync(BUNDLED_FONT_PATH);
    const doc = await PDFDocument.create();
    doc.registerFontkit(fontkit);
    const font = await doc.embedFont(new Uint8Array(fontBytes), { subset: false, features: OCR_HIDDEN_FONT_FEATURES });
    const page = doc.addPage(PageSizes.A4);
    drawLogicalInvisibleOcrLine(page, 'جامعة السلطان قابوس 2026', font, 40, 720, 12);
    drawLogicalInvisibleOcrLine(page, 'تقرير الأداء الأكاديمي', font, 40, 700, 12);
    const saved = await doc.save({ useObjectStreams: false });
    // No /ActualText: readers reversed it a second time (Chrome, Poppler and MuPDF read it backwards).
    expect(new TextDecoder('latin1').decode(saved)).not.toContain('/ActualText');

    const mupdf = await import('mupdf');
    const text = mupdf.Document.openDocument(saved, 'application/pdf').loadPage(0).toStructuredText('').asText();
    expect(text).toContain('جامعة السلطان قابوس');
    // One glyph per letter: "الأداء" must not come back as "األداء" (lam-alef ligature reversed).
    expect(text).toContain('الأداء الأكاديمي');
  });

  it('Security #1 & #2 & Logical #3: pins tessdata to immutable commit, ships self-hosted OCR build plugin, Worker CSP SW, and honest OCR telemetry', () => {
    expect(PINNED_TESSDATA_COMMIT).toMatch(/^[0-9a-f]{7,40}$/);
    expect(getPinnedTrainedDataUrl('ara')).toContain(`@${PINNED_TESSDATA_COMMIT}/4.0.0/ara.traineddata.gz`);
    expect(getPinnedTrainedDataUrl('ara')).not.toContain('@gh-pages');
    expect(SELF_HOSTED_OCR_PATHS.integrityRel).toBe('ocr/integrity.json');

    const viteSrc = fs.readFileSync(path.join(REPO_ROOT, 'vite.config.ts'), 'utf8');
    expect(viteSrc).toContain('selfHostOcrRuntimePlugin');
    expect(viteSrc).toContain("importScripts: ['./sw-worker-csp.js']");

    const swCspSrc = fs.readFileSync(path.join(REPO_ROOT, 'public/sw-worker-csp.js'), 'utf8');
    expect(swCspSrc).toContain('Content-Security-Policy');
    expect(swCspSrc).toContain("req.destination !== 'worker'");

    const guard = new OfflineGuard();
    guard.recordWorkerOcrDownload(2, 20_900_000, 'jsDelivr');
    expect(guard.getState().workerOcrExternalCount).toBe(2);
    expect(guard.getState().workerOcrDownloadedBytes).toBe(20_900_000);
  });

  it('Logical #5: hashes document bytes + size for reading positions and preserves true 40-entry LRU ordering', () => {
    const a = new Uint8Array([1, 2, 3, 4, 5]).buffer;
    const b = new Uint8Array([9, 8, 7, 6, 5]).buffer;
    const hashA = computeDocumentPositionHash(a);
    const hashB = computeDocumentPositionHash(b);
    expect(hashA).not.toBe(hashB);
    expect(hashA).toMatch(/^doc_[0-9a-f]{16}_5$/);

    // Mock localStorage in Node to verify true LRU eviction order (delete-before-reinsert)
    const store = new Map<string, string>();
    const prevWin = (globalThis as Record<string, unknown>)['window'];
    (globalThis as Record<string, unknown>)['window'] = {
      localStorage: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => { store.set(k, v); },
        removeItem: (k: string) => { store.delete(k); },
      },
    };
    try {
      for (let i = 1; i <= 40; i += 1) {
        saveReadingPage(`doc_${String(i)}`, i);
      }
      // Re-open doc_1 (moves it to most-recent tail!) then insert doc_41 -> doc_2 should be evicted, NOT doc_1!
      saveReadingPage('doc_1', 99);
      saveReadingPage('doc_41', 41);
      expect(loadSavedReadingPage('doc_1')).toBe(99);
      expect(loadSavedReadingPage('doc_2')).toBe(1); // evicted -> default page 1
      expect(loadSavedReadingPage('doc_41')).toBe(41);
    } finally {
      if (prevWin === undefined) Reflect.deleteProperty(globalThis, 'window');
      else (globalThis as Record<string, unknown>)['window'] = prevWin;
    }
  });
});
